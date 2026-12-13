import type { APIRoute } from 'astro';
import { z } from 'zod';
import { legacyEntries } from '../../../../content/legacy';
import { databaseError, endpoint, HttpError, json, readJson, requireEditor } from '../../../../lib/server';
import { hasUnpublishedChanges } from '../../../../lib/publication-state';
import { invalidateFeedCopy } from '../../../../lib/feed';

export const prerender = false;
export const GET: APIRoute = ({ request, params }) => endpoint(async () => {
    const client = await requireEditor(request);
    const id = z.uuid().parse(params.id);
    const { data, error } = await client.from('mybrain_drafts').select('*').eq('id', id).maybeSingle();
    databaseError(error);
    if (!data) throw new HttpError(404, 'Entry not found.');
    const publication = await client.from('mybrain_publications').select('state,published_at').eq('id', id).maybeSingle();
    databaseError(publication.error);
    return json({ ...data, state: publication.data?.state ?? 'draft',
        hasUnpublishedChanges: hasUnpublishedChanges(data.updated_at, publication.data),
        legacyHtml: legacyEntries.find((post) => post.id === id)?.body ?? null });
});

const deletion = z.object({ revision: z.number().int().nonnegative(), confirmationTitle: z.string().min(1).max(200) }).strict();
export const DELETE: APIRoute = ({ request, params }) => endpoint(async () => {
    const client = await requireEditor(request);
    const id = z.uuid().parse(params.id);
    const body = deletion.parse(await readJson(request, 4096));
    const { data, error } = await client.rpc('mybrain_delete_post', {
        p_id: id, p_expected_revision: body.revision, p_confirmation_title: body.confirmationTitle,
    });
    if (error?.code === '23514') throw new HttpError(409, 'Unpublish this entry first, then reload its saved version before deleting.');
    databaseError(error);
    invalidateFeedCopy();
    return json(data);
});
