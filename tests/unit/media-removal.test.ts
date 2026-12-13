import { createHash } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { describe, it, expect, vi } from 'vitest';
import { removeManagedObjects } from '../../src/lib/media-removal';
import type { Media } from '../../src/lib/media-server';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bytes = Buffer.from('synthetic object bytes');
const scope = 'a'.repeat(64);
const media: Media = { id, content_type: 'image/png', size_bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    state: 'ready', upload_key: `incoming/${id}`, object_key: `originals/${id}.png`,
    ownership_verified: true, storage_scope: scope, ever_public: false, removal_state: 'deleting' };
function storage(options: { wrongHash?: boolean; headError?: boolean; uncertainDelete?: boolean; noIncoming?: boolean; missingOriginal?: boolean } = {}) {
    const objects = new Set([media.object_key, ...(!options.noIncoming ? [media.upload_key] : [])]);
    const removed: string[] = [];
    const send = vi.fn(async (command) => {
        const key = command.input.Key as string;
        if (command instanceof GetObjectCommand) {
            if (options.missingOriginal) throw { $metadata: { httpStatusCode: 404 } };
            return { ContentType: 'image/png', ContentLength: bytes.length,
                Body: { transformToByteArray: async () => options.wrongHash ? Buffer.from('wrong bytes') : bytes } };
        }
        if (command instanceof HeadObjectCommand) {
            if (options.headError) throw new Error('Inspection unavailable');
            if (!objects.has(key)) throw { $metadata: { httpStatusCode: 404 } };
            return { ContentLength: bytes.length };
        }
        if (command instanceof DeleteObjectCommand) {
            removed.push(key);
            objects.delete(key);
            if (options.uncertainDelete) throw new Error('Response lost after removal');
            return {};
        }
        throw new Error('Unexpected storage operation');
    });
    return { send, removed, objects };
}
describe('verified managed object removal', () => {
    it('removes only the exact original/incoming keys after readback and verifies absence', async () => {
        const store = storage();
        await removeManagedObjects(media, store as any, 'isolated-test-bucket', scope);
        expect(store.removed).toEqual([media.object_key, media.upload_key]);
        expect(store.objects.size).toBe(0);
        expect(store.send.mock.calls.every(([command]) => command.input.Bucket === 'isolated-test-bucket')).toBe(true);
    });
    it('accepts an already absent incoming object, not an unverified original', async () => {
        const store = storage({ noIncoming: true });
        await removeManagedObjects(media, store as any, 'test', scope);
        expect(store.removed).toEqual([media.object_key]);
    });
    it('makes no destructive call on incomplete ownership, publication history or noncanonical keys', async () => {
        for (const change of [{ ownership_verified: false }, { ever_public: true }, { removal_state: 'active' as const },
            { sha256: null }, { storage_scope: 'other storage target' }, { upload_key: 'bundled/image.png' }, { object_key: 'another-site/original.png' }]) {
            const store = storage();
            await expect(removeManagedObjects({ ...media, ...change }, store as any, 'test', scope)).rejects.toThrow('could not be verified');
            expect(store.removed).toEqual([]);
            expect(store.send).not.toHaveBeenCalled();
        }
    });
    it('preserves all objects on checksum mismatch or incomplete inspection', async () => {
        for (const options of [{ wrongHash: true }, { headError: true }]) {
            const store = storage(options);
            await expect(removeManagedObjects(media, store as any, 'test', scope)).rejects.toBeInstanceOf(Error);
            expect(store.removed).toEqual([]);
        }
    });
    it('does not retry a partial or uncertain removal', async () => {
        const store = storage({ uncertainDelete: true });
        await expect(removeManagedObjects(media, store as any, 'test', scope)).rejects.toThrow('Response lost');
        expect(store.removed).toEqual([media.object_key]);
        expect(store.objects.has(media.upload_key)).toBe(true);
    });
    it('does not mistake a missing original for a verified successful removal', async () => {
        const store = storage({ missingOriginal:true });
        await expect(removeManagedObjects(media,store as any,'test',scope)).rejects.toMatchObject({ $metadata:{ httpStatusCode:404 } });
        expect(store.removed).toEqual([]);
    });
});
