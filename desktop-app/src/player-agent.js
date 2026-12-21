/* Runs in the video frame with no Node or native bridge. Timing only leaves it. */
(() => {
    if (window.__twDesktopPlayer) return;
    let video = null, events = [], serial = 0, appliedCommand = 0, pending = null;
    let blocked = false, suppressUntil = 0, userUntil = 0, cleanup = [], focused = null;
    let holding = null, holdMuteUntil = 0;
    // A decoder's temporary clock (including live catch-up) isn't a user
    // speed selection. Never put that clock in room snapshots.
    const builtin = !!window.__twBuiltin;
    let selectedRate = 1, appControls = false;
    const inlineToken = () => document.documentElement?.getAttribute?.('data-tw-inline-mode');
    function manualRate() {
        if (builtin || appControls || focused?.bar || Date.now() > userUntil) return false;
        // In a cropped view the only remaining menu is the browser's own.
        // A tap anywhere else is not permission to relay a site's catch-up rate.
        return !inlineToken() || (video.controls && document.activeElement===video &&
            [.25,.5,.75,1,1.25,1.5,1.75,2].includes(video.playbackRate));
    }
    function preservePitch() {
        for (const key of ['preservesPitch','webkitPreservesPitch','mozPreservesPitch'])
            if (video[key] === false) video[key] = true;
    }
    function setRate(rate) {
        preservePitch();
        if (video.playbackRate !== rate) video.playbackRate = rate;
    }
    function checkRate() {
        if (!holding && !manualRate()) setRate(selectedRate);
        else preservePitch();
    }
    function seekTo(time) {
        if (!(builtin || appControls || focused?.bar) || !video || !Number.isFinite(time) || !Number.isFinite(video.duration)) return false;
        endHold(false, false);
        pending = null;
        const target = Math.max(0, Math.min(time, video.duration));
        video.currentTime = target;
        // The release/keyboard command is the intent. A slow seeked event may
        // arrive seconds later, after the room has already moved on.
        if (events.at(-1)?.type === 'seek') events.pop();
        events.push({type:'seek', time:target, speed:selectedRate});
        if (events.length > 16) events.shift();
        return true;
    }
    function chooseSpeed(rate) {
        if (!(builtin || appControls || focused?.bar) || !video || !Number.isFinite(rate) || rate < .25 || rate > 4) return false;
        endHold(false);
        if (rate !== selectedRate) {
            selectedRate = rate;
            setRate(rate);
            events.push({type:'speed', time:video.currentTime, speed:rate});
            if (events.length > 16) events.shift();
        }
        return true;
    }
    // Only a verified video-only surface can opt into the Android overlay.
    // It sends explicit gestures, not browser focus or synthetic DOM clicks.
    function control(action, value) {
        const mark = inlineToken();
        if (!mark) return false;
        if (action === 'attach') bindInline(mark);
        if (!video || video.getAttribute('data-tw-inline') !== mark) return false;
        if (action === 'attach' || action === 'detach') {
            appControls = action === 'attach';
            video.controls = !appControls;
            return true;
        }
        if (!appControls) return false;
        if (action === 'speed') return chooseSpeed(value);
        if (action === 'seek') return seekTo(value);
        if (action !== 'toggle') return false;
        endHold(false);
        const target = video, session = serial;
        const record = type => {
            if (!appControls || target !== video || session !== serial) return;
            blocked = false;
            events.push({type,time:target.currentTime,speed:selectedRate});
            if (events.length > 16) events.shift();
        };
        if (target.paused || target.ended) {
            target.play().then(() => record('play')).catch(() => {
                if (target === video && session === serial) blocked = true;
            });
        } else { target.pause(); record('pause'); }
        return true;
    }
    const videos = root => {
        const found = Array.from(root.querySelectorAll('video'));
        for (const el of root.querySelectorAll('*')) if (el.shadowRoot) found.push(...videos(el.shadowRoot));
        return found;
    };
    const area = v => { const r = v.getBoundingClientRect(); return r.width > 80 && r.height > 45 ? r.width * r.height : 0; };
    function bind(next) {
        if (video === next) return;
        endHold(false, false);
        if (focused) focus(false, false);
        for (const remove of cleanup) remove();
        cleanup = []; video = next; serial++; events = []; pending = null; appliedCommand = 0; appControls = false;
        if (!video) return;
        userUntil = holdMuteUntil = 0;
        selectedRate = 1;
        checkRate();
        window.__twDanmakuOverlay?.clear();
        const listen = (target, name, fn) => { target.addEventListener(name, fn, true); cleanup.push(() => target.removeEventListener(name, fn, true)); };
        const intent = event => { if (event.isTrusted) userUntil = Date.now() + 1400; };
        for (const name of ['pointerdown', 'pointerup', 'keydown', 'keyup']) listen(document, name, intent);
        listen(video, 'loadedmetadata', () => { endHold(false, false); userUntil=0; checkRate(); serial++; pending = null; events = []; });
        for (const name of ['playing','canplay','waiting']) listen(video, name, checkRate);
        for (const [name, type] of [['play','play'],['pause','pause'],['seeked','seek'],['ratechange','speed']]) {
            listen(video, name, () => {
                checkRate();
                if (appControls) return;
                if (type === 'speed' && (!manualRate() || video.playbackRate === selectedRate)) return;
                if ((builtin || focused?.bar) && type === 'seek') return;
                if (holding || (Date.now() < holdMuteUntil && (type === 'speed' || type === 'seek'))) return;
                if (Date.now() > userUntil && (pending || Date.now() < suppressUntil)) return;
                // Ignore source-script buffering/advert autoplay. Explicit page
                // controls (trusted pointer/key intent) still synchronize.
                if (Date.now() > userUntil) return;
                pending = null; blocked = false;
                if (type === 'speed') {
                    const rate = video.playbackRate;
                    if (!Number.isFinite(rate) || rate < .25 || rate > 4) return;
                    selectedRate = rate; // Manual original-page speed menu only.
                }
                events.push({ type, time: video.currentTime, speed: selectedRate });
                if (events.length > 16) events.shift();
            });
        }
    }
    function bindInline(mark) {
        bind(videos(document).find(v=>v.getAttribute('data-tw-inline')===mark) || null);
    }
    function sample() {
        const mark=inlineToken();
        if(mark)bindInline(mark);
        else if (!video?.isConnected || !area(video)) bind(videos(document).filter(v => area(v)).sort((a,b) => area(b)-area(a))[0] || null);
        if (!video) return null;
        if(mark && !focused?.bar && video.controls === appControls) video.controls=!appControls;
        checkRate();
        if (holding && video.ended) endHold(true);
        else if (holding && (video.paused || video.readyState < 3 || Math.abs(video.playbackRate-holding.boosted)>.01)) endHold(false);
        if (pending && !video.seeking && video.readyState >= 3) {
            const expected = pending.time + (pending.playing ? (Date.now() - pending.at) / 1000 * pending.speed : 0);
            if (Math.abs(video.currentTime - expected) < 1.5 || Date.now() - pending.at > 15000) pending = null;
        }
        const result = { serial, area: area(video), time: holdTime(), duration: Number.isFinite(video.duration) ? video.duration : 0,
            speed: selectedRate, playing: !video.paused && !video.ended,
            holding: !!holding, visualTime: video.currentTime, visualSpeed: video.playbackRate,
            videoHeight: video.videoHeight, ready: video.readyState >= 3, seeking: video.seeking || !!pending,
            appliedCommand, blocked, events };
        events = []; return result;
    }
    function apply(command) {
        if (!video) return;
        if (command.type === 'volume') { video.volume = command.value; return; }
        if (command.type !== 'state' || command.id < appliedCommand) return;
        endHold(false);
        suppressUntil = Date.now() + 1500;
        userUntil = 0;
        let time = command.time + (command.playing ? Math.max(0, Math.min(15, (Date.now()-command.issuedAt)/1000))*command.speed : 0);
        if (Number.isFinite(video.duration) && video.duration > 0) time = Math.min(time, video.duration);
        pending = command.seek ? { time, at: Date.now(), playing: command.playing, speed: command.speed } : null;
        if (command.seek) video.currentTime = time;
        if (!appControls || !events.some(e=>e.type==='speed')) selectedRate = command.speed;
        setRate(selectedRate);
        if (command.playing) {
            if (video.paused || video.ended) video.play().then(() => { blocked = false; }).catch(() => { blocked = true; pending = null; });
        } else if (!video.paused) video.pause();
        appliedCommand = command.id;
    }
    function holdTime() {
        return holding ? holding.start + Math.max(0, video.currentTime - holding.start) * holding.speed / holding.boosted : video.currentTime;
    }
    function canHold(x, y, fullscreen = false) {
        if (!video || holding || pending || blocked || video.paused || video.ended || video.readyState < 3 || video.seeking || events.length) return false;
        if (!fullscreen) {
            const r=video.getBoundingClientRect(), hit=document.elementFromPoint?.(x,y);
            if (!Number.isFinite(x) || !Number.isFinite(y) || x<r.left || x>r.right || y<r.top || y>r.bottom-Math.min(56,r.height*.2)
                || hit?.closest?.('button,a,input,select,textarea,[role="button"],[role="slider"],[contenteditable="true"]')) return false;
        }
        return true;
    }
    function beginHold(x, y, fullscreen = false) {
        if (!canHold(x,y,fullscreen)) return false;
        holding={start:video.currentTime,speed:selectedRate,boosted:Math.max(2,selectedRate)};
        userUntil=0;holdMuteUntil=Date.now()+500;
        setRate(holding.boosted);
        if (builtin) window.__twBuiltin.holding?.(true);
        return true;
    }
    function endHold(commit, restorePosition = true) {
        if (!holding || !video) return;
        const time=holdTime(), speed=holding.speed;
        holding=null;userUntil=0;holdMuteUntil=Date.now()+500;
        setRate(speed);
        if (builtin) window.__twBuiltin.holding?.(false);
        if (commit) events.push({type:'seek',time:video.currentTime,speed});
        else if (restorePosition) video.currentTime=time;
    }
    // App fullscreen keeps the original decoder in place. Site toolbars
    // outside the video are cropped; some sites also disable native controls.
    // Keep our row separate from page styles, scripts and room credentials.
    function fullscreenBar(v) {
        const host = document.createElement('div');
        host.setAttribute('data-tw-playback-bar','');
        host.style.cssText='all:initial!important;display:block!important;position:fixed!important;inset:auto 0 0!important;z-index:2147483647!important;visibility:visible!important;pointer-events:none!important';
        const root=host.attachShadow({mode:'open'});
        const row=document.createElement('div');
        row.style.cssText='display:flex;align-items:center;gap:12px;box-sizing:border-box;padding:26px max(16px,env(safe-area-inset-right)) max(10px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:linear-gradient(transparent,#000c);color:white;font:14px system-ui;pointer-events:auto;color-scheme:dark';
        root.appendChild(row);
        function add(tag,label,css) {
            const el=document.createElement(tag);
            el.setAttribute('aria-label',label);
            el.style.cssText='font:inherit;color:inherit;cursor:pointer;border:0;border-radius:8px;background:#2229;height:40px;min-width:0;accent-color:#dbbbff;'+css;
            row.appendChild(el);
            return el;
        }
        const play=add('button','播放','width:54px');
        const time=add('span','播放时间','height:auto;white-space:nowrap;background:none;cursor:default;font-variant-numeric:tabular-nums');
        const seek=add('input','播放进度','flex:1;width:0;margin:0');
        seek.type='range';seek.min='0';seek.step='0.1';
        const speed=add('select','播放倍速','width:68px');
        const mute=add('button','静音','width:54px');
        const volume=add('input','音量','width:clamp(56px,9vw,110px);margin:0');
        volume.type='range';volume.min='0';volume.max='1';volume.step='0.01';
        const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
        function option(rate){
            const el=document.createElement('option');
            el.value=String(rate);el.textContent=rate+'×';speed.appendChild(el);
        }
        for(const rate of [.5,.75,1,1.25,1.5,1.75,2])option(rate);
        let timer,dragging=false,pressed=false;
        function render() {
            const duration=Number.isFinite(v.duration)?v.duration:0;
            play.textContent=v.paused?'播放':'暂停';play.setAttribute('aria-label',play.textContent);
            mute.textContent=v.muted || !v.volume?'开声':'静音';mute.setAttribute('aria-label',mute.textContent);
            volume.value=String(v.muted?0:v.volume);
            volume.style.display=window.innerWidth<560?'none':'block';
            seek.disabled=!duration;
            if(!dragging){seek.max=String(duration);seek.value=String(v.currentTime);}
            time.textContent=clock(dragging?Number(seek.value):v.currentTime)+' / '+clock(duration);
            if(!Array.from(speed.options).some(o=>Number(o.value)===selectedRate))option(selectedRate);
            speed.value=String(selectedRate);
        }
        function wake(){
            clearTimeout(timer);
            if(row.hidden)render();
            row.hidden=false;row.style.display='flex';
            timer=setTimeout(()=>{
                if(pressed || dragging || root.activeElement?.matches(':focus-visible'))return;
                row.hidden=true;row.style.display='none';
            },2600);
        }
        play.onclick=()=>{if(v.paused)v.play().catch(()=>{blocked=true;});else v.pause();wake();};
        mute.onclick=()=>{
            if(!v.volume){v.volume=.5;v.muted=false;}
            else v.muted=!v.muted;
            wake();
        };
        volume.oninput=()=>{v.volume=Number(volume.value);v.muted=false;wake();};
        speed.onchange=()=>{chooseSpeed(Number(speed.value));wake();};
        seek.oninput=()=>{dragging=true;render();};
        seek.onchange=()=>{dragging=false;seekTo(Number(seek.value));wake();};
        row.onpointerdown=()=>{pressed=true;};
        row.onfocusin=row.onfocusout=wake;
        const release=event=>{
            if(event.type==='pointercancel')dragging=false;
            pressed=false;wake();
        };
        const listeners=[
            [document,'pointermove',wake],[document,'mousemove',wake],[document,'pointerdown',wake],
            [document,'pointerup',release],[document,'pointercancel',release],[document,'keydown',wake],
            [v,'timeupdate',render],[v,'play',render],[v,'pause',render],[v,'ratechange',render],[v,'volumechange',render]
        ];
        document.documentElement.appendChild(host);
        for(const [el,name,fn] of listeners)el.addEventListener(name,fn,true);
        v.controls=false;
        render();wake();
        return {wake,remove(){
            for(const [el,name,fn] of listeners)el.removeEventListener(name,fn,true);
            host.remove();
            clearTimeout(timer);
        }};
    }
    function focus(enabled, crop, fullscreen=false) {
        // Android can enter fullscreen before its first timing poll.
        if(enabled && inlineToken())bindInline(inlineToken());
        if (!video) return false;
        if (enabled && !focused) {
            focused = { video, videoStyle: video.getAttribute('style'), controls: video.controls, ancestors: [] };
            // Source-site controls can sit outside the video element. Keep
            // usable controls when the video alone occupies the screen.
            video.controls = true;
            let node = video.parentElement;
            while (node) {
                focused.ancestors.push([node, node.getAttribute('style')]);
                node.style.setProperty('transform', 'none', 'important');
                node.style.setProperty('contain', 'none', 'important');
                node.style.setProperty('overflow', 'visible', 'important');
                node = node.parentElement;
            }
            video.style.cssText += ';position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;z-index:2147483647!important;background:black!important;pointer-events:auto!important';
        }
        if (enabled) {
            video.style.setProperty('object-fit', crop ? 'cover' : 'contain', 'important');
            if(fullscreen && !document.fullscreenElement) {
                focused.bar ??= fullscreenBar(video);
                focused.bar.wake();
            } else {
                focused.bar?.remove();focused.bar=null;
                video.controls=true;
            }
        }
        else if (focused) {
            focused.bar?.remove();
            const restore = (node, value) => { if (value === null) node.removeAttribute('style'); else node.setAttribute('style', value); };
            restore(focused.video, focused.videoStyle);
            focused.video.controls = focused.controls;
            for (const [node, style] of focused.ancestors) restore(node, style);
            focused = null;
        }
        return true;
    }
    function park() {
        // Leaving the player is local, even just after a trusted click/seek.
        // Don't replay stale input as a room-wide pause on the next sample.
        userUntil = 0;
        events = [];
        pending = null;
        endHold(false);
        video?.pause();
    }
    window.__twDesktopPlayer = { sample, apply, control, chooseSpeed, seekTo, focus, canHold, beginHold, endHold, park, overlay(data) { window.__twDanmakuOverlay?.set(video,data); } };
})();
