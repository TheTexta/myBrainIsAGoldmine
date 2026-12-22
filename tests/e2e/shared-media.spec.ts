import { test, expect, type Locator, type Page } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';

const fixture = 'http://127.0.0.1:54329';
const sharedPath = '/api/admin/dextery-media';

async function signIn(page: Page, email: string) {
    await page.goto('/admin');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill('test-only-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function plays(video: Locator) {
    await video.scrollIntoViewIfNeeded();
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(2);
    await video.evaluate(async (node: HTMLVideoElement) => {
        node.muted = true;
        await node.play();
    });
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0);
}

test.skip(process.env.MYBRAIN_E2E_SHARED !== '1', 'Enable the isolated shared media fixture');

test('uploads, previews, reuses, plays and withdraws shared post video', async ({ page, request }, info) => {
    await request.post(`${fixture}/__reset`);
    await page.route('**/*', localRequestsOnly);
    await page.route('https://shared-parts.fixture.invalid/put', async route => {
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT, OPTIONS',
            'access-control-allow-headers': 'content-type' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        expect(route.request().headers().authorization).toBeUndefined();
        const data = route.request().postDataBuffer();
        expect(data?.byteLength).toBeGreaterThan(0);
        const response = await request.put(`${fixture}/__shared/put`, { data: data! });
        expect(response.ok()).toBe(true);
        return route.fulfill({ status: 200, headers });
    });

    expect((await request.get(`${sharedPath}/assets`)).status()).toBe(401);
    const outsider = await request.post(`${fixture}/auth/v1/token`, { data: { email: 'outsider@local.test' } });
    expect((await request.get(`${sharedPath}/assets`, {
        headers: { Authorization: `Bearer ${(await outsider.json()).access_token}` },
    })).status()).toBe(403);
    await signIn(page, 'editor@local.test');
    await page.getByRole('button', { name: 'New entry' }).click();
    await page.getByLabel('Title', { exact: true }).fill('Shared film');
    await page.getByText('Images, videos and embeds', { exact: true }).click();
    await expect(page.getByText(/10 GiB and 30 minutes/)).toBeVisible();
    await page.getByLabel('Upload video', { exact: true }).setInputFiles('tests/fixtures/clip.mp4');
    await expect(page.locator('.bn-editor')).toContainText('clip.mp4 · Play in Preview');
    await page.getByText('Shared media library', { exact: true }).click();
    await page.getByRole('button', { name: 'Insert: clip.mp4' }).click();
    await expect(page.locator('.bn-editor').getByText('clip.mp4 · Play in Preview')).toHaveCount(2);
    await page.locator('.writing-area').screenshot({
        path: `.impeccable/review/shared-media-insert-${info.project.name}.png`,
    });

    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const frame = page.frameLocator('iframe[title="Post preview"]');
    const privateVideo = frame.locator('video[data-shared-hls]').first();
    await expect(privateVideo).toBeVisible();
    await plays(privateVideo);
    expect(await (await request.get('/')).text()).not.toContain('Shared film');

    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Published. The live site' })).toBeVisible();
    const html = await (await request.get('/')).text();
    const publicUrl = html.match(/src="([^"]+\/public\/mybrain\/[^"]+\.m3u8)"/)?.[1];
    expect(publicUrl).toBeTruthy();
    expect(html).not.toContain('signature=test-preview');
    const publicPage = await page.context().newPage();
    await publicPage.route('**/*', localRequestsOnly);
    await publicPage.goto('/');
    await plays(publicPage.locator('video[data-shared-hls]').first());
    await publicPage.close();

    await page.getByRole('button', { name: 'Unpublish', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Unpublish', exact: true }).click();
    await expect(page.getByText('Unpublished. Your saved draft is retained.')).toBeVisible();
    expect((await request.get(publicUrl!)).status()).toBe(404);
    expect(await (await request.get('/')).text()).not.toContain('Shared film');
});
