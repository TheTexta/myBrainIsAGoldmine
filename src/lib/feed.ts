import { legacyEntries, type LegacyEntry } from '../content/legacy';
import { renderDocument, type SharedSource } from './documents';
import { allRows, HttpError, InventoryError, publicConfig, supabase } from './server';
import { feedCopy } from './feed-copy';

interface Publication {
    id: string; legacy_key: string | null; group_index: number | null; position: number;
    state: 'legacy' | 'published' | 'hidden'; title: string | null; document: unknown; shared_media?: Record<string, SharedSource>;
}
export interface FeedEntry { id: string; title: string; html: string; legacy: boolean; }
export interface Feed { groups: FeedEntry[][]; stale: boolean; }
export const PUBLIC_COPY_MAX_AGE = 5 * 60 * 1000;

export function assembleFeed(publications: Publication[] = []): FeedEntry[][] {
    const byId = new Map(publications.map((post) => [post.id, post]));
    const entries: { entry: FeedEntry; group: string; position: number }[] = [];
    const add = (post: Publication | undefined, original?: LegacyEntry) => {
        if (post?.state === 'hidden') return;
        if (post?.state === 'published') {
            entries.push({ entry: { id: post.id, title: post.title!, html: renderDocument(post.document, undefined, post.shared_media && new Map(Object.entries(post.shared_media))), legacy: false },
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

export function createFeedLoader(read: () => Promise<Publication[]>, now = Date.now) {
    let snapshot: { signature: string; groups: FeedEntry[][]; copy: FeedEntry[][]; checkedAt: number } | undefined;
    let pending: Promise<Feed> | undefined;
    let generation = 0;
    const refresh = async (): Promise<Feed> => {
        const checkedAt = now(), started = generation;
        let data: Publication[];
        try { data = await read(); }
        catch (error) {
            if (started !== generation) throw new InventoryError();
            // Only a successful anonymous projection seeds this text-only copy.
            // Failed reads never extend its strictly-under-five-minute deadline.
            const age = snapshot ? now() - snapshot.checkedAt : Infinity;
            if (error instanceof HttpError && !(error instanceof InventoryError) && error.status === 503 && snapshot && age >= 0 && age < PUBLIC_COPY_MAX_AGE) {
                return { groups: snapshot.copy, stale: true };
            }
            snapshot = undefined;
            throw error;
        }
        // An earlier read must not reseed a copy after confirmed hide/deletion.
        if (started !== generation) throw new InventoryError();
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
                snapshot = { signature, groups, checkedAt, copy: groups.map((group) => group.map((entry) => ({ ...entry, html: feedCopy(entry.html) }))) };
            } else snapshot.checkedAt = checkedAt;
            return { groups: snapshot.groups, stale: false };
        } catch (error) { snapshot = undefined; throw error; }
    };
    const load = async () => {
        // Coalesce simultaneous public reads, not subsequent authorization checks.
        if (!pending) {
            const refreshing: Promise<Feed> = refresh().finally(() => { if (pending === refreshing) pending = undefined; });
            pending = refreshing;
        }
        // Each response may add origin-specific responsive image markup. Never
        // share mutable response arrays, even between coalesced callers.
        const feed = await pending;
        return { groups: structuredClone(feed.groups), stale: feed.stale };
    };
    return Object.assign(load, {
        invalidate() { generation++; snapshot = undefined; pending = undefined; },
    });
}

let configured: { scope: string; load: ReturnType<typeof createFeedLoader> } | undefined;
// Best effort within this process only; other instances retain the bounded copy.
export function invalidateFeedCopy() { configured?.load.invalidate(); }
export async function loadFeed(): Promise<Feed> {
    const config = publicConfig();
    if (!config) { configured = undefined; return { groups: assembleFeed(), stale: false }; }
    const scope = JSON.stringify(config);
    if (configured?.scope !== scope) configured = { scope, load: createFeedLoader(() => allRows<Publication>(supabase(), 'mybrain_publications', '*', ['position', 'id'], AbortSignal.timeout(3000))) };
    return configured.load();
}
