import type { APIRoute } from 'astro';
import { z } from 'zod';
import { mediaPath, parseDocument, renderDocument, type DocumentBlock } from '../../../lib/documents';
import { privateMediaUrl } from '../../../lib/media-server';
import { endpoint, json, readJson, requireEditor } from '../../../lib/server';
import { accessiblePostMarkup } from '../../../lib/content-accessibility';
import { postPaperUrl } from '../../../lib/images/paper';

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
    await resolve(document);
    return json({ html: accessiblePostMarkup(renderDocument(document, urls), body.title || 'Draft preview'), paperUrl: await postPaperUrl() });
});
