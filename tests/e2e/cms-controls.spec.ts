import { test, expect, type Page } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';

const fixtureId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
const title = 'Synthetic CMS control draft';
const safeImage = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';

async function signIn(page: Page) {
    await page.goto('/admin');
    await page.getByLabel('Email', { exact: true }).fill('editor@local.test');
    await page.getByLabel('Password', { exact: true }).fill('test-only-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('button', { name: 'New entry', exact: true })).toBeVisible();
}

async function hold(page: Page, pathname: string, method = 'POST') {
    let entered!: () => void;
    let release!: (status: number | null) => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const outcome = new Promise<number | null>(resolve => { release = resolve; });
    let calls = 0;
    await page.route('**/*', async route => {
        if (new URL(route.request().url()).pathname !== pathname || route.request().method() !== method) return route.fallback();
        calls++; entered();
        const status = await outcome;
        if (status === null) await route.continue();
        else await route.fulfill({ status, contentType: 'application/json',
            body: JSON.stringify({ error: status === 409 ? 'Synthetic draft changed elsewhere.' : 'Synthetic rejection.' }) });
    });
    return { started, release, get calls() { return calls; } };
}

async function bounds(page: Page) {
    return page.locator('.publishing-buttons .cms-action,.editor-views .cms-action').evaluateAll(buttons => buttons.map(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return { x, y, width, height };
    }));
}

test.beforeEach(async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__reset');
    await page.route('**/*', localRequestsOnly);
});

