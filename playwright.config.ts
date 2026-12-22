import { defineConfig } from '@playwright/test';

// Opt-in low-disk acceptance: no build and no .env/shared node_modules caches.
const development = process.env.MYBRAIN_E2E_DEV === '1';
const sharedMedia = process.env.MYBRAIN_E2E_SHARED === '1';
const port = process.env.MYBRAIN_E2E_PORT ?? '4323';
if (!/^\d{4,5}$/.test(port) || Number(port) > 65535) throw new Error('Use a valid local MYBRAIN_E2E_PORT.');
const origin = `http://127.0.0.1:${port}`;
export default defineConfig({
    testDir: './tests/e2e',
    fullyParallel: false,
    workers: 1,
    timeout: 45_000,
    use: { baseURL: origin, trace: 'retain-on-failure' },
    projects: [
        { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
        { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    ],
    webServer: [
        { command: 'node tests/support/services.mjs', url: 'http://127.0.0.1:54329/health', reuseExistingServer: false,
            env: { MYBRAIN_E2E_SHARED: sharedMedia ? '1' : '0' } },
        { command: development ? 'node tests/support/dev-server.mjs' : 'npm run build && node dist/server/entry.mjs', url: origin, reuseExistingServer: false,
            env: { ...(development ? { MYBRAIN_OFFLINE_BUILD: '1' } : {}), ASTRO_TELEMETRY_DISABLED: '1',
                MYBRAIN_TEST_BUILD: '1', HOST: '127.0.0.1', PORT: port, PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54329',
                PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key', SUPABASE_SERVICE_ROLE_KEY: 'test-service-role',
                DEXTERY_MEDIA_ENABLED: sharedMedia ? 'true' : 'false',
                ...(sharedMedia ? { DEXTERY_MEDIA_ORIGIN: 'https://shared-media.fixture.invalid', DEXTERY_MEDIA_TOKEN: 'test-shared-project-token',
                    NODE_OPTIONS: '--import ./tests/support/shared-media-fetch.mjs' } : {}),
                R2_ENDPOINT: 'http://127.0.0.1:54329/r2', R2_BUCKET: 'mybrain-test',
                R2_ACCESS_KEY_ID: 'test-access-key', R2_SECRET_ACCESS_KEY: 'test-secret-not-a-credential' },
        },
    ],
});
