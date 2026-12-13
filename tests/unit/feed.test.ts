import { describe, expect, it, vi } from 'vitest';
import { legacyEntries } from '../../src/content/legacy';
import { createFeedLoader, PUBLIC_COPY_MAX_AGE } from '../../src/lib/feed';
import { feedCopy } from '../../src/lib/feed-copy';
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

describe('public copy cache and deletion boundaries', () => {
    it('fails closed on cold outages instead of falling back to archival entries', async () => {
        const load = createFeedLoader(async () => { throw outage; });
        await expect(load()).rejects.toBe(outage);
    });
    it('serves only previously public writing during an outage, with no media capabilities', async () => {
        const read = vi.fn().mockResolvedValueOnce([...inventory(), published()]).mockRejectedValue(outage);
        const load = createFeedLoader(read);
        const fresh = await load();
        expect(fresh.stale).toBe(false);
        expect(fresh.groups.flat()[0]!.html).toContain('<img');
        const copy = await load();
        expect(copy.stale).toBe(true);
        expect(copy.groups.flat()[0]!.html).toContain('<strong>Keep these public words.</strong>');
        expect(JSON.stringify(copy)).not.toMatch(/<img|<iframe|\/media\/|videopress|src=|href=/);
        expect(copy.groups.flat().map((entry) => entry.title)).toEqual(['Public writing']);
    });
    it('strips all URL-bearing attributes, links, CSS and active/media subtrees', () => {
        const copy = feedCopy('<div style="background:url(/private.png)" onclick="bad()"><p>Writing <a href="/media/old">linked words</a></p><picture><img src="/old.gif"></picture><iframe src="https://videopress.com/embed/x"></iframe><video poster="/old.png"><source src="/old.mp4"></video><noscript><img src="/old.png"></noscript><template><img src="/old.png"></template><svg><image href="/old.png"></image></svg><script>bad()</script><style>bad{}</style><a href="/media/download"><img src="/old.png"></a></div>');
        expect(copy).toBe('<div><p>Writing <span>linked words</span></p><span></span></div>');
    });
    it('expires at exactly five minutes; failed reads never refresh the deadline', async () => {
        let time = 10_000;
        const read = vi.fn().mockResolvedValueOnce([...inventory(), published()]).mockRejectedValue(outage);
        const load = createFeedLoader(read, () => time);
        await load();
        time += PUBLIC_COPY_MAX_AGE - 1;
        expect((await load()).stale).toBe(true);
        time++;
        await expect(load()).rejects.toBe(outage);
        time++;
        await expect(load()).rejects.toBe(outage);
    });
    it('refreshes the deadline only after a successful live inventory read', async () => {
        let time = 0;
        const read = vi.fn().mockResolvedValue([...inventory(), published()]);
        const load = createFeedLoader(read, () => time);
        await load();
        time = PUBLIC_COPY_MAX_AGE - 1;
        await load();
        read.mockRejectedValue(outage);
        time = PUBLIC_COPY_MAX_AGE + 1;
        expect((await load()).stale).toBe(true);
    });
    it('observes withdrawal on the next request and never retains its media or writing in later fallback', async () => {
        const read = vi.fn().mockResolvedValueOnce([...inventory(), published()]).mockResolvedValueOnce(inventory()).mockRejectedValue(outage);
        const load = createFeedLoader(read);
        await load();
        expect(await load()).toEqual({ groups: [], stale: false });
        expect(await load()).toEqual({ groups: [], stale: true });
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
    it('does not reuse copy if the clock moves backward', async () => {
        let time = 1000;
        const read = vi.fn().mockResolvedValueOnce([...inventory(), published()]).mockRejectedValue(outage);
        const load = createFeedLoader(read, () => time);
        await load(); time--;
        await expect(load()).rejects.toBe(outage);
    });
    it('invalidates the local copy after a confirmed withdrawal', async () => {
        const read = vi.fn().mockResolvedValueOnce([...inventory(), published()]).mockRejectedValue(outage);
        const load = createFeedLoader(read);
        await load(); load.invalidate();
        await expect(load()).rejects.toBe(outage);
    });
    it('prevents older in-flight reads from reseeding or clearing a newer pending refresh after invalidation', async () => {
        let first!: (rows: (ReturnType<typeof inventory>[number] | ReturnType<typeof published>)[]) => void, second!: (rows: ReturnType<typeof inventory>) => void;
        const read = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { first = resolve; }))
            .mockImplementationOnce(() => new Promise((resolve) => { second = resolve; })).mockRejectedValue(outage);
        const load = createFeedLoader(read);
        const old = load(), rejected = expect(old).rejects.toBeInstanceOf(InventoryError);
        load.invalidate();
        const current = load();
        first([...inventory(), published()]);
        await rejected;
        const coalesced = load();
        expect(read).toHaveBeenCalledTimes(2);
        second(inventory());
        expect(await current).toEqual({ groups: [], stale: false });
        expect(await coalesced).toEqual({ groups: [], stale: false });
        expect(await load()).toEqual({ groups: [], stale: true });
    });
    it('bounds another process copy without pretending local invalidation reaches it', async () => {
        let time = 0;
        const read = vi.fn().mockResolvedValue([...inventory(), published()]);
        const local = createFeedLoader(read, () => time), other = createFeedLoader(read, () => time);
        await local(); await other();
        local.invalidate(); read.mockRejectedValue(outage);
        await expect(local()).rejects.toBe(outage);
        time = PUBLIC_COPY_MAX_AGE - 1;
        const copy = await other();
        expect(copy.stale).toBe(true);
        expect(copy.groups.flat()[0]?.title).toBe('Public writing');
        expect(JSON.stringify(copy)).not.toMatch(/<img|<iframe|\/media\/|src=|href=/);
        time++;
        await expect(other()).rejects.toBe(outage);
    });
});
