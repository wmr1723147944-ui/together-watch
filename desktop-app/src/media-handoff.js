/* Pause (and mute autoplay attempts) during handoff or while browsing.
 * No reload: the site's blob and episode remain alive for explicit fallback. */
((action) => {
    function visit(win, depth = 0) {
        if (depth > 5) return;
        try {
            if (action === 'hold' || action === 'handoff') {
                const playing = action === 'handoff' ? Array.from(win.document.querySelectorAll('video'))
                    .filter(v=>!v.paused && !v.ended && !v.error && v.currentSrc && v.readyState>=2 &&
                        v.currentTime>0 && v.duration>30 && !v.loop && !v.mediaKeys && !v.__twEncrypted && !v.srcObject &&
                        !v.closest?.('[data-ad="true"],[data-advertisement],.video-ad,.preroll,.vjs-ad-playing,.ima-ad-container')) : [];
                win.__twDesktopPlayer?.park?.();
                if (!win.__twMediaHold) {
                    const saved = new Map();
                    const pause = event => {
                        const v = event.target;
                        if (!v || !/^(VIDEO|AUDIO)$/.test(v.tagName)) return;
                        if (!saved.has(v)) saved.set(v, v.muted);
                        v.muted = true; v.pause();
                    };
                    win.document.addEventListener('play', pause, true);
                    const v=playing.length===1 ? playing[0] : null;
                    win.__twMediaHold = {saved, pause, v, src:v?.currentSrc};
                }
                for (const v of win.document.querySelectorAll('video,audio')) win.__twMediaHold.pause({target:v});
            } else if (win.__twMediaHold) {
                const {saved, pause, v, src} = win.__twMediaHold;
                win.document.removeEventListener('play', pause, true);
                for (const [v, muted] of saved) v.muted = muted;
                delete win.__twMediaHold;
                if (action==='resume' && v?.isConnected && v.paused && !v.ended && !v.error && v.currentSrc===src)
                    v.play().catch(()=>{});
            }
            for (const f of win.document.querySelectorAll('iframe')) if (f.contentWindow) visit(f.contentWindow, depth + 1);
        } catch (_) { /* Keep cross-origin boundaries intact. */ }
    }
    visit(window);
})
