import { dev } from 'astro';
import { realpathSync } from 'node:fs';

// Programmatic dev avoids the CLI daemon registry copied from another checkout.
// Only the test runner's owned foreground process/listener is started.
if (process.env.MYBRAIN_OFFLINE_BUILD !== '1' || process.env.PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54329') {
    throw new Error('Development acceptance requires isolated loopback fixtures.');
}
await dev({
    server: { host: '127.0.0.1', port: Number(process.env.PORT) },
    // Shared installed packages are read-only inputs; Vite's cache remains in
    // this checkout's .verify directory via the offline Astro configuration.
    vite: { server: { fs: { allow: [process.cwd(), realpathSync('node_modules')] } } },
});
