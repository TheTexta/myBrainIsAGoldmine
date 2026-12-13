import type { APIRoute } from 'astro';
import { z } from 'zod';
import { publicMedia } from '../../lib/media-server';
import { databaseError, endpoint, HttpError, supabase } from '../../lib/server';

export const prerender = false;
function byteRange(header: string, size: number) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
    if (!match || (!match[1] && !match[2])) return null;
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    return start <= end ? { start, end } : null;
}

export const GET: APIRoute = ({ params, request }) => endpoint(async () => {
    const id = z.uuid().parse(params.id);
    const { data, error } = await supabase().rpc('mybrain_public_media', { p_id: id });
    databaseError(error);
    const media = data?.[0];
    if (!media) throw new HttpError(404, 'Media not found.');
    const headers = new Headers({
        'Content-Type': media.content_type, 'Content-Length': String(media.size_bytes),
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'",
    });
    let range: string | undefined;
    if (media.content_type.startsWith('video/')) {
        headers.set('Accept-Ranges', 'bytes');
        const requested = request.headers.get('range');
        if (requested && !request.headers.has('if-range')) {
            const part = byteRange(requested, media.size_bytes);
            if (!part) {
                headers.set('Content-Range', `bytes */${media.size_bytes}`);
                headers.set('Content-Length', '0');
                return new Response(null, { status: 416, headers });
            }
            range = `bytes=${part.start}-${part.end}`;
            headers.set('Content-Range', `bytes ${part.start}-${part.end}/${media.size_bytes}`);
            headers.set('Content-Length', String(part.end - part.start + 1));
        }
    }
    const object = await publicMedia(media.object_key, range);
    if (!object.Body) throw new HttpError(404, 'Media not found.');
    if (range && object.ContentRange !== headers.get('Content-Range')) throw new HttpError(502, 'Video range unavailable.');
    return new Response(object.Body.transformToWebStream() as ReadableStream, { status: range ? 206 : 200, headers });
});
