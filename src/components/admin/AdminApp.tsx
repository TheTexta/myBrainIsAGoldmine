import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createClient, type Session } from '@supabase/supabase-js';
import { mediaPath, sharedMediaPath, uploadLimit } from '../../lib/documents';
import { createSelectedDraft, type Post } from '../../lib/selected-draft';
import { createMediaClient } from '../../lib/dextery-media/dextery-media';
import { sharedUploadHint, sharedUploadLimit } from '../../lib/shared-upload';
import { Action, Field, Notice, Review, Transfer, Workspace } from '../../lib/shared-cms/react';
import type { Stage } from '../../lib/shared-cms/core';
import publicStyles from '../../styles/public.css?url';
import postHls from '../../lib/post-hls.js?url';
import hlsLibrary from 'hls.js/dist/hls.light.min.js?url';
import MediaLibrary from './MediaLibrary';
import GalleryEditor from './GalleryEditor';

const DocumentEditor = lazy(() => import('./DocumentEditor'));
const SharedMediaLibrary = lazy(() => import('./SharedMediaLibrary'));
const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
type PendingAction = 'save' | 'publish' | 'preview';

export default function AdminApp({ url, anonKey, sharedMedia }: { url: string; anonKey: string; sharedMedia: boolean }) {
    const [client] = useState(() => createClient(url, anonKey));
    const [mediaClient] = useState(() => sharedMedia ? createMediaClient('/api/admin/dextery-media', async (path, init) => {
        const { data } = await client.auth.getSession();
        if (!data.session) throw new Error('Sign in again to access shared media.');
        const headers = new Headers(init?.headers);
        headers.set('Authorization', `Bearer ${data.session.access_token}`);
        return fetch(path, { ...init, headers });
    }) : null);
    const [session, setSession] = useState<Session | null>(null);
    const [restoring, setRestoring] = useState(true);
    const [authorized, setAuthorized] = useState(false);
    const [busy, setBusy] = useState(false);
    const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
    const [transfers, setTransfers] = useState<{ id: string; name: string; stage: Stage; percent?: number; pause?: () => void }[]>([]);
    const uploads = transfers.length;
    const [review, setReview] = useState<{ action: 'unpublish' | 'delete'; trigger: HTMLButtonElement } | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [importOriginal, setImportOriginal] = useState(false);
    const [preview, setPreview] = useState<string | null>(null);
    const [view, setView] = useState<'write' | 'preview'>('write');
    const [working, setWorking] = useState('');
    const [inventoryOpen, setInventoryOpen] = useState(true);
    const [section, setSection] = useState<'entries' | 'media' | 'gallery'>('entries');
    const [galleryDirty, setGalleryDirty] = useState(false);
    const acting = useRef(false);
    const focusSelected = useRef(false);
    const focusAfterDelete = useRef(false);

    const api = useCallback(async (path: string, body?: unknown, method?: 'DELETE') => {
        const { data } = await client.auth.getSession();
        if (!data.session) throw new Error('Your session expired. Sign in again; keep this page open to retain your text.');
        const response = await fetch(`/api/admin/${path}`, {
            method: method ?? (body === undefined ? 'GET' : 'POST'),
            headers: { Authorization: `Bearer ${data.session.access_token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'The action failed. Keep the draft open and try again.');
        return result;
    }, [client]);

    const [draft] = useState(() => createSelectedDraft(api));
    const [{ posts, post, dirty, deletionUncertain }, setDraft] = useState(draft.snapshot);
    const syncDraft = useCallback(() => { setDraft(draft.snapshot); }, [draft]);

    useEffect(() => {
        let active = true;
        void client.auth.getSession().then(({ data }) => { if (active) { setSession(data.session); setRestoring(false); } });
        const { data } = client.auth.onAuthStateChange((_event, next) => {
            if (!active) return;
            if (!next) { draft.retainDocument(); syncDraft(); setReview(null); }
            setSession(next);
        });
        return () => { active = false; data.subscription.unsubscribe(); };
    }, [client, draft, syncDraft]);

    const editorId = session?.user.id;
    useEffect(() => {
        if (editorId === undefined) { setAuthorized(false); return; }
        let active = true;
        void api('posts').then((result) => { if (active) { draft.setInventory(result); syncDraft(); setAuthorized(true); setError(''); } })
            .catch((failure: Error) => { if (active) setError(failure.message); });
        return () => { active = false; };
        // Token refresh does not reload or replace an open draft.
    }, [api, draft, editorId, syncDraft]);

    useEffect(() => {
        if (!dirty && !galleryDirty && !uploads) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty, galleryDirty, uploads]);

    const selectedId = post?.id;
    useEffect(() => {
        if (!focusAfterDelete.current || busy || uploads > 0 || selectedId !== undefined) return;
        focusAfterDelete.current = false;
        window.document.getElementById('new-entry')?.focus();
    }, [busy, uploads, selectedId]);

    useEffect(() => {
        if (selectedId === undefined || !focusSelected.current) return;
        focusSelected.current = false;
        if (window.matchMedia('(max-width: 760px)').matches) window.document.getElementById('entry-title')?.focus();
    }, [selectedId, inventoryOpen]);

    async function run(action: () => Promise<void>, label = '', pending: PendingAction | null = null) {
        if (acting.current) return;
        acting.current = true;
        setBusy(true); setPendingAction(pending); setWorking(label); setError(''); setNotice('');
        try { await action(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'The action failed. Please try again.'); }
        finally { acting.current = false; setBusy(false); setPendingAction(null); setWorking(''); }
    }

    function canLeave() {
        if (galleryDirty) return window.confirm('Leave the gallery without saving your latest changes?');
        return !dirty || window.confirm('Leave this entry without saving your latest changes?');
    }
    function navigate(next: typeof section) {
        if (section === next || !canLeave()) return;
        draft.select(null); syncDraft(); setGalleryDirty(false); setPreview(null);
        setNotice(''); setError(''); setSection(next);
    }
    function select(next: Post) {
        focusSelected.current = true;
        draft.select(next); syncDraft(); setImportOriginal(false); setPreview(null); setView('write'); setInventoryOpen(false); setNotice('');
    }
    function changed(next: unknown) { draft.change({ document: next }); syncDraft(); setPreview(null); }

    async function save() {
        await draft.save();
        syncDraft();
        setNotice('Draft saved. The live site has not changed.');
    }

    async function publish() {
        try {
            const message = await draft.publish();
            setPreview(null); setView('write');
            if (message) setNotice(message);
        } finally { syncDraft(); }
    }

    async function deletePost() {
        try {
            await draft.deletePost();
            setPreview(null); setView('write'); setImportOriginal(false); setInventoryOpen(true);
            setNotice('Entry permanently deleted.');
            focusAfterDelete.current = true;
        } finally { syncDraft(); }
    }

    async function showPreview() {
        if (!post) return;
        const version = draft.version;
        const result = await api('preview', { document: structuredClone(draft.document), title: post.title });
        if (version !== draft.version) { setNotice('The draft changed while the preview loaded. Preview again for the latest version.'); return; }
        setPreview(previewPage(result.html, post.title, result.paperUrl, result.sharedVideo)); setView('preview');
    }

    async function uploadFile(file: File): Promise<string> {
        if (!file.size || file.size > uploadLimit(file.type)) {
            const message = 'Choose a JPEG, PNG, GIF or WebP up to 20 MiB, or MP4 or WebM up to 100 MiB.';
            setError(message);
            throw new Error(message);
        }
        const id = crypto.randomUUID();
        const stage = (stage: Stage) => setTransfers(items => items.map(item => item.id === id ? { ...item, stage } : item));
        setTransfers(items => [...items, { id, name: file.name, stage: 'preparing' }]); setError('');
        try {
            const reservation = await api('media', { size: file.size, type: file.type });
            stage('uploading');
            const uploaded = await fetch(reservation.url, { method: 'PUT', body: file, headers: { 'Content-Type': file.type }, credentials: 'omit' });
            if (!uploaded.ok) throw new Error('The upload failed. Check your connection and try again.');
            stage('confirming');
            const completed = await api(`media/${reservation.id}`, {});
            return completed.url;
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'The upload failed. Try again.'); throw failure; }
        finally { setTransfers(items => items.filter(item => item.id !== id)); }
    }

    async function uploadShared(file: File, resumeId?: string): Promise<string> {
        if (!mediaClient || !file.size || file.size > sharedUploadLimit(file.type)) {
            setError(sharedUploadHint);
            throw new Error(sharedUploadHint);
        }
        const id = crypto.randomUUID();
        const abort = new AbortController();
        const name = file.name;
        setError('');
        setTransfers(items => [...items, { id, name, stage: 'preparing', pause: () => abort.abort() }]);
        try {
            const asset = await mediaClient.upload(file, { resumeId, signal: abort.signal, onProgress: percent => {
                const stage = percent >= 100 ? 'confirming' : 'uploading';
                setTransfers(items => items.map(item => item.id === id ? { ...item, stage, percent } : item));
            } });
            if (asset.project !== 'mybrain') throw new Error('The media service did not confirm this site’s upload.');
            setNotice(asset.status === 'processing' ? 'Uploaded. Check the shared media library for processing progress before publishing.' : 'Upload complete.');
            return `/dextery-media/${asset.id}`;
        } catch (failure) {
            if (abort.signal.aborted) {
                const message = 'Transfer paused. Open the shared media library to resume with the same file.';
                setError(message);
                throw new Error(message);
            }
            setError(failure instanceof Error ? failure.message : 'The shared transfer failed.');
            throw failure;
        } finally {
            setTransfers(items => items.filter(item => item.id !== id));
        }
    }

    function previewPage(html: string, title: string, paperUrl: string, sharedVideo?: boolean) {
        const paperStyle = escape(`--post-paper:url("${paperUrl}")`);
        const scripts = sharedVideo ? `<script defer src="${escape(postHls)}" data-library="${escape(hlsLibrary)}"></script>` : '';
        return `<!doctype html><html><head><base href="${escape(window.location.origin)}/"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><link rel="stylesheet" href="${escape(publicStyles)}"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Tinos:ital,wght@0,400;0,700;1,400;1,700&display=swap"><title>${escape(title)}</title>${scripts}</head><body><div class="content preview-content tinos-regular" style="${paperStyle}"><h1 class="title tinos-regular">${escape(title)}</h1>${html}</div></body></html>`;
    }

    const transferList = transfers.map(({ id, name, stage, percent, pause }) => <div key={id}>
        <Transfer name={name} stage={stage} />
        {percent !== undefined && <progress aria-label={`Uploaded: ${name}`} value={percent} max={100} />}
        {pause && stage !== 'confirming' && <Action onClick={pause}>Pause transfer</Action>}
    </div>);
    const live = post?.state === 'published' || post?.state === 'legacy';
    const canWrite = Boolean(post?.title.trim() && draft.document);
    const status = working || (uploads ? `Uploading ${uploads} file${uploads === 1 ? '' : 's'}…` : dirty ? 'Unsaved changes'
        : post?.state === 'published' ? post.hasUnpublishedChanges ? 'Draft saved · changes not published' : 'Live · all changes published'
        : post?.state === 'legacy' ? post.revision ? 'Original live · draft saved' : 'Original live'
        : post?.state === 'hidden' ? 'Unpublished · draft retained' : post?.revision ? 'Draft saved · not on site' : 'Not saved yet');

    return <Workspace title="My brain is a goldmine" className="publishing"
        account={session && <button type="button" disabled={busy || uploads > 0} onClick={() => {
                if (canLeave()) void run(async () => {
                    const { error } = await client.auth.signOut();
                    if (error) throw new Error('Sign-out failed. Please try again.');
                    draft.select(null); draft.setInventory([]); syncDraft(); setPreview(null);
                    setGalleryDirty(false); setSection('entries'); setInventoryOpen(true);
                });
            }}>Sign out</button>}
        navigation={session && authorized && <>
            <button type="button" aria-pressed={section === 'entries'} disabled={busy || uploads > 0} onClick={() => navigate('entries')}>Entries</button>
            <button type="button" aria-pressed={section === 'media'} disabled={busy || uploads > 0} onClick={() => navigate('media')}>Media</button>
            <button type="button" aria-pressed={section === 'gallery'} disabled={busy || uploads > 0} onClick={() => navigate('gallery')}>Gallery</button>
        </>}>
      <div className="cms-body" data-deletion-uncertain={deletionUncertain || undefined}>
        {error && <Notice error>{error}</Notice>}
        {notice && session && authorized && <Notice>{notice}</Notice>}
        {restoring ? <p role="status">Restoring your session…</p> : !session ? <main className="login-form"><form onSubmit={(event) => {
            event.preventDefault(); const form = new FormData(event.currentTarget);
            void run(async () => {
                const result = await client.auth.signInWithPassword({ email: String(form.get('email')), password: String(form.get('password')) });
                if (result.error) throw new Error('Sign-in failed. Check your email and password, then try again.');
            });
        }}>
            <h1 className="cms-title">Sign in</h1>
            <Field label="Email"><input id="email" name="email" type="email" autoComplete="username" required /></Field>
            <Field label="Password"><input id="password" name="password" type="password" autoComplete="current-password" required /></Field>
            <Action tone="primary" disabled={busy} type="submit" loading={busy} loadingLabel="Signing in…">Sign in</Action>
        </form></main> : !authorized ? <p role="status">{error ? 'Try another account or ask the site owner for access.' : 'Checking access…'}</p>
            : section === 'gallery' ? <GalleryEditor request={api} busy={busy} run={run} dirty={galleryDirty}
                onDirty={setGalleryDirty} uploadFile={uploadFile} key={session.user.id}>
                {transfers.map(({ id, name, stage }) => <Transfer key={id} name={name} stage={stage} />)}
            </GalleryEditor>
            : section === 'media' ? <>
                {mediaClient && <section className="media-library">
                    <div className="cms-row"><h1 className="cms-title">Shared media</h1>
                        <Action disabled={busy || uploads > 0} onClick={() => void run(async () => {
                            const result = await api('dextery-withdrawals', {});
                            if (result.mediaWithdrawalPending) throw new Error('Some media withdrawals are still pending. Try again when the media service is available.');
                            setNotice('No shared media withdrawals are pending.');
                        })}>Check media withdrawals</Action>
                    </div>
                    {transferList}
                    <Suspense fallback={<p role="status">Loading shared media…</p>}>
                        <SharedMediaLibrary client={mediaClient} upload={uploadShared} disabled={busy || uploads > 0} />
                    </Suspense>
                </section>}
                <MediaLibrary request={api} busy={busy} run={run} />
            </> : <div className="workspace">
            <aside className="entry-list" aria-label="Entries" data-collapsed={Boolean(post && !inventoryOpen)}>
                <div className="cms-row entry-list-header"><h1>Entries</h1>
                    {post && <Action className="inventory-toggle" aria-expanded={inventoryOpen} aria-controls="entry-inventory" onClick={() => setInventoryOpen((open) => !open)}>{inventoryOpen ? 'Hide entries' : 'Choose entry'}</Action>}</div>
                <div id="entry-inventory">
                <Action id="new-entry" disabled={busy || uploads > 0} onClick={() => {
                    if (canLeave()) select({ id: crypto.randomUUID(), title: '', revision: 0, legacy_key: null, state: 'draft', document: [{ type: 'paragraph' }], legacyHtml: null });
                }}>New entry</Action>
                <ul>{posts.map((item) => <li key={item.id}><button type="button" aria-current={item.id === post?.id ? 'true' : undefined} disabled={busy || uploads > 0} onClick={() => {
                    if (canLeave()) void run(async () => select(await api(`posts/${item.id}`)));
                }}><span>{item.title}</span><small>{item.state === 'legacy' ? 'Original live' : item.state === 'published' ? item.hasUnpublishedChanges ? 'Published · newer draft' : 'Published' : item.state === 'hidden' ? 'Unpublished' : 'Draft'}</small></button></li>)}</ul>
                </div>
            </aside>
            <main className="writing-area">{!post ? <div className="editor-empty"><h2 className="admin-heading">Choose an entry or start a new one.</h2></div> : <>
                <Field label="Title"><input id="entry-title" value={post.title} disabled={busy || deletionUncertain} maxLength={200} onChange={(event) => { draft.change({ title: event.target.value }); syncDraft(); setPreview(null); setView('write'); }} /></Field>
                <div className="publishing-actions">
                    <span className="cms-note" role="status">{status}</span>
                    <div className="publishing-buttons">
                    <Action disabled={busy || deletionUncertain || uploads > 0 || !canWrite || (!dirty && post.revision > 0)} loading={pendingAction === 'save'} loadingLabel="Saving…" onClick={() => void run(save, 'Saving…', 'save')}>Save draft</Action>
                    <Action tone="primary" disabled={busy || deletionUncertain || uploads > 0 || !canWrite} loading={pendingAction === 'publish'} loadingLabel="Publishing…" onClick={() => void run(publish, 'Publishing…', 'publish')}>{live ? 'Update live post' : 'Publish'}</Action>
                    {live && <Action tone="quiet" disabled={busy || uploads > 0 || dirty} onClick={event => setReview({ action: 'unpublish', trigger: event.currentTarget })}>Unpublish</Action>}
                    {!live && post.revision > 0 && <Action tone="danger" disabled={busy || deletionUncertain || uploads > 0 || dirty} onClick={event => setReview({ action: 'delete', trigger: event.currentTarget })}>Delete permanently</Action>}
                    </div>
                </div>
                {review && <Review title={review.action === 'delete' ? `Permanently delete “${post.title}”?` : `Unpublish “${post.title}”?`}
                    confirm={review.action === 'delete' ? 'Delete permanently' : 'Unpublish'} destructive={review.action === 'delete'}
                    busy={busy} onCancel={() => { setReview(null); requestAnimationFrame(() => review.trigger.focus()); }} onConfirm={() => {
                        setReview(null);
                        if (dirty || uploads || deletionUncertain) return;
                        if (review.action === 'delete') void run(deletePost, 'Deleting…');
                        else void run(async () => {
                            const pending = await draft.hide(); syncDraft(); setPreview(null); setView('write');
                            setNotice(pending ? 'Post unpublished. File withdrawal is pending; check media withdrawals in Media.' : 'Unpublished. Your saved draft is retained.');
                        }, 'Unpublishing…');
                    }}>
                    <p>{review.action === 'delete' ? 'This removes the draft and its history and cannot be undone. Images and video are kept.' : 'Your draft and uploads will stay saved.'}</p>
                </Review>}
                {live && dirty && <p className="cms-note">Save your draft before unpublishing.</p>}
                {!live && dirty && post.revision > 0 && <p className="cms-note">Save your draft before deleting, or reload to discard unsaved changes.</p>}
                {transferList}
                {(uploads > 0 || !canWrite) && <p className="cms-note">{uploads ? 'Finish uploading before saving or publishing.' : !post.title.trim() ? 'Add a title to save or publish.' : 'Import the original to start editing.'}</p>}
                <nav className="editor-views" aria-label="Editor view">
                    <Action tone={view === 'write' ? 'primary' : 'quiet'} aria-pressed={view === 'write'} disabled={busy} onClick={() => setView('write')}>Write</Action>
                    <Action tone={view === 'preview' ? 'primary' : 'quiet'} aria-pressed={view === 'preview'} disabled={busy || uploads > 0 || !canWrite} loading={pendingAction === 'preview'} loadingLabel="Loading preview…" onClick={() => void run(showPreview, 'Loading preview…', 'preview')}>Preview</Action>
                </nav>
                {view === 'write' ? !draft.document && !importOriginal ? <div className="original-notice"><h2 className="admin-heading">{post.state === 'legacy' ? 'The original is still live.' : 'The original is saved.'}</h2><p className="admin-copy">Importing may change galleries and formatting. Changes stay private until you publish.</p>
                    <Action onClick={() => setImportOriginal(true)}>Import original into BlockNote</Action></div> : <Suspense fallback={<p className="admin-copy" role="status">Loading BlockNote…</p>}>
                    <DocumentEditor key={post.id} initialContent={draft.document} legacyHtml={post.legacyHtml} disabled={busy || deletionUncertain} onChange={changed} onError={setError}
                        sharedMedia={mediaClient} sharedBusy={uploads > 0} uploadShared={uploadShared} uploadFile={mediaClient ? file => uploadShared(file) : uploadFile}
                        resolveFileUrl={async (value) => {
                            const ref = sharedMediaPath.exec(value);
                            if (ref && mediaClient) return mediaClient.preview(ref[1]!).then(source => source.playbackUrl).catch(() => value);
                            return mediaPath.test(value) ? (await api(`media/${value.slice(7)}`)).url : value;
                        }} />
                </Suspense> : preview && <section className="preview"><h2 className="admin-heading">Preview</h2><p className="admin-copy">Preview does not save or publish.</p>
                    <iframe title="Post preview" sandbox="allow-scripts" srcDoc={preview} /></section>}
            </>}</main>
        </div>}
      </div>
    </Workspace>;
}
