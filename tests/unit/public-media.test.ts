import { afterEach, expect, it, vi } from 'vitest';
import { publicMediaUrl } from '../../src/lib/public-media';
import { responsiveImages } from '../../src/lib/images/public';

const { probe, optimize } = vi.hoisted(() => ({ probe: vi.fn(), optimize: vi.fn() }));
vi.mock('astro:assets', () => ({ imageConfig: {}, inferRemoteSize: probe, getImage: optimize }));
vi.mock('../../src/lib/images/sources', () => ({ localImages: new Map() }));

const origin = 'https://my-brain-is-a-goldmine.vercel.app';
const shared = 'https://media.dextery.dev/mybrain';
const id = '01234567-89ab-4cde-8012-3456789abcde';
const path = `/media/${id}`;
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it('keeps the existing paths by default and on previews, including gallery posters', () => {
    vi.stubEnv('MYBRAIN_SHARED_MEDIA', undefined);
    expect(publicMediaUrl(path, origin)).toBe(path);
    expect(publicMediaUrl(path, origin, true)).toBe(`/gallery-poster/${id}`);
    vi.stubEnv('MYBRAIN_SHARED_MEDIA', '1');
    expect(publicMediaUrl(path, 'https://preview.vercel.app')).toBe(path);
    expect(publicMediaUrl(path, origin, true)).toBe(`${shared}/gallery-poster/${id}`);
    for (const url of ['/floating-media/img-0199.gif', '/api/admin/media/' + id, path + '?token=x', 'https://other.test' + path]) {
        expect(publicMediaUrl(url, origin)).toBe(url);
    }
});

it('uses the shared original for responsive stills and the full viewer', async () => {
    vi.stubEnv('MYBRAIN_SHARED_MEDIA', '1');
    probe.mockResolvedValue({ width: 800, height: 600, format: 'png' });
    optimize.mockResolvedValue({ src: '/_image?optimized', srcSet: { attribute: 'small 320w' } });
    const html = await responsiveImages(`<img src="${path}">`, origin, 'post');
    expect(probe).toHaveBeenCalledWith(shared + path, expect.anything());
    expect(optimize.mock.calls.map(([options]) => options.src)).toEqual([shared + path, shared + path]);
    expect(html).toContain('srcset="small 320w"');
    expect(html).toContain(`data-original-src="${shared}${path}"`);
});

it('keeps GIFs, failed probes, viewer links and video on the shared original', async () => {
    vi.stubEnv('MYBRAIN_SHARED_MEDIA', '1');
    probe.mockResolvedValueOnce({ format: 'gif' }).mockRejectedValueOnce(new Error('unavailable'));
    for (let i = 0; i < 2; i++) {
        const html = await responsiveImages(`<img src="${path}"><video src="${path}"></video><a href="${path}">clip</a>`, origin, 'post');
        expect(html).toContain(`<img src="${shared}${path}"`);
        expect(html).toContain(`href="${shared}${path}"`);
        expect(html).toContain(`<video src="${shared}${path}"`);
        expect(html).toContain(`<a href="${shared}${path}">clip</a>`);
    }
    expect(optimize).not.toHaveBeenCalled();
});
