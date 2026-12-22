import type { SupabaseClient } from '@supabase/supabase-js';
import { createMediaServer } from './dextery-media/dextery-server';
import type { Asset } from './dextery-media/dextery-media';
import { sharedMediaBlocks, parseDocument, type SharedSource } from './documents';
import { databaseError, HttpError, privilegedSupabase } from './server';
import { sharedVideoBytes } from './shared-upload';

export const MEDIA_BASE = '/api/admin/dextery-media';
const operations = 'mybrain_shared_post_operations';
export const sharedMediaEnabled = () => process.env.DEXTERY_MEDIA_ENABLED === 'true';

export function sharedMediaServer() {
    if (!sharedMediaEnabled()) throw new HttpError(404, 'Shared media is disabled.');
    const origin = process.env.DEXTERY_MEDIA_ORIGIN;
    const token = process.env.DEXTERY_MEDIA_TOKEN;
    if (!origin || !token) throw new HttpError(503, 'Shared media is not configured.');
    return createMediaServer({ origin, token });
}
type Media = ReturnType<typeof sharedMediaServer>;

export function verifyMediaProject(asset: Pick<Asset, 'project' | 'id'>, id = asset.id) {
    if (asset.project !== 'mybrain' || asset.id !== id) throw new HttpError(503, 'Shared media is not configured for this site.');
}

export function matchingAsset(asset: Asset, id: string, kind: 'image' | 'video') {
    if (asset.project !== 'mybrain' || asset.id !== id || !(asset.kind === kind || (kind === 'image' && asset.kind === 'gif'))) {
        throw new HttpError(400, 'Choose a matching file from this site’s media library.');
    }
    if (asset.status !== 'ready' && asset.status !== 'published') throw new HttpError(409, 'Wait for the shared file to finish processing.');
    if (kind === 'video') {
        const metadata = asset.metadata as { duration?: unknown } | undefined;
        if (asset.size > sharedVideoBytes || typeof metadata?.duration !== 'number'
            || !Number.isFinite(metadata.duration) || metadata.duration <= 0 || metadata.duration > 30 * 60) {
            throw new HttpError(400, 'Shared video must have a verified duration of at most 30 minutes and be no larger than 10 GiB.');
        }
    }
    return asset;
}

