import { mediaPath } from './documents';

// Only public rendering changes. Stored documents, the anonymous origin routes
// and private editor URLs must stay independent of the Worker.
export function publicMediaUrl(path: string, origin: string, poster = false): string {
    if (!mediaPath.test(path)) return path;
    const source = poster ? path.replace('/media/', '/gallery-poster/') : path;
    if (process.env.MYBRAIN_SHARED_MEDIA !== '1' || origin !== 'https://my-brain-is-a-goldmine.vercel.app') return source;
    return `https://media.dextery.dev/mybrain${source}`;
}
