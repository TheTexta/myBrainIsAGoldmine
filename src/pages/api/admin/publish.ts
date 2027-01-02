import { regenerate } from '../../../lib/regenerate';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { databaseError, endpoint, json, readJson, requireEditor } from '../../../lib/server';
import { invalidateFeedCopy } from '../../../lib/feed';
import { publishSharedPost, sharedMediaEnabled } from '../../../lib/shared-post-media';

export const prerender = false;
const input = z.object({ id: z.uuid(), revision: z.number().int().nonnegative(), action: z.enum(['publish', 'hide']) });
export const POST: APIRoute = ({ request }) => endpoint(async () => {
    const client = await requireEditor(request);
    const body = input.parse(await readJson(request, 4096));
    let result;
    if (sharedMediaEnabled()) {
        result = await publishSharedPost(client, body);
    } else {
        const { data, error } = await client.rpc('mybrain_publish', { p_id: body.id, p_expected_revision: body.revision, p_action: body.action });
        databaseError(error);
        result = data;
    }
    if (body.action === 'hide' || result?.mediaWithdrawalPending) invalidateFeedCopy();
    return json({ ...result, ...await regenerate('posts') });
});
