// Local playback observations and aggregate scores, never media URLs or titles.
(function(root,factory){
    if(typeof module==='object' && module.exports)module.exports=factory();
    else root.TogetherWatchSourceQuality=factory();
})(globalThis,function(){
    'use strict';
    const KEY='tw.source-quality.v1', WEEK=7*86400000;
    const SHARE='tw.share-source-quality.v1', CACHE='tw.community-quality.v1', TTL=120000;
    const supported=id=>/^(kanju|pkavi|233dm|xingchen|cupfox|yhdmoe)$/.test(id);
    const numbered=id=>/^(pkavi|233dm|xingchen)$/.test(id);
    function sharing(storage,value){
        if(!storage)return false;
        try {
            if(typeof value==='boolean')storage.setItem(SHARE,value?'1':'0');
            // Keep the existing preference key. Only an unset preference defaults on.
            const saved=storage.getItem(SHARE);
            return saved==null || saved==='1';
        }catch{return false;}
    }
    function lineOf(program){
        return numbered(program?.source)
            ? /^(\d+)-\d+$/.exec(program.episode)?.[1]||'' : '';
    }
    function validScores(list){
        return Array.isArray(list) && list.length<=3100 && list.every(r=>r && supported(r.source)
            && typeof r.line==='string' && (numbered(r.source)?/^[1-9]\d{0,2}$/.test(r.line):r.line==='')
            && Number.isInteger(r.score) && r.score>=-3000 && r.score<=4320);
    }
    let pending=null, memory=null;
    function community(storage){
        const fresh=r=>r && Date.now()>=r.at && Date.now()-r.at<TTL && validScores(r.scores);
        try{
            const cached=JSON.parse(storage?.getItem(CACHE)||'null');
            if(fresh(cached))return cached.scores;
        }catch{}
        return fresh(memory)?memory.scores:null;
    }
    function refresh(){
        if(pending)return pending;
        let storage;
        try{storage=globalThis.localStorage;}catch{}
        if(community(storage) || !globalThis.location?.origin || !globalThis.fetch)return;
        pending=(async()=>{
            const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),1800);
            try{
                const response=await fetch('/api/discover/source-quality',{signal:controller.signal,
                    credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
                if(!response.ok)return;
                const data=await response.json();
                if(data?.version!==1 || !validScores(data.scores))return;
                memory={at:Date.now(),scores:data.scores};
                storage?.setItem(CACHE,JSON.stringify(memory));
            }catch{/* Offline, old server, or storage disabled: keep local ranking. */}
            finally{clearTimeout(timer);}
        })().finally(()=>{pending=null;});
        return pending;
    }
    function profile(storage,now=Date.now,cloud=[]){
        let rows=[];
        try{
            const saved=JSON.parse(storage?.getItem(KEY)||'[]');
            if(Array.isArray(saved))rows=saved.slice(0,64).filter(r=>r && now()-r.at<WEEK && now()>=r.at
                && Number.isFinite(r.height) && r.height>=0 && r.height<=4320 && Number.isFinite(r.penalty));
        }catch{}
        let session='',lastWrite=0,hadFrame=false,bufferAt=0,stalls=0,failed=false;
        function observe(program,sample){
            if(!program || sample?.autoplayBlocked || (!sample?.active && sample?.playback_phase!=='source_failed') ||
                !supported(program.source))return;
            const at=now(),key=[program.source,program.item,program.episode,sample.session].join(':');
            if(session!==key){
                session=key;lastWrite=bufferAt=stalls=0;hadFrame=failed=false;
            }
            const failure=!!sample.error || sample.playback_phase==='source_failed';
            const seeking=sample.seeking || sample.events?.some(e=>e.type==='seek');
            if(!failure && (!sample.ready || seeking)){
                if(hadFrame && sample.playing && !seeking)bufferAt ||= at;
                else bufferAt=0;
                return;
            }
            const stalled=sample.playing && bufferAt && at-bufferAt>1800;
            if(stalled)stalls++;
            bufferAt=0;
            const height=Number.isInteger(sample.videoHeight) && sample.videoHeight>=120 && sample.videoHeight<=4320?sample.videoHeight:0;
            if(failure?failed:hadFrame && !failed && !stalled && at-lastWrite<15000)return;
            if(!failure)hadFrame=true;
            failed=failure;lastWrite=at;
            const source=program.source,line=lineOf(program);
            const previous=rows.find(r=>r.source===source && r.line===line);
            const penalty=failure?3000:Math.min(1200,stalls*300);
            rows=[{source,line,at,height:height||previous?.height||0,penalty},
                ...rows.filter(r=>r.source!==source || r.line!==line)].slice(0,64);
            try{storage?.setItem(KEY,JSON.stringify(rows));}catch{}
        }
        function score(source,episode){
            const line=lineOf({source,episode});
            const matches=r=>r.source===source && (!line || line===r.line);
            const values=new Map();
            for(const r of rows)if(matches(r) && now()-r.at<WEEK)
                values.set(r.line,r.penalty>=3000?-3000:(r.height||240)-r.penalty);
            for(const r of cloud)if(matches(r)){
                const mine=values.get(r.line);
                // Never mix evidence from two different lines of the same site.
                values.set(r.line,mine===undefined?r.score:Math.round((7*r.score+3*mine)/10));
            }
            return values.size?Math.max(...values.values()):0;
        }
        return {observe,score};
    }
    function local(){
        let storage;
        try{storage=globalThis.localStorage;}catch{}
        return profile(storage,Date.now,community(storage)||[]);
    }
    // Restrict unattended and guest switching to unambiguous numbered episodes.
    // Never assume site-specific IDs, playlist offsets or specials are equivalent.
    function number(label){
        const text=String(label||'').normalize('NFKC').toLowerCase().trim()
            .replace(/^(?:线路\s*\d+|原站选集|原站默认线路)\s*[·:|-]\s*/,'');
        const m=/^(?:第\s*|ep\s*)?0*(\d{1,5})(?:\s*[集话話])?(?:$|\s+[^0-9~至到+/-].*$)/.exec(text);
        return m && Number(m[1])>0 && !/预告|特别篇|番外|花絮|总集篇|ova|oad|上篇|下篇|上集|下集/.test(text)?Number(m[1]):null;
    }
    // One opening result and complete minutes of active viewing. Deliberately
    // build a new payload: a native sample can contain private playback data.
    function reporter(send,now=Date.now){
        let state;
        function reset(){state=null;}
        function receive(program,sample,revision){
            const source=program?.source,line=lineOf(program);
            if(!supported(source) || !Number.isSafeInteger(revision) || revision<1 ||
                (numbered(source) && !/^[1-9]\d{0,2}$/.test(line)))return;
            const at=now();
            if(!state || state.revision!==revision || state.source!==source || state.line!==line){
                state={source,line,revision,start:at,last:at,first:false,failed:false,elapsed:0,stalls:0};
            }
            const s=state,delta=at-s.last;
            s.last=at;
            const report=(kind,metrics)=>send({source,line,revision,kind,...metrics});
            if(sample.autoplayBlocked){reset();return;}
            if(sample.error || sample.playback_phase==='source_failed'){
                if(!s.failed)report('failed');
                s.failed=true;
                return;
            }
            if(s.failed || delta<0 || delta>5000){
                reset();return;
            }
            if(!sample.active){
                s.running=false;s.buffering=null;
                return;
            }
            const seek=sample.seeking || sample.events?.some(e=>e.type==='seek');
            if(seek || !sample.playing){
                s.running=false;s.buffering=null;
                if(seek)s.ignoreUntil=at+3000;
            }
            const h=sample.videoHeight;
            const height=Number.isInteger(h) && h>=120 && h<=4320?h:0;
            if(!s.first && sample.ready && !seek){
                report('ready',{height,
                    wait:Math.min(60,Math.round((at-s.start)/1000))});
                s.first=true;
            }
            if(!s.first || !sample.playing || seek || at<s.ignoreUntil)return;
            if(s.running)s.elapsed+=delta;
            s.running=true;
            if(sample.ready)s.buffering=null;
            else {
                s.buffering??=at;
                if(at-s.buffering>1800){
                    s.stalls++;
                    s.buffering=Infinity;
                }
            }
            if(s.elapsed>=60000){
                report('minute',{stalls:Math.min(20,s.stalls),height});
                s.elapsed-=60000;s.stalls=0;
            }
        }
        return {receive,reset};
    }
    return {profile,local,number,lineOf,refresh,sharing,reporter};
});
