import type { APIRoute } from 'astro';
import { endpoint, json, privilegedSupabase, readJson, requireEditor } from '../../../lib/server';
import { sharedMediaServer, withdrawSharedMedia } from '../../../lib/shared-post-media';

export const prerender = false;
export const POST: APIRoute = ({ request }) => endpoint(async () => {
    await requireEditor(request);
    await readJson(request, 256);
    return json({ mediaWithdrawalPending: await withdrawSharedMedia(privilegedSupabase(), sharedMediaServer()) });
});