test('sign-in reserves its pending label and synchronously blocks repeated form submissions', async ({ page }) => {
    await page.goto('/admin');
    await page.getByLabel('Email', { exact: true }).fill('editor@local.test');
    await page.getByLabel('Password', { exact: true }).fill('test-only-password');
    const submit = page.locator('.login-form button[type=submit]');
    const idle = await submit.boundingBox();
    const pending = await hold(page, '/auth/v1/token');
    try {
        await page.locator('.login-form form').evaluate(form => {
            (form as HTMLFormElement).requestSubmit();
            (form as HTMLFormElement).requestSubmit();
            form.querySelector('button')!.click();
        });
        await pending.started;
        await expect(submit).toHaveAccessibleName('Signing in…');
        await expect(submit).toHaveAttribute('aria-busy', 'true');
        await expect(submit).toHaveAttribute('aria-disabled', 'true');
        await expect(submit).toBeDisabled();
        const busy = await submit.boundingBox();
        expect(Math.abs(busy!.width - idle!.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(busy!.height - idle!.height)).toBeLessThanOrEqual(1);
        expect(pending.calls).toBe(1);
        pending.release(400);
        await expect(page.getByRole('alert')).toContainText('Sign-in failed');
        await expect(submit).toHaveAccessibleName('Sign in');
        await expect(submit).not.toHaveAttribute('aria-busy', 'true');
        await expect(submit).toBeEnabled();
        await expect(page.getByLabel('Email', { exact: true })).toHaveValue('editor@local.test');
        expect(pending.calls).toBe(1);
    } finally { pending.release(400); }
});

for (const operation of [
    { label: 'Save draft', pending: 'Saving…', path: '/api/admin/posts', live: false },
    { label: 'Publish', pending: 'Publishing…', path: '/api/admin/publish', live: false },
    { label: 'Update live post', pending: 'Publishing…', path: '/api/admin/publish', live: true },
    { label: 'Preview', pending: 'Loading preview…', path: '/api/admin/preview', live: false },
]) {
    test(`${operation.label} alone becomes busy without moving controls or discarding a rejected draft`, async ({ page, request, baseURL }) => {
        const token = await (await request.post('http://127.0.0.1:54329/auth/v1/token',
            { data: { email: 'editor@local.test' } })).json();
        const headers = { Authorization: `Bearer ${token.access_token}`, Origin: baseURL! };
        const saved = await request.post('/api/admin/posts', { headers, data: { id: fixtureId, revision: 0, title,
            document: [{ type: 'paragraph', content: [{ type: 'text', text: 'Saved synthetic text.', styles: {} }] }] } });
        expect(saved.status()).toBe(200);
        if (operation.live) {
            expect((await request.post('/api/admin/publish', { headers,
                data: { id: fixtureId, revision: 1, action: 'publish' } })).status()).toBe(200);
        }
        await signIn(page);
        await page.getByRole('button', { name: new RegExp(`^${title}`) }).click();
        await expect(page.getByRole('textbox', { name: 'Entry content', exact: true })).toBeVisible();
        await page.locator('.bn-editor').fill('Keep these newer synthetic words.');
        const idle = await bounds(page);
        const pending = await hold(page, operation.path);
        const writes: string[] = [];
        page.on('request', req => {
            const path = new URL(req.url()).pathname;
            if (req.method() === 'POST' && path.startsWith('/api/admin/')) writes.push(path);
        });
        try {
            await page.getByRole('button', { name: operation.label, exact: true }).evaluate(button => {
                (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click();
            });
            await pending.started;
            const active = page.getByRole('button', { name: operation.pending, exact: true });
            await expect(active).toHaveAttribute('aria-busy', 'true');
            await expect(active).toHaveAttribute('aria-disabled', 'true');
            await expect(active).toBeDisabled();
            await expect(page.locator('.publishing-buttons [aria-busy=true],.editor-views [aria-busy=true]')).toHaveCount(1);
            const busy = await bounds(page);
            expect(busy).toHaveLength(idle.length);
            for (let index = 0; index < idle.length; index++) {
                for (const key of ['x', 'y', 'width', 'height'] as const) {
                    expect(Math.abs(busy[index][key] - idle[index][key])).toBeLessThanOrEqual(1);
                }
            }
            expect(pending.calls).toBe(1);
            pending.release(409);
            await expect(page.getByRole('alert')).toContainText('changed elsewhere');
            await expect(page.locator('.bn-editor')).toContainText('Keep these newer synthetic words.');
            await expect(page.getByRole('button', { name: operation.label, exact: true })).toBeEnabled();
            await expect(page.locator('.publishing-buttons [aria-busy=true],.editor-views [aria-busy=true]')).toHaveCount(0);
            expect(writes).toEqual(operation.label === 'Publish' || operation.live
                ? ['/api/admin/posts', '/api/admin/publish'] : [operation.path]);
            expect(await (await request.get('/')).text()).not.toContain('Keep these newer synthetic words.');
        } finally { pending.release(409); }
    });
}

test('Refresh Media keeps native availability, does not borrow removal loading and receives successful-removal focus', async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__media_fixture');
    await signIn(page);
    await page.getByRole('button', { name: 'Media', exact: true }).click();
    const refresh = page.getByRole('button', { name: 'Refresh Media', exact: true });
    await expect(refresh).toBeEnabled();
    await expect(refresh).toHaveAttribute('type', 'button');
    await expect(refresh).toHaveAttribute('data-tone', 'secondary');
    const removal = await hold(page, `/api/admin/media/${safeImage}`, 'DELETE');
    try {
        await page.getByRole('button', { name: `Remove permanently ${safeImage}`, exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Remove permanently', exact: true }).click();
        await removal.started;
        await expect(refresh).toBeDisabled();
        await expect(refresh).toHaveAccessibleName('Refresh Media');
        await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
        expect(removal.calls).toBe(1);
        removal.release(null);
        await expect(refresh).toBeFocused();
        await expect(refresh).toBeEnabled();
        await refresh.click();
        await expect(page.getByText('Permanently removed; audit retained', { exact: true })).toBeVisible();
    } finally { removal.release(503); }
});

test('completed removal does not steal focus deliberately moved to media search', async ({ page, request }) => {
    await request.post('http://127.0.0.1:54329/__media_fixture');
    await signIn(page);
    await page.getByRole('button', { name: 'Media', exact: true }).click();
    const removal = await hold(page, `/api/admin/media/${safeImage}`, 'DELETE');
    try {
        await page.getByRole('button', { name: `Remove permanently ${safeImage}`, exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Remove permanently', exact: true }).click();
        await removal.started;
        const search = page.getByLabel('Find media');
        await search.focus();
        removal.release(null);
        await expect(page.getByRole('status')).toContainText(`Image ${safeImage} permanently removed`);
        await expect(page.getByRole('button', { name: 'Refresh Media', exact: true })).toBeEnabled();
        await expect(search).toBeFocused();
    } finally { removal.release(503); }
});
