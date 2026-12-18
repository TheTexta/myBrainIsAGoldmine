import { defaultTreeAdapter, html as htmlNamespace, parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5';
import { embedUrl } from './documents';

type Element = DefaultTreeAdapterMap['element'];
const attribute = (element: Element, name: string) => element.attrs.find((item) => item.name === name)?.value;

// Presentation only: archival HTML and editable BlockNote documents are unchanged.
export function deferEmbeds(html: string): string {
    const fragment = parseFragment(html);
    const visit = (node: DefaultTreeAdapterMap['node']) => {
        if ('tagName' in node && node.tagName === 'iframe') {
            const source = attribute(node, 'src');
            const url = embedUrl(source ?? '');
            if (!url || !node.parentNode) return;
            const provider = url.startsWith('https://open.spotify.com/') ? 'Spotify' : 'VideoPress';
            const title = attribute(node, 'title') || `${provider} player`;
            const wrapper = defaultTreeAdapter.createElement('span', htmlNamespace.NS.HTML, [
                { name: 'class', value: 'deferred-embed' }, { name: 'data-deferred-embed', value: provider },
            ]);
            const control = provider === 'VideoPress' ? '<button type="button" data-load-embed hidden>Load player</button>' : '';
            const placeholder = parseFragment(`<span class="embed-placeholder" data-embed-placeholder data-ui>${control}<a class="prose-link" target="_blank" rel="noopener noreferrer">Open ${provider} directly</a></span>`).childNodes[0] as Element;
            if (control) (placeholder.childNodes[0] as Element).attrs.push({ name: 'aria-label', value: `Load ${title}` });
            (placeholder.childNodes.at(-1) as Element).attrs.push({ name: 'href', value: url });
            node.attrs = node.attrs.filter(({ name }) => !['src', 'srcdoc', 'tabindex', 'aria-hidden'].includes(name));
            node.attrs.push({ name: 'data-embed-src', value: source! }, { name: 'aria-hidden', value: 'true' }, { name: 'tabindex', value: '-1' });
            const parent = node.parentNode;
            parent.childNodes.splice(parent.childNodes.indexOf(node), 1, wrapper);
            wrapper.parentNode = parent;
            defaultTreeAdapter.appendChild(wrapper, node);
            defaultTreeAdapter.appendChild(wrapper, placeholder);
            return;
        }
        if ('childNodes' in node) [...node.childNodes].forEach(visit);
    };
    visit(fragment);
    return serialize(fragment);
}
