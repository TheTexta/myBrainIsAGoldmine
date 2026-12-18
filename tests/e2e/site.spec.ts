import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import legacy from '../fixtures/legacy.json' with { type: 'json' };
import { localRequestsOnly } from '../support/browser';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Presentation classes/inline geometry intentionally change in the Tailwind migration.
// Read image identities from the ORIGINAL revision, never regenerate archival hashes.
function originalImages(document: DefaultTreeAdapterMap['document']) {
    const images: (string | null)[][] = [];
    const visit = (node: DefaultTreeAdapterMap['node']) => {
        if ('tagName' in node && node.tagName === 'img') {
            images.push(['src', 'id'].map((name) => node.attrs.find((attr) => attr.name === name)?.value ?? null));
        }
        if ('childNodes' in node) node.childNodes.forEach(visit);
    };
    visit(document);
    return images;
}
function originalEmbeds(document: DefaultTreeAdapterMap['document']) {
    const embeds: string[][][] = [];
    const visit = (node: DefaultTreeAdapterMap['node']) => {
        if ('tagName' in node && node.tagName === 'iframe') embeds.push(node.attrs.filter((attribute) => attribute.name !== 'title').map(({ name, value }) => [name, value]).sort());
        if ('childNodes' in node) node.childNodes.forEach(visit);
    };
    visit(document);
    return embeds;
}
test.beforeEach(async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__reset');
    await page.route('**/*', localRequestsOnly);
});

for (const [path, baseline] of Object.entries(legacy.pages)) {
    test(`preserves original text, media, embeds, and links at ${path}`, async ({ page }) => {
        const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
        const response = await page.goto(path);
        expect(response?.status()).toBe(200);
        const source = execFileSync('git', ['show', `${legacy.sourceRevision}:${path.slice(1)}`], { encoding: 'utf8' });
        const original = parse(source);
        const snapshot = await page.evaluate(() => ({
            title: document.title,
            images: [...document.images].filter((el) => !el.closest('#post-image-viewer, [data-floating-images]')).map((el) => [el.getAttribute('data-original-src') ?? el.getAttribute('src'), el.getAttribute('id')]),
            // Deferral is presentation-only. Compare every archival player
            // attribute after restoring its inert URL, ignoring accessibility state.
            embeds: [...document.querySelectorAll('iframe')].map((el) => [
                ...[...el.attributes].filter((a) => !['title', 'data-embed-src', 'aria-hidden', 'tabindex'].includes(a.name)).map((a) => [a.name, a.value]),
                ...(el.hasAttribute('data-embed-src') ? [['src', el.getAttribute('data-embed-src')!]] : []),
            ].sort()),
            contentSections: document.querySelectorAll('.content').length,
        }));
        expect(snapshot.title).toBe(baseline.title);
        // Approved layout: one paper container per entry, not the seven archival groups.
        expect(snapshot.contentSections).toBe(path === '/index.html' ? 11 : baseline.contentSections);
        expect(snapshot.images).toEqual(originalImages(original));
        expect(snapshot.embeds).toEqual(originalEmbeds(original)); // Titles are intentionally improved for accessibility.
        const copy = await page.evaluate(({ source, path }) => {
            const readCopy = (doc: Document) => {
                const nodes = (selector: string) => [...doc.querySelectorAll(selector)].filter(el => !el.closest('[data-ui]'));
                const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
                return {
                    text: nodes('header,h1,h2,p,li,button,a').map(el => [el.tagName, text(el)]),
                    links: nodes('a').map(el => [el.getAttribute('href'), text(el)]),
                };
            };
            const archive = new DOMParser().parseFromString(source, 'text/html');
            const frozen = readCopy(archive);
            // These two editorial changes are the only exceptions to the original copy and destinations.
            archive.querySelector('footer a.footer-link')?.setAttribute('href', 'https://dextery.dev');
            if (path === '/1.html') archive.querySelector('.main > p.text')!.textContent = "Hi I'm mallory";
            return { frozen, expected: readCopy(archive), actual: readCopy(document) };
        }, { source, path });
        expect(hash(copy.frozen.text)).toBe(baseline.textSha256);
        expect(hash(copy.frozen.links)).toBe(baseline.linksSha256);
        expect(copy.actual).toEqual(copy.expected);
        expect(errors).toEqual([]);
    });
}

test('preserves every original asset byte and does not publish PSD sources', async ({ request }) => {
    for (const [path, checksum] of Object.entries(legacy.assets)) {
        const bytes = await readFile(path.endsWith('.psd') ? path : `dist/client/${path}`);
        expect(createHash('sha256').update(bytes).digest('hex'), path).toBe(checksum);
        if (path.endsWith('.psd')) expect((await request.get(`/${encodeURIComponent(path)}`)).status()).toBe(404);
    }
    for (const path of ['/', '/index.html', '/1.html', '/12.html', '/3.html', '/style.css', '/mal%20the%20cat.gif', '/assets/favicon/site.webmanifest']) expect((await request.get(path)).status(), path).toBe(200);
});

