// Personal, short-lived estimates. Never store media URLs, room IDs, titles,
// account data or verification material; a line number is local to a provider.
(function(root,factory){
    if(typeof module==='object' && module.exports)module.exports=factory();
    else root.TogetherWatchSourceQuality=factory();
})(globalThis,function(){
    'use strict';
    const KEY='tw.source-quality.v1', WEEK=7*86400000;
    function lineOf(program){
        return /^(pkavi|233dm|xingchen)$/.test(program?.source)
            ? /^(\d+)-\d+$/.exec(program.episode)?.[1]||'' : '';
    }
    function profile(storage,now=Date.now){
        let rows=[];
        try{
            const saved=JSON.parse(storage?.getItem(KEY)||'[]');
            if(Array.isArray(saved))rows=saved.slice(0,64).filter(r=>r && now()-r.at<WEEK && now()>=r.at
                && Number.isFinite(r.height) && r.height>=0 && r.height<=4320 && Number.isFinite(r.penalty));
        }catch{}
        let session='',lastWrite=0,hadFrame=false,bufferAt=0,stalls=0,failed=false;
        function observe(program,sample){
            if(!program || (!sample?.active && sample?.playback_phase!=='source_failed') ||
                !/^(kanju|pkavi|233dm|xingchen|cupfox|yhdmoe)$/.test(program.source))return;
            const at=now(),key=[program.source,program.item,program.episode,sample.session].join(':');
            if(session!==key){
                session=key;lastWrite=bufferAt=stalls=0;hadFrame=failed=false;
            }
            const failure=!!sample.error || sample.playback_phase==='source_failed';
            if(!failure && (!sample.ready || sample.seeking)){
                if(hadFrame && sample.playing && !sample.seeking)bufferAt ||= at;
                else bufferAt=0;
                return;
            }
            const stalled=bufferAt && at-bufferAt>1800;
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
            const values=rows.filter(r=>r.source===source && (!line || line===r.line) && now()-r.at<WEEK);
            if(!values.length)return 0;
            return Math.max(...values.map(r=>r.penalty>=3000?-3000:(r.height||240)-r.penalty));
        }
        return {observe,score};
    }
    function local(){
        try{return profile(globalThis.localStorage);}catch{return profile();}
    }
    // Restrict unattended and guest switching to unambiguous numbered episodes.
    // Never assume site-specific IDs, playlist offsets or specials are equivalent.
    function number(label){
        const text=String(label||'').normalize('NFKC').toLowerCase().trim()
            .replace(/^(?:线路\s*\d+|原站选集|原站默认线路)\s*[·:|-]\s*/,'');
        const m=/^(?:第\s*|ep\s*)?0*(\d{1,5})(?:\s*[集话話])?(?:$|\s+[^0-9~至到+/-].*$)/.exec(text);
        return m && Number(m[1])>0 && !/预告|特别篇|番外|花絮|总集篇|ova|oad|上篇|下篇|上集|下集/.test(text)?Number(m[1]):null;
    }
    return {profile,local,number,lineOf};
});
