import { createHash } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { isMissingObject, type Media } from './media-server';
import { HttpError } from './server';

// This path deliberately cannot remove published native derivatives. Only a
// tracked, never-public image has a complete derivative set (none).
export async function removeManagedObjects(media: Media, client: Pick<S3Client, 'send'>, bucket: string, scope: string) {
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }[media.content_type];
    if (!extension || !media.ownership_verified || media.ever_public !== false || media.removal_state !== 'deleting'
        || media.storage_scope !== scope || media.state !== 'ready' || !media.sha256 || media.upload_key !== `incoming/${media.id}`
        || media.object_key !== `originals/${media.id}.${extension}`) throw new HttpError(409, 'Storage ownership or derivative coverage could not be verified. No files were removed.');
    const head = async (key: string) => {
        try { return await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })); }
        catch (error) {
            if (isMissingObject(error)) return null;
            throw error;
        }
    };
    const original = await client.send(new GetObjectCommand({ Bucket: bucket, Key: media.object_key }));
    if (original.ContentLength !== media.size_bytes || original.ContentType !== media.content_type) {
        throw new HttpError(409, 'Original metadata does not match. No files were removed.');
    }
    const bytes = await original.Body?.transformToByteArray();
    if (!bytes || bytes.length !== media.size_bytes || original.ContentType !== media.content_type
        || createHash('sha256').update(bytes).digest('hex') !== media.sha256) {
        throw new HttpError(409, 'Original checksum or metadata does not match. No files were removed; operator review is required.');
    }
    // Inspect all owned keys before any destructive call. Upload leases have
    // expired and the database claim blocks all completion/reference writers.
    const incoming = await head(media.upload_key);
    const pinned = (etag?: string) => typeof etag === 'string' && /^"[^"\r\n]+"$/.test(etag);
    if (!pinned(original.ETag) || (incoming && !pinned(incoming.ETag))) {
        throw new HttpError(409, 'Object versions could not be pinned. No files were removed; operator review is required.');
    }
    const objects = [{ key: media.object_key, etag: original.ETag! },
        ...(incoming ? [{ key: media.upload_key, etag: incoming.ETag! }] : [])];
    for (const { key, etag } of objects) {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key, IfMatch: etag }));
        if (await head(key)) throw new HttpError(503, 'File removal could not be verified. Do not retry; operator review is required.');
    }
    if (!incoming && await head(media.upload_key)) throw new HttpError(503, 'An incoming file appeared during removal. Operator review is required.');
}
