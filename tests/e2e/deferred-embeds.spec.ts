import { test, expect } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';

test.beforeEach(async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__reset');
    await page.route('**/*', localRequestsOnly);
});

test('a newly published first post makes no player requests during the initial mobile budget', async ({ page, request, baseURL, isMobile }) => {
    const signed = await request.post('http://127.0.0.1:54329/auth/v1/token', { data: { email: 'editor@local.test' } });
    const headers = { Authorization: `Bearer ${(await signed.json()).access_token}`, Origin: baseURL! };
    const id = crypto.randomUUID();
    const urls = ['https://open.spotify.com/embed/track/newest', 'https://videopress.com/embed/newest'];
    const saved = await request.post('/api/admin/posts', { headers, data: {
        id, revision: 0, title: 'New players', document: urls.map(url => ({ type: 'embed', props: { url } })),
    } });
    expect(saved.ok()).toBe(true);
    const published = await request.post('/api/admin/publish', { headers, data: {
        id, revision: (await saved.json()).revision, action: 'publish',
    } });
    expect(published.ok()).toBe(true);

    const requests: string[] = [];
    page.on('request', req => {
        if (['open.spotify.com', 'videopress.com'].includes(new URL(req.url()).hostname)) requests.push(req.url());
    });
    await page.goto('/');
    const post = page.locator('[data-post-id]').first();
    await expect(post).toHaveAttribute('data-post-id', id);
    const players = post.locator('[data-deferred-embed]');
    await expect(players.first()).toBeInViewport();
    // Match the fleet's three-second observation window, including blocked attempts.
    await page.waitForTimeout(3000);
    expect(requests).toEqual([]);
    await expect(players.locator('iframe[data-embed-src]:not([src])')).toHaveCount(2);
    const button = players.first().getByRole('button', { name: /Load Spotify/ });
    if (isMobile) await button.tap();
    else await button.press('Enter');
    await expect(players.first().locator('iframe')).toBeFocused();
    await expect.poll(() => requests).toEqual([urls[0]]);

    await page.evaluate(() => window.scrollBy(0, 120));
    await expect.poll(() => requests).toEqual(urls);
    await expect(players.locator('iframe[data-embed-src]')).toHaveCount(0);
    await expect(page.locator('[data-post-id]').nth(1).locator('iframe[src]')).toHaveCount(0);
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
