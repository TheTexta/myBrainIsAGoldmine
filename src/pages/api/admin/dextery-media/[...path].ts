import type { APIRoute } from 'astro';
import { endpoint, HttpError, readJson, requireEditor } from '../../../../lib/server';
import { MEDIA_BASE, sharedMediaServer, sourceFor, verifyMediaProject } from '../../../../lib/shared-post-media';
import { sharedUploadHint, sharedUploadLimit } from '../../../../lib/shared-upload';

export const prerender = false;
export const ALL: APIRoute = ({ request }) => endpoint(async () => {
    const media = sharedMediaServer();
    await requireEditor(request);
    const url = new URL(request.url);
    if (request.method !== 'GET' && request.headers.get('origin') !== url.origin) {
        throw new HttpError(403, 'Same-origin requests are required.');
    }
    const listing = url.pathname === `${MEDIA_BASE}/assets`;
    if (request.method === 'POST' && listing) {
        const value = await readJson(request, 64 * 1024);
        const body = value as { contentType?: unknown; size?: unknown } | null;
        if (typeof body?.contentType !== 'string' || typeof body.size !== 'number'
            || !Number.isSafeInteger(body.size) || body.size < 1 || body.size > sharedUploadLimit(body.contentType)) {
            throw new HttpError(400, sharedUploadHint);
        }
        const result = await media.proxy(new Request(request.url, { method: 'POST', headers: request.headers, signal: request.signal,
            body: JSON.stringify(value) }), MEDIA_BASE);
        if (result.ok) verifyMediaProject(await result.clone().json());
        return result;
    }
    // Check scope before returning a capability or changing an existing asset.
    // Keeping the allowlist here ensures rejected routes never reach the backend.
    const asset = /^\/assets\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/(preview|parts|complete|abort|retry))?$/.exec(url.pathname.slice(MEDIA_BASE.length));
    if (asset?.[2] && request.method === (asset[2] === 'preview' ? 'GET' : 'POST') && !url.search) {
        verifyMediaProject(await media.get(asset[1]!), asset[1]);
    }
    const result = await media.proxy(request, MEDIA_BASE);
    if (result.ok) {
        const value = await result.clone().json();
        if (listing) for (const item of value.items) verifyMediaProject(item);
        else if (asset?.[2] === 'preview') sourceFor(value, asset[1]!, 'preview');
        else if (asset?.[2] !== 'parts') verifyMediaProject(value, asset?.[1]);
    }
    return result;
});
