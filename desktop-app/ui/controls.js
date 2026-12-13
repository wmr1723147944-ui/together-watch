'use strict';
(() => {
    const $ = id => document.getElementById(id);
    const video = $('video'), seek = $('seek'), preview = $('preview');
    const play = $('play'), speed = $('speed'), mute = $('mute'), volume = $('volume');
    const {showControls, togglePlayback} = window.__twBuiltin;
    const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
    const playableLength = () => Number.isFinite(video.duration) && video.duration > 0;
    function clock(time) {
        if (!Number.isFinite(time)) return '--:--';
        const seconds = Math.floor(Math.max(0, time));
        const pad = n => String(n).padStart(2, '0');
        const hours = Math.floor(seconds / 3600);
        return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
    }

    // Preview locally during a drag. Only a committed seek should move the room.
    function commitSeek(time) {
        if (!window.__twDesktopPlayer?.seekTo(time)) video.currentTime = time;
    }
    let scrubbing = false;
    function renderTime() {
        const length = playableLength() ? video.duration : 0;
        const at = scrubbing ? Number(seek.value) : video.currentTime;
        if (!scrubbing) seek.value = at;
        $('elapsed').textContent = clock(at);
        seek.setAttribute('aria-valuetext', clock(at) + ' / ' + clock(video.duration));
        seek.style.setProperty('--played', (length ? 100 * clamp(at / length, 0, 1) : 0) + '%');
        const ranges = video.buffered;
        let buffered = 0;
        for (let i = 0; length && i < ranges.length; ++i) {
            if (ranges.start(i) <= at && ranges.end(i) >= at) buffered = ranges.end(i) / length;
        }
        seek.style.setProperty('--buffer', 100 * clamp(buffered, 0, 1) + '%');
    }
    function resetTimeline() {
        scrubbing = false;
        preview.hidden = true;
        seek.disabled = !playableLength();
        seek.max = seek.disabled ? 1 : video.duration;
        $('duration').textContent = clock(video.duration);
        renderTime();
    }
    for (const name of ['loadedmetadata','emptied']) video.addEventListener(name, resetTimeline);
    video.addEventListener('durationchange', () => { if (!scrubbing) resetTimeline(); });
    for (const name of ['progress','timeupdate','seeked']) video.addEventListener(name, renderTime);
    resetTimeline();

    seek.addEventListener('pointermove', event => {
        if (seek.disabled) return;
        const box = seek.getBoundingClientRect();
        const x = clamp(event.clientX - box.left, 0, box.width);
        preview.textContent = clock(x / box.width * video.duration);
        preview.style.left = clamp(x, 36, box.width - 36) + 'px';
        preview.hidden = false;
    });
    seek.addEventListener('pointerleave', () => { preview.hidden = true; });
    seek.addEventListener('input', () => { scrubbing = true; renderTime(); });
    seek.addEventListener('change', () => {
        scrubbing = false;
        if (playableLength()) commitSeek(Number(seek.value));
        renderTime();
    });
    seek.addEventListener('pointercancel', resetTimeline);
    window.addEventListener('blur', resetTimeline);

    function renderPlayback() {
        const playing = !video.paused && !video.ended;
        play.classList.toggle('playing', playing);
        const action = playing ? '暂停' : '播放';
        play.title = action + '（空格）';
        play.setAttribute('aria-label', action);
    }
    play.onclick = togglePlayback;
    for (const name of ['play','pause','ended','emptied']) video.addEventListener(name, renderPlayback);
    renderPlayback();

    function renderSpeed() {
        const value = String(video.playbackRate);
        // Another client may choose a rate outside the usual presets.
        speed.querySelector('[data-remote]')?.remove();
        speed.value = value;
        if (!speed.value) {
            const extra = new Option(value + '×', value, false, true);
            extra.dataset.remote = '';
            speed.add(extra);
        }
    }
    speed.onchange = () => {
        const rate = Number(speed.value);
        if (!window.__twDesktopPlayer?.chooseSpeed(rate)) {
            // The menu can be used before the first room sample binds the video.
            video.preservesPitch = true;
            if (video.playbackRate !== rate) video.playbackRate = rate;
        }
        showControls();
    };
    video.addEventListener('ratechange', renderSpeed);
    renderSpeed();

    function renderVolume() {
        const silent = video.muted || !video.volume;
        mute.classList.toggle('muted', silent);
        mute.title = silent ? '取消静音' : '静音';
        mute.setAttribute('aria-label', mute.title);
        volume.value = silent ? 0 : Math.round(video.volume * 100);
        volume.style.setProperty('--played', volume.value + '%');
        volume.title = '音量 ' + volume.value + '%';
    }
    mute.onclick = () => {
        video.muted = !video.muted && !!video.volume;
        if (!video.volume) video.volume = .5;
    };
    volume.oninput = () => { video.volume = Number(volume.value) / 100; video.muted = false; };
    video.addEventListener('volumechange', renderVolume);
    renderVolume();

    document.addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey || $('picture-menu').matches(':popover-open')) return;
        // A click can leave focus on a now hidden button. Space should then
        // pause the movie, not activate e.g. fullscreen a second time.
        if (event.target.closest('select,input,button') &&
            (document.body.classList.contains('keyboard-controls') || event.target.matches(':active,:open'))) return;
        switch (event.key) {
            case ' ':
                if (!event.repeat) togglePlayback();
                break;
            case 'ArrowLeft': case 'ArrowRight':
                if (playableLength()) commitSeek(clamp(video.currentTime + (event.key === 'ArrowLeft' ? -5 : 5), 0, video.duration));
                break;
            case 'ArrowUp': case 'ArrowDown':
                video.volume = clamp(video.volume + (event.key === 'ArrowDown' ? -.05 : .05), 0, 1);
                video.muted = false;
                break;
            default: return;
        }
        event.preventDefault();
        showControls();
    });
})();
