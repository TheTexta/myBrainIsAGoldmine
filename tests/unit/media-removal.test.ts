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
function storage(options: { wrongHash?: boolean; headError?: boolean; uncertainDelete?: boolean; noIncoming?: boolean; missingOriginal?: boolean;
    missingEtag?: 'original' | 'incoming'; changeBeforeDelete?: string; notFoundName?: string; lateIncoming?: boolean } = {}) {
    const objects = new Map<string,string>([[media.object_key, '"original-1"']]);
    if (!options.noIncoming) objects.set(media.upload_key, '"incoming-1"');
    const removed: string[] = [];
    const send = vi.fn(async (command) => {
        const key = command.input.Key as string;
        if (command instanceof GetObjectCommand) {
            if (options.missingOriginal) throw { $metadata: { httpStatusCode: 404 } };
            return { ContentType: 'image/png', ContentLength: bytes.length, ETag: options.missingEtag === 'original' ? undefined : objects.get(key),
                Body: { transformToByteArray: async () => options.wrongHash ? Buffer.from('wrong bytes') : bytes } };
        }
        if (command instanceof HeadObjectCommand) {
            if (options.headError) throw new Error('Inspection unavailable');
            if (!objects.has(key)) throw { name: options.notFoundName ?? 'NotFound', $metadata: { httpStatusCode: 404 } };
            return { ContentLength: bytes.length, ETag: options.missingEtag === 'incoming' && key === media.upload_key ? undefined : objects.get(key) };
        }
        if (command instanceof DeleteObjectCommand) {
            if (options.changeBeforeDelete === key) objects.set(key, '"replacement-version"');
            if (!command.input.IfMatch || command.input.IfMatch !== objects.get(key)) throw { $metadata: { httpStatusCode: 412 } };
            removed.push(key);
            objects.delete(key);
            if (options.lateIncoming) objects.set(media.upload_key, '"new"');
            if (options.uncertainDelete) throw new Error('Response lost after removal');
            return {};
        }
        throw new Error('Unexpected storage operation');
    });
    // This double handles only the three S3 commands used by removal.
    const client = { send } as unknown as Parameters<typeof removeManagedObjects>[1];
    return { client, send, removed, objects };
}
describe('verified managed object removal', () => {
    it('removes only the exact original/incoming keys after readback and verifies absence', async () => {
        const store = storage();
        await removeManagedObjects(media, store.client, 'isolated-test-bucket', scope);
        expect(store.removed).toEqual([media.object_key, media.upload_key]);
        expect(store.objects.size).toBe(0);
        expect(store.send.mock.calls.every(([command]) => command.input.Bucket === 'isolated-test-bucket')).toBe(true);
        expect(store.send.mock.calls.filter(([command]) => command instanceof DeleteObjectCommand).map(([command]) => command.input.IfMatch))
            .toEqual(['"original-1"','"incoming-1"']);
    });
    it('accepts an already absent incoming object, not an unverified original', async () => {
        const store = storage({ noIncoming: true });
        await removeManagedObjects(media, store.client, 'test', scope);
        expect(store.removed).toEqual([media.object_key]);
    });
    it('does not treat a missing bucket as an absent incoming object', async () => {
        const store = storage({ noIncoming: true, notFoundName: 'NoSuchBucket' });
        await expect(removeManagedObjects(media, store.client, 'test', scope)).rejects.toMatchObject({ name: 'NoSuchBucket' });
        expect(store.removed).toEqual([]);
    });
    it('does not remove or silently accept a late incoming object', async () => {
        const store = storage({ noIncoming: true, lateIncoming: true });
        await expect(removeManagedObjects(media, store.client, 'test', scope)).rejects.toThrow('appeared during removal');
        expect(store.removed).toEqual([media.object_key]);
        expect(store.objects.get(media.upload_key)).toBe('"new"');
    });
    it('makes no destructive call on incomplete ownership, publication history or noncanonical keys', async () => {
        for (const change of [{ ownership_verified: false }, { ever_public: true }, { removal_state: 'active' as const },
            { sha256: null }, { storage_scope: 'other storage target' }, { upload_key: 'bundled/image.png' }, { object_key: 'another-site/original.png' }]) {
            const store = storage();
            await expect(removeManagedObjects({ ...media, ...change }, store.client, 'test', scope)).rejects.toThrow('could not be verified');
            expect(store.removed).toEqual([]);
            expect(store.send).not.toHaveBeenCalled();
        }
    });
    it('preserves all objects on checksum mismatch or incomplete inspection', async () => {
        for (const options of [{ wrongHash: true }, { headError: true }]) {
            const store = storage(options);
            await expect(removeManagedObjects(media, store.client, 'test', scope)).rejects.toBeInstanceOf(Error);
            expect(store.removed).toEqual([]);
        }
    });
    it('does not retry a partial or uncertain removal', async () => {
        const store = storage({ uncertainDelete: true });
        await expect(removeManagedObjects(media, store.client, 'test', scope)).rejects.toThrow('Response lost');
        expect(store.removed).toEqual([media.object_key]);
        expect(store.objects.has(media.upload_key)).toBe(true);
    });
    it('does not mistake a missing original for a verified successful removal', async () => {
        const store = storage({ missingOriginal:true });
        await expect(removeManagedObjects(media,store.client,'test',scope)).rejects.toMatchObject({ $metadata:{ httpStatusCode:404 } });
        expect(store.removed).toEqual([]);
    });
    it('refuses a missing ETag on either existing object before deleting either file', async () => {
        for (const missingEtag of ['original','incoming'] as const) {
            const store = storage({ missingEtag });
            await expect(removeManagedObjects(media,store.client,'test',scope)).rejects.toThrow('versions could not be pinned');
            expect(store.removed).toEqual([]);
            expect(store.send.mock.calls.filter(([command]) => command instanceof DeleteObjectCommand)).toHaveLength(0);
            expect(store.objects.size).toBe(2);
        }
    });
    it('preserves changed original/incoming versions with conditional deletion and never retries a precondition failure', async () => {
        for (const key of [media.object_key,media.upload_key]) {
            const store = storage({ changeBeforeDelete:key });
            await expect(removeManagedObjects(media,store.client,'test',scope)).rejects.toMatchObject({ $metadata:{ httpStatusCode:412 } });
            expect(store.objects.get(key)).toBe('"replacement-version"');
            const attempts = store.send.mock.calls.filter(([command]) => command instanceof DeleteObjectCommand);
            expect(attempts.filter(([command]) => command.input.Key === key)).toHaveLength(1);
            expect(store.removed).toEqual(key === media.object_key ? [] : [media.object_key]);
        }
    });
});
