'use strict';
(() => {
    const video = document.getElementById('video'), notice = document.getElementById('notice');
    const levels = document.getElementById('levels');
    const episodes=document.getElementById('episodes');
    const menu=document.getElementById('picture-menu'),fit=document.getElementById('fit');
    const levelRow=document.getElementById('source-level');
    let hls = null, loadId = 0, watchdog = null, failed = '', position = 0, reusable = false;
    let currentResource='',networkNote='';
    let source=null, started=false, retryUsed=false, retryTimer=null;
    let feedbackTimer;
    function feedback(text,ms=1100) {
        const hint=document.getElementById('feedback');
        clearTimeout(feedbackTimer);
        hint.textContent=text;
        hint.hidden=!text;
        if(text && ms)feedbackTimer=setTimeout(()=>{hint.hidden=true;},ms);
    }
    let lastTime=0, lastProgress=0, healthySince=0;
    let quality=null, waitingSince=0, loading=false;
    function showLoading(message) {
        loading=true;
        notice.classList?.add('loading');
        notice.textContent=message;
        notice.hidden=false;
    }
    function hideLoading() {
        waitingSince=0;
        if (loading) notice.hidden=true;
        loading=false;
        notice.classList?.remove('loading');
    }
    function updateLoading(now) {
        if (!source || failed || retryTimer || window.__twMediaHold) return;
        if (video.ended) { hideLoading(); return; }
        if (hasFrame() && (video.readyState>=3 || video.paused)) { hideLoading(); return; }
        if (!waitingSince) waitingSince=now;
        if (started && now-waitingSince<400) return;
        let ahead=0;
        for(let i=0;i<(video.buffered?.length||0);i++) {
            if(video.buffered.start(i)<=video.currentTime+.05 && video.buffered.end(i)>video.currentTime)
                ahead=video.buffered.end(i)-video.currentTime;
        }
        const phase=started?'缓冲中':video.readyState?'等待视频画面':'正在加载视频';
        showLoading(phase+' · '+Math.floor((now-waitingSince)/1000)+' 秒　已缓冲 '+ahead.toFixed(1)+' 秒');
    }
    function adaptBuffer(stream) {
        const bitrate=stream.levels[stream.currentLevel]?.bitrate;
        const ratio=stream.bandwidthEstimate/(bitrate * video.playbackRate);
        if (!Number.isFinite(ratio) || ratio<=0) return;
        const seconds=ratio<1.35?48:ratio<2.5?32:20;
        stream.config.maxBufferLength=seconds;
        stream.config.maxMaxBufferLength=seconds;
    }
    // Reload only this local resource once. The room supplies a fresh clock
    // after loadedmetadata; never play a hidden tab or choose another URL.
    function reconnect(stalled=false,timeout=false) {
        if (retryTimer) return true;
        if (!source || failed || retryUsed || networkNote || video.ended || window.__twMediaHold) return false;
        const id=loadId, observed=video.currentTime;
        retryUsed=true;
        showLoading(started?'连接中断，正在从当前进度重试…':'视频暂未加载，正在重试本集（1/1）…');
        retryTimer=setTimeout(()=>{
            if (id!==loadId || failed || !source) return;
            retryTimer=null;
            if(networkNote){fail(networkNote);return;}
            if (window.__twMediaHold || (timeout && hasFrame()) || (stalled && (video.paused || video.currentTime!==observed))) {
                retryUsed=false; hideLoading(); return;
            }
            load({...source, position:position || video.currentTime || lastTime},true);
        },1000);
        return true;
    }
    function state() {
        const now=Date.now();
        updateLoading(now);
        if (!started || video.paused || video.ended || failed || window.__twMediaHold) {
            lastProgress=healthySince=0;
        } else if (!lastProgress || video.currentTime!==lastTime) {
            lastTime=video.currentTime;lastProgress=now;
            if (!healthySince) healthySince=now;
            if (now-healthySince>=30000) retryUsed=false;
        } else if (now-lastProgress>=15000 && !reconnect(true)) {
            fail('重试后仍未恢复播放，请检查网络或更换线路。',true);
        }
        return {error:failed,ready:hasFrame() && !failed && !retryTimer,reusable,videoHeight:video.videoHeight};
    }
    const hasFrame = () => video.readyState >= 2 && video.videoWidth > 0
        && (video.getVideoPlaybackQuality?.().totalVideoFrames || 0) > 0;
    function fail(message, canReuse = false) {
        hideLoading();
        clearTimeout(retryTimer); retryTimer=null;
        reusable = canReuse && !networkNote;
        failed = networkNote || message; clearTimeout(watchdog); video.pause(); hls?.stopLoad();
        notice.textContent = failed + ' 可选集换源，或在「更多」中打开原网页。'; notice.hidden = false;
    }
    function destroy() {
        hideLoading();
        window.__twPreview?.reset();
        clearTimeout(retryTimer); retryTimer=null; source=null; started=false;
        lastProgress=healthySince=lastTime=0;
        ++loadId; currentResource='';networkNote='';clearTimeout(watchdog); hls?.destroy(); hls = null;
        video.pause(); video.removeAttribute('src'); video.load();
    }
    function load(item, retry=false) {
        destroy(); failed = ''; reusable = false; position = item.position || 0;
        source=item; retryUsed=retry;
        if (!retry) quality=null;
        const autoRow=document.getElementById('auto-next-row');
        if(autoRow) autoRow.hidden=!item.canStep || !window.twPlayer?.next;
        currentResource=item.url;
        episodes.disabled=!item.episodes || !window.twPlayer;
        for(const action of ['previous','next']) {
            const button=document.getElementById(action);
            if(button)button.hidden=!item.canStep || !window.twPlayer?.[action];
        }
        episodes.textContent=item.localSwitch?'换源':'选集 / 换源';
        episodes.title=item.localSwitch?'只更换我的来源':item.episodes?'在房间中选集或更换来源':'此链接不提供剧集目录';
        const id = loadId;
        waitingSince=Date.now();
        showLoading('正在加载公开媒体…');
        levels.replaceChildren(new Option('自动', '-1')); levels.disabled = true;
        levelRow.hidden=true;
        watchdog = setTimeout(() => {
            if (id!==loadId || failed || hasFrame()) return;
            if(!reconnect(false,true))fail('等待画面超时（20 秒），请重试本集或换线路。',true);
        }, 20000);
        if (item.kind === 'hls' && window.Hls?.isSupported()) {
            // Start conservatively; adapt upwards after measured throughput.
            hls = new Hls({ enableWorker: true, emeEnabled: false, maxLiveSyncPlaybackRate:1, maxBufferLength: 30, maxMaxBufferLength:30, startLevel: 0,
                xhrSetup(xhr) { xhr.withCredentials = false; } });
            if (Hls.Events.FRAG_BUFFERED) hls.on(Hls.Events.FRAG_BUFFERED,()=>{
                if(id===loadId && !failed)adaptBuffer(hls);
            });
            hls.on(Hls.Events.ERROR, (_event, data) => {
                if (id !== loadId || failed || !data.fatal) return;
                const code = Number(data.response?.code) || 0;
                const denied = [401,403,404,410,429].includes(code) || /key|drm/i.test(data.details || '');
                const transient=!denied && data.type==='networkError' && !/parsing|incompatible/i.test(data.details || '')
                    && (!code || code===408 || code>=500 && code<600);
                if (transient && reconnect()) return;
                fail(code === 401 || code === 403 ? '源站拒绝内置播放（登录或访问权限限制）。'
                    : code === 404 || code === 410 ? '视频地址已失效（'+code+'），请重新识别本集。'
                    : code === 429 ? '原站请求过于频繁（429），请稍后再试。'
                    : /key|drm/i.test(data.details || '') ? '加密视频未能加载，请使用原网页及自己的观看权限。'
                    : transient && retryUsed ? '重试后还是连不上视频线路，请检查网络或换源。'
                    : code===422 ? '这条线路没有返回有效的视频播放列表。'
                    : data.type === 'mediaError' ? '视频分片或编码无法在独立播放器中解码。'
                    : '视频请求未完成：可能是网络或源站跨域限制。', !denied);
            });
            hls.on(Hls.Events.MANIFEST_PARSED, () => {
                if (id !== loadId) return;
                hls.levels.forEach((level, i) => levels.add(new Option(level.height ? level.height + 'p' : '线路 ' + (i + 1), String(i))));
                levels.disabled = hls.levels.length < 2;
                levelRow.hidden=levels.disabled;
                if (quality && !levels.disabled) {
                    const index=hls.levels.findIndex(l=>l.height===quality.height && l.bitrate===quality.bitrate);
                    if (index>=0) {
                        levels.value=String(index);
                        hls.currentLevel=index;
                    }
                }
            });
            hls.loadSource(item.url); hls.attachMedia(video);
        } else if (item.kind === 'hls' && !video.canPlayType('application/vnd.apple.mpegurl')) fail('当前设备不支持该 HLS 视频。');
        else video.src = item.url;
    }
    video.addEventListener('loadedmetadata', () => {
        if (position > 0 && Number.isFinite(video.duration)) video.currentTime = Math.min(position, Math.max(0, video.duration - .2));
        position = 0;
    });
    video.addEventListener('canplay', () => {
        if (failed) return;
        if(hasFrame()){clearTimeout(watchdog);hideLoading();}
        notice.hidden=hasFrame();
        if(!notice.hidden)notice.textContent='线路已加载，正在确认视频画面…';
    });
    video.addEventListener('playing', () => {
        if (failed) return;
        started=true;
        lastTime=video.currentTime;lastProgress=Date.now();
        if (!retryTimer) {hideLoading();notice.hidden=true;}
    });
    function togglePlayback(){
        if(failed || !currentResource)return;
        if(video.paused || video.ended){
            if(video.ended)video.currentTime=0;
            video.play().catch(()=>{notice.textContent='暂时无法继续播放，请使用播放按钮重试。';notice.hidden=false;});
        }else video.pause();
    }
    window.__twBindPictureClicks(video,togglePlayback,{
        canStart:(x,y)=>!failed && !window.__twMediaHold && !menu.matches(':popover-open') &&
            video.playbackRate<2 && window.__twDesktopPlayer?.canHold(x,y),
        begin:(x,y)=>!failed && !window.__twMediaHold && video.playbackRate<2 && window.__twDesktopPlayer?.beginHold(x,y),
        end:commit=>window.__twDesktopPlayer?.endHold(commit)
    });
    video.addEventListener('encrypted', () => fail('检测到 DRM 保护，请使用原网页及自己的观看权限。'));
    video.addEventListener('error', () => {
        if (!video.getAttribute('src') || failed) return;
        if (video.error?.code===2 && reconnect()) return;
        fail(video.error?.code === 3 ? '设备无法解码这段视频。'
            : video.error?.code===2 ? '视频连接中断，请检查网络或换线路。'
            : '该视频地址或格式不可用，请重新识别本集。', [2,3].includes(video.error?.code));
    });
    levels.onchange = () => {
        if (!hls) return;
        const index=Number(levels.value), level=hls.levels[index];
        quality=level ? {height:level.height,bitrate:level.bitrate} : null;
        hls.currentLevel=index;
    };
    fit.onclick=()=>window.twPlayer?.fit();
    episodes.onclick=async()=>{if(!episodes.disabled)try{await window.twPlayer.episodes();}catch{notice.textContent='选集未能打开，请退出全屏后重试。';notice.hidden=false;}};
    const fullButton=document.getElementById('player-fullscreen');
    fullButton.onclick=()=>window.twPlayer?.toggleFullscreen();
    let controlsTimer,fullscreen=false;
    function hideControls(){clearTimeout(controlsTimer);document.body.classList.remove('show-controls');window.__twPreview?.close();}
    function showControls(){
        document.body.classList.add('show-controls');
        clearTimeout(controlsTimer);controlsTimer=setTimeout(hideControls,2200);
    }
    function pointerControls(){
        document.body.classList.remove('keyboard-controls');
        showControls();
    }
    function dismissPicture(){
        if(!menu.matches(':popover-open'))return false;
        menu.hidePopover();
        return true;
    }
    // Capture pointer input before picture gestures. Touch/pen input need
    // not generate a compatibility mousemove after switching displays.
    for(const name of ['pointermove','pointerdown','pointerup','mousemove'])
        document.addEventListener(name,pointerControls,true);
    window.addEventListener('focus',showControls);
    document.addEventListener('fullscreenchange',()=>{
        // A native video-only fullscreen is in the browser's top layer;
        // our sibling footer cannot be painted over it.
        video.controls=document.fullscreenElement===video;
        showControls();
    });
    document.addEventListener('mouseleave',hideControls);
    document.addEventListener('keydown',event=>{
        // Only keyboard navigation pins focused controls. Mouse-click focus
        // must not make a fullscreen button stay visible indefinitely.
        if(event.key==='Tab'){document.body.classList.add('keyboard-controls');showControls();}
    });
    document.addEventListener('focusin',showControls);
    window.addEventListener('blur',()=>{hideControls();document.body.classList.remove('keyboard-controls');dismissPicture();});
    window.__twBuiltin = { load, destroy, state,
        previewSource:()=>!failed && !retryTimer && source && !window.__twMediaHold ? {url:source.url,kind:source.kind}:null,
        dismissPicture, togglePlayback, showControls, feedback,
        holding:active=>feedback(active?'⏩  2× 快进 · 松开同步进度':'',0),
        networkFailure(resource,code) {
            if(resource!==currentResource)return;
            networkNote=({
                PRIVATE_HOST:'这台电脑没有解析到可用的公网 IPv4 地址，请检查网络或使用原网页。',
                PROTECTED_PLAYLIST:'该视频受保护，请使用原网页及自己的观看权限。',
                HTTP_401:'源站要求登录，请先打开原网页。',
                HTTP_403:'源站拒绝内置播放（403），请在原网页检查观看权限。',
                HTTP_404:'视频地址已失效（404），请重新识别本集。',
                HTTP_410:'视频地址已过期（410），请重新识别本集。',
                HTTP_429:'原站请求过于频繁（429），请稍后再试。'
            })[code] || '该线路包含不支持的地址，请换来源。';
            if(failed || retryTimer)fail(networkNote);
        },
        fullscreen(enabled, crop) {
            const changed=fullscreen!==!!enabled;
            fullscreen=!!enabled;
            document.body.classList.toggle('full',fullscreen);
            fullButton.title=fullscreen?'退出全屏（Esc）':'全屏（F11）';
            fullButton.setAttribute('aria-label',fullscreen?'退出全屏':'全屏');
            if(changed){dismissPicture();showControls();}
            video.style.objectFit = crop ? 'cover' : 'contain';
            fit.setAttribute('aria-pressed',String(!!crop));
            fit.textContent=crop?'恢复完整画面':'铺满屏幕（裁边）';
        } };
})();
