import { expect, test, type Page } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';

async function openGallery(page: Page) {
    await page.goto('/admin');
    await page.getByRole('button', { name: 'Gallery', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Gallery selection' })).toBeVisible();
}

test.beforeEach(async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__reset');
    await page.route('**/*', localRequestsOnly);
    await page.goto('/admin');
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    await page.getByLabel('Email', { exact: true }).fill('editor@local.test');
    await page.getByLabel('Password', { exact: true }).fill('test-only-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Gallery', exact: true })).toBeVisible();
    await openGallery(page);
});

test('edits the original selection independently of frontpage, saves privately and publishes both', async ({ page, request }, info) => {
    expect((await request.get('/api/admin/gallery')).status()).toBe(401);
    await expect(page.getByText('16 in gallery · 16 on frontpage')).toBeVisible();
    await expect(page.locator('.cms-thumbnail img')).toHaveCount(16);
    await page.locator('.cms-thumbnail img').evaluateAll(images => Promise.all(images.map(image => {
        const thumbnail = image as HTMLImageElement;
        thumbnail.loading = 'eager';
        return thumbnail.decode();
    })));
    await page.screenshot({ path: info.outputPath('editor.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.getByRole('button', { name: /Edit Person in a baseball cap/ }).click();
    await page.getByLabel('Frontpage', { exact: true }).uncheck();
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await page.getByRole('button', { name: /Edit Mirror portrait/ }).click();
    await page.getByLabel('In gallery', { exact: true }).uncheck();
    await expect(page.getByLabel('Frontpage', { exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await page.getByLabel('Filter photographs').selectOption('frontpage');
    await expect(page.locator('.cms-thumbnail')).toHaveCount(14);
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText(/Gallery draft saved/)).toBeVisible();
    expect(await (await request.get('/')).text()).toContain('data-media-id="img-0098"');
    expect(await (await request.get('/gallery')).text()).toContain('data-media-id="img-1786"');
    await openGallery(page);
    await expect(page.getByText('15 in gallery · 14 on frontpage')).toBeVisible();
    await page.getByRole('button', { name: 'Publish gallery' }).click();
    await expect(page.getByText('Gallery published.')).toBeVisible();
    const gallery = await (await request.get('/gallery')).text();
    expect(gallery).toContain('data-media-id="img-0098"');
    expect(gallery).not.toContain('data-media-id="img-1786"');
    expect(await (await request.get('/')).text()).not.toContain('data-media-id="img-0098"');
    await request.post('http://127.0.0.1:54329/__outage', { data: { enabled: true } });
    const unavailable = await request.get('/gallery');
    expect(unavailable.status()).toBe(503);
    expect(await unavailable.text()).not.toContain('data-media-id=');
});

test('adds private Media and direct GIF/video uploads and gates playback and posters', async ({ page, request }, info) => {
    await request.post('http://127.0.0.1:54329/__media_fixture');
    await openGallery(page);
    await page.getByRole('button', { name: /Edit image .*ccccccc1/ }).click();
    await page.getByLabel('In gallery', { exact: true }).check();
    await page.getByLabel('Image or video description').fill('A small icon');
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    for (const [file, description] of [['tests/fixtures/clip.webm', 'A short clip'], ['public/floating-media/img-0199.gif', 'A moving GIF']]) {
        await page.getByLabel('Upload gallery media').setInputFiles(file);
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByLabel('Frontpage')).not.toBeChecked();
        if (file.endsWith('webm')) {
            await expect.poll(() => dialog.locator('video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
            await dialog.getByLabel('Frontpage').check();
        }
        await dialog.getByLabel('Image or video description').fill(description);
        await page.screenshot({ path: info.outputPath(`${file.split('/').pop()}.png`) });
        await dialog.getByRole('button', { name: 'Apply changes' }).click();
        await expect(dialog).toHaveCount(0);
    }
    await expect(page.getByText('19 in gallery · 17 on frontpage')).toBeVisible();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText(/Gallery draft saved/)).toBeVisible();
    const { media } = await (await request.get('http://127.0.0.1:54329/__media_state')).json();
    const clip = media.find((m: { content_type: string }) => m.content_type === 'video/webm');
    for (const path of [`/media/${clip.id}`, `/gallery-poster/${clip.id}`]) expect((await request.get(path)).status()).toBe(404);
    await page.getByRole('button', { name: 'Publish gallery' }).click();
    await expect(page.getByText('Gallery published.')).toBeVisible();
    expect((await request.get(`/media/${clip.id}`, { headers: { Range:'bytes=0-3' } })).status()).toBe(206);
    expect((await request.get(`/gallery-poster/${clip.id}`)).headers()['content-type']).toBe('image/webp');
    await page.emulateMedia({ reducedMotion:'reduce' });
    await page.goto('/gallery');
    await expect(page.getByRole('button', { name:'A short clip' }).locator('video')).toHaveJSProperty('paused',true);
    await expect(page.getByRole('button', { name:'A moving GIF' }).locator('source')).toHaveAttribute('media','all');
    await expect(page.getByRole('button', { name:'A small icon' }).locator('img')).toHaveAttribute('srcset', /media/);
    await page.goto('/');
    await expect(page.locator(`[data-media-id="${clip.id}"] video`)).toHaveCount(1);
    await expect(page.locator('[data-media-type="gif"]')).toHaveCount(1);
});
