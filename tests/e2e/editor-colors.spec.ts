import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';

const text = 'Synthetic private writing. Preserve this text on rejection.';
const colors = ['default', 'gray', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'];

async function selectWriting(page: Page) {
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.bn-editor p').first().click({ position: { x: 8, y: 8 } });
    await page.keyboard.press('ControlOrMeta+A');
    const toolbar = page.locator('.bn-formatting-toolbar');
    await expect(toolbar).toBeVisible();
    await expect.poll(() => toolbar.evaluate(el => {
        let opacity = 1;
        for (let node: Element | null = el; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
        return opacity;
    })).toBe(1);
    await expect.poll(() => page.evaluate(() => getSelection()?.toString().trim())).toBe(text);
}

async function saveAndReload(page: Page, styles: Record<string, string | boolean>) {
    const saved = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/admin/posts'));
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    expect((await saved).postDataJSON().document[0].content).toEqual([{ type: 'text', text, styles }]);
    await expect(page.getByText('Draft saved. The live site has not changed.', { exact: true })).toBeVisible();
    // Each independent menu path starts from a restored saved selection, not
    // the vendor's still-closing toolbar snapshot after the previous choice.
    await page.reload();
    await page.getByRole('button', { name: /^Colors keyboard fixture/ }).click();
}

async function openColors(page: Page) {
    const trigger = page.getByRole('button', { name: 'Colors', exact: true });
    // Exercise real sequential focus, including native horizontal toolbar scrolling.
    for (let i = 0; i < 16 && !await trigger.evaluate(el => el === document.activeElement); i++) {
        await page.keyboard.press('Tab');
    }
    await expect(trigger).toBeFocused();
    // Native keyboard scrolling also exposes a partially visible edge button.
    await page.keyboard.press('ArrowRight');
    await page.locator('.bn-formatting-toolbar').evaluate(async el => {
        let previous = el.scrollLeft, stable = 0;
        for (let frame = 0; frame < 120 && stable < 4; frame++) {
            await new Promise(resolve => requestAnimationFrame(resolve));
            const current = el.scrollLeft;
            stable = current === previous ? stable + 1 : 0;
            previous = current;
        }
        if (stable < 4) throw new Error('Native toolbar scrolling did not settle.');
    });
    await expect(trigger).toBeFocused();
    await inVisibleBounds(trigger);
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu).toHaveCSS('opacity', '1');
    await expect(page.getByRole('menuitem')).toHaveCount(20);
    // Host header offsets must not pan the outer page during local menu focus.
    await expect(page.getByRole('menuitem').first()).toHaveCSS('scroll-margin-block-start', '0px');
    await expect(page.getByRole('menuitem').first()).toHaveCSS('scroll-margin-block-end', '0px');
    await inVisibleBounds(menu);
    return menu;
}

async function inVisibleBounds(item: Locator) {
    await expect.poll(() => item.evaluate(el => {
        const r = el.getBoundingClientRect();
        const v = visualViewport!;
        const menu = el.closest('[role="menu"]');
        const clip = menu?.getBoundingClientRect();
        return r.width > 0 && r.height > 0
            && r.left >= v.offsetLeft && r.right <= v.offsetLeft + v.width
            && r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height
            && (!clip || (r.top >= clip.top && r.bottom <= clip.bottom));
    })).toBe(true);
}

async function capture(page: Page, info: TestInfo, name: string) {
    await info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
    await info.attach(`${name}-geometry`, { body: JSON.stringify(await page.evaluate(() => {
        const node = (el: Element | null) => {
            if (!el) return null;
            const r = el.getBoundingClientRect(), s = getComputedStyle(el);
            return { label: el.getAttribute('aria-label'), test: el.getAttribute('data-test'),
                x: r.x, y: r.y, width: r.width, height: r.height, display: s.display,
                overflowX: s.overflowX, overflowY: s.overflowY,
                scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
        };
        return { viewport: { innerWidth, clientWidth: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth, dpr: devicePixelRatio,
            visualWidth: visualViewport?.width, visualLeft: visualViewport?.offsetLeft },
            active: node(document.activeElement), toolbar: node(document.querySelector('.bn-formatting-toolbar')),
            trigger: node(document.querySelector('[data-test="colors"]')), menu: node(document.querySelector('[role="menu"]')) };
    })), contentType: 'application/json' });
}

for (const width of [320, 390, 720, 1440]) for (const theme of ['light', 'dark'] as const) {
    test(`Colors stays reachable and preserves formatting at ${width}px in ${theme}`, async ({ page, request, baseURL }, info) => {
        await page.setViewportSize({ width, height: width === 720 ? 506 : width === 390 ? 844 : 900 });
        await page.emulateMedia({ colorScheme: theme });
        await request.post('http://127.0.0.1:54329/__reset');
        await page.route('**/*', localRequestsOnly);
        const signed = await (await request.post('http://127.0.0.1:54329/auth/v1/token', { data: { email: 'editor@local.test' } })).json();
        expect((await request.post('/api/admin/posts', { headers: { Authorization: `Bearer ${signed.access_token}`, Origin: baseURL! },
            data: { id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', title: 'Colors keyboard fixture', revision: 0,
                document: [{ type: 'paragraph', content: [{ type: 'text', text, styles: { bold: true } }] }] } })).ok()).toBe(true);
        await page.goto('/admin');
        await page.getByLabel('Email', { exact: true }).fill('editor@local.test');
        await page.getByLabel('Password', { exact: true }).fill('test-only-password');
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
        await page.getByRole('button', { name: /^Colors keyboard fixture/ }).click();
        const editor = page.getByRole('textbox', { name: 'Entry content', exact: true });
        await expect(page.locator('.bn-container')).toHaveAttribute('data-color-scheme', theme);
        const mutations: string[] = [];
        page.on('request', req => { if (req.method() !== 'GET' && new URL(req.url()).pathname.startsWith('/api/admin/')) mutations.push(req.url()); });
        await selectWriting(page);
        await capture(page, info, 'selection');
        const menu = await openColors(page);
        await capture(page, info, 'open');
        // Arrow navigation must expose each choice, not merely mount hidden rows.
        for (const color of colors.slice(0, 4)) {
            await page.keyboard.press('ArrowDown');
            const item = page.locator(`[data-test="text-color-${color}"]`);
            await expect(item).toBeFocused();
            await inVisibleBounds(item);
        }
        await page.keyboard.press('Enter');
        await expect(editor.locator('[data-style-type="textColor"][data-value="red"]')).toHaveText(text);
        await expect(editor.locator('strong')).toHaveText(text);
        await expect(editor).toBeFocused();
        await expect(page.getByRole('menu')).toHaveCount(0);
        expect(mutations).toEqual([]);
        await saveAndReload(page, { bold: true, textColor: 'red' });
        mutations.length = 0;
        await selectWriting(page);
        await openColors(page);
        for (const section of ['text', 'background']) for (const color of colors) {
            await page.keyboard.press('ArrowDown');
            const item = page.locator(`[data-test="${section}-color-${color}"]`);
            await expect(item).toBeFocused();
            await inVisibleBounds(item);
        }
        await capture(page, info, 'last-choice');
        const menuScroll = await menu.evaluate(el => ({ top: el.scrollTop, height: el.clientHeight, total: el.scrollHeight }));
        if (menuScroll.total > menuScroll.height) expect(menuScroll.top).toBeGreaterThan(0);
        await page.keyboard.press('Enter');
        await expect(editor.locator('[data-style-type="backgroundColor"][data-value="pink"]')).toHaveText(text);
        await expect(editor.locator('[data-style-type="textColor"][data-value="red"]')).toHaveText(text);
        await expect(editor.locator('strong')).toHaveText(text);
        await expect(editor).toBeFocused();
        await expect(page.getByRole('menu')).toHaveCount(0);
        expect(mutations).toEqual([]);
        await saveAndReload(page, { bold: true, textColor: 'red', backgroundColor: 'pink' });
        mutations.length = 0;
        await selectWriting(page);
        await openColors(page);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('menu')).toHaveCount(0);
        await expect(editor).toBeFocused();
        await expect.poll(() => page.evaluate(() => getSelection()?.toString().trim())).toBe(text);
        await capture(page, info, 'escape');
        expect(mutations).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        await expect(page.frameLocator('iframe[title="Post preview"]').locator('strong')).toHaveText(text);
        await page.getByRole('button', { name: 'Write', exact: true }).click();
        await expect(editor.locator('[data-style-type="backgroundColor"][data-value="pink"]')).toHaveText(text);
        await expect(editor.locator('[data-style-type="textColor"][data-value="red"]')).toHaveText(text);
    });
}
