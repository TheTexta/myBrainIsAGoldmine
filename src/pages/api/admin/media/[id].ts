import type { APIRoute } from 'astro';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { completeUpload, getMedia, privateMediaUrl, storage, type Media } from '../../../../lib/media-server';
import { removeManagedObjects } from '../../../../lib/media-removal';
import { databaseError, endpoint, HttpError, json, privilegedSupabase, readJson, requireEditor } from '../../../../lib/server';

export const prerender = false;
export const GET: APIRoute = ({ request, params }) => endpoint(async () => {
    const client = await requireEditor(request);
    const id = z.uuid().parse(params.id);
    return json({ url: await privateMediaUrl(client, `/media/${id}`) });
});
export const POST: APIRoute = ({ request, params }) => endpoint(async () => {
    const client = await requireEditor(request);
    await readJson(request, 4096);
    const id = z.uuid().parse(params.id);
    await completeUpload(await getMedia(client, id), client);
    return json({ url: `/media/${id}` });
});

const deletion = z.object({ revision: z.number().int().nonnegative(), confirmationId: z.uuid() }).strict();
export const DELETE: APIRoute = ({ request, params }) => endpoint(async () => {
    const client = await requireEditor(request);
    const id = z.uuid().parse(params.id);
    const body = deletion.parse(await readJson(request, 4096));
    if (body.confirmationId !== id) throw new HttpError(400, 'Confirm the exact image before removal.');
    // Fail before claiming if local server configuration is absent.
    const store = storage(1); // Never let the SDK retry an uncertain destructive write.
    const privileged = privilegedSupabase();
    const operation = randomUUID();
    const claimed = await client.rpc('mybrain_claim_media_delete', { p_id: id, p_expected_revision: body.revision, p_operation: operation });
    if (claimed.error) throw new HttpError(409, 'This image changed, is used or cannot be safely removed. Refresh Media to inspect it.');
    try {
        await removeManagedObjects(claimed.data as Media, store.client, store.bucket, store.scope);
        const finished = await privileged.rpc('mybrain_finish_media_delete', { p_id: id, p_operation: operation });
        databaseError(finished.error);
    } catch {
        throw new HttpError(503, 'Removal is incomplete or could not be confirmed. Do not retry. Refresh Media; the file is protected pending operator review.');
    }
    return json({ id, deleted: true });
});
