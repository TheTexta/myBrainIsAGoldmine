import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { localRequestsOnly } from '../support/browser';

const text = 'Synthetic private writing. Preserve this text on rejection.';
const url = 'https://example.invalid/mybrain-create-link-proof';

async function settled(page: Page) {
    await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(document.getAnimations().filter(animation => animation.playState === 'running'
            && Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {})));
        let previous = '', stable = 0;
        for (let frame = 0; frame < 120 && stable < 4; frame++) {
            await new Promise(resolve => requestAnimationFrame(resolve));
            const current = JSON.stringify([scrollX, scrollY, visualViewport?.offsetLeft, visualViewport?.offsetTop,
                ...[...document.querySelectorAll('.bn-formatting-toolbar,[role="dialog"]')].map(el => {
                    const r = el.getBoundingClientRect();
                    return [r.x, r.y, r.width, r.height, el.scrollLeft, el.scrollTop];
                })]);
            stable = current === previous ? stable + 1 : 0;
            previous = current;
        }
        if (stable < 4) throw new Error('Link placement/native scrolling did not settle.');
    });
}

async function inViewport(locator: Locator) {
    await expect.poll(() => locator.evaluate(el => {
        const r = el.getBoundingClientRect(), v = visualViewport!;
        const dialog = el.closest('[role="dialog"]')?.getBoundingClientRect();
        return r.width > 0 && r.height > 0
            && r.left >= v.offsetLeft && r.right <= v.offsetLeft + v.width
            && r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height
            && (!dialog || (r.left >= dialog.left && r.right <= dialog.right && r.top >= dialog.top && r.bottom <= dialog.bottom));
    })).toBe(true);
}

async function selectWriting(page: Page) {
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.bn-editor p').first().click({ position: { x: 8, y: 8 } });
    await page.keyboard.press('ControlOrMeta+A');
    await expect(page.locator('.bn-formatting-toolbar')).toBeVisible();
    await expect.poll(() => page.locator('.bn-formatting-toolbar').evaluate(el => {
        let opacity = 1;
        for (let node: Element | null = el; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
        return opacity;
    })).toBe(1);
    await expect.poll(() => page.evaluate(() => getSelection()?.toString().trim())).toBe(text);
}

async function capture(page: Page, info: TestInfo, name: string) {
    await settled(page);
    await info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
    await info.attach(`${name}-geometry`, { body: JSON.stringify(await page.evaluate(() => {
        const node = (el: Element | null) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom,
                opacity: getComputedStyle(el).opacity, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop,
                value: el instanceof HTMLInputElement ? el.value : undefined };
        };
        return { viewport: { width: visualViewport?.width, height: visualViewport?.height,
            left: visualViewport?.offsetLeft, top: visualViewport?.offsetTop, dpr: devicePixelRatio,
            scrollX, scrollY, scrollWidth: document.documentElement.scrollWidth },
            active: node(document.activeElement), toolbar: node(document.querySelector('.bn-formatting-toolbar')),
            trigger: node(document.querySelector('[data-test="createLink"]')),
            dialog: node(document.querySelector('[role="dialog"]')), input: node(document.querySelector('[role="dialog"] input')) };
    })), contentType: 'application/json' });
}

