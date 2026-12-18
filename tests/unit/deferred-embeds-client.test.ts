import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountDeferredEmbeds } from '../../src/lib/deferred-embeds-client';

afterEach(() => vi.unstubAllGlobals());
function fixture(provider: 'VideoPress' | 'Spotify' = 'VideoPress') {
    const embedSrc = provider === 'Spotify' ? 'https://open.spotify.com/embed/track/abc' : 'https://videopress.com/embed/abc';
    const frame = { dataset: { embedSrc } as Record<string, string>, src: '', loading: '', removeAttribute: vi.fn(), focus: vi.fn() };
    const placeholder = { hidden: false, contains: vi.fn(() => false) };
    let activate!: () => void;
    const button = { hidden: true, addEventListener: vi.fn((_name, listener) => { activate = listener; }), removeEventListener: vi.fn() };
    const wrapper = { dataset: { deferredEmbed: provider }, querySelector: (selector: string) => selector.startsWith('iframe') ? frame.dataset.embedSrc ? frame : null : selector === '[data-load-embed]' ? button : placeholder };
    const root = { querySelectorAll: () => [wrapper] } as unknown as ParentNode;
    vi.stubGlobal('document', { activeElement: null });
    vi.stubGlobal('window', new EventTarget());
    return { root, frame, placeholder, button, wrapper, activate: () => activate() };
}
describe('deferred player activation', () => {
    it('observes Spotify immediately without moving focus or reloading on scroll', () => {
        const view = fixture('Spotify');
        let notify!: IntersectionObserverCallback;
        const observer = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
        vi.stubGlobal('IntersectionObserver', class {
            constructor(callback: IntersectionObserverCallback) { notify = callback; return observer; }
        });
        const dispose = mountDeferredEmbeds(view.root);
        expect(observer.observe).toHaveBeenCalledExactlyOnceWith(view.wrapper);
        expect(view.frame.src).toBe('');
        const entry = { target: view.wrapper, isIntersecting: true } as unknown as IntersectionObserverEntry;
        notify([entry], observer as unknown as IntersectionObserver);
        expect(view.frame.src).toBe('https://open.spotify.com/embed/track/abc');
        expect(view.frame.focus).not.toHaveBeenCalled();
        window.dispatchEvent(new Event('scroll'));
        expect(observer.observe).toHaveBeenCalledOnce();
        dispose();
    });
    it('uses native lazy loading for Spotify without IntersectionObserver', () => {
        vi.stubGlobal('IntersectionObserver', undefined);
        const view = fixture('Spotify');
        mountDeferredEmbeds(view.root);
        expect(view.frame.src).toContain('spotify.com/embed');
        expect(view.frame.loading).toBe('lazy');
    });
    it('observes VideoPress after the first scroll, activates nearby players once and cleans up', () => {
        const view = fixture();
        let notify!: IntersectionObserverCallback;
        const observer = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
        let options: IntersectionObserverInit | undefined;
        vi.stubGlobal('IntersectionObserver', class {
            constructor(callback: IntersectionObserverCallback, init: IntersectionObserverInit) { notify = callback; options = init; return observer; }
        });
        const dispose = mountDeferredEmbeds(view.root);
        expect(view.frame.src).toBe('');
        expect(view.button.hidden).toBe(false);
        expect(options?.rootMargin).toBe('300px 0px');
        expect(observer.observe).not.toHaveBeenCalled();
        window.dispatchEvent(new Event('scroll'));
        window.dispatchEvent(new Event('scroll'));
        expect(observer.observe).toHaveBeenCalledExactlyOnceWith(view.wrapper);
        const event = (isIntersecting: boolean) => notify([{ target: view.wrapper, isIntersecting }] as unknown as IntersectionObserverEntry[], observer as unknown as IntersectionObserver);
        event(false);
        expect(view.frame.src).toBe('');
        event(true);
        expect(view.frame.src).toBe('https://videopress.com/embed/abc');
        expect(view.placeholder.hidden).toBe(true);
        expect(view.frame.removeAttribute).toHaveBeenCalledWith('aria-hidden');
        expect(view.frame.focus).not.toHaveBeenCalled();
        event(true);
        expect(observer.unobserve).toHaveBeenCalledTimes(1);
        dispose();
        expect(observer.disconnect).toHaveBeenCalledTimes(1);
        expect(view.button.removeEventListener).toHaveBeenCalledWith('click', expect.any(Function));
    });
    it('skips an explicitly loaded player and removes the scroll listener on early disposal', () => {
        const observer = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
        vi.stubGlobal('IntersectionObserver', class { constructor() { return observer; } });
        const view = fixture();
        const dispose = mountDeferredEmbeds(view.root);
        view.activate();
        window.dispatchEvent(new Event('scroll'));
        expect(view.frame.focus).toHaveBeenCalledOnce();
        expect(observer.observe).not.toHaveBeenCalled();
        dispose();

        const next = fixture();
        const unmount = mountDeferredEmbeds(next.root);
        unmount();
        window.dispatchEvent(new Event('scroll'));
        expect(observer.observe).not.toHaveBeenCalled();
    });
    it('supports explicit activation and focus without IntersectionObserver', () => {
        vi.stubGlobal('IntersectionObserver', undefined);
        const view = fixture();
        mountDeferredEmbeds(view.root);
        expect(view.frame.src).toBe('');
        view.activate();
        expect(view.frame.src).toContain('videopress.com/embed');
        expect(view.frame.focus).toHaveBeenCalledTimes(1);
    });
});
