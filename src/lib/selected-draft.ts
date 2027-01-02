export type PublicationState = 'draft' | 'legacy' | 'published' | 'hidden';
export interface Summary { id: string; title: string; revision: number; legacy_key: string | null; state: PublicationState; hasUnpublishedChanges?: boolean; }
export interface Post extends Summary { document: unknown; legacyHtml: string | null; }
type Request = (path: string, body: unknown, method?: 'DELETE') => Promise<Partial<Post> & {
    deleted?: boolean; refreshPending?: boolean; mediaWithdrawalPending?: boolean;
}>;

// The editor's frequently changing document stays outside the render snapshot.
// A selection generation also distinguishes leaving and returning to the same ID.
// The UI serializes save/publish/hide commands; edits may arrive during any await.
export function createSelectedDraft(request: Request) {
    let snapshot: { post: Post | null; dirty: boolean; posts: Summary[]; deletionUncertain: boolean } = { post: null, dirty: false, posts: [], deletionUncertain: false };
    const unavailable = new Set<string>();
    let document: unknown = null;
    let version = 0, selection = 0;
    function inventory(next: Post) {
        if (unavailable.has(next.id)) return;
        const posts = snapshot.posts.some((item) => item.id === next.id)
            ? snapshot.posts.map((item) => item.id === next.id ? next : item) : [next, ...snapshot.posts];
        snapshot = { ...snapshot, posts };
    }
    function acknowledge(next: Post, generation: number, sentVersion: number, saved: boolean) {
        if (unavailable.has(next.id)) return;
        inventory(next);
        if (generation !== selection) return;
        const unchanged = sentVersion === version;
        snapshot = { ...snapshot, post: { ...next, title: unchanged ? next.title : snapshot.post!.title },
            dirty: saved && unchanged ? false : snapshot.dirty };
    }
    async function save() {
        const post = snapshot.post;
        if (!post) return;
        assertWritable(post);
        const sentVersion = version, generation = selection;
        const sentDocument = structuredClone(document);
        const saved = await request('posts', { id: post.id, revision: post.revision, title: post.title, document: sentDocument });
        const next = { ...post, document: sentDocument, ...saved, hasUnpublishedChanges: post.state === 'published' || post.hasUnpublishedChanges };
        acknowledge(next, generation, sentVersion, true);
        return next;
    }
    function assertWritable(post: Post) {
        if (unavailable.has(post.id)) throw new Error('Reload this page to check deletion before taking any further action on this entry.');
    }
    return {
        get snapshot() { return snapshot; },
        get document() { return document; },
        get version() { return version; },
        setInventory(posts: Summary[]) { snapshot = { ...snapshot, posts: posts.filter((post) => !unavailable.has(post.id)) }; },
        select(post: Post | null) {
            if (post) assertWritable(post);
            selection++; version++; document = post?.document ?? null;
            snapshot = { ...snapshot, post, dirty: false, deletionUncertain: false };
        },
        change(change: { document: unknown } | { title: string }) {
            if (!snapshot.post) return;
            version++;
            if ('document' in change) document = change.document;
            if ('title' in change) snapshot = { ...snapshot, post: { ...snapshot.post, title: change.title }, dirty: true };
            else if (!snapshot.dirty) snapshot = { ...snapshot, dirty: true };
        },
        // Preserve the latest editor document across a session-driven remount.
        retainDocument() { if (snapshot.post) snapshot = { ...snapshot, post: { ...snapshot.post, document } }; },
        save,
        async publish() {
            const post = snapshot.post;
            if (!post) return;
            assertWritable(post);
            const sentVersion = version, generation = selection;
            const saved = snapshot.dirty || !post.revision ? await save() : post;
            if (!saved) return;
            assertWritable(saved);
            if (version !== sentVersion) throw new Error('The text changed while saving. Your draft is retained; publish again to include the latest changes.');
            let result;
            try { result = await request('publish', { id: saved.id, revision: saved.revision, action: 'publish' }); }
            catch (failure) { throw new Error(`Draft saved. Publishing could not be confirmed; check the live version before retrying. ${failure instanceof Error ? failure.message : ''}`); }
            acknowledge({ ...saved, ...result, hasUnpublishedChanges: false }, generation, sentVersion, false);
            let message = result.refreshPending
                ? 'Published in the CMS. The public page may still show the previous version. Check it before sharing.'
                : 'Published. The live site now shows this version.';
            if (version !== sentVersion) message += ' Your newer local edits are not published yet.';
            return result.mediaWithdrawalPending ? `${message} Previous file withdrawal is pending; check media withdrawals in Media.` : message;
        },
        async hide() {
            const post = snapshot.post;
            if (!post) return;
            assertWritable(post);
            const sentVersion = version, generation = selection;
            const result = await request('publish', { id: post.id, revision: post.revision, action: 'hide' });
            acknowledge({ ...post, ...result, hasUnpublishedChanges: false }, generation, sentVersion, false);
            const message = result.refreshPending
                ? 'Unpublished in the CMS. The entry may still be visible on the public page. Check it now.'
                : 'Unpublished. Your saved draft is retained.';
            return result.mediaWithdrawalPending ? `${message} File withdrawal is pending; check media withdrawals in Media.` : message;
        },
        async deletePost() {
            const post = snapshot.post;
            if (!post) return;
            assertWritable(post);
            if (post.state === 'published' || post.state === 'legacy') throw new Error('Unpublish this entry before deleting it.');
            if (snapshot.dirty) throw new Error('Save your draft before deleting it.');
            unavailable.add(post.id);
            try {
                const result = await request(`posts/${post.id}`, { revision: post.revision, confirmationTitle: post.title }, 'DELETE');
                if (result.id !== post.id || result.deleted !== true) throw new Error('Invalid deletion acknowledgement');
            } catch {
                snapshot = { ...snapshot, deletionUncertain: snapshot.post?.id === post.id };
                throw new Error('Deletion could not be confirmed. Reload this page to check the saved entries before doing anything else. Do not retry or save this entry.');
            }
            snapshot = { ...snapshot, posts: snapshot.posts.filter((item) => item.id !== post.id) };
            if (snapshot.post?.id === post.id) {
                selection++; version++; document = null;
                snapshot = { ...snapshot, post: null, dirty: false, deletionUncertain: false };
            }
        },
    };
}
