import { regenerate } from '../../../../lib/regenerate';
import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import { z } from 'zod';
import { editorGallery, initialSelection, originals, selection, type Candidate } from '../../../../lib/gallery';
import { databaseError, endpoint, HttpError, json, readJson, requireEditor } from '../../../../lib/server';

export const prerender = false;
export const GET: APIRoute = ({ request }) => endpoint(async () => {
    const client = await requireEditor(request);
    const { data, error } = await client.rpc('mybrain_edit_gallery');
    databaseError(error);
    const { revision, draft, unpublished, uploads } = editorGallery.parse(data);
    const selected = new Map((draft ?? initialSelection).map(item => [item.id, item]));
    const bundled = await Promise.all(originals.map(async ({ image, ...item }) => ({
        ...item, width: image.width, height: image.height, prepared: true,
        preview: (await getImage({ src: image, width: Math.min(480, image.width), format: 'webp' })).src,
    })));
    const candidates: Candidate[] = [...uploads.map(({ id, type, prepared }) => ({
        id, prepared, description: '', kind: type.startsWith('video/') ? 'video' : type === 'image/gif' ? 'gif' : 'image',
    })), ...bundled].map(item => ({ ...item, frontpage: false, ...selected.get(item.id) }));
    if (candidates.filter(item => selected.has(item.id)).length !== selected.size) {
        throw new HttpError(503, 'Some gallery files are missing. Reload before editing.');
    }
    return json({ revision, unpublished, candidates, selected: [...selected.keys()] });
});

const input = z.object({ revision: z.number().int().nonnegative(), items: selection, publish: z.boolean() });
export const POST: APIRoute = ({ request }) => endpoint(async () => {
    const client = await requireEditor(request);
    const { revision, items, publish } = input.parse(await readJson(request, 200_000));
    if (publish && items.some(item => !item.description)) throw new HttpError(400, 'Describe each item before publishing.');
    const { data, error } = await client.rpc('mybrain_save_gallery', { p_revision: revision, p_items: items, p_publish: publish });
    if (error?.code === '40001') throw new HttpError(409, 'The gallery changed elsewhere. Reload to review the saved version.');
    if (error?.code === '23514') throw new HttpError(400, 'Check the gallery selection. A file may no longer be available.');
    if (error || data !== revision + 1) throw new HttpError(503, 'Save not confirmed. Reload to check the gallery before trying again.');
    return json({ revision: data, ...(publish ? await regenerate('gallery') : {}) });
});
