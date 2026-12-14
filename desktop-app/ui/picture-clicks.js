'use strict';
// Installed only on our player or in the isolated video-only view.
window.__twBindPictureClicks = (video, toggle, hold = null) => {
    const doc = video.ownerDocument, view = doc.defaultView;
    let first = null, press = null, suppressClick = false;
    function finish(commit) {
        if (!press) return;
        const {timer, active, id} = press;
        press = null;
        clearTimeout(timer);
        if (video.hasPointerCapture?.(id)) video.releasePointerCapture(id);
        if (active) hold.end(commit);
    }
    function reset() { first = null; finish(false); }
    function onPointer(event) {
        if (event.type === 'pointerdown') {
            if (press || event.isPrimary === false || event.button !== 0) { reset(); return; }
            suppressClick = false;
            const {pointerId:id, clientX:x, clientY:y} = event;
            if (!hold.canStart(x,y)) return;
            const timer = setTimeout(() => {
                if (!press || press.timer !== timer) return;
                first = null;
                suppressClick = true;
                press.active = hold.begin(x,y);
            },450);
            press = {id,x,y,timer,active:false};
            video.setPointerCapture?.(id);
        } else if (press && press.id === event.pointerId) {
            if (event.type === 'pointerup') finish(true);
            else if (event.type !== 'pointermove' || Math.hypot(event.clientX-press.x,event.clientY-press.y)>14) {
                suppressClick = true;
                reset();
            }
        }
    }
    const pointers = hold ? ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'] : [];
    for (const name of pointers) video.addEventListener(name,onPointer);
    function onClick(event) {
        // Chromium retargets the native controls' clicks to the video itself.
        if (event.target !== video || event.button !== 0 || event.detail === 0 ||
            suppressClick || (video.controls && event.clientY >= video.getBoundingClientRect().bottom - 64)) {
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
        reset();
        for (const name of pointers) video.removeEventListener(name,onPointer);
        doc.removeEventListener('click', onClick, true);
        doc.removeEventListener('dblclick', onClick, true);
        view.removeEventListener('blur', reset);
        video.removeEventListener('loadstart', reset);
    };
};
