import { test, expect } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';

test.beforeEach(async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__reset');
    await page.route('**/*', localRequestsOnly);
});

test('does not contact offscreen players or the VideoPress helper; loads a nearby player once', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => { if (/https:\/\/(?:open\.spotify\.com|videopress\.com)\//.test(request.url())) requests.push(request.url()); });
    await page.goto('/');
    const wrappers = page.locator('[data-deferred-embed]');
    await expect(wrappers).toHaveCount(4);
    await expect(page.locator('iframe[data-embed-src]')).toHaveCount(4);
    expect(requests).toEqual([]);
    const spotify = wrappers.filter({ has: page.locator('a[href*="open.spotify.com"]') }).first();
    await spotify.scrollIntoViewIfNeeded();
    await expect(spotify.locator('iframe')).toHaveAttribute('src', /https:\/\/open\.spotify\.com\/embed\//);
    await expect(spotify.locator('[data-embed-placeholder]')).toBeHidden();
    expect(requests.some((url) => url.endsWith('/videopress-iframe.js'))).toBe(false);
});

test('keyboard activation works before proximity activation and preserves iframe focus', async ({ page }) => {
    await page.addInitScript(() => {
        // Hold only the player observer idle, leaving decorative-media observers
        // intact. Missing-observer fallback is covered by the client unit test.
        const Observer = window.IntersectionObserver;
        window.IntersectionObserver = class extends Observer {
            constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
                super(options?.rootMargin === '300px 0px' ? () => {} : callback, options);
            }
        };
    });
    await page.goto('/');
    const wrapper = page.locator('[data-deferred-embed]').last();
    const button = wrapper.getByRole('button', { name: /^Load / });
    await button.focus();
    await button.press('Enter');
    await expect(wrapper.locator('iframe')).toHaveAttribute('src', /https:\/\/open\.spotify\.com\/embed\//);
    await expect(wrapper.locator('iframe')).toBeFocused();
    await expect(wrapper.locator('[data-embed-placeholder]')).toBeHidden();
});

test('JavaScript-disabled visitors retain named direct-provider links and stable player slots', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.route('**/*', localRequestsOnly);
    try {
        await page.goto('http://127.0.0.1:4323/');
        await expect(page.locator('[data-deferred-embed] a[href^="https://open.spotify.com/"]')).toHaveCount(3);
        await expect(page.getByRole('link', { name: 'Open VideoPress directly' })).toHaveCount(1);
        await expect(page.locator('[data-deferred-embed] iframe[src]')).toHaveCount(0);
        await expect(page.getByRole('button', { name: /^Load / })).toHaveCount(0);
    } finally { await context.close(); }
});
