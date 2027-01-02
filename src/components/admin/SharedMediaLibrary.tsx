import { useEffect, useRef, useState } from 'react';
import { type Asset, type createMediaClient } from '../../lib/dextery-media/dextery-media';
import { Action, Field, Notice } from '../../lib/shared-cms/react';

export type SharedMediaClient = ReturnType<typeof createMediaClient>;
export type SharedUpload = (file: File, resumeId?: string) => Promise<string>;
const pageSize = 24;
const usable = (asset: Asset) => asset.status === 'ready' || asset.status === 'published';
const canInsert = (asset: Asset) => usable(asset) && ['video', 'image', 'gif'].includes(asset.kind);

export function SharedPreviewVideo({ url, poster, label }: { url: string; poster?: string; label: string }) {
    const ref = useRef<HTMLVideoElement>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const video = ref.current;
        if (!video) return;
        const source = video.dataset.source!;
        let active = true;
        let stop: (() => void) | undefined;
        const native = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
        const fallback = () => {
            if (!active) return;
            if (native) video.src = source;
            else setFailed(true);
        };
        if (!window.MediaSource && native) fallback();
        else void import('hls.js').then(({ default: Hls }) => {
            if (!active) return;
            if (!Hls.isSupported()) { fallback(); return; }
            const stream = new Hls();
            stop = () => stream.destroy();
            stream.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) { stream.destroy(); setFailed(true); } });
            stream.attachMedia(video);
            stream.loadSource(source);
        }).catch(fallback);
        return () => { active = false; stop?.(); };
    }, [url]);
    return <>
        <video ref={ref} className="media-preview" controls playsInline preload="metadata" data-source={url} poster={poster}
            aria-label={label} onError={() => setFailed(true)} />
        {failed && <Notice error>Playback is unavailable. Open the private preview again to try a fresh link.</Notice>}
    </>;
}

export default function SharedMediaLibrary({ client, disabled, onInsert, upload }: {
    client: SharedMediaClient; disabled: boolean;
    onInsert?: (asset: Asset) => void; upload: SharedUpload;
}) {
    const [value, setValue] = useState('');
    const [query, setQuery] = useState('');
    const [offset, setOffset] = useState(0);
    const [refresh, setRefresh] = useState(0);
    const [result, setResult] = useState<{ items: Asset[]; total: number } | null>(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const [preview, setPreview] = useState<{ id: string; url: string; poster?: string } | null>(null);
    const [resume, setResume] = useState<string | null>(null);
    const request = useRef(0);
    const visibleItems = result?.items ?? [];
    const processing = visibleItems.some(item => item.status === 'processing');

    useEffect(() => {
        let current = true;
        void client.list({ q: query || undefined, offset, limit: pageSize })
            .then((page) => {
                if (!current) return;
                if (page.items.some(item => item.project !== 'mybrain')) throw new Error('The media library is not configured for this site.');
                setResult(page); setError('');
            })
            .catch((failure: Error) => { if (current) setError(failure.message); });
        return () => { current = false; };
    }, [client, offset, query, refresh]);
    useEffect(() => {
        if (!processing) return;
        const timer = window.setInterval(() => setRefresh(count => count + 1), 4500);
        return () => window.clearInterval(timer);
    }, [processing]);

    async function act(action: () => Promise<void>) {
        setPending(true); setError('');
        try { await action(); }
        catch (failure) { setError(failure instanceof Error ? failure.message : 'The media action failed. Try again.'); }
        finally { setPending(false); }
    }
    const locked = disabled || pending;
    return <div>
        <form className="media-filters" onSubmit={event => {
            event.preventDefault();
            request.current++;
            setQuery(value.trim()); setOffset(0); setPreview(null); setResult(null); setRefresh(count => count + 1);
        }}>
            <Field label="Find shared media"><input type="search" value={value} onChange={event => setValue(event.target.value)} disabled={locked} /></Field>
            <Action type="submit" disabled={locked}>Search</Action>
            <Action disabled={locked} onClick={() => setRefresh(count => count + 1)}>Refresh shared media</Action>
        </form>
        {error && <Notice error>{error}</Notice>}
        {!result && !error && <p role="status">Loading shared media…</p>}
        {result?.items.length === 0 && <p role="status">No shared media found.</p>}
        <ul className="media-inventory">{visibleItems.map(asset => <li className="cms-entry" key={asset.id}>
            <strong className="shared-media-filename">{asset.filename}</strong>
            <p>{asset.kind} · {asset.status}{asset.status === 'processing' && asset.progress?.percent !== undefined ? ` · ${Math.round(asset.progress.percent)}%` : ''}</p>
            {asset.error && <p>{asset.error}</p>}
            <div className="cms-actions">
                {(usable(asset) || asset.previewReady) && <Action aria-label={`Private preview: ${asset.filename}`} disabled={locked} onClick={() => {
                    const seq = ++request.current;
                    void act(async () => {
                        const next = await client.preview(asset.id);
                        if (seq === request.current) setPreview({ id: asset.id, url: next.playbackUrl, poster: next.posterUrl });
                    });
                }}>Private preview</Action>}
                {onInsert && canInsert(asset) && <Action aria-label={`Insert: ${asset.filename}`} disabled={locked} onClick={() => onInsert(asset)}>Insert</Action>}
                {asset.status === 'uploading' && <Action aria-label={`${resume === asset.id ? 'Cancel resume' : 'Resume upload'}: ${asset.filename}`}
                    disabled={locked} onClick={() => setResume(resume === asset.id ? null : asset.id)}>
                    {resume === asset.id ? 'Cancel resume' : 'Resume upload'}
                </Action>}
                {asset.status === 'failed' && <Action aria-label={`Retry processing: ${asset.filename}`} disabled={locked} onClick={() => void act(async () => {
                    await client.retry(asset.id); setRefresh(count => count + 1);
                })}>Retry processing</Action>}
            </div>
            {resume === asset.id && <Field label={`Reselect the original for ${asset.filename}`}>
                <input type="file" disabled={locked} onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (!file) return;
                    void act(async () => {
                        const path = await upload(file, asset.id);
                        setResume(null); setRefresh(count => count + 1);
                        if (onInsert && path) onInsert({ ...asset, status: 'processing' });
                    });
                }} />
            </Field>}
            {preview?.id === asset.id && (asset.kind === 'video'
                ? <SharedPreviewVideo key={preview.url} url={preview.url} poster={preview.poster} label={`Private preview of ${asset.filename}`} />
                : asset.kind === 'image' || asset.kind === 'gif'
                    ? <img className="media-preview" referrerPolicy="no-referrer" src={preview.url} alt={`Private preview of ${asset.filename}`} />
                    : <a className="cms-link" href={preview.url} target="_blank" rel="noreferrer">Open {asset.filename}</a>)}
        </li>)}</ul>
        {result && (offset > 0 || offset + pageSize < result.total) && <div className="cms-actions">
            <Action disabled={locked || offset === 0} onClick={() => { setPreview(null); setOffset(offset - pageSize); }}>Previous files</Action>
            <Action disabled={locked || offset + pageSize >= result.total} onClick={() => { setPreview(null); setOffset(offset + pageSize); }}>Next files</Action>
        </div>}
    </div>;
}
