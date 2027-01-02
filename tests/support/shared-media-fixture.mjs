import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

export const sharedId = 'dac00000-0000-4000-8000-000000000090';
const base = 'http://127.0.0.1:54329';
const prefix = (scope) => `/${scope}/mybrain/${sharedId}/test/`;
let directory;

export function createSharedFixture() {
    const references = new Set();
    const parts = [];
    let asset;
    const summary = () => ({ ...asset, parts, references: [...references],
        ...(references.size ? { playbackUrl: `${base}${prefix('public')}master.m3u8` } : {}) });
    return (request, response, url, body, json) => {
        if (url.pathname.startsWith(prefix('preview')) || url.pathname.startsWith(prefix('public'))) {
            const preview = url.pathname.startsWith(prefix('preview'));
            if (preview ? url.searchParams.get('signature') !== 'test-preview' : references.size === 0) return json({ error: 'Unavailable' }, 404);
            directory ??= '.verify/shared-media-fixture';
            mkdirSync(directory, { recursive: true });
            const name = url.pathname.split('/').at(-1);
            if (!['master.m3u8', 'master0.ts'].includes(name)) return json({ error: 'Not found' }, 404);
            if (name === 'master.m3u8') {
                execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', 'tests/fixtures/clip.mp4',
                    '-c:v', 'copy', '-f', 'hls', '-hls_time', '1', `${directory}/master.m3u8`]);
                const manifest = readFileSync(`${directory}/master.m3u8`, 'utf8');
                response.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
                return response.end(preview ? manifest.replace('master0.ts', 'master0.ts?signature=test-preview') : manifest);
            }
            response.setHeader('Content-Type', 'video/mp2t');
            return response.end(readFileSync(`${directory}/${name}`));
        }
        if (!url.pathname.startsWith('/__shared/')) return false;
        const route = url.pathname.slice('/__shared'.length);
        if (route === '/put' && request.method === 'PUT') {
            if (!asset) return json({ error: 'Not uploading' }, 409);
            if (!parts.length) parts.push({ partNumber: 1 });
            return json({});
        }
        if (request.headers.authorization !== 'Bearer test-shared-project-token') return json({ error: 'Wrong project' }, 401);
        if (route === '/assets' && request.method === 'GET') return json({ items: asset ? [summary()] : [], total: asset ? 1 : 0 });
        if (route === '/assets' && request.method === 'POST') {
            asset = { ...body, id: sharedId, project: 'mybrain', kind: 'video', partSize: 32 * 1024 ** 2, status: 'uploading',
                metadata: { duration: 1 } };
            return json(summary(), 201);
        }
        if (!asset || !route.startsWith(`/assets/${sharedId}`)) return json({ error: 'Not found' }, 404);
        switch (route.slice(`/assets/${sharedId}`.length)) {
            case '': return json(summary());
            case '/parts': return json({ url: 'https://shared-parts.fixture.invalid/put', partNumber: 1, size: asset.size });
            case '/complete': asset.status = 'ready'; return json(summary());
            case '/preview': return json({ id: sharedId, status: asset.status,
                playbackUrl: `${base}${prefix('preview')}master.m3u8?signature=test-preview`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
            case '/publish': references.add(body.reference); asset.status = 'published'; return json(summary());
            case '/unpublish': references.delete(body.reference); asset.status = references.size ? 'published' : 'ready'; return json(summary());
            default: return json({ error: 'Not found' }, 404);
        }
    };
}