export function sourceFor(value: { playbackUrl?: string; posterUrl?: string }, id: string, visibility: 'public' | 'preview'): SharedSource {
    function valid(input: string | undefined) {
        if (!input) return false;
        try {
            const url = new URL(input);
            const starts = `/${visibility}/mybrain/${id}/`;
            return (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
                && !url.username && !url.password && !url.hash && url.pathname.startsWith(starts)
                && (visibility === 'preview' ? url.searchParams.has('signature') : !url.search);
        } catch { return false; }
    }
    if (!value.playbackUrl || !valid(value.playbackUrl) || (value.posterUrl && !valid(value.posterUrl))) {
        throw new HttpError(503, 'Shared media returned an invalid playback source.');
    }
    return { playbackUrl: value.playbackUrl, ...(value.posterUrl ? { posterUrl: value.posterUrl } : {}) };
}

export async function previewSharedMedia(id: string, kind: 'image' | 'video', media: Media) {
    matchingAsset(await media.get(id), id, kind);
    const response = await media.proxy(new Request(`https://mybrain.invalid${MEDIA_BASE}/assets/${id}/preview`), MEDIA_BASE);
    if (!response.ok) throw new HttpError(503, 'Private shared media preview is unavailable.');
    return sourceFor(await response.json(), id, 'preview');
}

function placement(post: string, operation: string) { return `mybrain:post:${post}:${operation}`; }

async function eachAsset<T>(assets: T[], action: (asset: T) => Promise<unknown>) {
    // Bound upstream fan-out and settle the entire batch before compensation.
    for (let offset = 0; offset < assets.length; offset += 8) {
        const batch = await Promise.allSettled(assets.slice(offset, offset + 8).map(action));
        const failed = batch.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
    }
}

// Tombstone the exact placement, never the asset: another live post may use it.
// Keep unsuccessful withdrawals durable, including partially completed batches.
export async function withdrawSharedMedia(db: SupabaseClient, media: Media, operationId?: string) {
    const expired = new Date(Date.now() - 5 * 60_000).toISOString();
    const expiredResult = await db.from(operations).update({ state: 'retired' }).eq('state', 'preparing').lt('created_at', expired);
    databaseError(expiredResult.error);
    const query = db.from(operations).select('id,post_id,asset_ids').eq('state', 'retired');
    const { data, error } = await (operationId ? query.eq('id', operationId) : query.order('created_at').limit(10));
    databaseError(error);
    let pending = false;
    for (const row of data ?? []) {
        try {
            await eachAsset(row.asset_ids as string[], async id => {
                verifyMediaProject(await media.get(id), id);
                verifyMediaProject(await media.unpublish(id, placement(row.post_id, row.id)), id);
            });
            const removed = await db.from(operations).delete().eq('id', row.id).eq('state', 'retired');
            databaseError(removed.error);
        } catch { pending = true; }
    }
    const remaining = await db.from(operations).select('id').eq('state', 'retired').limit(1);
    databaseError(remaining.error);
    return pending || Boolean(remaining.data?.length);
}

export async function publishSharedPost(editor: SupabaseClient, body: { id: string; revision: number; action: 'publish' | 'hide' }) {
    // Only read the saved draft. Request data cannot choose an upstream asset or
    // supply delivery URLs. The commit RPC checks the revision again under lock.
    const [draft, publication] = await Promise.all([
        editor.from('mybrain_drafts').select('document,revision').eq('id', body.id).maybeSingle(),
        editor.from('mybrain_publications').select('*').eq('id', body.id).maybeSingle(),
    ]);
    databaseError(draft.error);
    databaseError(publication.error);
    if (!draft.data) throw new HttpError(404, 'Entry not found.');
    if (draft.data.revision !== body.revision) databaseError({ code: '40001' });
    const document = body.action === 'publish' ? draft.data.document : null;
    const assets = sharedMediaBlocks(document ? parseDocument(document) : []);
    const previous = Object.keys(publication.data?.shared_media ?? {}).length > 0;
    if (!assets.size && !previous) {
        const result = await editor.rpc('mybrain_publish', { p_id: body.id, p_expected_revision: body.revision, p_action: body.action });
        databaseError(result.error);
        return result.data;
    }
    const media = sharedMediaServer();
    const db = privilegedSupabase();
    const operationId = assets.size ? crypto.randomUUID() : null;
    const sources: Record<string, SharedSource> = {};
    if (operationId) {
        await eachAsset([...assets.values()], async ({ id, kind }) => matchingAsset(await media.get(id), id, kind));
        const reserved = await db.from(operations).insert({ id: operationId, post_id: body.id, asset_ids: [...assets.values()].map(({ id }) => id) });
        databaseError(reserved.error);
    }
    try {
        if (operationId) {
            await eachAsset([...assets], async ([path, { id }]) => {
                const value = await media.publish(id, placement(body.id, operationId));
                if (value.status !== 'published' || value.project !== 'mybrain' || value.id !== id) throw new HttpError(503, 'Shared media publication could not be confirmed.');
                sources[path] = sourceFor(value, id, 'public');
            });
        }
        const result = await db.rpc('mybrain_commit_shared_post', {
            p_id: body.id, p_expected_revision: body.revision, p_action: body.action,
            p_operation: operationId, p_sources: sources,
        });
        databaseError(result.error);
        return { ...result.data, mediaWithdrawalPending: await withdrawSharedMedia(db, media).catch(() => true) };
    } catch (error) {
        if (operationId) {
            // A lost commit response may already be live. The conditional update
            // never retires a committed placement.
            await db.from(operations).update({ state: 'retired' }).eq('id', operationId).eq('state', 'preparing');
            await withdrawSharedMedia(db, media, operationId).catch(() => true);
        }
        throw error;
    }
}
