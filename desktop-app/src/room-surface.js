/* Last resort for a verified, already decoded episode. The original document
 * keeps its decoder. Never forward media URLs, cookies or room data by message. */
(function installSurface(installAgent) {
    if(window.__twSurface || location.protocol!=='https:')return;
    const owners=/^https:\/\/(?:www\.xingchenys\.com|www\.pkavi\.com|www\.233dm\.com|www\.cupfox\.in|yhdmoe\.com|huarw\.com|video\.blender\.org)$/;
    const excluded=/(^|\.)(iqiyi\.com|youku\.com|qq\.com|mgtv\.com|bilibili\.com|youtube\.com|youtu\.be|netflix\.com|disneyplus\.com|douyin\.com|kuaishou\.com)\.?$/i;
    const child=window!==top, owner=location.ancestorOrigins?.[0];
    if(excluded.test(location.hostname) || (child ? parent!==top || !owners.test(owner)
        : !owners.test(location.origin) && !/^https:\/\/(www\.)?kanju\.ai$/.test(location.origin)))return;
    const now=()=>performance.now();
    const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    const blocked=()=>Array.from(document.querySelectorAll('dialog[open],[aria-modal="true"],[data-player-busy="true"],input[type="password"],#challenge-form'))
        .some(el=>el.getClientRects().length>0);
    const advert=el=>el.closest('[data-ad="true"],[data-advertisement],.video-ad,.preroll,.vjs-ad-playing,.ima-ad-container');
    const large=el=>{
        const r=el.getBoundingClientRect();
        return r.width>=240 && r.height>=130 && el.checkVisibility?.({opacityProperty:true,visibilityProperty:true})!==false;
    };
    // A hidden utility frame is not another player. Check layout, not CSS
    // visibility: our own crop hides siblings and must not mask a new frame.
    const framesInLayout=()=>Array.from(document.querySelectorAll('iframe')).filter(el=>{
        const r=el.getBoundingClientRect();
        return r.width>1 && r.height>1;
    });
    const competing=target=>Array.from(document.querySelectorAll('video,audio')).some(v=>v!==target && (!v.paused && !v.ended || v.mediaKeys || v.__twEncrypted));
    // Only accept a single top-level film or a single direct player frame.
    // A nested page, login prompt, competing playback or ambiguous binding stays hidden.
    function feature() {
        if(blocked() || framesInLayout().length)return null;
        const videos=Array.from(document.querySelectorAll('video')).filter(large),v=videos[0];
        if(videos.length!==1 || !v || competing(v) || v.mediaKeys || v.__twEncrypted || v.error || v.ended || v.srcObject ||
            v.loop || v.readyState<2 || !v.videoWidth || !Number.isFinite(v.duration) || v.duration<=30 ||
            (v.duration<120 && (v.paused || !v.currentTime)) || !/^(blob:)?https:\/\//.test(v.currentSrc) ||
            advert(v))return null;
        const u=new URL(v.currentSrc.replace(/^blob:/,''));
        if(u.username || u.password || excluded.test(u.hostname))return null;
        if((window.__twMediaBindings?.read(v)?.length || 0)>1)return null;
        return v;
    }
    let surface=null;
    function release(){
        if(!surface)return;
        const old=surface;surface=null;
        old.clear();
    }
    function mount(el){
        if(surface)return surface.el===el && surface.valid();
        const video=el.tagName==='VIDEO',mark=token(),root=document.documentElement,src=video?el.currentSrc:el.src;
        if(root.hasAttribute('data-tw-inline-mode'))return false;
        const style=document.createElement('style');
        const scope='html[data-tw-inline-mode="'+mark+'"]';
        style.textContent=scope+','+scope+' body{overflow:hidden!important;background:black!important}'+
            scope+' body *,'+scope+' body *::before,'+scope+' body *::after{visibility:hidden!important;pointer-events:none!important}'+
            scope+' [data-tw-path="'+mark+'"]{transform:none!important;contain:none!important;overflow:visible!important;filter:none!important}'+
            scope+' [data-tw-inline="'+mark+'"]{visibility:visible!important;pointer-events:auto!important;position:fixed!important;inset:0!important;'+
            'margin:0!important;padding:0!important;border:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;'+
            'z-index:2147483647!important;background:black!important;object-fit:contain!important}'+
            scope+' video[data-tw-inline="'+mark+'"][controls]::-webkit-media-controls{display:flex!important;visibility:visible!important;pointer-events:auto!important}'+
            scope+' canvas[data-tw-overlay="'+mark+'"]{visibility:visible!important}';
        (document.head||root).appendChild(style);
        if(!style.sheet){style.remove();return false;}
        const path=[],controls=el.controls;
        for(let n=el.parentElement;n;n=n.parentElement){path.push(n);n.setAttribute('data-tw-path',mark);}
        root.setAttribute('data-tw-inline-mode',mark);el.setAttribute('data-tw-inline',mark);
        const pauseOther=e=>{if(e.target!==el && /^(VIDEO|AUDIO)$/.test(e.target?.tagName))e.target.pause();};
        const events=video?['encrypted','loadstart']:['load'];
        const invalidate=()=>{el.style.setProperty('visibility','hidden','important');invalid=true;};
        let invalid=false;
        const priorVisibility=el.style.getPropertyValue('visibility'),priority=el.style.getPropertyPriority('visibility');
        document.addEventListener('play',pauseOther,true);
        for(const event of events)el.addEventListener(event,invalidate);
        if(video)el.controls=true;
        const valid=()=>!invalid && !blocked() && !advert(el) && !competing(el) && el.isConnected && style.isConnected &&
            el.getAttribute('data-tw-inline')===mark && root.getAttribute('data-tw-inline-mode')===mark &&
            (video ? !el.mediaKeys && !el.__twEncrypted && !el.error && !el.srcObject && el.currentSrc===src : el.src===src)
            && framesInLayout().length===(video?0:1);
        surface={el,valid,clear(){
            if(video){
                window.__twDesktopPlayer?.control?.('detach');
                window.__twDesktopPlayer?.focus?.(false,false);
            }
            document.removeEventListener('play',pauseOther,true);
            for(const event of events)el.removeEventListener(event,invalidate);
            if(invalid)el.style.setProperty('visibility',priorVisibility,priority);
            if(video)el.controls=controls;
            root.removeAttribute('data-tw-inline-mode');el.removeAttribute('data-tw-inline');
            for(const n of path)n.removeAttribute('data-tw-path');
            style.remove();
        }};
        if(!valid() || getComputedStyle(el).position!=='fixed' || !large(el)){release();return false;}
        if(video)installAgent();
        return true;
    }

    // Some pages replace the pending stream while the hidden view is loading.
    // Allow one fresh attempt after an interrupted load, never after a denial.
    let primed='',interrupted=false;
    function startWaitingVideo(revealed){
        if(surface || window.__twMediaHold ||
            (revealed && window.navigator?.userActivation?.hasBeenActive) || blocked() || framesInLayout().length)return false;
        const videos=Array.from(document.querySelectorAll('video')).filter(large);
        const v=videos[0];
        if(videos.length!==1 || !v.paused || v.currentTime!==0 || v.ended || v.error || v.loop ||
            v.srcObject || v.mediaKeys || v.__twEncrypted || advert(v) || competing(v) ||
            (Number.isFinite(v.duration) && v.duration<=30) || v.played?.length)return false;
        const sources=v.querySelectorAll('source[src]');
        const src=v.currentSrc || v.src || (sources.length===1 && sources[0].src);
        if(!src || !/^(blob:)?https:\/\//i.test(src))return false;
        if(primed===src && !(revealed && interrupted))return false;
        try {
            const url=new URL(src.replace(/^blob:/,''));
            if(url.username || url.password || excluded.test(url.hostname))return false;
            primed=src;interrupted=false;
            v.play().catch(e=>{if(primed===src)interrupted=!revealed && e?.name==='AbortError';});
            return true;
        } catch {return false;}
    }
    if(child){
        window.__twSurface={child:true};
        let channel=null;
        window.addEventListener('message',event=>{
            if(event.source!==parent || event.origin!==owner)return;
            if(event.data?.type==='tw:prepare-video'){
                if(innerWidth>=240 && innerHeight>=130)startWaitingVideo(event.data.revealed===true);
                return;
            }
            if(event.data?.type!=='tw:surface' || !event.ports[0])return;
            channel?.close();release();
            const port=channel=event.ports[0];
            let last=null,id='',url='';
            port.onmessage=({data})=>{
                if(port!==channel || !data)return;
                if(data.type==='stop'){release();port.close();channel=null;return;}
                if(data.type==='probe'){
                    // After mounting a short episode, a user pause is not a
                    // change of program. Still revoke on load, ads or DRM.
                    const v=surface ? (surface.valid()?surface.el:null) : feature();
                    if(last!==v || url!==v?.currentSrc){id=v?token():'';last=v;url=v?.currentSrc;}
                    if(v && data.claim===id && !surface)mount(v);
                    port.postMessage({type:'result',id,ready:!!surface && surface.el===v && surface.valid()});
                    return;
                }
                if(!surface || !surface.valid() || !last || id!==data.id)return;
                const agent=window.__twDesktopPlayer;
                if(data.type==='sample')port.postMessage({type:'sample',id,value:agent.sample()});
                if(data.type==='control')agent.control(data.action,data.value);
                if(data.type==='fullscreen')agent.focus(data.enabled===true,false,true);
                if(data.type==='park')agent.park();
                if(data.type==='apply'){
                    const c=data.command;
                    if(c?.type==='volume' && Number.isFinite(c.value) && c.value>=0 && c.value<=1)agent.apply({type:'volume',value:c.value});
                    if(c?.type==='state' && Number.isSafeInteger(c.id) && Number.isFinite(c.time) && c.time>=0 && c.time<=604800 &&
                        Number.isFinite(c.speed) && c.speed>=.25 && c.speed<=4)
                        agent.apply({type:'state',id:c.id,time:c.time,speed:c.speed,issuedAt:Number.isFinite(c.issuedAt)?c.issuedAt:Date.now(),
                            playing:c.playing===true,seek:c.seek===true});
                }
            };
        });
        return;
    }
    let link=null, target=null, since=0, identity='',program=null;
    const matches=p=>{
        const actual=window.TogetherWatchCatalogAdapters?.historyContext(document,location.href)?.program;
        return !!actual && !!p && ['source','item','episode'].every(k=>p[k]===actual[k]);
    };
    function stop(){
        if(link){link.port.postMessage({type:'stop'});link.port.close();link=null;}
        release();identity='';target=program=null;
    }
    function connect(frame){
        const u=new URL(frame.src);
        if(excluded.test(u.hostname) || u.protocol!=='https:' || u.username || u.password)return false;
        const {port1:port,port2}=new MessageChannel();
        const state=link={frame,src:frame.src,port,id:'',ready:false,at:now(),events:[]};
        port.onmessage=({data})=>{
            if(state!==link || !data)return;
            if(data.type==='result'){
                state.at=now();state.id=/^[0-9a-f]{32}$/.test(data.id)?data.id:'';
                state.ready=data.ready===true && !!state.id;
            }else if(data.type==='sample' && data.id===state.id && data.value && state.ready){
                state.sample=data.value;state.sampleAt=now();
                if(Array.isArray(data.value.events))state.events=state.events.concat(data.value.events).slice(-16);
            }
        };
        frame.contentWindow.postMessage({type:'tw:surface'},u.origin,[port2]);
        return true;
    }
    function prepare(p,revealed=false){
        if(surface || !matches(p) || blocked() || window.__twMediaHold ||
            (revealed && window.navigator?.userActivation?.hasBeenActive))return false;
        const frames=framesInLayout();
        if(!frames.length)return startWaitingVideo(revealed);
        const frame=frames[0];
        if(!owners.test(location.origin) || frames.length!==1 || !large(frame) || advert(frame) ||
            competing(null) || Array.from(document.querySelectorAll('video')).some(large))return false;
        try{
            const url=new URL(frame.src);
            if(url.protocol!=='https:' || url.username || url.password || excluded.test(url.hostname))return false;
            frame.contentWindow.postMessage({type:'tw:prepare-video',revealed},url.origin);
            return true;
        }catch{return false;}
    }
    function probe(p){
        if(surface)return matches(p) && valid();
        if(!matches(p) || blocked()){stop();return false;}
        const frames=framesInLayout();
        const frame=frames[0];
        if(frame && (frames.length!==1 || !large(frame) || competing(null) ||
            Array.from(document.querySelectorAll('video')).some(large) || !owners.test(location.origin))){stop();return false;}
        const el=frame || feature();
        if(!el){stop();return false;}
        if(el!==target || !matches(program) || link && (frame.src!==link.src || now()-link.at>4000)){
            stop();target=el;program=p;
            if(frame && !connect(frame)){stop();return false;}
        }
        const key=frame?link.id:el.currentSrc;
        if(identity!==key){identity=key;since=now();}
        const claim=!!key && now()-since>=1800;
        if(link)link.port.postMessage({type:'probe',claim:claim?key:''});
        if(!claim || link && !link.ready)return false;
        return mount(el);
    }
    function valid(){
        if(!surface || !matches(program) || !surface.valid())return false;
        if(!link)return true;
        if(link.parked){link.parked=false;link.at=now();link.lastCheck=null;}
        if(!link.ready || link.id!==identity || now()-link.at>3000)return false;
        if(link.lastCheck==null || now()-link.lastCheck>=200){
            link.lastCheck=now();
            link.port.postMessage({type:'probe',claim:identity});
        }
        return true;
    }
    window.__twSurface={prepare,probe,valid,stop,get remote(){return !!surface && !!link;},
        control(action,value){
            if(!valid() || !['attach','toggle','seek','speed'].includes(action))return false;
            if(link)link.port.postMessage({type:'control',id:identity,action,value});
            else return window.__twDesktopPlayer?.control(action,value)===true;
            return true;
        },
        fullscreen(enabled){
            if(!valid())return;
            if(link)link.port.postMessage({type:'fullscreen',id:identity,enabled:enabled===true});
            else window.__twDesktopPlayer?.focus(enabled===true,false,true);
        },
        mayAssist(p){return !surface && !blocked() && matches(p);},
        sample(){
            if(!link || !valid())return null;
            link.port.postMessage({type:'sample',id:identity});
            if(!link.sample || now()-link.sampleAt>1800)return null;
            return {...link.sample,events:link.events.splice(0)};
        },
        apply(command){if(link && valid())link.port.postMessage({type:'apply',id:identity,command});},
        park(){
            if(!surface)return;
            if(link){
                link.parked=true;link.sample=null;link.events=[];
                link.port.postMessage({type:'park',id:identity});
            }else window.__twDesktopPlayer?.park();
        }
    };
})
