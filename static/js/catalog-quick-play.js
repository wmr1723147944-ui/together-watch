// Resolve a film tap to an exact, public episode. Never construct an episode
// number from its URL, open a verification window or request a stream here.
(function(root,factory){
    if(typeof module==='object' && module.exports)
        module.exports=factory(require('./source-discovery.js'),require('./catalog-adapters.js'),require('./source-quality.js'));
    else root.TogetherWatchQuickPlay=factory(root.TogetherWatchDiscovery,root.TogetherWatchCatalogAdapters,root.TogetherWatchSourceQuality);
})(globalThis,function(shared,adapters,quality){
    'use strict';
    const key=s=>adapters.filmKey(adapters.cleanTitle(s));
    const supported=id=>['kanju','xingchen','233dm','pkavi','cupfox','yhdmoe'].includes(id);
    const sameYear=(a,b)=>!a || !b || String(a)===String(b);
    function select(group,choice,data,history,stats,episodeRow){
        const {source,row}=choice, item=data?.item_id;
        if(!supported(source) || data?.source_id!==source || data.status!=='ok' || data.page_url!==row.page_url ||
            !Array.isArray(data.episodes) || !sameYear(group.year||row.year,data.year))return null;
        const name=key(group.title), title=key(data.title);
        if(!name || key(row.title)!==name || (title && title!==name))return null;
        const wanted=history ? quality.number(history.label) : 1;
        const eligible=[];
        for(const e of data.episodes.slice(0,6000)){
            if(!e || typeof e.title!=='string' || e.id==='page')continue;
            const path=shared.safeLaunchPath(source,item,e.id,e.launch_path);
            if(!path)continue;
            const program={source,item,episode:e.id};
            if(episodeRow(program)?.page_url!==row.page_url)continue;
            const line=quality.lineOf(program), label=e.title.trim().slice(0,60);
            const resume=history?.source===source && history.item===item && history.episode===e.id;
            const n=quality.number(label);
            if(resume && wanted && n && n!==wanted)continue;
            const movie=/^(?:正片|高清|超清|全集|电影|完整版|蓝光|HD|BD|4K|(?:720|1080|2160)P)(?:[\s·_-]*(?:中字|国语|粤语|双语|原声|高清|中字版|版|简体|繁体|中英双字|1080P))*$/i.test(label);
            if(!resume && !(wanted && wanted===n) && !(movie && !history))continue;
            const meta={title:group.title,year:group.year||row.year,poster:row.poster_url||group.poster,
                poster_candidates:row.poster_candidates,label:line?'线路 '+line+' · '+label:label};
            eligible.push({path,program,meta,resume,line,score:stats.score(source,e.id)});
        }
        // A duplicate episode on the same line is ambiguous, not a tiebreaker.
        const exact=eligible.find(x=>x.resume);
        if(exact)return exact;
        const counts=new Map();
        for(const x of eligible)counts.set(x.line,(counts.get(x.line)||0)+1);
        return eligible.filter(x=>counts.get(x.line)===1).sort((a,b)=>b.score-a.score)[0]||null;
    }

    async function resolve(group,ids,store,fetcher,signal,episodeRow){
        const choices=group.choices.filter(c=>ids.includes(c.source) && supported(c.source)
            && sameYear(c.row.year,group.year) && key(c.row.title)===key(group.title)
            && shared.safeResultUrl(c.source,c.row.page_url));
        if(!choices.length || signal.aborted)return null;
        const recent=store?.enabled?.()!==false && store?.list?.().find(r=>sameYear(r.year,group.year) &&
            choices.some(c=>c.source===r.source && c.row.page_url===episodeRow(r)?.page_url));
        const history=recent||null;
        const refresh=quality.refresh();
        if(refresh)await Promise.race([refresh,new Promise(r=>setTimeout(r,300))]);
        const stats=quality.local();
        const jobs=choices.map(choice=>({source:choice.source,choice,
            prior:history?.source===choice.source && episodeRow(history)?.page_url===choice.row.page_url}));
        for(const source of ids)if(supported(source) && !jobs.some(j=>j.source===source))jobs.push({source});
        jobs.sort((a,b)=>Number(!!b.prior)-Number(!!a.prior) || stats.score(b.source)-stats.score(a.source)
            || Number(!!b.choice)-Number(!!a.choice));
        async function read(kind,source,args,requestSignal){
            const res=await shared.metadataRequest(kind,{source,...args},fetcher,requestSignal,false);
            if(!res.ok || requestSignal.aborted)return null;
            const data=await res.json();
            return !requestSignal.aborted && data?.source_id===source && data.status==='ok'?data:null;
        }
        async function attempt({source,choice},requestSignal){
            if(!choice){
                const data=await read('search',source,{q:group.title},requestSignal);
                const hits=data?.results?.filter(r=>key(r.title)===key(group.title) &&
                    sameYear(r.year,group.year) && shared.safeResultUrl(source,r.page_url));
                if(hits?.length!==1)return null;
                choice={source,row:hits[0]};
            }
            if(requestSignal.aborted)return null;
            const data=await read('detail',source,{page_url:choice.row.page_url},requestSignal);
            return select(group,choice,data,history,stats,episodeRow);
        }
        // Start a second reader only when the first is slow or there is a
        // better measured alternative. Don't wait for a blocked site forever.
        return new Promise(done=>{
            if(signal.aborted)return done(null);
            let best=null,running=0,finished=false,grace;
            const hedge=setTimeout(next,650);
            function finish(){
                if(finished)return;
                finished=true;clearTimeout(hedge);clearTimeout(grace);
                signal.removeEventListener('abort',finish);
                done(signal.aborted?null:best);
            }
            function next(){
                if(finished || signal.aborted || best || running>=2)return;
                const job=jobs.shift();
                if(!job){if(!running)finish();return;}
                running++;
                const request=new AbortController();
                const stop=()=>request.abort();
                signal.addEventListener('abort',stop,{once:true});
                const timer=jobs.length?setTimeout(stop,5500):null;
                attempt(job,request.signal).catch(()=>null).then(result=>{
                    clearTimeout(timer);signal.removeEventListener('abort',stop);
                    running--;
                    if(finished || signal.aborted)return;
                    if(result && (!best || result.resume || result.score>best.score))best=result;
                    if(!best){next();return;}
                    if(best.resume || !running)finish();
                    else grace=setTimeout(finish,700);
                });
            }
            signal.addEventListener('abort',finish,{once:true});
            const compare=jobs.length>1 && !jobs[0].prior && !jobs[0].choice;
            next();if(compare)next();
        });
    }

    function mount(doc,{sources,fetcher,episodeRow,openGroup}){
        const win=doc.defaultView, $=id=>doc.getElementById(id), panel=$('catalogQuickPlay');
        if(!win || !panel)return null;
        const mode=()=>win.twSourceMetadata?.quickPlay;
        const enabled=()=>sources.filter(s=>s.checked!==false).map(s=>s.dataset.liveSource);
        let active=null,sequence=0;
        function advertise(){
            if(!['gesture','direct'].includes(mode()))return;
            doc.documentElement.dataset.quickPlay='true';
            const hero=$('catalogHeroOpen');
            if(hero?.lastChild?.nodeType===3)hero.lastChild.textContent='立即播放';
        }
        advertise();win.addEventListener('tw-catalog-ready',advertise);
        function cancel(){
            if(!active)return false;
            const job=active;active=null;
            clearTimeout(job.timer);job.controller.abort();
            if(panel.open)panel.close();
            return true;
        }
        function manual(job){
            if(!job || job!==active)return;
            cancel();openGroup(job.group,job.trigger,job.fromFeed);
        }
        function take(token){
            const job=active;
            if(!job || token!==job.token || !panel.open || doc.hidden)return '';
            if(!job.result)return 'pending';
            const {path,program,meta,resume}=job.result;
            cancel();
            if(!enabled().includes(program.source))return '';
            job.store?.remember?.(program,meta);
            if(resume)job.store?.prepare?.(program);
            return path;
        }
        function play(group,trigger,fromFeed,event){
            if(!event?.isTrusted || !['gesture','direct'].includes(mode()))return openGroup(group,trigger,fromFeed);
            cancel();
            const transport=mode();
            const job=active={group,trigger,fromFeed,controller:new AbortController(),
                store:win.TogetherWatchHistory?.store,token:Date.now()+'-'+(++sequence)};
            $('catalogQuickTitle').textContent=group.title;
            panel.showModal();
            job.timer=setTimeout(()=>manual(job),15000);
            // Android must see the tap *before* the asynchronous catalogue read.
            if(transport==='gesture')win.location.assign('/client/quick-play/'+job.token);
            resolve(group,enabled(),job.store,fetcher,job.controller.signal,episodeRow).then(result=>{
                if(active!==job)return;
                if(!result || job.store!==win.TogetherWatchHistory?.store)return manual(job);
                job.controller.abort();
                job.result=result;
                if(transport==='direct'){
                    const path=take(job.token);
                    if(path)win.location.assign(path);
                }
            }).catch(()=>manual(job));
        }
        $('catalogQuickCancel').addEventListener('click',cancel);
        $('catalogQuickManual').addEventListener('click',()=>manual(active));
        panel.addEventListener('cancel',cancel);
        doc.addEventListener('visibilitychange',()=>{if(doc.hidden)cancel();});
        win.addEventListener('pagehide',cancel);
        return {play,take,cancel};
    }
    return {mount,resolve,select};
});
