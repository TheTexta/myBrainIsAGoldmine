import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../src/pages/api/admin/gallery/index';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('astro:assets', () => ({ getImage: vi.fn() }));
vi.mock('../../src/lib/server', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../src/lib/server')>(),
    requireEditor: async () => ({ rpc }),
}));

const item = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', description: 'A gallery photo', frontpage: true };
function saveGallery(revision: number, publish: boolean, description = item.description) {
    const origin = 'https://gallery.test';
    const request = new Request(`${origin}/api/admin/gallery`, {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, publish, items: [{ ...item, description }] }),
    });
    return POST({ request } as Parameters<typeof POST>[0]);
}

describe('gallery editor saves', () => {
    beforeEach(() => { rpc.mockReset(); });

    it('allows a private draft with a blank description but refuses to publish it', async () => {
        rpc.mockResolvedValue({ data: 8, error: null });
        const draft = await saveGallery(7, false, '  ');
        expect(draft.status).toBe(200);
        expect(await draft.json()).toEqual({ revision: 8 });
        expect(rpc).toHaveBeenCalledWith('mybrain_save_gallery', {
            p_revision: 7, p_publish: false, p_items: [{ ...item, description: '' }],
        });

        const publish = await saveGallery(8, true, '  ');
        expect(publish.status).toBe(400);
        expect(await publish.json()).toEqual({ error: 'Describe each item before publishing.' });
        expect(rpc).toHaveBeenCalledTimes(1);
    });

    it('requires the next revision before acknowledging a publication', async () => {
        rpc.mockResolvedValue({ data: 7, error: null });
        const unconfirmed = await saveGallery(7, true);
        expect(unconfirmed.status).toBe(503);
        expect(await unconfirmed.json()).toEqual({ error: 'Save not confirmed. Reload to check the gallery before trying again.' });
        expect(rpc).toHaveBeenCalledTimes(1);
    });
});
