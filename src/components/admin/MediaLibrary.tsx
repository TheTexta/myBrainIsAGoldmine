import { useEffect, useRef, useState } from 'react';

interface Upload {
    id: string; revision: number; content_type: string; size_bytes: number; created_at: string;
    upload_key: string; object_key: string; sha256: string | null; state: string; removal_state: string;
    blockedReason: string | null; uses: { id: string; title: string; source: string }[];
}
type Request = (path: string, body?: unknown, method?: 'DELETE') => Promise<unknown>;
export default function MediaLibrary({ request, busy, run }: {
    request: Request; busy: boolean; run: (action: () => Promise<void>, label?: string) => Promise<void>;
}) {
    const [uploads, setUploads] = useState<Upload[] | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [uncertain, setUncertain] = useState<string | null>(null);
    const [preview, setPreview] = useState<{ id: string; url: string } | null>(null);
    const refreshButton = useRef<HTMLButtonElement>(null);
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
        setError(''); setNotice(''); setUploads(null); setPreview(null);
        try { setUploads(inspect(await request('media'))); setUncertain(null); }
        catch (failure) { setError(failure instanceof Error ? failure.message : 'Media could not be inspected. Try refreshing.'); }
    }
    useEffect(() => {
        let active = true;
        void request('media').then((value) => { if (active) setUploads(inspect(value)); })
            .catch((failure: Error) => { if (active) setError(failure.message); });
        return () => { active = false; };
        // A token refresh must not restart an in-flight removal.
    }, []);
    async function remove(upload: Upload) {
        setError(''); setNotice(''); setPreview(null);
        try {
            const result = await request(`media/${upload.id}`, { revision: upload.revision, confirmationId: upload.id }, 'DELETE');
            if (!result || typeof result !== 'object' || !('id' in result) || result.id !== upload.id
                || !('deleted' in result) || result.deleted !== true) throw new Error('Removal acknowledgement was incomplete.');
            setUploads((current) => current?.map((item) => item.id === upload.id
                ? { ...item, removal_state: 'deleted', blockedReason: 'Permanently removed; audit retained' } : item) ?? null);
            setNotice(`Image ${upload.id} permanently removed. Its content-free audit remains.`);
            window.requestAnimationFrame(() => refreshButton.current?.focus());
        } catch (failure) {
            setUncertain(upload.id);
            setError(`${failure instanceof Error ? failure.message : 'Removal could not be confirmed.'} Do not retry. Refresh Media to reconcile its status.`);
        }
    }
    return <main className="media-library">
        <div className="media-heading"><h2 className="admin-heading">Media</h2>
            <button ref={refreshButton} className="admin-button" disabled={busy} onClick={() => void run(refresh)}>Refresh Media</button></div>
        <p className="admin-copy">Editor-managed image uploads only. Bundled artwork and external embeds are excluded. Removal never happens when deleting a post.</p>
        <p className="admin-copy">Only verified unused, never-published files can be removed. Saved uses, active or uncertain jobs, old ownership records and untracked native derivatives keep files protected.</p>
        {error && <p className="admin-message error" role="alert">{error}</p>}
        {notice && <p className="admin-message" role="status">{notice}</p>}
        {!uploads && !error ? <p role="status">Inspecting editor-managed uploads…</p> : uploads?.length === 0
            ? <p role="status">No editor-managed uploads. Bundled artwork and external embeds are not part of this library.</p>
            : <ul className="media-inventory">{uploads?.map((upload) => <li key={upload.id}>
                <h3>Image {upload.id}</h3>
                <p>{upload.content_type} · {upload.size_bytes.toLocaleString()} bytes · {upload.state} · {upload.removal_state}</p>
                <p>{upload.blockedReason ?? 'Verified unused · never published · no derivatives'}</p>
                {upload.uses.length > 0 && <ul aria-label="Saved uses">{upload.uses.map((use) => <li key={`${use.source}-${use.id}`}>{use.source}: {use.title || use.id}</li>)}</ul>}
                <details><summary>Storage details</summary><dl>
                    <dt>Upload ID</dt><dd>{upload.id}</dd>
                    <dt>Created</dt><dd>{upload.created_at}</dd>
                    <dt>Original</dt><dd>{upload.object_key}</dd>
                    <dt>Incoming upload</dt><dd>{upload.upload_key}</dd>
                    <dt>SHA-256</dt><dd>{upload.sha256 ?? 'Not verified'}</dd>
                    <dt>Revision</dt><dd>{upload.revision}</dd>
                </dl></details>
                <div className="media-actions">
                    {upload.state === 'ready' && upload.removal_state === 'active' && <button className="admin-button" disabled={busy} onClick={() => void run(async () => {
                        const result = await request(`media/${upload.id}`);
                        if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string') throw new Error('The private image could not be inspected.');
                        setPreview({ id: upload.id, url: result.url });
                    })}>Inspect image {upload.id}</button>}
                    {upload.blockedReason === null && <button className="admin-button" disabled={busy || uncertain === upload.id} onClick={() => {
                        if (window.confirm(`Permanently remove image “${upload.id}”? This deletes its verified unused original and incoming upload. No derivatives exist for this never-published image. This cannot be undone. A content-free audit remains.`)) void run(() => remove(upload), 'Removing image…');
                    }}>Remove permanently {upload.id}</button>}
                </div>
                {preview?.id === upload.id && <img className="media-preview" src={preview.url} alt={`Private inspection of image ${upload.id}`} />}
            </li>)}</ul>}
    </main>;
}
