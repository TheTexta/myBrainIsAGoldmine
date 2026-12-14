import type { ImageMetadata } from 'astro';
import { z } from 'zod';
import provenance from '../assets/floating-images/provenance.json';
import { floatingMediaDescriptions } from './floating-media-descriptions';
import { publicConfig, supabase } from './server';

const assets = import.meta.glob<ImageMetadata>('../assets/floating-images/*.{jpg,png}', { eager: true, import: 'default' });
export const originals = provenance.items.map(item => ({
    id: `original:${item.id}`, kind: item.kind, description: floatingMediaDescriptions[item.id]!,
    image: assets[`../assets/floating-images/${item.file}`]!,
    source: item.videoFile || item.animatedFile ? `/floating-media/${item.videoFile || item.animatedFile}` : undefined,
}));
const byId = new Map(originals.map(item => [item.id, item]));
export const initialSelection = originals.map(({ id, description }) => ({ id, description, frontpage: true }));
const originalId = z.string().refine(id => byId.has(id));
const entry = z.object({ id: z.union([originalId, z.uuid()]), description: z.string().trim().max(300), frontpage: z.boolean() });
export const selection = z.array(entry).max(100);
export type Selection = z.infer<typeof entry>;
export const editorGallery = z.object({
    revision: z.number().int().nonnegative(), draft: selection.nullable(), unpublished: z.boolean(),
    uploads: z.array(z.object({ id: z.uuid(), type: z.string(), prepared: z.boolean() })),
});
export type Candidate = Selection & {
    kind: string; prepared: boolean; preview?: string; source?: string; width?: number; height?: number;
};
export interface GalleryEditorData { revision: number; unpublished: boolean; candidates: Candidate[]; selected: string[]; }

const published = z.object({ items: z.array(z.union([
    entry.extend({ id: originalId }),
    entry.extend({ id: z.uuid(), width: z.number().int().positive(), height: z.number().int().positive(),
        kind: z.enum(['image', 'gif', 'video']) }),
])).nullable() });

export async function loadGallery(): Promise<z.infer<typeof published>['items']> {
    if (!publicConfig()) return initialSelection;
    try {
        const { data, error } = await supabase().rpc('mybrain_public_gallery').abortSignal(AbortSignal.timeout(4000));
        if (!error) return published.parse(data).items ?? initialSelection;
    } catch { /* A failed read must never restore a withdrawn selection. */ }
    return null;
}

export function resolveGallery(items: NonNullable<Awaited<ReturnType<typeof loadGallery>>>, gallery: boolean) {
    return items.filter(item => gallery || item.frontpage).map(item => {
        const original = byId.get(item.id);
        if (original) return { ...original, id: item.id.slice('original:'.length), description: item.description,
            width: original.image.width, height: original.image.height };
        if (!('kind' in item)) throw new Error('Missing gallery metadata');
        return { ...item, image: undefined, source: `/media/${item.id}` };
    });
}
