import { describe, expect, it } from 'vitest';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { legacyEntries } from '../../src/content/legacy';
import { deferEmbeds } from '../../src/lib/deferred-embeds';
import { accessiblePostMarkup } from '../../src/lib/content-accessibility';
import { renderDocument } from '../../src/lib/documents';
import { importLegacyDocument } from '../../src/lib/import-legacy-document';

function elements(html: string) {
    const result: DefaultTreeAdapterMap['element'][] = [];
    const visit = (node: DefaultTreeAdapterMap['node']) => {
        if ('tagName' in node) result.push(node);
        if ('childNodes' in node) node.childNodes.forEach(visit);
    };
    visit(parseFragment(html));
    return result;
}
const attr = (node: DefaultTreeAdapterMap['element'], name: string) => node.attrs.find((item) => item.name === name)?.value;

describe('deferred public players', () => {
    it('defers all three Spotify players and VideoPress, retaining dimensions, permissions and names', () => {
        const html = legacyEntries.map((entry) => accessiblePostMarkup(entry.html, entry.title)).join('');
        const before = elements(html).filter((node) => node.tagName === 'iframe');
        const after = elements(deferEmbeds(html));
        const frames = after.filter((node) => node.tagName === 'iframe');
        expect(frames).toHaveLength(4);
        for (const [index, frame] of frames.entries()) {
            expect(attr(frame, 'src')).toBeUndefined();
            expect(attr(frame, 'data-embed-src')).toBe(attr(before[index]!, 'src'));
            for (const name of ['width', 'height', 'title', 'allow', 'allowfullscreen', 'style']) expect(attr(frame, name)).toBe(attr(before[index]!, name));
            expect(attr(frame, 'aria-hidden')).toBe('true');
            expect(attr(frame, 'tabindex')).toBe('-1');
        }
        const buttons = after.filter((node) => node.tagName === 'button');
        expect(buttons).toHaveLength(1);
        expect(after.filter(node => attr(node, 'data-deferred-embed') === 'Spotify')).toHaveLength(3);
        expect(buttons.every((button) => attr(button, 'aria-label')?.startsWith('Load '))).toBe(true);
        expect(buttons.every((button) => attr(button, 'hidden') === '')).toBe(true);
        const links = after.filter((node) => node.tagName === 'a' && attr(node, 'target') === '_blank');
        expect(links).toHaveLength(4); // Usable without JavaScript or third-party access.
        expect(links.every((link) => attr(link, 'href')?.startsWith('https://'))).toBe(true);
    });
    it('is idempotent, escapes titles and keeps paragraph-contained media valid HTML', () => {
        const deferred = deferEmbeds('<p>Before<iframe title="A &quot;player&quot; &amp; more" src="https://videopress.com/embed/spotify123" width="560" height="315"></iframe>After</p>');
        expect(deferEmbeds(deferred)).toBe(deferred);
        expect(deferred).toContain('aria-label="Load A &quot;player&quot; &amp; more"');
        expect(elements(deferred).filter((node) => node.tagName === 'p')).toHaveLength(1);
    });
    it('leaves editable source, import order, and private preview rendering intact', () => {
        const document = [
            { type: 'embed', props: { url: 'https://open.spotify.com/embed/track/abc' } },
            { type: 'embed', props: { url: 'https://videopress.com/embed/abcd' } },
        ];
        const html = renderDocument(document);
        expect(html).toContain('src="https://open.spotify.com/embed/track/abc"');
        expect(html).not.toContain('data-deferred-embed');
        const imported = importLegacyDocument(html, 'https://site.test', () => []);
        expect(imported).toEqual(document);
        expect(renderDocument(imported)).toBe(html);
        expect(elements(deferEmbeds(html)).filter((node) => node.tagName === 'iframe' && attr(node, 'src'))).toHaveLength(0);
        expect(legacyEntries.flatMap((entry) => elements(entry.html)).filter((node) => node.tagName === 'iframe' && attr(node, 'src'))).toHaveLength(4);
    });
});
