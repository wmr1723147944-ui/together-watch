/* Local WebView player adapter. DOM access is same-origin only. A verified
 * embedded surface has a timing-only channel; never access cookies. */
(() => {
    if(window.__twAndroidPage) return;
    let selected=null, selectedSerial=null, session=0;
    let episodeClick='',episodeClickAt=0;
    const remote={get __twDesktopPlayer(){return window.__twSurface;}};
    const frames=()=>{
        const result=[];let blocked=0;
        const visit=(w,depth)=>{
            if(depth>4 || result.length>=24)return;
            try { void w.document; result.push(w); for(const f of Array.from(w.frames))visit(f,depth+1); } catch {blocked++;}
        };
        visit(window,0);return {windows:result,blocked};
    };
    window.__twAndroidPage={
        sample(install,surface=false){
            if(surface && window.__twSurface?.remote){
                const raw=window.__twSurface.sample();
                if(!raw)return {active:false,reason:'waiting_frame'};
                if(selected!==remote || selectedSerial!==raw.serial){selected=remote;selectedSerial=raw.serial;session++;}
                return {...raw,active:true,session};
            }
            let best=null,failed=0;
            const available=frames();
            for(const w of available.windows)try {
                // The APP supplies a compiled function through evaluateJavascript.
                // Never eval a string inside the page: strict CSP forbids that.
                if(!w.__twDesktopPlayer)install(w);
                const raw=w.__twDesktopPlayer?.sample();
                if(raw && (!best || raw.area>best.raw.area))best={w,raw};
            } catch {failed++;}
            if(!best){
                if(selected){selected.__twDesktopPlayer?.endHold?.(false);selected=null;selectedSerial=null;session++;}
                return {active:false,reason:failed?'adapter_error':available.blocked?'cross_origin_frame':'no_video'};
            }
            if(selected!==best.w || selectedSerial!==best.raw.serial){selected?.__twDesktopPlayer?.endHold?.(false);selected=best.w;selectedSerial=best.raw.serial;session++;}
            return {...best.raw,active:true,session};
        },
        apply(command){if(selected && command.session===session)selected.__twDesktopPlayer?.apply(command);},
        holdAt(method,nx,ny,fullscreen){
            if(!selected)return false;
            if(method!=='canHold' && method!=='beginHold')return false;
            let x=nx*window.innerWidth,y=ny*window.innerHeight,w=selected;
            try {while(w!==window){const r=w.frameElement.getBoundingClientRect();x-=r.left;y-=r.top;w=w.parent;}}
            catch{return false;}
            return selected.__twDesktopPlayer?.[method](x,y,fullscreen)===true;
        },
        endHold(commit){selected?.__twDesktopPlayer?.endHold?.(commit);},
        overlay(packet){if(selected && selected!==remote)selected.__twDesktopPlayer?.overlay?.(packet);},
        currentEpisode(source){
            if(source!=='kanju')return '';
            const rules=window.TogetherWatchCatalogAdapters;
            const ids=Array.from(document.querySelectorAll('button[data-directory-episode]'))
                .map(el=>'ep-'+el.getAttribute('data-directory-episode'))
                .filter(id=>rules?.episodeReady(document,id));
            const unique=[...new Set(ids)];
            return unique.length===1?unique[0]:'';
        },
        confirm(source,episode){
            if(source==='kanju'){
                if(window.TogetherWatchCatalogAdapters?.episodeReady(document,episode)===true)return true;
                const matches=Array.from(document.querySelectorAll('button[data-directory-episode]'))
                    .filter(el=>'ep-'+el.getAttribute('data-directory-episode')===episode);
                // A page may restore its latest/history episode after handling
                // the URL. Select only the requested public directory button.
                if(matches.length && (episodeClick!==episode || Date.now()-episodeClickAt>=3000)){
                    episodeClick=episode;episodeClickAt=Date.now();matches[0].click();
                }
                return false; // Wait for a later DOM observation, never the click itself.
            }
            const sakura=source==='yhdmoe';
            if(!sakura && source!=='cupfox')return false;
            const attr=sakura?'play_ep':'ep_slug', active=sakura?'disabled':'on';
            const el=Array.from(document.querySelectorAll(sakura?'a.my-episode[play_ep]':'span.play-btn[ep_slug]')).find(n=>n.getAttribute(attr)===episode);
            if(!el)return false;
            if(!el.classList.contains(active))el.click();
            return el.classList.contains(active);
        },
        pause(){for(const w of frames().windows)try{w.__twDesktopPlayer?.endHold?.(false);w.document.querySelectorAll('video,audio').forEach(v=>v.pause());}catch{}},
    };
})();
