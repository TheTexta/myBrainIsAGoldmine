export function mountDeferredEmbeds(root: ParentNode = document) {
    const wrappers = [...root.querySelectorAll<HTMLElement>('[data-deferred-embed]')];
    const load = (wrapper: HTMLElement, focus = false) => {
        const frame = wrapper.querySelector<HTMLIFrameElement>('iframe[data-embed-src]');
        if (!frame?.dataset.embedSrc) return;
        const placeholder = wrapper.querySelector<HTMLElement>('[data-embed-placeholder]');
        const moveFocus = focus || Boolean(placeholder?.contains(document.activeElement));
        frame.src = frame.dataset.embedSrc;
        delete frame.dataset.embedSrc;
        frame.removeAttribute('aria-hidden');
        frame.removeAttribute('tabindex');
        if (placeholder) placeholder.hidden = true;
        observer?.unobserve(wrapper);
        if (moveFocus) frame.focus();
    };
    // A missing observer leaves explicit keyboard/pointer activation and the
    // direct-provider link working; it must not eagerly load every player.
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
        for (const entry of entries) if (entry.isIntersecting) load(entry.target as HTMLElement);
    }, { rootMargin: '300px 0px' });
    // A new post can put a player in the first viewport. Keep the initial
    // visit free of provider requests even when that player is already visible.
    const observeNearby = () => {
        for (const wrapper of wrappers) {
            if (wrapper.querySelector('iframe[data-embed-src]')) observer?.observe(wrapper);
        }
    };
    if (observer && wrappers.length) window.addEventListener('scroll', observeNearby, { once: true, passive: true });
    const handlers = wrappers.map((wrapper) => {
        const button = wrapper.querySelector<HTMLButtonElement>('[data-load-embed]');
        const activate = () => load(wrapper, true);
        if (button) { button.hidden = false; button.addEventListener('click', activate); }
        return () => button?.removeEventListener('click', activate);
    });
    return () => {
        if (observer) window.removeEventListener('scroll', observeNearby);
        observer?.disconnect();
        handlers.forEach((remove) => remove());
    };
}