test('uses compiled Tailwind with four-pixel layout, borders, and artwork offsets', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('link[rel="stylesheet"]').first()).toHaveAttribute('href', /\/_astro\/public\.[\w-]+\.css$/);
    const gridValues = await page.locator('.content').first().evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.width, style.paddingTop, style.marginTop, style.borderTopWidth];
    });
    for (const value of gridValues) expect(Number.parseFloat(value) % 4, value).toBe(0);
    await expect(page.locator('.content').first()).toHaveCSS('border-top-width', '0px');
    await expect(page.locator('.content').first()).toHaveCSS('padding-top', '0px');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto('/12.html');
    const artworkValues = await page.locator('.back-button').evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.top, style.left, style.width, style.height, style.paddingTop, style.paddingLeft, style.borderTopWidth];
    });
    for (const value of artworkValues) expect(Number.parseFloat(value) % 4, value).toBe(0);
});

test('keeps editor bundles off the homepage and retains cat/navigation behavior', async ({ page }) => {
    const scripts: string[] = [];
    page.on('request', (request) => { if (request.resourceType() === 'script') scripts.push(request.url()); });
    await page.goto('/');
    expect(await page.locator('astro-island').count()).toBe(0);
    expect(scripts.some((url) => /AdminApp|DocumentEditor|BlockNote/i.test(url))).toBe(false);
    await expect(page.locator('#cat-button')).toBeHidden();
    await page.locator('#cat').click();
    await expect(page.locator('#cat')).toHaveAttribute('src', '/mal the cat.gif');
    await expect(page.locator('#cat')).toHaveAttribute('height', '329');
    await expect(page.locator('#cat')).toHaveCSS('cursor', 'pointer');
    await expect(page.getByRole('button', { name: 'Hide Pinterest link' })).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#cat')).not.toHaveAttribute('srcset');
    await expect(page.locator('#cat-button')).toBeVisible();
    await page.getByRole('button', { name: 'Hide Pinterest link' }).press('Space');
    await expect(page.locator('#cat')).toHaveAttribute('src', '/Mal the Cat Normal.gif');
    await expect(page.locator('#cat')).toHaveAttribute('height', '229');
    await expect(page.locator('#cat-button')).toBeHidden();
    await page.getByRole('button', { name: 'U WANNA STEAL MY SWAG' }).click();
    await expect(page).toHaveURL(/\/12.html$/);
    await page.locator('.back-button').hover();
    await expect(page.locator('.fun-container img')).toHaveAttribute('data-original-src', '12-1.png');
    expect(await page.locator('.fun-container img').getAttribute('srcset')).toBe(await page.locator('.fun-container img').getAttribute('data-front-srcset'));
    await page.mouse.move(0, 0);
    await expect(page.locator('.fun-container img')).toHaveAttribute('data-original-src', '12-2.png');
    expect(await page.locator('.fun-container img').getAttribute('srcset')).toBe(await page.locator('.fun-container img').getAttribute('data-back-srcset'));
    await page.locator('.back-button').click();
    await expect(page).toHaveURL(/\/index.html$/);
});

test('retains the mirror animation', async ({ page }) => {
    await page.clock.install(); await page.goto('/1.html');
    await page.clock.pauseAt(new Date(Date.now() + 100));
    const frames = new Set<string | null>();
    for (let frame = 0; frame < 6; frame++) { await page.clock.runFor(10); frames.add(await page.locator('#mirror-screen').getAttribute('style')); }
    expect(frames.size).toBeGreaterThan(1);
});

test('bounded text-only outage copies exclude known withdrawn entries and all media', async ({ request }) => {
    const signed = await request.post('http://127.0.0.1:54329/auth/v1/token', { data: { email: 'editor@local.test' } });
    const { access_token } = await signed.json();
    const headers = { Authorization: `Bearer ${access_token}`, Origin: String(test.info().project.use.baseURL) };
    const hidden = await request.post('/api/admin/publish', { headers, data: { id: 'b1710000-0000-4000-8000-000000000001', revision: 0, action: 'hide' } });
    expect(hidden.status()).toBe(200);
    // Keep the fleet's homepage markers usable when the original branded post is hidden.
    const live = await request.get('/');
    expect(live.status()).toBe(200);
    const fresh = await live.text();
    expect(fresh).toContain('<title>U wanna steal my swag 101</title>');
    expect(fresh).toContain('class="site-container feed-container"');
    expect(fresh).not.toContain('Protected: my brain is a goldmine.');
    expect(fresh).not.toContain('class="feed-notice"');
    await request.post('http://127.0.0.1:54329/__outage', { data: { enabled: true } });
    const response = await request.get('/');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('class="feed-notice"');
    expect(html).toContain('Showing a recent text-only copy');
    expect(html).not.toContain('Protected: my brain is a goldmine.');
    const media: string[] = [];
    const visit = (node: DefaultTreeAdapterMap['node'], inPost = false) => {
        const post = inPost || ('tagName' in node && node.attrs.some((attr) => attr.name === 'data-post-id'));
        if (post && 'tagName' in node && ['img', 'iframe', 'video', 'audio'].includes(node.tagName)) media.push(node.tagName);
        if ('childNodes' in node) node.childNodes.forEach((child) => visit(child, post));
    };
    visit(parse(html));
    expect(media).toEqual([]);
    expect((await request.get('/api/admin/posts')).status()).toBe(401);
    expect((await request.get('/media/cccccccc-cccc-4ccc-8ccc-cccccccccccc')).status()).toBe(404);
});
