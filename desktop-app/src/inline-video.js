// Invoked in an isolated world, on a confirmed top-level episode only. No stream
// capture, media URL forwarding or account data. The source keeps its decoder.
(function(mode,token,episode,program){
    const prev=window.__twInlineState;
    if(mode==='restore'){
        if(prev?.token===token){prev.stop();delete window.__twInlineState;}
        if(document.documentElement.getAttribute('data-tw-inline-mode')===token)document.documentElement.removeAttribute('data-tw-inline-mode');
        return true;
    }
    if(mode==='check')return prev?.token===token && prev.valid();
    function playerFrame(){
        const frames=[...document.querySelectorAll('iframe,frame')].filter(el=>{
            const r=el.getBoundingClientRect();
            return r.width>1 && r.height>1;
        });
        if(!frames.length)return '';
        return frames.length===1 && frames[0].tagName==='IFRAME' && frames[0].src || false;
    }
    if(mode==='frame')return playerFrame();
    function confirmed(){
        if(document.querySelector('dialog[open],[aria-modal="true"]') || playerFrame()!=='')return false;
        const adapters=window.TogetherWatchCatalogAdapters;
        if(!program || program.source==='kanju'){
            if(!adapters?.episodeReady(document,episode))return false;
            if(!program)return true;
        }
        const actual=adapters?.historyContext(document,location.href)?.program;
        return !!actual && ['source','item','episode'].every(k=>actual[k]===program[k]);
    }
    function onlyFeature(){
        const videos=[...document.querySelectorAll('video')].filter(v=>{
            const r=v.getBoundingClientRect();
            return r.width>=240 && r.height>=130 && !v.error && !v.ended
                && !v.closest?.('[data-ad="true"],[data-advertisement],.video-ad,.preroll,.vjs-ad-playing,.ima-ad-container')
                && v.checkVisibility?.({opacityProperty:true,visibilityProperty:true})!==false;
        });
        return videos.length===1?videos[0]:null;
    }
    if(!confirmed())return false;
    const v=onlyFeature();
    if(!v || v.mediaKeys || v.__twEncrypted || !v.currentSrc || v.srcObject || !Number.isFinite(v.duration) || v.readyState<2)return false;
    const competing=()=>[...document.querySelectorAll('video,audio')].some(other=>other!==v && !other.paused && !other.ended);
    if(competing())return false;
    if(v.duration<120 && !(program && v.duration>30 && !v.loop && !v.paused && v.currentTime>0 && v.videoWidth>0))return false;
    const src=v.currentSrc,controls=v.controls;
    const valid=()=>v.isConnected && v.getAttribute('data-tw-inline')===token && document.documentElement.getAttribute('data-tw-inline-mode')===token && v.currentSrc===src && !v.mediaKeys
        && !v.srcObject && !v.__twEncrypted && !v.error && !competing() && confirmed();
    const silenceOther=e=>{
        if(e.target!==v && /^(VIDEO|AUDIO)$/.test(e.target?.tagName))e.target.pause();
    };
    const stop=()=>{unbind();document.removeEventListener?.('play',silenceOther,true);
        v.removeEventListener('encrypted',stop);v.removeEventListener('loadstart',stop);
        if(v.getAttribute('data-tw-inline')===token){v.removeAttribute('data-tw-inline');v.controls=controls;}};
    prev?.stop();
    document.documentElement.setAttribute('data-tw-inline-mode',token);
    v.setAttribute('data-tw-inline',token);v.controls=true;
    const unbind=window.__twBindPictureClicks(v,()=>{
        if(!valid())return;
        if(v.paused || v.ended)v.play().catch(()=>{});
        else v.pause();
    });
    document.addEventListener?.('play',silenceOther,true);
    v.addEventListener('encrypted',stop);v.addEventListener('loadstart',stop);
    window.__twInlineState={token,valid,stop};return true;
})
