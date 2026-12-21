import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Action, Checkbox, Field, GalleryFilters, ImageGallery, Notice, Review, galleryItem } from '../../lib/shared-cms/react';
import type { Candidate, GalleryEditorData } from '../../lib/gallery';
import { imageTypes, mediaPath, videoTypes } from '../../lib/documents';

type Request = (path: string, body?: unknown) => Promise<unknown>;
interface Props {
    request: Request; uploadFile: (file: File) => Promise<string>;
    run: (action: () => Promise<void>, label?: string) => Promise<void>;
    busy: boolean; dirty: boolean; onDirty: (dirty: boolean) => void; children: ReactNode;
}
const label = (item: Candidate) => item.description || `${item.kind} …${item.id.slice(-8)}`;

function usePreview(item: Candidate, request: Request) {
    const [url, setUrl] = useState(item.preview);
    useEffect(() => {
        if (item.preview) return;
        let active = true;
        void request(`media/${item.id}`).then(result => {
            if (active) setUrl(result && typeof result === 'object' && 'url' in result && typeof result.url === 'string' ? result.url : '');
        }).catch(() => { if (active) setUrl(''); });
        return () => { active = false; };
    }, [item.id, item.preview, request]);
    return url;
}

function Tile({ item, selected, request, edit, busy }: {
    item: Candidate; selected: boolean; request: Request; edit: () => void; busy: boolean;
}) {
    const url = usePreview(item, request);
    const [failed, setFailed] = useState(false);
    const placement = !selected ? 'Not in gallery' : item.frontpage ? 'Frontpage' : 'Gallery only';
    return <div {...galleryItem(item.width, item.height)}>
        <button className="cms-thumbnail" aria-label={`Edit ${label(item)} · ${placement}`} aria-haspopup="dialog"
            disabled={busy} onClick={edit}>
            {!url || failed ? <span className="cms-gallery-error">{url === undefined ? 'Loading…' : 'Preview unavailable'}</span>
                : item.kind === 'video' && !item.preview
                    ? <video src={url} playsInline muted preload="metadata" onError={() => setFailed(true)} />
                    : <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
            {selected && <span className="cms-gallery-mark" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="m2 8 4 4 8-8" /></svg>
            </span>}
        </button>
        <span className="cms-gallery-caption">{placement}{item.kind === 'video' ? ' · Video' : item.kind === 'gif' ? ' · GIF' : ''}</span>
    </div>;
}

function videoFrame(video: HTMLVideoElement | null) {
    if (!video || video.readyState < 2) throw new Error('Wait for the video preview to load, then try again.');
    if (video.duration > 30) throw new Error('Choose a gallery video of 30 seconds or less.');
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
}

// Avoid transferring a long clip just to reject it. The server also checks
// duration from the sealed bytes, including when reusing an existing upload.
async function checkClip(file: File) {
    const video = document.createElement('video');
    video.preload = 'metadata';
    const url = URL.createObjectURL(file);
    try {
        await new Promise<void>((resolve, reject) => {
            video.onloadedmetadata = () => resolve();
            video.onerror = () => reject(new Error('Choose an MP4 or WebM that plays in this browser.'));
            video.src = url;
        });
        if (Number.isFinite(video.duration) && video.duration > 30) throw new Error('Choose a gallery video of 30 seconds or less.');
    } finally {
        video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url);
    }
}

function Details({ item, included, request, close, apply }: {
    item: Candidate; included: boolean; request: Request; close: () => void;
    apply: (item: Candidate, selected: boolean) => void;
}) {
    const [selected, setSelected] = useState(included);
    const [frontpage, setFrontpage] = useState(item.frontpage);
    const [description, setDescription] = useState(item.description);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const video = useRef<HTMLVideoElement>(null);
    const url = usePreview(item, request);
    async function confirm() {
        setError(''); setBusy(true);
        try {
            if (selected && !item.prepared) {
                const frame = item.kind === 'video' ? videoFrame(video.current) : undefined;
                await request('gallery/prepare', { id: item.id, frame });
            }
            apply({ ...item, prepared: item.prepared || selected, frontpage: selected && frontpage, description: description.trim() }, selected);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Could not prepare this file. Try again.');
            setBusy(false);
        }
    }
    return <Review title="Gallery item" confirm="Apply changes" busy={busy} loadingLabel="Preparing…" onCancel={close} onConfirm={() => void confirm()}>
        {!url ? <p>{url === undefined ? 'Loading…' : 'Preview unavailable'}</p>
            : item.kind === 'video' ? <video ref={video} className="gallery-preview" crossOrigin="anonymous" controls muted playsInline
                src={item.source ?? url} onError={() => setError('Video preview unavailable. Try reopening the item.')} />
            : <img className="gallery-preview" src={item.source ?? url} alt={description} referrerPolicy="no-referrer" />}
        <div className="cms-actions gallery-placement">
            <Checkbox label="In gallery" checked={selected} disabled={busy} onChange={event => setSelected(event.target.checked)} />
            <Checkbox label="Frontpage" checked={selected && frontpage} disabled={!selected || busy} onChange={event => setFrontpage(event.target.checked)} />
        </div>
        {selected ? <Field label="Image or video description" hint="Describe what’s shown for people using a screen reader. Required to publish.">
            <textarea rows={2} maxLength={300} disabled={busy} value={description} onChange={event => setDescription(event.target.value)} />
        </Field> : <p className="cms-note">Removing an item from the gallery keeps the file.</p>}
        {error && <Notice error>{error}</Notice>}
    </Review>;
}

