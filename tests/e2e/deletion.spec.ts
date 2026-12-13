import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';

const origin = `http://127.0.0.1:${process.env.MYBRAIN_E2E_PORT ?? '4323'}`;
async function headers(request: APIRequestContext, email = 'editor@local.test') {
    const signed = await request.post('http://127.0.0.1:54329/auth/v1/token', { data: { email } });
    const { access_token } = await signed.json();
    return { Authorization: `Bearer ${access_token}`, Origin: origin };
}
async function signIn(page: Page) {
    await page.goto('/admin');
    await page.getByLabel('Email', { exact: true }).fill('editor@local.test');
    await page.getByLabel('Password', { exact: true }).fill('test-only-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function createDraft(request: APIRequestContext, title = 'A private draft ❤') {
    const id = crypto.randomUUID();
    const response = await request.post('/api/admin/posts', { headers: await headers(request),
        data: { id, revision: 0, title, document: [{ type: 'paragraph', content: [{ type: 'text', text: 'Private words', styles: {} }] }] } });
    expect(response.status()).toBe(200);
    return response.json();
}
test.beforeEach(async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__reset');
    await page.route('**/*', localRequestsOnly);
});

test('named permanent deletion can be cancelled and clears a confirmed private draft', async ({ page, request }, info) => {
    const saved = await createDraft(request);
    await signIn(page);
    await page.getByRole('button', { name: /A private draft/ }).click();
    const remove = page.getByRole('button', { name: 'Delete permanently', exact: true });
    await expect(remove).toBeVisible();
    await expect(page.locator('.bn-editor')).toBeVisible();
    await page.screenshot({ path: `.impeccable/review/admin-delete-${info.project.name}.png`, fullPage: true });
    let deletions = 0;
    page.on('request', (request) => { if (request.method() === 'DELETE') deletions++; });
    await remove.focus(); await remove.press('Enter');
    const review = page.getByRole('dialog', { name: 'Permanently delete “A private draft ❤”?' });
    await expect(review).toContainText('cannot be undone');
    await expect(review).toContainText('Images and video are kept');
    await expect(review.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(remove).toBeFocused();
    expect(deletions).toBe(0);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue(saved.title);
    await remove.press('Enter');
    await review.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Entry permanently deleted' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New entry', exact: true })).toBeFocused();
    await expect(page.getByLabel('Title', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /A private draft/ })).toHaveCount(0);
    expect(deletions).toBe(1);
    expect((await request.get(`/api/admin/posts/${saved.id}`, { headers: await headers(request) })).status()).toBe(404);
    await page.reload();
    await expect(page.getByRole('button', { name: 'New entry', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /A private draft/ })).toHaveCount(0);
});

test('deletion rejects unauthorized, malformed, cross-origin, stale and live requests', async ({ request }) => {
    const saved = await createDraft(request);
    const path = `/api/admin/posts/${saved.id}`;
    const data = { revision: saved.revision, confirmationTitle: saved.title };
    const auth = await headers(request);
    expect((await request.delete(path, { data })).status()).toBe(401);
    expect((await request.delete(path, { headers: await headers(request, 'outsider@local.test'), data })).status()).toBe(403);
    expect((await request.delete(path, { headers: { ...auth, Origin: 'https://evil.test' }, data })).status()).toBe(403);
    expect((await request.delete(path, { headers: { Authorization: auth.Authorization }, data })).status()).toBe(403);
    expect((await request.delete(path, { headers: auth, data: { ...data, revision: -1 } })).status()).toBe(400);
    expect((await request.delete(path, { headers: auth, data: { ...data, confirmationTitle: 'Different title' } })).status()).toBe(409);
    expect((await request.delete(path, { headers: auth, data: { ...data, revision: 0 } })).status()).toBe(409);
    expect((await request.post('/api/admin/publish', { headers: auth, data: { id: saved.id, revision: 1, action: 'publish' } })).status()).toBe(200);
    expect((await request.delete(path, { headers: auth, data: { ...data, revision: 2 } })).status()).toBe(409);
    expect((await request.post('/api/admin/publish', { headers: auth, data: { id: saved.id, revision: 2, action: 'hide' } })).status()).toBe(200);
    expect((await request.delete(path, { headers: auth, data: { ...data, revision: 3 } })).status()).toBe(200);
    expect((await request.delete(path, { headers: auth, data: { ...data, revision: 3 } })).status()).toBe(404);
    for (const revision of [0, 1, 3]) {
        expect((await request.post('/api/admin/posts', { headers: auth, data: { ...saved, revision } })).status()).toBe(409);
    }
    expect((await request.post('/api/admin/publish', { headers: auth, data: { id: saved.id, revision: 3, action: 'publish' } })).status()).toBe(404);
});

test('requires unpublishing a live original and retains its feed tombstone during outages', async ({ page, request }) => {
    const id = 'b1710000-0000-4000-8000-000000000001';
    await signIn(page);
    await page.getByRole('button', { name: /Protected: my brain is a goldmine/ }).click();
    await expect(page.getByRole('button', { name: 'Delete permanently', exact: true })).toHaveCount(0);
    expect((await request.get('/')).status()).toBe(200); // Warm the old public inventory.
    await page.getByRole('button', { name: 'Unpublish', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Unpublish' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Unpublished. Your saved draft' })).toBeVisible();
    await request.post('http://127.0.0.1:54329/__outage', { data: { enabled: true } });
    expect((await request.get('/')).status()).toBe(503); // Hide invalidates this process's copy.
    await request.post('http://127.0.0.1:54329/__outage', { data: { enabled: false } });
    expect((await request.get('/')).status()).toBe(200); // Reseed so delete invalidation is independently checked.
    await page.getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Entry permanently deleted' })).toBeVisible();
    await request.post('http://127.0.0.1:54329/__outage', { data: { enabled: true } });
    const unavailable = await request.get('/');
    expect(unavailable.status()).toBe(503);
    expect(await unavailable.text()).not.toContain('Protected: my brain is a goldmine.');
    await request.post('http://127.0.0.1:54329/__outage', { data: { enabled: false } });
    const recovered = await request.get('/');
    expect(recovered.status()).toBe(200);
    expect(await recovered.text()).not.toContain(`data-post-id="${id}"`);
});

test('a lost deletion response blocks stale saves/retry until reload reconciles inventory', async ({ page, request }) => {
    const saved = await createDraft(request, 'Uncertain deletion');
    await signIn(page);
    await page.getByRole('button', { name: /Uncertain deletion/ }).click();
    let deletions = 0;
    await page.route(`**/api/admin/posts/${saved.id}`, async (route) => {
        if (route.request().method() !== 'DELETE') return route.continue();
        deletions++;
        await route.fetch(); // Commit the synthetic deletion, then lose the response.
        await route.abort('failed');
    });
    await page.getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page.getByRole('alert')).toContainText('Deletion could not be confirmed');
    for (const name of ['Save draft', 'Publish', 'Delete permanently']) await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
    expect(deletions).toBe(1);
    await page.reload();
    await expect(page.getByRole('button', { name: 'New entry', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Uncertain deletion/ })).toHaveCount(0);
});
