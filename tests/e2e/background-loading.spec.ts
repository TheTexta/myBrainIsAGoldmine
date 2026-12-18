import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { localRequestsOnly } from '../support/browser';

test.beforeEach(async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__reset');
    await page.route('**/*', localRequestsOnly);
});

async function holdBackground(page: Page) {
    const requests: string[] = [];
    const pending = Promise.withResolvers<void>();
    await page.route(url => url.hostname === '127.0.0.1' && (
        url.pathname === '/glitter.gif' || /^\/_astro\/(?:3|12-2)\..*\.webp$/.test(url.pathname) ||
        (url.pathname === '/_image' && url.searchParams.get('href')?.startsWith('/_astro/3.') === true)
    ), async route => {
        requests.push(route.request().url());
        await pending.promise;
        await route.fallback();
    });
    return { requests, release: pending.resolve };
}

for (const path of ['/', '/1.html', '/3.html', '/12.html', '/gallery']) {
    test(`covers ${path} only until its selected background is ready`, async ({ page }) => {
        const { requests, release } = await holdBackground(page);
        try {
            await page.goto(path, { waitUntil: 'domcontentloaded' });
            await expect(page.locator('html[data-background-loading]')).toHaveCount(1);
            await expect(page.locator('body')).toHaveJSProperty('inert', true);
            await expect.poll(() => requests.length).toBe(1);
            if (path === '/') {
                // Sample actual pixels across the viewport, including above the CRT.
                for (const [time, value] of [[0, 0], [1000, 255], [2000, 0]]) {
                    await page.evaluate(time => {
                        const pulse = document.getAnimations().find(a => a instanceof CSSAnimation && a.animationName === 'background-pulse')!;
                        pulse.pause();
                        pulse.currentTime = time;
                    }, time);
                    const { channels } = await sharp(await page.screenshot()).removeAlpha().stats();
                    for (const channel of channels) expect([channel.min, channel.max]).toEqual([value, value]);
                }
            }
        } finally { release(); }
        await page.waitForLoadState('load');
        await expect(page.locator('html[data-background-loading]')).toHaveCount(0);
        await expect(page.locator('body')).toHaveJSProperty('inert', false);
        expect(await page.evaluate(() => getComputedStyle(document.documentElement, '::after').content)).toBe('none');
        expect(requests).toHaveLength(1);
    });
}

test('reveals mid-pulse without waiting for the mirror artwork or window load', async ({ page }) => {
    const { release } = await holdBackground(page);
    const mirror = Promise.withResolvers<void>();
    await page.route('**/_astro/mirror_base.*.webp', async route => {
        await mirror.promise;
        await route.fallback();
    });
    try {
        await page.goto('/1.html', { waitUntil: 'domcontentloaded' });
        await page.evaluate(() => {
            const pulse = document.getAnimations().find(a => a instanceof CSSAnimation && a.animationName === 'background-pulse')!;
            pulse.pause();
            pulse.currentTime = 500;
        });
        release();
        await expect(page.locator('html[data-background-loading]')).toHaveCount(0, { timeout: 1000 });
        expect(await page.evaluate(() => document.readyState)).toBe('interactive');
        await expect(page.getByRole('link', { name: 'ENTER' })).toBeVisible();
    } finally {
        release();
        mirror.resolve();
    }
});

test('a failed background never traps the reader', async ({ page }) => {
    await page.route('**/glitter.gif', route => route.abort());
    await page.goto('/');
    await expect(page.locator('html[data-background-loading]')).toHaveCount(0, { timeout: 1000 });
    await expect(page.getByRole('link', { name: 'Gallery', exact: true })).toBeVisible();
});

test('a stalled background releases the page even if the image never settles', async ({ page }) => {
    const { release } = await holdBackground(page);
    try {
        await page.goto('/1.html', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('body')).toHaveJSProperty('inert', true);
        await expect(page.locator('body')).toHaveJSProperty('inert', false, { timeout: 5500 });
    } finally { release(); }
});

test('reduced motion skips the pulse while the background is pending', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { release } = await holdBackground(page);
    try {
        await page.goto('/1.html', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('html[data-background-loading]')).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'ENTER' })).toBeVisible();
    } finally { release(); }
});
