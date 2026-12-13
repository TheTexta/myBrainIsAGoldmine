import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { uploadLimit } from '../../../../lib/documents';
import { uploadUrl, type Media } from '../../../../lib/media-server';
import { databaseError, endpoint, json, readJson, requireEditor } from '../../../../lib/server';

export const prerender = false;
export const GET: APIRoute = ({ request }) => endpoint(async () => {
    const client = await requireEditor(request);
    const { data, error } = await client.rpc('mybrain_media_inventory');
    databaseError(error);
    return json(data);
});
const input = z.object({ size: z.number().int().positive(), type: z.string() })
    .refine(({ size, type }) => size <= uploadLimit(type));
export const POST: APIRoute = ({ request }) => endpoint(async () => {
    const client = await requireEditor(request);
    const body = input.parse(await readJson(request, 4096));
    const { data, error } = await client.rpc('mybrain_reserve_media', { p_id: randomUUID(), p_size: body.size, p_type: body.type });
    databaseError(error);
    const media = data as Media;
    return json({ id: media.id, url: await uploadUrl(media, client) });
});
