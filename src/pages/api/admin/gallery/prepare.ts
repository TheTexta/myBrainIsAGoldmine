import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getMedia, storage } from '../../../../lib/media-server';
import { databaseError, endpoint, HttpError, json, privilegedSupabase, readJson, requireEditor } from '../../../../lib/server';
import { verifyVideo } from '../../../../lib/video-server';

export const prerender = false;
const input = z.object({ id: z.uuid(), frame: z.base64().max(524288).optional() });
export const POST: APIRoute = ({ request }) => endpoint(async () => {
    const client = await requireEditor(request);
    const { id, frame } = input.parse(await readJson(request, 530_000));
    const media = await getMedia(client, id);
    const store = storage();
    if (media.state !== 'ready' || !media.sha256 || (media.ownership_verified && media.storage_scope !== store.scope)) {
        throw new HttpError(409, 'This upload is not available for the gallery.');
    }
    const object = await store.client.send(new GetObjectCommand({ Bucket: store.bucket, Key: media.object_key }));
    if (!object.Body || object.ContentLength !== media.size_bytes) throw new HttpError(409, 'The original file changed.');
    const bytes = await object.Body.transformToByteArray();
    if (createHash('sha256').update(bytes).digest('hex') !== media.sha256) throw new HttpError(409, 'The original file changed.');
    const video = media.content_type.startsWith('video/');
    const clip = video ? await verifyVideo(bytes, media.content_type, true) : undefined;
    if (video && (!clip || !frame)) throw new HttpError(400, 'Preview the video to create its still image.');
    const { width, height } = clip ?? (await sharp(bytes).metadata()).autoOrient;
    // Decode and re-encode the browser's video frame. Only the original supplies
    // the playback dimensions and duration. GIF posters use the first frame.
    let poster: string | null = null;
    if (clip || media.content_type === 'image/gif') {
        const still = clip ? Buffer.from(frame!, 'base64') : bytes;
        poster = (await sharp(still, { limitInputPixels: clip ? 512 * 512 : 100_000_000 })
            .resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer()).toString('base64');
    }
    const { error } = await privilegedSupabase().rpc('mybrain_prepare_gallery_asset', {
        p_id: id, p_sha256: media.sha256, p_width: width, p_height: height, p_duration: clip?.duration ?? null, p_poster: poster,
    });
    databaseError(error);
    return json({ id });
});
