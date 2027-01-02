import { afterEach, describe, expect, it, vi } from 'vitest';
import { mediaPath, parseDocument, renderDocument, sharedMediaBlocks, sharedMediaPath } from '../../src/lib/documents';
import { matchingAsset, previewSharedMedia, sharedMediaServer } from '../../src/lib/shared-post-media';
import { createMediaClient } from '../../src/lib/dextery-media/dextery-media';
import type { Asset } from '../../src/lib/dextery-media/dextery-media';
import { fingerprintVideo } from '../../src/lib/dextery-media/upload';
import { sharedUploadLimit, sharedVideoBytes } from '../../src/lib/shared-upload';
import { feedCopy } from '../../src/lib/feed-copy';

const id = 'aaa00000-0000-4000-8000-000000000001';
const path = `/dextery-media/${id}`;
const url = `https://media.dextery.dev/public/mybrain/${id}/generation/master.m3u8`;
const asset: Asset = { id, project: 'mybrain', kind: 'video', status: 'ready',
    filename: 'Film.mp4', contentType: 'video/mp4', size: sharedVideoBytes, partSize: 32 * 1024 ** 2,
    metadata: { duration: 1800 } };
const document = [{ type: 'paragraph', children: [{ type: 'video', props: { url: path, name: '<Film>' } }] }];

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('post media projection', () => {
    it('only renders a nested shared video with a supplied source; keeps legacy paths separate', () => {
        expect(sharedMediaBlocks(parseDocument(document)).get(path)).toEqual({ id, kind: 'video' });
        expect(renderDocument(document)).not.toContain('<video');
        const html = renderDocument(document, undefined, new Map([[path, { playbackUrl: url }]]));
        expect(html).toContain('data-shared-hls=""');
        expect(html).toContain('aria-label="&lt;Film&gt;"');
        expect(html).toContain(url);
        expect(feedCopy(html)).not.toContain(url);
        expect(sharedMediaPath.test(`/media/${id}`)).toBe(false);
        expect(mediaPath.test(path)).toBe(false);
        expect(renderDocument([{ type: 'video', props: { url: `/media/${id}` } }])).not.toContain('data-shared-hls');
    });
    it('rejects a mismatched block, foreign asset, unsettled upload and long video', () => {
        expect(() => sharedMediaBlocks(parseDocument([...document, { type: 'image', props: { url: path } }]))).toThrow('matching media block');
        expect(() => matchingAsset({ ...asset, project: 'anya' }, id, 'video')).toThrow('this site');
        expect(() => matchingAsset({ ...asset, status: 'processing' }, id, 'video')).toThrow('processing');
        expect(() => matchingAsset({ ...asset, metadata: { duration: 1800.1 } }, id, 'video')).toThrow('30 minutes');
        expect(() => matchingAsset({ ...asset, size: sharedVideoBytes + 1 }, id, 'video')).toThrow('10 GiB');
        expect(matchingAsset(asset, id, 'video')).toBe(asset);
        expect(sharedUploadLimit('video/quicktime')).toBe(10 * 1024 ** 3);
        expect(sharedUploadLimit('image/gif')).toBe(20 * 1024 ** 2);
    });
});

describe('private media boundary', () => {
    it('fails while disabled and uses only the server’s project bearer for signed previews', async () => {
        vi.stubEnv('DEXTERY_MEDIA_ENABLED', 'false');
        expect(() => sharedMediaServer()).toThrow('disabled');
        vi.stubEnv('DEXTERY_MEDIA_ENABLED', 'true');
        vi.stubEnv('DEXTERY_MEDIA_ORIGIN', 'https://media-api.invalid');
        vi.stubEnv('DEXTERY_MEDIA_TOKEN', 'test-project-bearer');
        const signed = `https://media-api.invalid/preview/mybrain/${id}/generation/master.m3u8?expires=123&signature=fixture`;
        const fetch = vi.fn(async (target: string, options: RequestInit) => {
            expect(new Headers(options.headers).get('Authorization')).toBe('Bearer test-project-bearer');
            return Response.json(target.endsWith('/preview') ? { playbackUrl: signed } : asset);
        });
        vi.stubGlobal('fetch', fetch);
        expect(await previewSharedMedia(id, 'video', sharedMediaServer())).toEqual({ playbackUrl: signed });
        expect(fetch.mock.calls.map(([target]) => target)).toEqual([
            `https://media-api.invalid/assets/${id}`, `https://media-api.invalid/assets/${id}/preview`,
        ]);
        const media = sharedMediaServer();
        const forbidden = await media.proxy(new Request(`https://mybrain.invalid/api/admin/dextery-media/assets/${id}/publish`, {
            method: 'POST', headers: { Origin: 'https://mybrain.invalid', 'Content-Type': 'application/json' }, body: '{}',
        }), '/api/admin/dextery-media');
        expect(forbidden.status).toBe(404);
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('lets the host attach its session to same-origin inventory requests', async () => {
        const sessionTransport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [asset], total: 1 }));
        const client = createMediaClient('/api/admin/dextery-media', sessionTransport);
        expect((await client.list({ kind: 'video' })).items).toEqual([asset]);
        expect(sessionTransport).toHaveBeenCalledWith('/api/admin/dextery-media/assets?kind=video',
            expect.objectContaining({ credentials: 'same-origin', mode: 'same-origin' }));
    });
    it('resumes a matching original from the confirmed parts without forwarding the session', async () => {
        const file = new File(['part01part02'], 'Film.mp4', { type: 'video/mp4', lastModified: 1000 });
        const uploading = { ...asset, status: 'uploading', size: file.size, partSize: 6, parts: [{ partNumber: 1 }],
            fingerprint: await fingerprintVideo(file) };
        const transport = vi.fn<typeof fetch>().mockImplementation(async (target, options) => {
            if (String(target).endsWith('/parts')) {
                expect(JSON.parse(String(options?.body))).toEqual({ partNumber: 2 });
                return Response.json({ url: 'https://storage.invalid/upload' });
            }
            return Response.json(String(target).endsWith('/complete') ? asset : uploading);
        });
        const upload = vi.fn<typeof fetch>().mockImplementation(async (target, options) => {
            expect(target).toEqual(new URL('https://storage.invalid/upload'));
            expect(options?.credentials).toBe('omit');
            expect(options?.headers).toBeUndefined();
            expect(await (options?.body as Blob).text()).toBe('part02');
            return new Response(null, { status: 200 });
        });
        vi.stubGlobal('fetch', upload);
        const client = createMediaClient('/api/admin/dextery-media', transport);
        const changed = new File(['part01xxxxxx'], 'Film.mp4', { type: 'video/mp4', lastModified: 1000 });
        await expect(client.upload(changed, { resumeId: id })).rejects.toThrow('same original');
        expect(upload).not.toHaveBeenCalled();
        await expect(client.upload(file, { resumeId: id })).resolves.toEqual(asset);
        expect(upload).toHaveBeenCalledOnce();
    });
});
