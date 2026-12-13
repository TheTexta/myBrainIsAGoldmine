import { legacyEntries, type LegacyEntry } from '../content/legacy';
import { renderDocument } from './documents';
import { allRows, InventoryError, publicConfig, supabase } from './server';

interface Publication {
    id: string; legacy_key: string | null; group_index: number | null; position: number;
    state: 'legacy' | 'published' | 'hidden'; title: string | null; document: unknown;
}
export interface FeedEntry { id: string; title: string; html: string; legacy: boolean; }
export interface Feed { groups: FeedEntry[][]; stale: boolean; }

export function assembleFeed(publications: Publication[] = []): FeedEntry[][] {
    const byId = new Map(publications.map((post) => [post.id, post]));
    const entries: { entry: FeedEntry; group: string; position: number }[] = [];
    const add = (post: Publication | undefined, original?: LegacyEntry) => {
        if (post?.state === 'hidden') return;
        if (post?.state === 'published') {
            entries.push({ entry: { id: post.id, title: post.title!, html: renderDocument(post.document), legacy: false },
                group: original ? `legacy-${original.group}` : post.id, position: original?.position ?? post.position });
        } else if (original) {
            entries.push({ entry: { id: original.id, title: original.title, html: original.html, legacy: true },
                group: `legacy-${original.group}`, position: original.position });
        }
    };
    for (const original of legacyEntries) add(byId.get(original.id), original);
    for (const post of publications) if (!post.legacy_key) add(post);
    entries.sort((a, b) => a.position - b.position || a.entry.id.localeCompare(b.entry.id));
    const groups = new Map<string, FeedEntry[]>();
    for (const { group, entry } of entries) {
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group)!.push(entry);
    }
    return [...groups.values()];
}

export function createFeedLoader(read: () => Promise<Publication[]>) {
    let snapshot: { signature: string; groups: FeedEntry[][] } | undefined;
    let pending: Promise<Feed> | undefined;
    const refresh = async (): Promise<Feed> => {
        let data: Publication[];
        try { data = await read(); }
        catch (error) {
            // A different process may have deleted an entry since our last read.
            // Even text-only outage fallback could resurrect its removed words.
            snapshot = undefined;
            throw error;
        }
        if (!legacyEntries.every((entry) => data.some((row) => row.id === entry.id && row.legacy_key === entry.key))) {
            snapshot = undefined;
            throw new InventoryError();
        }
        const signature = JSON.stringify(data);
        try {
            // Reuse rendered documents only AFTER a live inventory read. A hide
            // or publish takes effect on the next read, without a media TTL.
            if (signature !== snapshot?.signature) {
                const groups = assembleFeed(data);
                snapshot = { signature, groups };
            }
            return { groups: snapshot.groups, stale: false };
        } catch (error) { snapshot = undefined; throw error; }
    };
    return async () => {
        // Coalesce simultaneous public reads, not subsequent authorization checks.
        pending ??= refresh().finally(() => { pending = undefined; });
        // Each response may add origin-specific responsive image markup. Never
        // share mutable response arrays, even between coalesced callers.
        const feed = await pending;
        return { groups: structuredClone(feed.groups), stale: feed.stale };
    };
}

let configured: { scope: string; load: ReturnType<typeof createFeedLoader> } | undefined;
export async function loadFeed(): Promise<Feed> {
    const config = publicConfig();
    if (!config) { configured = undefined; return { groups: assembleFeed(), stale: false }; }
    const scope = JSON.stringify(config);
    if (configured?.scope !== scope) configured = { scope, load: createFeedLoader(() => allRows<Publication>(supabase(), 'mybrain_publications', '*', ['position', 'id'], AbortSignal.timeout(3000))) };
    return configured.load();
}