for (const width of [320, 390, 720, 1440]) for (const theme of ['light', 'dark'] as const) {
    test(`Create link fits and retains paced keyboard input at ${width}px in ${theme}`, async ({ page, request, baseURL }, info) => {
        await page.setViewportSize({ width, height: width === 720 ? 506 : width === 390 ? 844 : 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'no-preference' });
        await request.post('http://127.0.0.1:54329/__reset');
        await page.route('**/*', localRequestsOnly);
        const signed = await (await request.post('http://127.0.0.1:54329/auth/v1/token', { data: { email: 'editor@local.test' } })).json();
        expect((await request.post('/api/admin/posts', { headers: { Authorization: `Bearer ${signed.access_token}`, Origin: baseURL! },
            data: { id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', title: 'Link keyboard fixture', revision: 0,
                document: [{ type: 'paragraph', content: [{ type: 'text', text, styles: { bold: true } }] }] } })).ok()).toBe(true);
        await page.goto('/admin');
        await page.getByLabel('Email', { exact: true }).fill('editor@local.test');
        await page.getByLabel('Password', { exact: true }).fill('test-only-password');
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
        await page.getByRole('button', { name: /^Link keyboard fixture/ }).click();
        await expect(page.locator('.bn-container')).toHaveAttribute('data-color-scheme', theme);
        const mutations: string[] = [];
        page.on('request', req => { if (req.method() !== 'GET' && new URL(req.url()).pathname.startsWith('/api/admin/')) mutations.push(req.url()); });
        const editor = page.getByRole('textbox', { name: 'Entry content', exact: true });

        for (const opener of ['primary-shortcut', 'control-shortcut', 'keyboard-toolbar', 'pointer-toolbar']) {
            if (opener !== 'primary-shortcut') {
                // Independent paths discard only this fixture's unsaved link;
                // no vendor immediate-reopen assumptions or private API writes.
                await page.reload();
                await page.getByRole('button', { name: /^Link keyboard fixture/ }).click();
            }
            await selectWriting(page);
            const scroll = await page.evaluate(() => ({ x: scrollX, y: scrollY, left: visualViewport!.offsetLeft, top: visualViewport!.offsetTop }));
            if (opener.endsWith('shortcut')) await page.keyboard.press(opener === 'primary-shortcut' ? 'ControlOrMeta+k' : 'Control+k');
            else {
                const trigger = page.getByRole('button', { name: 'Create link', exact: true });
                if (opener === 'keyboard-toolbar') {
                    for (let i = 0; i < 16 && !await trigger.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Tab');
                    await expect(trigger).toBeFocused();
                    await page.keyboard.press('ArrowRight');
                    await settled(page);
                    await inViewport(trigger);
                    await page.keyboard.press('Enter');
                } else {
                    const box = (await page.locator('.bn-formatting-toolbar').boundingBox())!;
                    await page.mouse.move(Math.min(width - 10, box.x + box.width - 10), box.y + box.height / 2);
                    await page.mouse.wheel(600, 0);
                    await settled(page);
                    await inViewport(trigger);
                    await trigger.click();
                }
            }
            const dialog = page.getByRole('dialog', { name: 'Create link', exact: true });
            const input = page.getByRole('textbox', { name: 'Edit URL', exact: true });
            await expect(dialog).toBeVisible();
            await expect(dialog).toHaveCSS('opacity', '1');
            await expect(input).toBeFocused();
            await settled(page);
            await capture(page, info, `${opener}-open`);
            await inViewport(dialog);
            await inViewport(input);
            await inViewport(page.locator('[data-test="createLink"]'));
            if (opener === 'control-shortcut') {
                await page.keyboard.press('Tab');
                await page.keyboard.press('Shift+Tab');
                await expect(input).toBeFocused();
                await settled(page);
                await capture(page, info, 'control-shortcut-tab-return');
                await inViewport(input);
            }
            await page.keyboard.type(url, { delay: 25 });
            await expect(input).toHaveValue(url);
            await expect(input).toBeFocused();
            await settled(page);
            await inViewport(dialog);
            await inViewport(input);
            await capture(page, info, `${opener}-typed`);
            expect(await page.evaluate(() => ({ x: scrollX, y: scrollY, left: visualViewport!.offsetLeft, top: visualViewport!.offsetTop }))).toEqual(scroll);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
            const submit = opener === 'primary-shortcut' || opener === 'keyboard-toolbar';
            await page.keyboard.press(submit ? 'Enter' : 'Escape');
            await expect(dialog).toHaveCount(0);
            await expect(editor).toBeFocused();
            await expect(editor).toHaveText(text);
            await expect(editor.locator('strong')).toHaveText(text);
            await expect.poll(() => page.evaluate(() => getSelection()?.toString().trim())).toBe(text);
            if (submit) await expect(editor.locator(`a[href="${url}"]`)).toHaveText(text);
            else await expect(editor.locator('a')).toHaveCount(0);
            await capture(page, info, `${opener}-${submit ? 'enter' : 'escape'}`);
            expect(mutations).toEqual([]);
        }
    });
}
