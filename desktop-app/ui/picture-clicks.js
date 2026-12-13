'use strict';
// Installed only on our player or in the isolated video-only view.
window.__twBindPictureClicks = (video, toggle) => {
    const doc = video.ownerDocument, view = doc.defaultView;
    let first = null;
    function reset() { first = null; }
    function onClick(event) {
        // Chromium retargets the native controls' clicks to the video itself.
        if (event.target !== video || event.button !== 0 || event.detail === 0 ||
            (video.controls && event.clientY >= video.getBoundingClientRect().bottom - 64)) {
            reset();
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        // Count on click, never again on the ensuing native dblclick. Keep
        // the system double-click interval, plus a small movement tolerance
        // for two clicks that Windows reports separately.
        if (event.type === 'dblclick') return;
        const { clientX:x, clientY:y, timeStamp:time } = event;
        if (first && (event.detail === 2 || (time - first.time <= 500 &&
            Math.hypot(x - first.x, y - first.y) <= 14))) {
            reset();
            toggle();
        } else first = {x,y,time};
    }
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('dblclick', onClick, true);
    view.addEventListener('blur', reset);
    video.addEventListener('loadstart', reset);
    return () => {
        doc.removeEventListener('click', onClick, true);
        doc.removeEventListener('dblclick', onClick, true);
        view.removeEventListener('blur', reset);
        video.removeEventListener('loadstart', reset);
    };
};
