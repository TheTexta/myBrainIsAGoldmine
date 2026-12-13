import { describe, expect, it, vi } from 'vitest';
import { legacyEntries } from '../../src/content/legacy';
import { createFeedLoader } from '../../src/lib/feed';
import { HttpError, InventoryError } from '../../src/lib/server';

const inventory = () => legacyEntries.map((entry) => ({
    id: entry.id, legacy_key: entry.key, group_index: entry.group, position: entry.position,
    state: 'hidden' as const, title: null, document: null,
}));
const published = () => ({
    id: 'b1710000-0000-4000-8000-000000000099', legacy_key: null, group_index: null, position: 99,
    state: 'published' as const, title: 'Public writing', document: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Keep these public words.', styles: { bold: true } }] },
        { type: 'image', props: { url: '/media/b1710000-0000-4000-8000-000000000098', caption: 'Published image' } },
        { type: 'image', props: { url: '/media/b1710000-0000-4000-8000-000000000097', showPreview: false, name: 'Download' } },
        { type: 'embed', props: { url: 'https://videopress.com/embed/abcd' } },
    ],
});
const outage = new HttpError(503, 'Unavailable');

describe('public feed deletion boundaries', () => {
    it('fails closed on cold outages instead of falling back to archival entries', async () => {
        const load = createFeedLoader(async () => { throw outage; });
        await expect(load()).rejects.toBe(outage);
    });
    it('fails closed even with a warm snapshot because deletion may have occurred in another process', async () => {
        const read = vi.fn().mockResolvedValueOnce([...inventory(), published()]).mockRejectedValue(outage);
        const load = createFeedLoader(read);
        const fresh = await load();
        expect(fresh.stale).toBe(false);
        expect(fresh.groups.flat()[0]!.html).toContain('<img');
        await expect(load()).rejects.toBe(outage);
        await expect(load()).rejects.toBe(outage);
    });
    it('observes withdrawal on the next request and never retains its media or writing in later fallback', async () => {
        const read = vi.fn().mockResolvedValueOnce([...inventory(), published()]).mockResolvedValueOnce(inventory()).mockRejectedValue(outage);
        const load = createFeedLoader(read);
        await load();
        expect(await load()).toEqual({ groups: [], stale: false });
        await expect(load()).rejects.toBe(outage);
        expect(read).toHaveBeenCalledTimes(3);
    });
    it('coalesces only concurrent reads and protects cached HTML from caller mutations', async () => {
        let resolve!: (rows: ReturnType<typeof inventory>) => void;
        const read = vi.fn().mockImplementationOnce(() => new Promise((done) => { resolve = done; })).mockResolvedValue(inventory());
        const load = createFeedLoader(read);
        const first = load(), second = load();
        expect(read).toHaveBeenCalledTimes(1);
        resolve(inventory());
        const [a, b] = await Promise.all([first, second]);
        expect(a.groups).not.toBe(b.groups);
        await load();
        expect(read).toHaveBeenCalledTimes(2);
        read.mockResolvedValue([...inventory(), published()]);
        (await load()).groups.flat()[0]!.html = '<img src="caller-added">';
        expect((await load()).groups.flat()[0]!.html).not.toContain('caller-added');
    });
    it('does not fallback on incomplete inventories, invalid documents or authorization failures', async () => {
        for (const failure of [[], new InventoryError(), [...inventory(), { ...published(), document: [{ type: 'html' }] }], new HttpError(401, 'Denied'), new HttpError(403, 'Denied')]) {
            const read = vi.fn().mockResolvedValueOnce([...inventory(), published()]);
            if (failure instanceof Error) read.mockRejectedValueOnce(failure);
            else read.mockResolvedValueOnce(failure);
            read.mockRejectedValue(outage);
            const load = createFeedLoader(read);
            await load();
            await expect(load()).rejects.toBeInstanceOf(Error);
            await expect(load()).rejects.toBe(outage);
        }
    });
    it('keeps legacy deletion tombstones hidden rather than restoring archival content', async () => {
        const load = createFeedLoader(async () => inventory());
        expect((await load()).groups).toEqual([]);
    });
});
