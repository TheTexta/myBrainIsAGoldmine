// Injected into server code at build time alongside the adapter's ISR config.
declare const __MYBRAIN_ISR_TOKEN__: string;

export async function regenerate(scope: 'posts' | 'gallery', token = __MYBRAIN_ISR_TOKEN__) {
    if (!token) return {}; // Node and development render on each request.
    const paths = ['/', '/index.html'];
    if (scope === 'gallery') paths.push('/gallery', '/gallery/');
    try {
        const preview = process.env.VERCEL_ENV === 'preview';
        const host = preview ? process.env.VERCEL_URL : process.env.VERCEL_PROJECT_PRODUCTION_URL;
        const origin = (!preview && process.env.SITE_URL) || (host && `https://${host}`);
        if (!origin) throw new Error('Missing deployment origin');
        const url = new URL(origin);
        if (url.protocol !== 'https:') throw new Error('Expected HTTPS');
        // Never forward the editor's session or take the destination from Host.
        const results = await Promise.allSettled(paths.map(async path => {
            const response = await fetch(new URL(path, url.origin), {
                headers: { 'x-prerender-revalidate': token },
                redirect: 'error', signal: AbortSignal.timeout(12_000),
            });
            await response.arrayBuffer();
            return response.status === 200 && response.headers.get('content-type')?.includes('text/html');
        }));
        if (results.every(result => result.status === 'fulfilled' && result.value)) return {};
    } catch { /* The database has committed. Never report this as a failed write. */ }
    console.warn('Static page refresh incomplete', scope);
    return { refreshPending: true };
}
