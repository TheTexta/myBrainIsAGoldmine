// Local-only protocol doubles. Real authorization/RLS is tested separately in
// disposable PostgreSQL. No request from this server ever leaves localhost.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createSharedFixture } from './shared-media-fixture.mjs';
const editorId = '11111111-1111-4111-8111-111111111111';
const outsiderId = '22222222-2222-4222-8222-222222222222';
const seed = [...readFileSync(new URL('../../supabase/migrations/202610300001_mybrain_publishing.sql', import.meta.url), 'utf8')
    .matchAll(/\('(b171[^']+)','([^']+)',(\d+),(\d+),'([^']+)'\)/g)]
    .map(([, id, legacy_key, group, position, title]) => ({ id, legacy_key, group_index: Number(group), position: Number(position), title, revision: 0, document: null }));
let drafts, publications, media, objects, jobs, removedKeys, removeFailure, deleted, outage, clock;
let gallery;
let sharedFixture, sharedOperations;
const timestamp = () => new Date(clock += 1000).toISOString();
function reset() {
    sharedFixture = process.env.MYBRAIN_E2E_SHARED === '1' ? createSharedFixture() : null;
    sharedOperations = new Map();
    gallery = { draft: null, live: null, revision: 0, assets: new Map() };
    clock = Date.parse('2026-01-01T00:00:00Z');
    drafts = new Map(seed.map((entry) => [entry.id, { ...structuredClone(entry), updated_at: timestamp() }]));
    publications = new Map(seed.map((entry) => [entry.id, { ...entry, title: null, document: null, state: 'legacy', published_at: null }]));
    media = new Map(); objects = new Map(); jobs = new Map(); removedKeys = []; removeFailure = false; deleted = new Set(); outage = false;
}
reset();
const user = (id) => ({ id, aud: 'authenticated', role: 'authenticated', email: id === editorId ? 'editor@local.test' : 'outsider@local.test', app_metadata: {}, user_metadata: {}, identities: [], created_at: '2026-01-01T00:00:00Z' });
const token = (id) => [Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'), Buffer.from(JSON.stringify({ sub: id, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now()/1000)+3600 })).toString('base64url'), 'test-signature'].join('.');
function identity(request) { try { return JSON.parse(Buffer.from((request.headers.authorization ?? '').split('.')[1], 'base64url').toString()).sub; } catch { return null; } }
function publicMedia(id) {
    if (gallery.live?.some(item => item.id === id)) return true;
    return [...publications.values()].some((post) => post.state === 'published' && JSON.stringify(post.document).includes(`/media/${id}`)) && media.get(id)?.state === 'ready';
}
function uses(id) {
    return [...drafts.values()].filter((post) => JSON.stringify(post.document).includes(id)).map((post) => ({ id: post.id, title: post.title, source: 'Saved draft' }))
        .concat([...publications.values()].filter((post) => JSON.stringify(post.document).includes(id)).map((post) => ({ id: post.id, title: post.title, source: 'Publication' })));
}
function removalReason(row) {
    if (row.content_type.startsWith('video/')) return 'Video removal is unavailable';
    if (row.removal_state === 'deleted') return 'Permanently removed; audit retained';
    if (row.removal_state !== 'active') return 'Removal incomplete or uncertain; operator review required';
    if (!row.ownership_verified) return 'Ownership and historical derivative information are incomplete';
    if (row.ever_public) return 'Previously published; native derivatives cannot be verified or purged here';
    if (row.state !== 'ready') return 'Upload is pending or incomplete';
    if (Date.parse(row.upload_expires_at) >= Date.now()) return 'An upload capability may still write this file';
    if ([...jobs.values()].includes(row.id)) return 'An upload job is running or has an uncertain outcome';
    if (uses(row.id).length) return 'Used by a saved draft or publication';
    return null;
}
function updateReferences(document, previous, published = false) {
    for (const row of media.values()) {
        const used = JSON.stringify(document).includes(row.id);
        if (used && row.removal_state !== 'active') return false;
        if (used || JSON.stringify(previous).includes(row.id)) {
            row.revision++;
            if (used && published) row.ever_public = true;
        }
    }
    return true;
}
const etag = (object) => `"${createHash('sha256').update(object.bytes).digest('hex')}"`;
createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1:54329');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'authorization,apikey,content-type,x-client-info,prefer,x-supabase-api-version');
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,OPTIONS');
    const json = (value, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    let body = {}; try { body = JSON.parse(bytes.toString()); } catch { /* R2 bodies are bytes. */ }
    if (url.pathname === '/health') return json({ ok: true });
    if (url.pathname === '/__reset') { reset(); return json({ ok: true }); }
    if (sharedFixture && /^\/(?:__shared\/|(?:public|preview)\/mybrain\/)/.test(url.pathname)) {
        return sharedFixture(request, response, url, body, json);
    }
    if (url.pathname === '/__outage') { outage = body.enabled; return json({ ok: true }); }
    if (url.pathname === '/__media_fixture') {
        const data = readFileSync(new URL('../../public/assets/favicon/favicon-96x96.png', import.meta.url));
        for (let index = 1; index <= 5; index++) {
            const id = `cccccccc-cccc-4ccc-8ccc-ccccccccccc${index}`;
            const row = { id, upload_key: `incoming/${id}`, object_key: `originals/${id}.png`, content_type: 'image/png',
                size_bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), state: 'ready', revision: 1,
                ownership_verified: index !== 2, ever_public: index === 5, removal_state: 'active',
                storage_scope: createHash('sha256').update(JSON.stringify(['http://127.0.0.1:54329/r2','mybrain-test'])).digest('hex'),
                created_at: '2026-01-01T00:00:00Z', upload_expires_at: '2026-01-01T00:11:00Z' };
            media.set(id, row);
            for (const key of [row.object_key, row.upload_key]) objects.set(key, { bytes: data, type: 'image/png' });
            if (index === 3) drafts.set('saved-use', { id: 'saved-use', title: 'A hidden saved use', revision: 1, document: [{ type: 'image', props: { url: `/media/${id}` } }] });
            if (index === 4) jobs.set('uncertain-job', id);
        }
        return json({ ok: true });
    }
    if (url.pathname === '/__media_state') return json({ removedKeys, keys: [...objects.keys()], media: [...media.values()] });
    if (url.pathname === '/__media_failure') { removeFailure = true; return json({ ok: true }); }
    if (url.pathname.startsWith('/r2/')) {
        const key = decodeURIComponent(url.pathname.slice('/r2/mybrain-test/'.length));
        if (request.method === 'PUT') {
            if (request.headers['if-none-match'] === '*' && objects.has(key)) { response.writeHead(412); response.end(); return; }
            objects.set(key, { bytes, type: request.headers['content-type'] });
            response.writeHead(200, { ETag: etag(objects.get(key)) }); response.end(); return;
        }
        if (request.method === 'DELETE') {
            const object = objects.get(key);
            if (!object || request.headers['if-match'] !== etag(object)) {
                response.writeHead(412, { 'Content-Type':'application/xml' }); response.end('<Error><Code>PreconditionFailed</Code></Error>'); return;
            }
            objects.delete(key); removedKeys.push(key);
            if (removeFailure) { removeFailure = false; return json({ message: 'Response lost after removal' }, 503); }
            response.writeHead(204); response.end(); return;
        }
        const object = objects.get(key);
        if (!object) { response.writeHead(404, { 'Content-Type': 'application/xml' }); response.end('<Error><Code>NoSuchKey</Code></Error>'); return; }
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
        if (range) {
            const start = Number(range[1]), end = Number(range[2] || object.bytes.length - 1);
            const part = object.bytes.subarray(start, end + 1);
            response.writeHead(206, { 'Content-Type': object.type, 'Content-Length': part.length,
                'Content-Range': `bytes ${start}-${end}/${object.bytes.length}`, 'Accept-Ranges': 'bytes', ETag: etag(object) });
            response.end(part); return;
        }
        response.writeHead(200, { 'Content-Type': object.type, 'Content-Length': object.bytes.length, ETag: etag(object) }); response.end(object.bytes); return;
    }
    if (url.pathname === '/auth/v1/token') {
        const id = body.email === 'outsider@local.test' ? outsiderId : editorId;
        return json({ access_token: token(id), token_type: 'bearer', expires_in: 3600, refresh_token: 'test-refresh-token', user: user(id) });
    }
    if (url.pathname === '/auth/v1/logout') return json({});
    if (url.pathname === '/auth/v1/user') { const id = identity(request); return id ? json(user(id)) : json({ message: 'invalid token' }, 401); }
    const table = url.pathname.split('/').at(-1);
    const id = identity(request);
    const service = request.headers.authorization === 'Bearer test-service-role';
    if (table === 'mybrain_publications') {
        if (outage) return json({ message: 'offline' }, 503);
        return json([...publications.values()].filter((post) => !url.searchParams.has('id') || post.id === url.searchParams.get('id').slice(3)));
    }
    if (table === 'mybrain_public_media') return json(publicMedia(body.p_id) ? [media.get(body.p_id)] : []);
    if (table === 'mybrain_public_gallery') return outage ? json({ message: 'offline' }, 503) : json({ items: gallery.live });
    if (table === 'mybrain_gallery_poster') return json(gallery.live?.some(item => item.id === body.p_id)
        ? gallery.assets.get(body.p_id)?.poster ?? null : null);
    if (table === 'mybrain_prepare_gallery_asset' && request.headers.authorization === 'Bearer test-service-role') {
        if (media.get(body.p_id)?.sha256 !== body.p_sha256) return json({ code:'23514' }, 400);
        gallery.assets.set(body.p_id, { width:body.p_width, height:body.p_height, poster:body.p_poster,
            kind:body.p_duration ? 'video' : body.p_poster ? 'gif' : 'image' });
        return json(null);
    }
    if (table === 'mybrain_editors') return json(id === editorId ? [{ user_id: id }] : []);
    if (sharedFixture && service && table === 'mybrain_shared_post_operations') {
        if (request.method === 'POST') {
            sharedOperations.set(body.id, { ...body, state: 'preparing', created_at: new Date().toISOString() });
            return json(null, 201);
        }
        const rows = [...sharedOperations.values()].filter(row => [...url.searchParams].every(([key, param]) =>
            param.startsWith('eq.') ? row[key] === param.slice(3) : param.startsWith('lt.') ? row[key] < param.slice(3) : true));
        if (request.method === 'PATCH') rows.forEach(row => Object.assign(row, body));
        if (request.method === 'DELETE') rows.forEach(row => sharedOperations.delete(row.id));
        return json(request.method === 'GET' ? rows : null);
    }
    if (sharedFixture && service && table === 'mybrain_commit_shared_post') {
        const draft = drafts.get(body.p_id);
        const operation = sharedOperations.get(body.p_operation);
        if (!draft || draft.revision !== body.p_expected_revision || (body.p_operation && operation?.state !== 'preparing')) {
            return json({ code: '40001' }, 409);
        }
        for (const row of sharedOperations.values()) if (row.post_id === draft.id && row.state === 'live') row.state = 'retired';
        if (operation) operation.state = 'live';
        draft.updated_at = timestamp();
        draft.revision++;
        const publish = body.p_action === 'publish';
        const state = publish ? 'published' : 'hidden';
        publications.set(draft.id, { ...draft, state, shared_media: body.p_sources, published_at: draft.updated_at,
            title: publish ? draft.title : null, document: publish ? draft.document : null });
        return json({ state, revision: draft.revision });
    }
    if (request.headers.authorization === 'Bearer test-service-role' && table === 'mybrain_media' && request.method === 'PATCH') {
        const row = media.get(url.searchParams.get('id')?.slice(3));
        if (row) Object.assign(row, body);
        return json(null);
    }
    if (request.headers.authorization === 'Bearer test-service-role' && table === 'mybrain_finish_media_job') {
        const row = media.get(body.p_id);
        if (!row || jobs.get(body.p_job) !== row.id || row.removal_state !== 'active') return json({ code: '40001' }, 409);
        Object.assign(row, { state: 'ready', sha256: body.p_sha256, revision: row.revision + 1 });
        jobs.delete(body.p_job); return json(null);
    }
    if (request.headers.authorization === 'Bearer test-service-role' && table === 'mybrain_attest_media_ownership') {
        const row = media.get(body.p_id);
        if (!row || row.revision !== 1 || row.state !== 'pending') return json({ code: '40001' }, 409);
        row.ownership_verified = true; row.storage_scope = body.p_storage_scope; row.revision++; return json(null);
    }
    if (request.headers.authorization === 'Bearer test-service-role' && table === 'mybrain_finish_media_delete') {
        const row = media.get(body.p_id);
        if (!row || row.removal_state !== 'deleting' || row.delete_operation !== body.p_operation) return json({ code: '40001' }, 409);
        row.removal_state = 'deleted'; row.revision++; return json(null);
    }
    if (id !== editorId) return json({ code: '42501' }, 403);
    if (table === 'mybrain_edit_gallery') return json({ revision:gallery.revision, draft:gallery.draft,
        unpublished:gallery.draft !== gallery.live, uploads:[...media.values()].filter(m => m.state === 'ready' && m.removal_state === 'active')
            .map(m => ({ id:m.id, type:m.content_type, prepared:gallery.assets.has(m.id) })) });
    if (table === 'mybrain_save_gallery') {
        if (gallery.revision !== body.p_revision) return json({ code:'40001' },409);
        if (body.p_items.some(item => !item.id.startsWith('original:') && !gallery.assets.has(item.id))) return json({ code:'23514' },400);
        gallery.draft = body.p_items.map(item => {
            const asset = gallery.assets.get(item.id);
            return asset ? { ...item, width:asset.width, height:asset.height, kind:asset.kind } : item;
        });
        if (body.p_publish) gallery.live = gallery.draft;
        return json(++gallery.revision);
    }
    if (table === 'mybrain_drafts') return json([...drafts.values()].filter((post) => !url.searchParams.has('id') || post.id === url.searchParams.get('id').slice(3)));
    if (table === 'mybrain_media') return json([...media.values()].filter((row) => row.id === url.searchParams.get('id')?.slice(3)));
    if (table === 'mybrain_media_inventory') return json([...media.values()].map((row) => ({ ...row, blockedReason: removalReason(row), uses: uses(row.id) })));
    if (table === 'mybrain_media_upload_lease') {
        const row = media.get(body.p_id);
        if (!row || row.removal_state !== 'active') return json({ code: '40001' }, 409);
        row.upload_expires_at = body.p_expires_at; row.revision++; return json(null);
    }
    if (table === 'mybrain_begin_media_job') {
        const row = media.get(body.p_id);
        if (!row || row.removal_state !== 'active') return json({ code: '40001' }, 409);
        jobs.set(body.p_job, row.id); row.revision++; return json(null);
    }
    if (table === 'mybrain_claim_media_delete') {
        const row = media.get(body.p_id);
        if (!row || row.revision !== body.p_expected_revision || removalReason(row)) return json({ code: '40001' }, 409);
        row.removal_state = 'deleting'; row.revision++; row.delete_operation = body.p_operation; return json(row);
    }
    if (table === 'mybrain_save_draft') {
        if (deleted.has(body.p_id)) return json({ code: '40001' }, 409);
        const old = drafts.get(body.p_id);
        if ((old?.revision ?? 0) !== body.p_expected_revision) return json({ code: '40001' }, 409);
        if (!updateReferences(body.p_document, old?.document ?? null)) return json({ code: '40001' }, 409);
        const post = { ...old, id: body.p_id, title: body.p_title, document: body.p_document,
            legacy_key: old?.legacy_key ?? null, position: old?.position ?? -Date.now(), group_index: old?.group_index ?? null, revision: (old?.revision ?? 0) + 1, updated_at: timestamp() };
        drafts.set(post.id, post); return json(post);
    }
    if (table === 'mybrain_publish') {
        const post = drafts.get(body.p_id);
        if (!post) return json({ code: 'P0002' }, 404);
        if (post.revision !== body.p_expected_revision) return json({ code: '40001' }, 409);
        if (!updateReferences(body.p_action === 'publish' ? post.document : null, publications.get(post.id)?.document ?? null, body.p_action === 'publish')) return json({ code: '40001' }, 409);
        post.revision++;
        post.updated_at = timestamp();
        publications.set(post.id, { ...post, published_at: post.updated_at, state: body.p_action === 'publish' ? 'published' : 'hidden', title: body.p_action === 'publish' ? post.title : null, document: body.p_action === 'publish' ? post.document : null });
        return json({ state: body.p_action === 'publish' ? 'published' : 'hidden', revision: post.revision });
    }
    if (table === 'mybrain_delete_post') {
        const post = drafts.get(body.p_id);
        if (!post) return json({ code: 'P0002' }, 404);
        if (post.revision !== body.p_expected_revision || post.title !== body.p_confirmation_title) return json({ code: '40001' }, 409);
        const publication = publications.get(post.id);
        if (publication && publication.state !== 'hidden') return json({ code: '23514' }, 400);
        updateReferences(null, post.document);
        publications.set(post.id, { ...post, ...publication, state: 'hidden', title: null, document: null });
        drafts.delete(post.id); deleted.add(post.id);
        return json({ id: post.id, deleted: true });
    }
    if (table === 'mybrain_reserve_media') {
        const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm' }[body.p_type];
        const row = { id: body.p_id, upload_key: `incoming/${body.p_id}`, object_key: `originals/${body.p_id}.${extension}`, content_type: body.p_type, size_bytes: body.p_size, state: 'pending', sha256: null,
            revision: 1, ownership_verified: false, ever_public: false, removal_state: 'active', created_at: timestamp(), upload_expires_at: new Date(Date.now() + 660_000).toISOString() };
        media.set(row.id, row); return json(row);
    }
    return json({ message: 'unknown fixture route' }, 404);
}).listen(54329, '127.0.0.1');
