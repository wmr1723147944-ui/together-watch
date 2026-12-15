/* Per-frame discovery. Request metadata where needed, never start playback. */
(() => {
    const result = { protected: false, candidates: [] };
    const seen = new Set();
    function scan(root, depth = 0) {
        if (depth > 5 || seen.has(root)) return;
        seen.add(root);
        // A newly inserted child frame in the muted source view can still
        // have a 0×0 viewport until the embedder's layout has been measured.
        for(const frame of Array.from(root.querySelectorAll('iframe')).slice(0,32))frame.getBoundingClientRect();
        for (const video of root.querySelectorAll('video')) {
            if (!video.__twEncryptedListener) {
                video.__twEncryptedListener = true;
                video.addEventListener('encrypted', () => { video.__twEncrypted = true; });
            }
            if (video.mediaKeys || video.__twEncrypted) { result.protected = true; continue; }
            const r = video.getBoundingClientRect();
            // An iframe can contain a fixed 640px player even when the
            // embedding page gives the entire frame a 0px or 1px viewport.
            const utilityFrame=window!==window.top && (window.innerWidth<=1 || window.innerHeight<=1);
            const visible = !utilityFrame && r.width>=240 && r.height>=130 && !video.ended && !video.error
                && !video.closest?.('[data-ad="true"],[data-advertisement],.video-ad,.preroll,.vjs-ad-playing,.ima-ad-container')
                && video.checkVisibility?.({opacityProperty:true,visibilityProperty:true})!==false;
            const sources = video.querySelectorAll('source[src]');
            const url = video.currentSrc || video.src;
            // The page is kept muted and out of sight while identifying the
            // episode. A paused preload=none player has no duration to inspect
            // until Chromium is asked for metadata. Do not call play()/load(),
            // choose a <source> ourselves, or interrupt an ongoing load.
            if (visible && video.readyState === 0 && video.preload === 'none' && !video.srcObject && !video.error && (url || sources.length))
                video.preload = 'metadata';
            const decoded=video.readyState>=2 && video.videoWidth>0 && !!video.currentSrc && !video.srcObject;
            const short=visible && video.duration>30 && video.duration<120 && !video.paused && decoded && !video.loop
                && video.currentTime>0 && video.currentTime<video.duration;
            const details = { dom: true, main: visible && video.readyState >= 1 && Number.isFinite(video.duration) && (video.duration>=120 || short),
                area:r.width*r.height, decoded, short, featureSize:visible,
                active: visible && !video.paused && video.readyState >= 1,
                position: video.currentTime || 0, duration: Number.isFinite(video.duration) ? video.duration : 0 };
            if (url) {
                let bound='';
                if(url.startsWith('blob:') && details.main){
                    try{for(const hls of [video.hls,window.hls,window.dp?.plugins?.hls]){
                        if(hls?.media===video && hls.mediaSource?.readyState!=='closed' && typeof hls.url==='string' && /^https:\/\//i.test(hls.url)){bound=hls.url;break;}
                    }}catch{}
                    try {
                        const bindings=window.__twMediaBindings?.read(video) || [];
                        if(bindings.length===1)bound=bindings[0].url;
                        else if(bindings.length>1)bound='';
                    } catch { /* A missing/incompatible optional binding must not discard this frame. */ }
                }
                result.candidates.push({ url:bound||url, ...details, current:!!video.currentSrc && !video.srcObject,
                    hls:!!bound, blobReady:!bound && url.startsWith('blob:') && details.main && video.readyState>=2 });
            }
            for (const source of sources) result.candidates.push({ url: source.src });
        }
        for (const node of Array.from(root.querySelectorAll('*')).slice(0, 3000)) if (node.shadowRoot) scan(node.shadowRoot, depth + 1);
    }
    scan(document);
    for (const entry of performance.getEntriesByType('resource').slice(-150)) result.candidates.push({ url: entry.name });
    result.candidates = result.candidates.slice(0, 200);
    return result;
})()
