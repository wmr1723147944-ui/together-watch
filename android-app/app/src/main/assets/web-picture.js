/* Web playback can adjust contrast and colour, not run the native GPU pipeline.
 * Limit it to a verified video surface or one visible, decoded feature. */
((mode) => {
    const filters = {
        efficiency: 'contrast(1.035) saturate(1.025)',
        quality: 'contrast(1.07) saturate(1.05)',
        ultra: 'contrast(1.11) saturate(1.08)'
    };
    const filter = filters[mode];
    const prior = window.__twPicture;
    let target = null;
    if (filter && window.__twSurface?.valid()) {
        target = document.querySelector('video[data-tw-inline],iframe[data-tw-inline]');
    } else if (filter) {
        const videos = Array.from(document.querySelectorAll('video')).filter(v => {
            const r = v.getBoundingClientRect();
            return r.width >= 240 && r.height >= 130 && v.readyState >= 2 &&
                Number.isFinite(v.duration) && v.duration > 30 && !v.ended && !v.error &&
                !v.closest('[data-ad="true"],[data-advertisement],.video-ad,.preroll,.vjs-ad-playing,.ima-ad-container') &&
                v.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) !== false;
        });
        if (videos.length === 1) target = videos[0];
    }
    if (target?.mediaKeys || target?.__twEncrypted) target = null;
    if (prior && target && prior.target === target && prior.mode === mode && prior.style.isConnected) return true;
    if (prior) {
        prior.target.removeAttribute('data-tw-picture');
        prior.style.remove();
        delete window.__twPicture;
    }
    if (!target) return !filter;
    const style = document.createElement('style');
    style.textContent = 'video[data-tw-picture],iframe[data-tw-picture]{filter:' + filter + '!important}';
    target.setAttribute('data-tw-picture','');
    document.documentElement.appendChild(style);
    window.__twPicture = {target, style, mode};
    return getComputedStyle(target).filter !== 'none';
})
