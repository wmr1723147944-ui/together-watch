'use strict';
(() => {
    const $ = id => document.getElementById(id);
    const video = $('video'), seek = $('seek'), preview = $('preview');
    const play = $('play'), speed = $('speed'), mute = $('mute'), volume = $('volume');
    const {showControls, togglePlayback, feedback} = window.__twBuiltin;
    const steps = [$('previous'), $('next')];
    const autoNext = $('auto-next');
    try { autoNext.checked = localStorage.getItem('tw_auto_next') !== 'off'; } catch {}
    autoNext.onchange = () => {
        try { localStorage.setItem('tw_auto_next',autoNext.checked?'on':'off'); } catch {}
    };
    async function step(button) {
        if (button.hidden || button.disabled) return;
        for (const step of steps) step.disabled = true;
        feedback('正在查找' + button.title + ' · Esc 取消', 0);
        try {
            const result = await window.twPlayer[button.id]();
            if (result === 'start' || result === 'end') feedback('当前线路已是' + (result === 'start' ? '第一集' : '最后一集'));
            else if (result === 'cancelled') feedback('已取消换集');
            else if (result !== true) feedback('暂时无法确认' + button.title + '，请手动选集', 2500);
        } catch { feedback('换集未完成，请稍后重试', 2000); }
        finally { for (const step of steps) step.disabled = false; }
    }
    for (const button of steps) button.onclick = () => step(button);
    video.addEventListener('ended', () => {
        if (!window.__twMediaHold && autoNext.checked && video.ended && !$('auto-next-row').hidden) step(steps[1]);
    });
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
    // This muted decoder never enters the document (or the room's player agent).
    const thumb=$('thumb'), cache=new Map();
    let pendingPreview, activePreview, bucket=-1, stopTimer;
    function cancelDecoder() {
        clearTimeout(pendingPreview);
        clearTimeout(stopTimer);
        const old=activePreview;
        activePreview=null;
        if (!old) return;
        old.hls?.destroy();
        old.decoder.removeAttribute('src');
        old.decoder.load();
    }
    function closePreview() {
        cancelDecoder();
        bucket=-1;
        thumb.hidden=preview.hidden=true;
    }
    window.__twPreview={close:closePreview,reset(){closePreview();cache.clear();}};
    function drawPreview(second, target) {
        const source=window.__twBuiltin.previewSource();
        if (!source || video.readyState<3 || video.seeking || preview.hidden) return;
        const decoder=document.createElement('video');
        const job=activePreview={decoder};
        decoder.muted=true;
        decoder.preload='metadata';
        const abort=()=>{if(activePreview===job)cancelDecoder();};
        stopTimer=setTimeout(abort,6500);
        decoder.addEventListener('error',abort);
        decoder.addEventListener('loadedmetadata',()=>{
            if(activePreview===job && Math.abs(decoder.currentTime-target)>.04)decoder.currentTime=target;
        });
        function capture() {
            if(activePreview!==job || decoder.seeking || decoder.readyState<2 || !decoder.videoWidth
                || Math.abs(decoder.currentTime-target)>.5) return;
            try {
                const frame=document.createElement('canvas');
                frame.width=thumb.width;frame.height=thumb.height;
                const scale=Math.min(frame.width/decoder.videoWidth,frame.height/decoder.videoHeight);
                const w=decoder.videoWidth*scale,h=decoder.videoHeight*scale;
                frame.getContext('2d').drawImage(decoder,(frame.width-w)/2,(frame.height-h)/2,w,h);
                if (cache.size>=32)cache.delete(cache.keys().next().value);
                cache.set(second,frame);
                paintThumb(frame);
            } finally { abort(); }
        }
        for (const event of ['loadeddata','seeked','canplay'])decoder.addEventListener(event,capture);
        if(source.kind==='hls' && window.Hls?.isSupported()){
            const stream=job.hls=new Hls({enableWorker:false,emeEnabled:false,autoStartLoad:false,
                startLevel:0,maxBufferLength:1,maxMaxBufferLength:1,backBufferLength:0});
            stream.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal)abort();});
            stream.on(Hls.Events.MANIFEST_PARSED,()=>{
                if(activePreview!==job)return;
                stream.autoLevelCapping=0;
                stream.startLoad(target);
            });
            stream.attachMedia(decoder);
            stream.loadSource(source.url);
        } else decoder.src=source.url;
    }
    function paintThumb(frame) {
        const ctx=thumb.getContext('2d');
        ctx.clearRect(0,0,thumb.width,thumb.height);
        ctx.drawImage(frame,0,0);
        thumb.hidden=false;
    }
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
        let buffered = 0, ahead = 0;
        for (let i = 0; length && i < ranges.length; ++i) {
            if (ranges.start(i) <= at && ranges.end(i) >= at) buffered = ranges.end(i) / length;
            if (ranges.start(i) <= video.currentTime && ranges.end(i) >= video.currentTime)
                ahead = ranges.end(i) - video.currentTime;
        }
        seek.style.setProperty('--buffer', 100 * clamp(buffered, 0, 1) + '%');
        $('buffered').textContent = length ? '已缓冲 ' + Math.floor(ahead) + ' 秒' : '';
    }
    function renderResolution() {
        $('resolution').textContent = video.videoWidth && video.videoHeight ?
            '片源 ' + video.videoWidth + ' × ' + video.videoHeight : '读取片源中…';
    }
    video.addEventListener('resize',renderResolution);
    function resetTimeline() {
        renderResolution();
        scrubbing = false;
        closePreview();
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
        if (seek.disabled || !playableLength()) return;
        const box = seek.getBoundingClientRect();
        const x = clamp(event.clientX - box.left, 0, box.width);
        if (!box.width) return;
        const target=x/box.width*video.duration;
        $('preview-time').textContent=clock(target);
        const margin=Math.min(box.width/2,100);
        preview.style.left = clamp(x,margin,box.width-margin)+'px';
        preview.hidden = false;
        const second=Math.floor(target);
        if (bucket===second)return;
        bucket=second;
        cancelDecoder();
        thumb.hidden=true;
        if(cache.has(second))paintThumb(cache.get(second));
        else pendingPreview=setTimeout(()=>drawPreview(second,Math.max(0,Math.min(target,video.duration-.1))),220);
    });
    seek.addEventListener('pointerleave',closePreview);
    video.addEventListener('waiting',closePreview);
    window.addEventListener('pagehide',closePreview);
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
                if (playableLength()) {
                    const back = event.key === 'ArrowLeft';
                    const target = clamp(video.currentTime + (back ? -5 : 5), 0, video.duration);
                    commitSeek(target);
                    feedback((back ? '快退至 ' : '快进至 ') + clock(target));
                }
                break;
            case 'ArrowUp': case 'ArrowDown':
                video.volume = clamp(video.volume + (event.key === 'ArrowDown' ? -.05 : .05), 0, 1);
                video.muted = false;
                feedback('音量 ' + Math.round(video.volume * 100) + '%');
                break;
            default: return;
        }
        event.preventDefault();
        showControls();
    });
})();
