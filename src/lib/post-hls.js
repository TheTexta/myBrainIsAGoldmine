/* global document, window, IntersectionObserver */

// A classic script works inside the existing opaque-origin, sandboxed post
// preview as well as on the public page. The library is a same-site asset.
(() => {
    const libraryUrl = document.currentScript?.dataset.library;
    let library;
    function loadLibrary() {
        library ??= new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = libraryUrl;
            script.onload = () => window.Hls ? resolve(window.Hls) : reject();
            script.onerror = reject;
            document.head.append(script);
        });
        return library;
    }
    async function mount(video) {
        const source = video.getAttribute('src');
        if (!source || !libraryUrl) return;
        const native = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
        if (!window.MediaSource && native) return;
        video.removeAttribute('src');
        video.load();
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        status.textContent = 'Loading video…';
        video.after(status);
        let stream;
        function unavailable() {
            stream?.destroy();
            status.textContent = 'Video playback is unavailable. Refresh the page or reopen Preview to try again.';
        }
        function fallback() {
            if (!native) { unavailable(); return; }
            video.src = source;
            status.remove();
        }
        try {
            const Hls = await loadLibrary();
            if (!Hls.isSupported()) { fallback(); return; }
            stream = new Hls({ enableWorker: false });
            stream.on(Hls.Events.MANIFEST_PARSED, () => status.remove());
            stream.on(Hls.Events.ERROR, (_event, details) => {
                if (details.fatal) {
                    if (!status.isConnected) video.after(status);
                    unavailable();
                }
            });
            stream.attachMedia(video);
            stream.loadSource(source);
            window.addEventListener('pagehide', event => { if (!event.persisted) stream.destroy(); });
        } catch { fallback(); }
    }
    const videos = document.querySelectorAll('video[data-shared-hls]');
    if (!('IntersectionObserver' in window)) { videos.forEach(mount); return; }
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer.unobserve(entry.target);
            void mount(entry.target);
        }
    }, { rootMargin: '200px' });
    videos.forEach(video => observer.observe(video));
})();
