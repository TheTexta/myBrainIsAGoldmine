import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';
import { readFile } from 'node:fs/promises';

const origin = `http://127.0.0.1:${process.env.MYBRAIN_E2E_PORT ?? '4323'}`;
const safe = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
async function headers(request: APIRequestContext, email = 'editor@local.test') {
    const result = await request.post('http://127.0.0.1:54329/auth/v1/token', { data: { email } });
    return { Authorization: `Bearer ${(await result.json()).access_token}`, Origin: origin };
}
async function openMedia(page: Page) {
    await page.goto('/admin');
    await page.getByLabel('Email', { exact: true }).fill('editor@local.test');
    await page.getByLabel('Password', { exact: true }).fill('test-only-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Media', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Media', exact: true })).toBeVisible();
}
test.beforeEach(async ({ page,request }) => {
    await request.post('http://127.0.0.1:54329/__reset');
    await page.route('**/*',localRequestsOnly);
});
test('reports an empty managed-upload inventory without treating bundled art or embeds as uploads',async ({ page }) => {
    await openMedia(page);
    await expect(page.getByRole('status')).toContainText('No images uploaded yet.');
    await expect(page.getByRole('status')).toContainText('Artwork and embeds aren’t listed.');
    await expect(page.getByRole('button',{ name:/Remove permanently/ })).toHaveCount(0);
});
test('new uploads verify empty keys, track write leases/jobs and expose their sealed metadata',async ({ request }) => {
    const auth = await headers(request);
    const bytes = await readFile('public/assets/favicon/favicon-96x96.png');
    const reservation = await request.post('/api/admin/media',{ headers:auth,data:{ size:bytes.length,type:'image/png' } });
    expect(reservation.status()).toBe(200);
    const upload = await reservation.json();
    expect((await request.put(upload.url,{ data:bytes,headers:{ 'Content-Type':'image/png' } })).status()).toBe(200);
    expect((await request.post(`/api/admin/media/${upload.id}`,{ headers:auth,data:{} })).status()).toBe(200);
    const inventory = await (await request.get('/api/admin/media',{ headers:auth })).json();
    expect(inventory).toHaveLength(1);
    expect(inventory[0]).toMatchObject({ id:upload.id,ownership_verified:true,ever_public:false,state:'ready' });
    expect(inventory[0].blockedReason).toContain('capability');
    expect(inventory[0].sha256).toMatch(/^[a-f0-9]{64}$/);
});
test('inspects all managed uploads and removes only a confirmed verified-unused object set',async ({ page,request },info) => {
    await request.post('http://127.0.0.1:54329/__media_fixture');
    await openMedia(page);
    await expect(page.getByRole('heading',{ name:/^Image / })).toHaveCount(5);
    await expect(page.getByText('A hidden saved use',{ exact:false })).toBeVisible();
    await expect(page.getByText('Ownership and historical derivative information are incomplete',{ exact:true })).toBeVisible();
    await expect(page.getByText('An upload job is running or has an uncertain outcome',{ exact:true })).toBeVisible();
    await expect(page.getByText('Previously published; native derivatives cannot be verified or purged here',{ exact:true })).toBeVisible();
    await expect(page.getByRole('button',{ name:/^Remove permanently / })).toHaveCount(1);
    await page.getByLabel('Find an image').fill(safe);
    await expect(page.getByRole('heading',{ name:/^Image / })).toHaveCount(1);
    await page.getByRole('button', { name:'Show previews' }).click();
    const tile = page.getByRole('link', { name:`Image details ${safe}` });
    await expect(tile.locator('img')).toHaveAttribute('src', /^http:\/\/127\.0\.0\.1:54329\/r2\//);
    await tile.click();
    await expect(page.locator(`#image-${safe}`)).toBeFocused();
    await page.getByLabel('Find an image').clear();
    await page.getByRole('button',{ name:`Inspect image ${safe}`,exact:true }).click();
    await expect(page.getByAltText(`Private inspection of image ${safe}`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.screenshot({ path:`.impeccable/review/admin-media-${info.project.name}.png`,fullPage:true });
    const remove = page.getByRole('button',{ name:`Remove permanently ${safe}`,exact:true });
    await remove.focus(); await remove.press('Enter');
    const review = page.getByRole('dialog', { name:`Permanently remove image “${safe}”?` });
    await expect(review).toContainText('cannot be undone');
    await review.getByRole('button',{ name:'Cancel' }).click();
    await expect(remove).toBeFocused();
    expect((await (await request.get('http://127.0.0.1:54329/__media_state')).json()).removedKeys).toEqual([]);
    await remove.press('Enter');
    await review.getByRole('button', { name:'Remove permanently' }).click();
    await expect(page.getByRole('status')).toContainText(`Image ${safe} permanently removed`);
    await expect(page.getByRole('button',{ name:'Refresh Media',exact:true })).toBeFocused();
    const state = await (await request.get('http://127.0.0.1:54329/__media_state')).json();
    expect(state.removedKeys).toEqual([`originals/${safe}.png`,`incoming/${safe}`]);
    expect(state.keys).toHaveLength(8); // Four protected objects, original+incoming each.
    await expect(page.getByRole('button',{ name:/^Remove permanently / })).toHaveCount(0);
    await page.getByRole('button',{ name:'Refresh Media',exact:true }).click();
    await expect(page.getByText('Permanently removed; audit retained',{ exact:true })).toBeVisible();
    const response = await request.post('/api/admin/posts',{ headers:await headers(request),
        data:{ id:crypto.randomUUID(),revision:0,title:'Stale attachment',document:[{ type:'image',props:{ url:`/media/${safe}` } }] } });
    expect(response.status()).toBe(409);
});
test('protects media APIs, stale revisions and a saved use added after inventory inspection',async ({ request }) => {
    await request.post('http://127.0.0.1:54329/__media_fixture');
    const path = `/api/admin/media/${safe}`;
    const data = { revision:1,confirmationId:safe };
    const auth = await headers(request);
    expect((await request.get('/api/admin/media')).status()).toBe(401);
    expect((await request.get('/api/admin/media',{ headers:await headers(request,'outsider@local.test') })).status()).toBe(403);
    expect((await request.delete(path,{ data })).status()).toBe(401);
    expect((await request.delete(path,{ headers:await headers(request,'outsider@local.test'),data })).status()).toBe(403);
    expect((await request.delete(path,{ headers:{ ...auth,Origin:'https://evil.test' },data })).status()).toBe(403);
    expect((await request.delete(path,{ headers:{ Authorization:auth.Authorization },data })).status()).toBe(403);
    expect((await request.delete(path,{ headers:auth,data:{ ...data,revision:0 } })).status()).toBe(409);
    expect((await request.delete(path,{ headers:auth,data:{ ...data,confirmationId:crypto.randomUUID() } })).status()).toBe(400);
    for (const index of [2,3,4,5]) {
        const protectedId = `cccccccc-cccc-4ccc-8ccc-ccccccccccc${index}`;
        expect((await request.delete(`/api/admin/media/${protectedId}`,{ headers:auth,data:{ revision:1,confirmationId:protectedId } })).status()).toBe(409);
    }
    const saved = await request.post('/api/admin/posts',{ headers:auth,
        data:{ id:crypto.randomUUID(),revision:0,title:'Saved in another tab',document:[{ type:'image',props:{ url:`/media/${safe}` } }] } });
    expect(saved.status()).toBe(200);
    expect((await request.delete(path,{ headers:auth,data })).status()).toBe(409);
    expect((await (await request.get('http://127.0.0.1:54329/__media_state')).json()).removedKeys).toEqual([]);
});
test('does not retry partial storage deletion and preserves uncertain jobs/files for review',async ({ page,request }) => {
    await request.post('http://127.0.0.1:54329/__media_fixture');
    await request.post('http://127.0.0.1:54329/__media_failure');
    await openMedia(page);
    await page.getByRole('button',{ name:`Remove permanently ${safe}`,exact:true }).click();
    await page.getByRole('dialog').getByRole('button', { name:'Remove permanently' }).click();
    await expect(page.getByRole('alert')).toContainText('Do not retry');
    await expect(page.getByRole('button',{ name:`Remove permanently ${safe}`,exact:true })).toBeDisabled();
    const state = await (await request.get('http://127.0.0.1:54329/__media_state')).json();
    expect(state.removedKeys).toEqual([`originals/${safe}.png`]);
    expect(state.keys).toContain(`incoming/${safe}`);
    await page.getByRole('button',{ name:'Refresh Media',exact:true }).click();
    await expect(page.getByText('Removal incomplete or uncertain; operator review required',{ exact:true })).toBeVisible();
    await expect(page.getByRole('button',{ name:/^Remove permanently / })).toHaveCount(0);
});
