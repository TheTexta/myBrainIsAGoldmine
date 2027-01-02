import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const flags = process.argv.slice(2);
if (flags.some((flag) => !['--fast', '--build-only'].includes(flag)) || flags.length > 1) {
    console.error('Usage: npm run verify [-- --fast] or npm run build:offline');
    process.exit(1);
}
const root = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env, MYBRAIN_OFFLINE_BUILD: '1', ASTRO_TELEMETRY_DISABLED: '1' };
for (const key of Object.keys(env)) {
    if (/^(?:PUBLIC_SUPABASE_|SUPABASE_|R2_|VERCEL(?:_|$)|SITE_URL$|NODE_OPTIONS$)/.test(key)) delete env[key];
}
// Also shadow public configuration in Vite. The offline config disables .env loading.
Object.assign(env, { PUBLIC_SUPABASE_URL: '', PUBLIC_SUPABASE_ANON_KEY: '', SITE_URL: '' });
async function run(path, args, childEnv = env) {
    const status = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path, ...args], { cwd: root, env: childEnv, stdio: 'inherit' });
        child.on('error', reject);
        child.on('exit', (code) => resolve(code ?? 1));
    });
    if (status) process.exit(status);
}
if (!flags.includes('--build-only')) {
    await run('verification/check.mjs', []);
    await run('node_modules/eslint/bin/eslint.js', ['.', '--max-warnings', '0']);
    await run('node_modules/astro/bin/astro.mjs', ['check']);
    // Native config loading and disabled test cache avoid writing through shared
    // node_modules symlinks. Supported Node versions can load this TypeScript config.
    await run('node_modules/vitest/vitest.mjs', ['run', '--configLoader', 'native', '--cache=false']);
}
if (!flags.includes('--fast')) {
    const guard = new URL('./offline-network.mjs', import.meta.url).href;
    await run('node_modules/astro/bin/astro.mjs', ['build'], { ...env, NODE_OPTIONS: `--import=${guard}` });
    console.log('Offline Node build: .verify/dist/ (not a configured release build).');
}
