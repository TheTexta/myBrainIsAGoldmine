import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '../../src/pages/api/admin/publish';

const { rpc, sharedMediaEnabled, publishSharedPost } = vi.hoisted(() => ({
    rpc: vi.fn(), sharedMediaEnabled: vi.fn(), publishSharedPost: vi.fn(),
}));
vi.mock('../../src/lib/server', async (original) => ({
    ...await original<typeof import('../../src/lib/server')>(),
    requireEditor: async () => ({ rpc }),
}));
vi.mock('../../src/lib/shared-post-media', () => ({ sharedMediaEnabled, publishSharedPost }));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

it.each([true, false])('refreshes both feed URLs after publication and withdrawal with shared media enabled: %s', async shared => {
    sharedMediaEnabled.mockReturnValue(shared);
    const origin = 'https://site.example';
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('SITE_URL', origin);
    vi.stubGlobal('__MYBRAIN_ISR_TOKEN__', 'test');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refresh = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', refresh);

    for (const action of ['publish', 'hide']) {
        refresh.mockClear();
        rpc.mockResolvedValue({ data: { revision: 2 }, error: null });
        publishSharedPost.mockResolvedValue({ revision: 2, mediaWithdrawalPending: true });
        const request = new Request(`${origin}/api/admin/publish`, {
            method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, revision: 1, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
        });
        const response = await POST({ request } as Parameters<typeof POST>[0]);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            revision: 2, refreshPending: true, ...(shared ? { mediaWithdrawalPending: true } : {}),
        });
        expect(refresh.mock.calls.map(([url]) => url.pathname)).toEqual(['/', '/index.html']);
    }
});
