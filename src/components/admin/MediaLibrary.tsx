import { useEffect, useRef, useState } from 'react';
import { Action, Field, ImageGallery, Notice, Review, galleryItem } from '../../lib/shared-cms/react';

interface Upload {
    id: string; revision: number; content_type: string; size_bytes: number; created_at: string;
    upload_key: string; object_key: string; sha256: string | null; state: string; removal_state: string;
    blockedReason: string | null; uses: { id: string; title: string; source: string }[];
}
type Request = (path: string, body?: unknown, method?: 'DELETE') => Promise<unknown>;
const kind = (item: Upload) => item.content_type.startsWith('video/') ? 'video' : 'image';
async function mediaUrl(request: Request, id: string) {
    const result = await request(`media/${id}`);
    if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string') throw new Error('The private file could not be inspected.');
    return result.url;
}

function Thumbnail({ id, request }: { id: string; request: Request }) {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        let active = true;
        void mediaUrl(request, id).then(value => { if (active) setUrl(value); })
            .catch(() => { if (active) setUrl(''); });
        return () => { active = false; };
    }, [id, request]);
    return <div {...galleryItem()}>
        <a className="cms-thumbnail" href={`#image-${id}`} aria-label={`Image details ${id}`}>
            {url ? <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setUrl('')} />
                : <span className="cms-gallery-error">{url === null ? 'Loading…' : 'Preview unavailable'}</span>}
        </a>
        <span className="cms-gallery-caption">…{id.slice(-8)}</span>
    </div>;
}

