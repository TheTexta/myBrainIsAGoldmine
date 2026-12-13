import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('local verification safety', () => {
    it('blocks raw sockets and fetch in the offline build child before connecting', () => {
        const guard = new URL('../../scripts/offline-network.mjs', import.meta.url).href;
        const output = execFileSync(process.execPath, ['--import', guard, '--input-type=module', '-e', `
            import assert from 'node:assert/strict';
            import net from 'node:net';
            import https from 'node:https';
            assert.throws(() => new net.Socket().connect(1, '127.0.0.1'), /Network access is disabled/);
            assert.throws(() => https.get('https://127.0.0.1:1'), /Network access is disabled/);
            await assert.rejects(fetch('http://127.0.0.1:1'));
            console.log('blocked');
        `], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
        expect(output.trim()).toBe('blocked');
    });
    it('rejects unknown verification flags without invoking checks or a build', () => {
        const script = new URL('../../scripts/verify.mjs', import.meta.url);
        const result = spawnSync(process.execPath, [fileURLToPath(script), '--unknown'], { encoding: 'utf8' });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('Usage:');
        expect(result.stdout).toBe('');
    });
    it('selects isolated Node output and disables environment files even with ambient Vercel settings', () => {
        const config = new URL('../../astro.config.mjs', import.meta.url).href;
        const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
            import assert from 'node:assert/strict';
            const { default: config } = await import(${JSON.stringify(config)});
            assert.equal(config.outDir, './.verify/dist');
            assert.equal(config.cacheDir, './.verify/cache');
            assert.equal(config.vite.envDir, false);
            assert.equal(config.vite.cacheDir, './.verify/vite');
            assert.equal(config.adapter.name, '@astrojs/node');
            assert.equal(config.security.allowedDomains.length, 2);
            console.log('isolated');
        `], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', MYBRAIN_OFFLINE_BUILD: '1', VERCEL: '1', SITE_URL: 'invalid', ASTRO_TELEMETRY_DISABLED: '1' } });
        expect(output.trim()).toBe('isolated');
    });
});
