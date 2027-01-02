import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { regenerate } from '../../src/lib/regenerate';

describe('static publication refresh', () => {
    const request = vi.fn(async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }));
    beforeEach(() => {
        vi.stubEnv('VERCEL_ENV', 'production');
        vi.stubEnv('SITE_URL', 'https://site.example');
        vi.stubGlobal('fetch', request);
        request.mockClear();
    });
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('refreshes both feed URLs after a post change', async () => {
        expect(await regenerate('posts', 'test')).toEqual({});
        expect(request).toHaveBeenCalledTimes(2);
        for (const path of ['/', '/index.html']) {
            expect(request).toHaveBeenCalledWith(new URL(path, 'https://site.example'), expect.objectContaining({
                redirect: 'error', headers: { 'x-prerender-revalidate': 'test' },
            }));
        }
    });

    it('also refreshes both gallery paths and isolates previews', async () => {
        vi.stubEnv('VERCEL_ENV', 'preview');
        vi.stubEnv('VERCEL_URL', 'preview.example');
        expect(await regenerate('gallery', 'test')).toEqual({});
        expect(request).toHaveBeenCalledTimes(4);
        for (const path of ['/', '/index.html', '/gallery', '/gallery/']) {
            expect(request).toHaveBeenCalledWith(new URL(path, 'https://preview.example'), expect.anything());
        }
    });

    it('reports a partial refresh without rejecting the committed change', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        request.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(new Response(null, { status: 503 }));
        expect(await regenerate('gallery', 'test')).toEqual({ refreshPending: true });
        expect(request).toHaveBeenCalledTimes(4);
    });

    it('skips refresh on standalone Node', async () => {
        expect(await regenerate('posts', '')).toEqual({});
        expect(request).not.toHaveBeenCalled();
    });
});
