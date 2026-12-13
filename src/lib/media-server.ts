import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { mediaPath, uploadLimit } from './documents';
import { databaseError, HttpError, privilegedSupabase } from './server';

export interface Media {
    id: string; upload_key: string; object_key: string; content_type: string;
    size_bytes: number; sha256: string | null; state: 'pending' | 'ready';
    revision?: number; ownership_verified?: boolean; ever_public?: boolean;
    storage_scope?: string;
    removal_state?: 'active' | 'deleting' | 'deleted';
}

export function storage(maxAttempts?: number) {
    const endpoint = import.meta.env.R2_ENDPOINT || process.env.R2_ENDPOINT;
    const bucket = import.meta.env.R2_BUCKET || process.env.R2_BUCKET;
    const accessKeyId = import.meta.env.R2_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = import.meta.env.R2_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY;
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new HttpError(503, 'Media storage is not configured yet.');
    const scope = createHash('sha256').update(JSON.stringify([new URL(endpoint).href, bucket])).digest('hex');
    return { bucket, scope, client: new S3Client({ endpoint, region: 'auto', forcePathStyle: true, ...(maxAttempts ? { maxAttempts } : {}), credentials: { accessKeyId, secretAccessKey } }) };
}

export function imageType(bytes: Uint8Array): string | null {
    const buffer = Buffer.from(bytes);
    if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
    if (/^GIF8[79]a$/.test(buffer.subarray(0, 6).toString('ascii'))) return 'image/gif';
    if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
    return null;
}

export async function getMedia(client: SupabaseClient, id: string): Promise<Media> {
    const { data, error } = await client.from('mybrain_media').select('*').eq('id', id).maybeSingle();
    databaseError(error);
    if (!data) throw new HttpError(404, 'Media not found.');
    if (data.removal_state && data.removal_state !== 'active') throw new HttpError(409, 'This file is removed or awaiting removal review.');
    return data as Media;
}

// A missing bucket or unknown endpoint response is not evidence about a key.
export function isMissingObject(error: unknown) {
    const failure = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    return failure?.$metadata?.httpStatusCode === 404 && (failure.name === 'NotFound' || failure.name === 'NoSuchKey');
}

export async function uploadUrl(media: Media, editor: SupabaseClient): Promise<string> {
    // Check server-only completion credentials before issuing any upload capability.
    const privileged = privilegedSupabase();
    const { client, bucket, scope } = storage();
    // A newly reserved UUID is not ownership evidence for pre-existing orphan
    // keys. Verify both keys absent before issuing its first write capability.
    for (const key of [media.upload_key, media.object_key]) {
        try {
            await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
            throw new HttpError(409, 'This storage identity already exists. Keep it for review and reserve a new upload.');
        } catch (error) {
            if (!isMissingObject(error)) throw error;
        }
    }
    const attested = await privileged.rpc('mybrain_attest_media_ownership', { p_id: media.id, p_storage_scope: scope });
    databaseError(attested.error);
    const signingDate = new Date();
    const { error } = await editor.rpc('mybrain_media_upload_lease', { p_id: media.id, p_expires_at: new Date(signingDate.getTime() + 660_000).toISOString() });
    databaseError(error);
    return getSignedUrl(client, new PutObjectCommand({ Bucket: bucket, Key: media.upload_key,
        ContentType: media.content_type, ContentLength: media.size_bytes }), { expiresIn: 600, signingDate });
}

export async function privateMediaUrl(client: SupabaseClient, url: string, kind?: 'video' | 'image'): Promise<string> {
    const match = mediaPath.exec(url);
    if (!match) throw new HttpError(400, 'Invalid media path.');
    const media = await getMedia(client, match[1]!);
    if (media.state !== 'ready') throw new HttpError(409, 'This file is still uploading.');
    if (kind && !media.content_type.startsWith(`${kind}/`)) throw new HttpError(400, 'The file does not match the block type.');
    const store = storage();
    if (media.ownership_verified && media.storage_scope !== store.scope) throw new HttpError(409, 'Storage configuration changed. Preserve this upload for operator review.');
    return getSignedUrl(store.client, new GetObjectCommand({ Bucket: store.bucket, Key: media.object_key }), { expiresIn: 300 });
}

export async function completeUpload(media: Media, editor: SupabaseClient): Promise<void> {
    if (media.state === 'ready') return;
    const privileged = privilegedSupabase();
    const { client, bucket, scope } = storage();
    if (media.ownership_verified && media.storage_scope !== scope) throw new HttpError(409, 'Storage configuration changed. Preserve this upload for operator review.');
    const job = randomUUID();
    const started = await editor.rpc('mybrain_begin_media_job', { p_id: media.id, p_job: job });
    databaseError(started.error);
    // A failure deliberately leaves the job unresolved. A later successful
    // retry can finish uploading, but cleanup requires review of the old job.
    const uploaded = await client.send(new GetObjectCommand({ Bucket: bucket, Key: media.upload_key }));
    if (!uploaded.Body || uploaded.ContentLength !== media.size_bytes || media.size_bytes > uploadLimit(media.content_type)) {
        throw new HttpError(400, 'The uploaded file size does not match. Upload it again.');
    }
    const bytes = await uploaded.Body.transformToByteArray();
    if (bytes.length !== media.size_bytes) throw new HttpError(400, 'The upload is incomplete.');
    if (media.content_type.startsWith('video/')) {
        const { verifyVideo } = await import('./video-server');
        await verifyVideo(bytes, media.content_type);
    } else {
        if (imageType(bytes) !== media.content_type) throw new HttpError(400, 'The file bytes do not match the selected image type.');
        try {
            const metadata = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
            if (!metadata.width || !metadata.height || metadata.width * metadata.height * (metadata.pages ?? 1) > 100_000_000) throw new Error('Image dimensions are too large.');
        } catch { throw new HttpError(400, 'Choose a valid image with at most 100 million total pixels, including GIF frames.'); }
    }
    const checksum = createHash('sha256').update(bytes).digest('hex');
    // Seal verified bytes under a key that was never included in a browser PUT URL.
    // Retrying an old signed upload can no longer overwrite a published original.
    try {
        await client.send(new PutObjectCommand({ Bucket: bucket, Key: media.object_key, Body: bytes,
            ContentType: media.content_type, IfNoneMatch: '*', Metadata: { sha256: checksum } }));
    } catch (error) {
        if (!(error && typeof error === 'object' && '$metadata' in error &&
            (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 412)) throw error;
    }
    const sealed = await client.send(new GetObjectCommand({ Bucket: bucket, Key: media.object_key }));
    const readback = createHash('sha256');
    if (!(sealed.Body instanceof Readable)) throw new HttpError(503, 'Could not read the sealed upload.');
    for await (const chunk of sealed.Body) readback.update(chunk);
    if (readback.digest('hex') !== checksum) {
        throw new HttpError(409, 'Original verification failed. Keep the draft and retry with a new upload.');
    }
    const { error } = await privileged.rpc('mybrain_finish_media_job', { p_id: media.id, p_job: job, p_sha256: checksum });
    databaseError(error);
    // Pending/incoming objects are intentionally retained; cleanup is a separate operation.
}

export async function publicMedia(objectKey: string, range?: string) {
    const { client, bucket } = storage();
    return client.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey, Range: range }));
}