export default function GalleryEditor({ request, uploadFile, run, busy, dirty, onDirty, children }: Props) {
    const [data, setData] = useState<GalleryEditorData>();
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('all');
    const [limit, setLimit] = useState(24);
    const [editing, setEditing] = useState<{ item: Candidate; included: boolean }>();
    const file = useRef<HTMLInputElement>(null);
    useEffect(() => {
        let active = true;
        void request('gallery').then(result => {
            if (active) setData(result as GalleryEditorData);
        }).catch((failure: Error) => { if (active) setError(failure.message); });
        return () => { active = false; };
    }, [request]);
    if (!data) return error ? <Notice error>{error}</Notice> : <p role="status">Loading gallery…</p>;
    const selected = new Set(data.selected);
    const included = data.candidates.filter(item => selected.has(item.id));
    const frontpage = included.filter(item => item.frontpage).length;
    const search = query.trim().toLowerCase();
    const matches = data.candidates.filter(item => {
        if (filter === 'frontpage' && !(selected.has(item.id) && item.frontpage)) return false;
        if (filter === 'gallery' && !selected.has(item.id)) return false;
        if (filter === 'unused' && selected.has(item.id)) return false;
        if (filter === 'missing' && (!selected.has(item.id) || item.description)) return false;
        return `${item.description} ${item.kind} ${item.id}`.toLowerCase().includes(search);
    });
    const missing = included.some(item => !item.description);
    const tooMany = included.length > 100;
    const save = (publish: boolean) => run(async () => {
        setNotice('');
        const items = included.map(({ id, description, frontpage }) => ({ id, description, frontpage }));
        const result = await request('gallery', { revision: data.revision, items, publish });
        if (!result || typeof result !== 'object' || !('revision' in result) || result.revision !== data.revision + 1) {
            throw new Error('Save not confirmed. Reload to check the gallery.');
        }
        setData({ ...data, revision: result.revision, unpublished: !publish });
        onDirty(false);
        if ('refreshPending' in result && result.refreshPending) {
            setNotice('Gallery published in the CMS. The public gallery or homepage may still show the previous version.');
            return;
        }
        setNotice(publish ? 'Gallery published.' : 'Gallery draft saved. The live site has not changed.');
    });
    const upload = (file: File) => run(async () => {
        setNotice('');
        if (file.type.startsWith('video/')) await checkClip(file);
        const path = await uploadFile(file);
        const id = mediaPath.exec(path)?.[1];
        if (!id) throw new Error('Upload not confirmed. Check Media.');
        const item: Candidate = { id, prepared: false, frontpage: false, description: '',
            kind: file.type.startsWith('video/') ? 'video' : file.type === 'image/gif' ? 'gif' : 'image' };
        setData({ ...data, candidates: [item, ...data.candidates] });
        setFilter('all'); setQuery(''); setNotice('Uploaded to Media. Apply your changes to add it to the gallery.');
        setEditing({ item, included: true });
    });
    return <main className="gallery-editor">
        <div className="cms-row">
            <h1 className="cms-title">Gallery</h1>
            <div className="cms-actions gallery-controls-admin">
                <input ref={file} type="file" hidden aria-label="Upload gallery media" accept={[...imageTypes, ...videoTypes].join(',')}
                    onChange={event => { const chosen = event.target.files?.[0]; event.target.value = ''; if (chosen) void upload(chosen); }} />
                <Action disabled={busy} onClick={() => file.current?.click()}>Upload media</Action>
                <Action disabled={busy || tooMany || !dirty} onClick={() => void save(false)}>Save draft</Action>
                <Action tone="primary" disabled={busy || tooMany || missing || (!dirty && !data.unpublished)} onClick={() => void save(true)}>Publish gallery</Action>
            </div>
        </div>
        <p>Open an item to include it in the gallery. Turn on Frontpage to float it behind the posts too.</p>
        <p className="cms-note">Photos and GIFs up to 20 MiB. MP4 or WebM up to 30 seconds and 100 MiB. Videos loop muted.</p>
        {children}
        {notice && <Notice>{notice}</Notice>}
        {tooMany && <Notice error>Choose at most 100 gallery items before saving.</Notice>}
        {missing && <Notice>Describe each selected item before publishing. Filter by “Needs description” to find them.</Notice>}
        <GalleryFilters>
            <input id="gallery-search" type="search" placeholder="Description, type or file ID" value={query}
                onChange={event => { setQuery(event.target.value); setLimit(24); }} />
            <select id="gallery-filter" value={filter} onChange={event => { setFilter(event.target.value); setLimit(24); }}>
                <option value="all">All media</option><option value="gallery">In gallery</option>
                <option value="frontpage">Frontpage</option><option value="unused">Not in gallery</option>
                <option value="missing">Needs description</option>
            </select>
        </GalleryFilters>
        <div className="cms-gallery-summary" role="status">
            <span>{included.length} in gallery · {frontpage} on frontpage</span>
            <span>{dirty ? 'Unsaved changes' : data.unpublished ? 'Draft saved · not published' : 'Published'}</span>
        </div>
        {!matches.length ? <p>No media matches this filter.</p> : <ImageGallery label="Gallery selection">
            {matches.slice(0, limit).map(item => <Tile key={item.id} request={request} item={item} selected={selected.has(item.id)}
                busy={busy} edit={() => setEditing({ item, included: selected.has(item.id) })} />)}
        </ImageGallery>}
        {matches.length > limit && <Action onClick={() => setLimit(limit + 24)}>Show more media</Action>}
        {editing && <Details item={editing.item} included={editing.included} request={request} close={() => setEditing(undefined)}
            apply={(next, include) => {
                if (include) selected.add(next.id); else selected.delete(next.id);
                setData({ ...data, candidates: data.candidates.map(item => item.id === next.id ? next : item), selected: [...selected] });
                setEditing(undefined); setNotice(''); onDirty(true);
            }} />}
    </main>;
}
