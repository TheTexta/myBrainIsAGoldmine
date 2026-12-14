import type { APIRoute } from 'astro';
import { z } from 'zod';
import { databaseError, endpoint, HttpError, supabase } from '../../lib/server';

export const prerender = false;
export const GET: APIRoute = ({ params }) => endpoint(async () => {
    const { data, error } = await supabase().rpc('mybrain_gallery_poster', { p_id: z.uuid().parse(params.id) });
    databaseError(error);
    if (!data) throw new HttpError(404, 'Poster not found.');
    return new Response(Buffer.from(data, 'base64'), { headers: {
        'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } });
});
