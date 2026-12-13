import { parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5';

// An outage snapshot is writing, never a cached media capability. Reconstruct a
// small formatting allowlist with NO attributes (including URLs, styles or events).
const formatting = new Set(['div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'strong', 'em', 'b', 'i', 'u', 's', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'br', 'hr', 'a']);
export function feedCopy(html: string): string {
    const fragment = parseFragment(html);
    const clean = (parent: DefaultTreeAdapterMap['parentNode']) => {
        parent.childNodes = parent.childNodes.filter((node) => {
            if ('value' in node) return true;
            if (!('tagName' in node) || !formatting.has(node.tagName)) return false;
            node.attrs = [];
            // Keep link text, not links to potentially withdrawn originals.
            if (node.tagName === 'a') node.tagName = 'span';
            clean(node);
            return true;
        });
    };
    clean(fragment);
    return serialize(fragment);
}
