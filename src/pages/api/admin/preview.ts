import type { APIRoute } from 'astro';
import { z } from 'zod';
import { mediaPath, parseDocument, renderDocument, sharedMediaBlocks, type DocumentBlock } from '../../../lib/documents';
import { privateMediaUrl } from '../../../lib/media-server';
import { endpoint, json, readJson, requireEditor } from '../../../lib/server';
import { accessiblePostMarkup } from '../../../lib/content-accessibility';
import { postPaperUrl } from '../../../lib/images/paper';
import { previewSharedMedia, sharedMediaServer } from '../../../lib/shared-post-media';

export const prerender = false;
export const POST: APIRoute = ({ request }) => endpoint(async () => {
    const client = await requireEditor(request);
    const body = z.object({ document: z.unknown(), title: z.string().max(200).optional() }).parse(await readJson(request));
    const document = parseDocument(body.document);
    const urls = new Map<string, string>();
    const resolve = async (blocks: DocumentBlock[]): Promise<void> => {
        await Promise.all(blocks.map(async (block) => {
            const path = String(block.props.url ?? '');
            if ((block.type === 'image' || block.type === 'video') && mediaPath.test(path)) {
                urls.set(path, await privateMediaUrl(client, path, block.type));
            }
            await resolve(block.children);
        }));
    };
    const references = sharedMediaBlocks(document);
    const shared = async () => {
        if (!references.size) return undefined;
        const media = sharedMediaServer();
        return new Map(await Promise.all([...references].map(async ([path, { id, kind }]) => [path, await previewSharedMedia(id, kind, media)] as const)));
    };
    const [, sources, paperUrl] = await Promise.all([resolve(document), shared(), postPaperUrl()]);
    return json({ html: accessiblePostMarkup(renderDocument(document, urls, sources), body.title || 'Draft preview'), paperUrl,
        sharedVideo: [...references.values()].some(item => item.kind === 'video') });
});
