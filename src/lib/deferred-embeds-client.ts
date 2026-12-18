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
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
        for (const entry of entries) if (entry.isIntersecting) load(entry.target as HTMLElement);
    }, { rootMargin: '300px 0px' });
    const videos: HTMLElement[] = [];
    const handlers: (() => void)[] = [];
    for (const wrapper of wrappers) {
        if (wrapper.dataset.deferredEmbed === 'Spotify') {
            if (observer) observer.observe(wrapper);
            else {
                // Fall back to browser-managed lazy loading on older clients.
                const frame = wrapper.querySelector<HTMLIFrameElement>('iframe[data-embed-src]');
                if (frame) frame.loading = 'lazy';
                load(wrapper);
            }
            continue;
        }
        videos.push(wrapper);
        const button = wrapper.querySelector<HTMLButtonElement>('[data-load-embed]');
        if (!button) continue;
        const activate = () => load(wrapper, true);
        button.hidden = false;
        button.addEventListener('click', activate);
        handlers.push(() => button.removeEventListener('click', activate));
    }
    const observeVideos = () => {
        for (const wrapper of videos) {
            if (wrapper.querySelector('iframe[data-embed-src]')) observer?.observe(wrapper);
        }
    };
    if (observer && videos.length) window.addEventListener('scroll', observeVideos, { once: true, passive: true });
    return () => {
        if (observer) window.removeEventListener('scroll', observeVideos);
        observer?.disconnect();
        handlers.forEach((remove) => remove());
    };
}