export default function MediaLibrary({ request, busy, run }: {
    request: Request; busy: boolean; run: (action: () => Promise<void>, label?: string) => Promise<void>;
}) {
    const [uploads, setUploads] = useState<Upload[] | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [review, setReview] = useState<{ upload: Upload; trigger: HTMLButtonElement } | null>(null);
    const [query, setQuery] = useState('');
    const [limit, setLimit] = useState(0);
    const [uncertain, setUncertain] = useState<string | null>(null);
    const [preview, setPreview] = useState<{ id: string; url: string } | null>(null);
    const refreshButton = useRef<HTMLButtonElement>(null);
    const focusRefresh = useRef(false);
    useEffect(() => {
        if (busy || !focusRefresh.current) return;
        focusRefresh.current = false;
        if (window.document.activeElement === window.document.body) refreshButton.current?.focus();
    }, [busy, notice]);
    function inspect(value: unknown): Upload[] {
        if (!Array.isArray(value) || value.some((item) => !item || typeof item.id !== 'string' || !Number.isSafeInteger(item.revision)
            || !Number.isSafeInteger(item.size_bytes) || typeof item.content_type !== 'string' || typeof item.created_at !== 'string'
            || typeof item.upload_key !== 'string' || typeof item.object_key !== 'string' || typeof item.state !== 'string'
            || typeof item.removal_state !== 'string' || !(item.sha256 === null || typeof item.sha256 === 'string')
            || !Array.isArray(item.uses) || item.uses.some((use: Upload['uses'][number]) => !use || typeof use.id !== 'string'
                || !(use.title === null || typeof use.title === 'string') || typeof use.source !== 'string')
            || !(item.blockedReason === null || typeof item.blockedReason === 'string'))) {
            throw new Error('The media inventory is incomplete. No removal is available.');
        }
        return value;
    }
    async function refresh() {
        focusRefresh.current = false;
        setError(''); setNotice(''); setUploads(null); setPreview(null); setLimit(0);
        try { setUploads(inspect(await request('media'))); setUncertain(null); }
        catch (failure) { setError(failure instanceof Error ? failure.message : 'Media could not be inspected. Try refreshing.'); }
    }
    useEffect(() => {
        let active = true;
        void request('media').then((value) => { if (active) setUploads(inspect(value)); })
            .catch((failure: Error) => { if (active) setError(failure.message); });
        return () => { active = false; };
        // The request callback stays stable across token refreshes.
    }, [request]);
    async function remove(upload: Upload) {
        setError(''); setNotice(''); setPreview(null);
        try {
            const result = await request(`media/${upload.id}`, { revision: upload.revision, confirmationId: upload.id }, 'DELETE');
            if (!result || typeof result !== 'object' || !('id' in result) || result.id !== upload.id
                || !('deleted' in result) || result.deleted !== true) throw new Error('Removal acknowledgement was incomplete.');
            setUploads((current) => current?.map((item) => item.id === upload.id
                ? { ...item, removal_state: 'deleted', blockedReason: 'Permanently removed; audit retained' } : item) ?? null);
            focusRefresh.current = true;
            setNotice(`Image ${upload.id} permanently removed.`);
        } catch (failure) {
            setUncertain(upload.id);
            setError(`${failure instanceof Error ? failure.message : 'Removal could not be confirmed.'} Do not retry. Refresh Media to check.`);
        }
    }
    const search = query.trim().toLowerCase();
    const matches = uploads?.filter(item => !search || [item.id, item.content_type, item.object_key, ...item.uses.map(use => use.title || use.id)]
        .some(value => value.toLowerCase().includes(search))) ?? [];
    const ready = matches.filter(item => kind(item) === 'image' && item.state === 'ready' && item.removal_state === 'active');
    return <main className="media-library">
        <div className="cms-row"><h1 className="cms-title">Media</h1>
            <Action ref={refreshButton} disabled={busy || (!uploads && !error)} onClick={() => void run(refresh)}>Refresh Media</Action></div>
        <p className="cms-note">Deleting a post keeps its images and videos here.</p>
        {error && <Notice error>{error}</Notice>}
        {notice && <Notice>{notice}</Notice>}
        {uploads && uploads.length > 0 && <>
            <div className="media-filters">
                <Field label="Find media"><input type="search" value={query} placeholder="Entry title, file ID or type"
                    onChange={event => { setQuery(event.target.value); setLimit(0); setPreview(null); }} /></Field>
                {ready.length > 0 && <Action aria-expanded={limit > 0} onClick={() => setLimit(limit ? 0 : 8)}>
                    {limit ? 'Hide previews' : 'Show previews'}
                </Action>}
            </div>
            {limit > 0 && ready.length > 0 && <>
                <ImageGallery label="Private image previews">
                    {ready.slice(0, limit).map(item => <Thumbnail key={item.id} id={item.id} request={request} />)}
                </ImageGallery>
                {ready.length > limit && <Action onClick={() => setLimit(limit + 8)}>Show more previews</Action>}
            </>}
            {!matches.length && <p role="status">No files match your search.</p>}
        </>}
        {!uploads && !error ? <p role="status">Loading media…</p> : uploads?.length === 0
            ? <p role="status">No files uploaded yet. Artwork and embeds aren’t listed.</p>
            : <ul className="media-inventory">{matches.map((upload) => <li className="cms-entry" id={`${kind(upload)}-${upload.id}`} tabIndex={-1} key={upload.id}>
                <h2>{kind(upload) === 'video' ? 'Video' : 'Image'} …{upload.id.slice(-8)}</h2>
                <p>{upload.content_type} · {upload.size_bytes.toLocaleString()} bytes · {upload.removal_state === 'active' ? upload.state : upload.removal_state}</p>
                <p>{kind(upload) === 'video' ? 'Video removal is unavailable.' : upload.blockedReason ?? 'Verified unused · never published · no derivatives'}</p>
                {upload.uses.length > 0 && <ul aria-label="Saved uses">{upload.uses.map((use) => <li key={`${use.source}-${use.id}`}>{use.source}: {use.title || use.id}</li>)}</ul>}
                <details><summary>Storage details</summary><dl>
                    <dt>Upload ID</dt><dd>{upload.id}</dd>
                    <dt>Created</dt><dd>{upload.created_at}</dd>
                    <dt>Original</dt><dd>{upload.object_key}</dd>
                    <dt>Incoming upload</dt><dd>{upload.upload_key}</dd>
                    <dt>SHA-256</dt><dd>{upload.sha256 ?? 'Not verified'}</dd>
                    <dt>Revision</dt><dd>{upload.revision}</dd>
                </dl></details>
                <div className="cms-actions">
                    {upload.state === 'ready' && upload.removal_state === 'active' && <Action aria-label={`Inspect ${kind(upload)} ${upload.id}`} disabled={busy} onClick={() => void run(async () => {
                        setPreview({ id: upload.id, url: await mediaUrl(request, upload.id) });
                    })}>Inspect {kind(upload)}</Action>}
                    {kind(upload) === 'image' && upload.blockedReason === null && <Action tone="danger" aria-label={`Remove permanently ${upload.id}`} disabled={busy || uncertain !== null}
                        onClick={event => setReview({ upload, trigger: event.currentTarget })}>Remove permanently</Action>}
                </div>
                {preview?.id === upload.id && (kind(upload) === 'video'
                    ? <video className="media-preview" controls playsInline preload="metadata" src={preview.url} aria-label={`Private inspection of video ${upload.id}`} />
                    : <img className="media-preview" referrerPolicy="no-referrer" src={preview.url} alt={`Private inspection of image ${upload.id}`} />)}
            </li>)}</ul>}
        {review && <Review title={`Permanently remove image “${review.upload.id}”?`} confirm="Remove permanently" destructive busy={busy}
            onCancel={() => { setReview(null); requestAnimationFrame(() => review.trigger.focus()); }}
            onConfirm={() => { setReview(null); void run(() => remove(review.upload), 'Removing image…'); }}>
            <p>This deletes the original and incoming upload. This cannot be undone.</p>
        </Review>}
    </main>;
}
