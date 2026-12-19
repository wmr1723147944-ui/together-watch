(function () {
    'use strict';
    const shared = typeof module === 'object' && module.exports ? require('./source-discovery.js') : globalThis.TogetherWatchDiscovery;
    const adapters = typeof module === 'object' && module.exports ? require('./catalog-adapters.js') : globalThis.TogetherWatchCatalogAdapters;
    const feedApi = typeof module === 'object' && module.exports ? require('./catalog-feed.js') : globalThis.TogetherWatchFeed;
    const libraryApi = typeof module === 'object' && module.exports ? require('./source-library.js') : globalThis.TogetherWatchSourceLibrary;
    const titleApi = typeof module === 'object' && module.exports ? require('./title-search.js') : globalThis.TogetherWatchTitleSearch;
    const quality = typeof module === 'object' && module.exports ? require('./source-quality.js') : globalThis.TogetherWatchSourceQuality;

    // Reconstruct only reviewed detail URLs from public programme identities.
    // Never use a media URL, title search, or a guessed neighbouring episode.
    function episodeRow(program) {
        const {source, item, episode} = program || {};
        if (![source,item,episode].every(v=>typeof v==='string')) return null;
        const path=`/discover/play/${source}/${item}/${episode}`;
        if (!shared.safeLaunchPath(source,item,episode,path)) return null;
        const page = source==='huarw' ? `https://huarw.com/movie/${item}`
            : source==='kanju' ? `https://www.kanju.ai/player/${encodeURIComponent(item)}`
            : source==='233dm' ? `https://www.233dm.com/anime/${item}.html`
            : source==='pkavi' ? `https://www.pkavi.com/mv/${item}.html`
            : source==='xingchen' ? `https://www.xingchenys.com/movie/${item}/`
            : source==='cupfox' ? `https://www.cupfox.in/vod-detail/${item}.html`
            : source==='yhdmoe' ? `https://yhdmoe.com/watch/${item}` : null;
        return page && shared.safeResultUrl(source,page)
            ? {title:'当前影片 · 选集',page_url:page,current_episode:episode} : null;
    }

    // Ignore typography, never season/part/edition words. Unknown years can
    // join an unambiguous title; conflicting known remake years stay separate.
    const filmKey=adapters.filmKey;
    const cleanTitle=adapters.cleanTitle || adapters.text;
    function groupResults(records, limit = 12) {
        const groups = new Map(), seen = new Set(), titles = new Map(), entries = [];
        for (const record of records) for (const row of (record.rows || []).slice(0, limit)) {
            if (!row || typeof row.title !== 'string') continue;
            const page = shared.safeResultUrl(record.source, row.page_url);
            const title = cleanTitle(row.title);
            if (!page || !title || seen.has(record.source + ':' + page)) continue;
            seen.add(record.source + ':' + page);
            const year = /^(19|20)\d{2}$/.test(String(row.year)) ? String(row.year) : '';
            const identity = filmKey(title); if (!identity) continue;
            if (!titles.has(identity)) titles.set(identity, new Set());
            if (year) titles.get(identity).add(year);
            entries.push({ record, row, page, title, year, identity });
        }
        for (const {record,row,page,title,year,identity} of entries) {
            const years = titles.get(identity);
            const groupYear = year || (years.size === 1 ? [...years][0] : '');
            const key = identity + '|' + groupYear;
            const poster = adapters?.safePosterUrl(row.poster_url, page) || '';
            if (!groups.has(key)) groups.set(key, { key, title, year:groupYear, poster, choices: [] });
            const group = groups.get(key);
            if (!group.poster && poster) group.poster = poster;
            group.choices.push({ source: record.source, name: record.name, row: { ...row, title, page_url: page } });
        }
        return [...groups.values()];
    }

    function createBrowser(doc, fetcher = globalThis.fetch, {retryDelays=[1500,4000]} = {}) {
        const $ = id => doc.getElementById(id), root = $('sourceDiscovery');
        if (!root || root.dataset.catalogMode !== 'films') return null;
        const query = $('discoveryQuery'), welcome = $('discoveryWelcome'), live = $('discoveryLive');
        const results = $('discoveryLiveResults'), status = $('discoveryLiveStatus'), details = shared.createDetails(doc, fetcher, {onLoaded: detailLoaded,skipUnavailable});
        const sources = [...root.querySelectorAll('[data-live-source]')];
        const picker=doc.body?.classList?.contains('episode-picker')===true;
        quality?.refresh();
        const titles = picker ? null : titleApi?.createIndex();
        const switchIndex = titles || titleApi?.createIndex();
        let steps = [], directHit = false;
        let pickerClosed=false;
        let generation = 0, records = [], activeQuery = '', completed = 0, pending = 0, groupCount = 0, sourceCount = 0;
        const controllers = new Set(), cards = new Map(), retries = new Set();
        const verification = $('catalogVerification'), verificationList = $('catalogVerificationList');
        const prompts = new Map(), challenged = new Set();
        let verifying = false;
        function clearPrompt(id) {
            prompts.get(id)?.row.remove();
            prompts.delete(id);
            if (verification) verification.hidden = !prompts.size;
        }
        function offerVerification(id, name, action, skip) {
            if (!verification || !verificationList) return;
            clearPrompt(id);
            const row = el('div', null, 'catalog-verify-row');
            const proceed = el('button', '去验证'), later = el('button', '暂时跳过');
            proceed.type = later.type = 'button';
            proceed.setAttribute('aria-label', '去验证：'+name);
            later.setAttribute('aria-label', '暂时跳过：'+name);
            proceed.addEventListener('click', () => {
                if (prompts.get(id)?.row === row && !verifying) action();
            });
            later.addEventListener('click', () => {
                if (prompts.get(id)?.row !== row) return;
                clearPrompt(id); skip();
            });
            row.append(el('span',name), proceed, later);
            prompts.set(id,{row,proceed});
            verificationList.append(row);
            verification.hidden = false;
        }
        let sourceContext = null, sourceEpoch = 0;
        const sourceControllers = new Set();
        function cancelSourceSearch() {
            sourceEpoch++;
            for (const controller of sourceControllers) controller.abort();
            sourceControllers.clear();
            if ($('catalogFindOtherSources')) $('catalogFindOtherSources').disabled=false;
        }
        $('discoveryDetail')?.addEventListener('close',cancelSourceSearch);
        $('discoveryDetailClose')?.addEventListener('click',cancelSourceSearch);
        const managed=root.dataset.sourceLibrary==='1';
        const quick=picker?null:globalThis.TogetherWatchQuickPlay?.mount(doc,{sources,fetcher,episodeRow,openGroup});
        function bindFilm(card,cover,title,getGroup,fromFeed){
            for(const trigger of [cover,title])trigger.addEventListener('click',event=>
                (quick?.play||openGroup)(getGroup(),trigger,fromFeed,event));
            if(!quick)return;
            const button=el('button','选集','catalog-manual');
            button.type='button';
            button.addEventListener('click',()=>openGroup(getGroup(),button,fromFeed));
            card.append(button);
        }
        const feed = picker ? null : feedApi?.createFeed(doc, fetcher, { groupResults, addPoster: shared.addPoster, registerPosters:shared.registerPosters, openGroup:quick?.play||openGroup, bindFilm,
            onTitle: titles?.add,
            enabled:id=>!managed || sources.some(s=>s.checked && s.dataset.liveSource===id) });
        const library=managed && libraryApi?.mount(doc,sources,()=>{
            if(picker) {
                cancelSourceSearch();
                if(sourceContext){
                    const ctx=sourceContext, current=ctx.group.choices[0];
                    ctx.group.choices=ctx.group.choices.filter(c=>c===current || sources.some(s=>s.checked && s.dataset.liveSource===c.source));
                    if(!ctx.group.choices.includes(ctx.selected)){
                        ctx.selected=current;details.open(current.source,current.row,ctx.trigger);
                    }
                    sourceButtons();
                }
                return;
            }
            titles?.reset();
            feed?.setVisible(false);feed?.reset();
            // Only repeat an explicitly submitted search, never send a draft.
            if(activeQuery && shared.normalizeQuery(query.value)===activeQuery)run();
            else {
                const draft=query.value;
                home(false);
                query.value=draft;
                $('discoveryClear').hidden=!draft;
            }
        },{prompt:!picker});
        if(picker) {
            $('episodePickerCancel').onclick=()=>{pickerClosed=true;};
            // dialog.close events can be delayed by a background WebView.
            // Record the user's close action synchronously for native hosts.
            $('discoveryDetailClose').addEventListener('click',()=>{pickerClosed=true;});
            $('discoveryDetail').addEventListener('close',()=>{pickerClosed=true;});
            $('discoveryDetail').addEventListener('cancel',()=>{pickerClosed=true;});
            $('discoveryDetailClose').textContent='关闭选集 ×';
        }
        function el(tag, text, className) {
            const node = doc.createElement(tag);
            if (text != null) node.textContent = text;
            if (className) node.className = className;
            return node;
        }
        function stop() {
            quick?.cancel();
            hideSuggestions();
            for (const id of prompts.keys()) clearPrompt(id);
            challenged.clear();
            verifying = false;
            cancelSourceSearch();
            generation++;
            pending=0;sourceContext=null;
            for (const controller of controllers) controller.abort();
            for (const button of retries) button.disabled=true;
            controllers.clear(); retries.clear(); details.close();
        }
        function home(focusQuery = true) {
            stop(); query.value = ''; activeQuery = ''; records = []; cards.clear(); results.replaceChildren();
            welcome.hidden = false; live.hidden = true; $('discoveryClear').hidden = true;
            live.setAttribute('aria-busy', 'false'); if (focusQuery) query.focus();
            feed?.setVisible(true);
        }
        // Native clients keep this document alive while a film is playing.
        // Back dismisses one layer; it must never start another search.
        function back() {
            if(quick?.cancel())return true;
            if ($('sourceLibrary')?.open) { library?.dismiss(); return true; }
            if ($('watchHistoryDialog')?.open) { $('watchHistoryDialog').close(); return true; }
            if ($('discoveryDetail')?.open) { if(picker)pickerClosed=true;details.close(); return true; }
            if ($('catalogSuggestions')?.hidden === false) { hideSuggestions(); return true; }
            if (activeQuery) { home(); return true; }
            return false;
        }
        function episodes(program,guest=false) {
            const row=episodeRow(program);
            // The existing room programme is explicit, not a source import.
            const source=sources.find(s=>s.dataset.liveSource===program?.source && (managed || s.checked!==false));
            if (!row || !source) return false;
            if(picker){pickerClosed=false;$('episodePickerLoading').hidden=true;}
            // A retained search result may provide artwork/title. Keep the search
            // and its scroll position; opening/closing this dialog is one layer.
            const known=records.find(r=>r.source===program.source)?.rows?.find(r=>r.page_url===row.page_url);
            const saved=globalThis.TogetherWatchHistory?.store?.metadata(program);
            const savedTitle=/观看记录$/.test(saved?.title)?'':cleanTitle(saved?.title);
            const choice={source:program.source,name:source.dataset.sourceName||program.source,row:{...known,...row,
                title:cleanTitle(known?.title)||savedTitle||row.title,year:known?.year||saved?.year||'',current_label:saved?.label||'',guest:guest===true}};
            const matching=known && groupResults(records,24).find(g=>g.choices.some(c=>c.source===program.source && c.row.page_url===row.page_url));
            openGroup({title:choice.row.title,year:choice.row.year,poster:known?.poster_url||saved?.poster||'',choices:[choice,...(matching?.choices||[]).filter(c=>c.source!==program.source || c.row.page_url!==row.page_url)]},null);
            return true;
        }
        function guestAllows(path){
            const ctx=sourceContext;
            return !!(ctx?.guest && $('discoveryDetail')?.open && quality?.number(ctx.episodeLabel) &&
                (ctx.selected===ctx.group.choices[0] || sources.some(s=>s.checked!==false && s.dataset.liveSource===ctx.selected.source)) &&
                details.guestAllows(path));
        }
        // Best effort during the initial load only. No challenge UI, media
        // probing, fuzzy matches, guessed links or changes to the room.
        async function guestAuto(program){
            const loading=quality.refresh();
            if(loading)await Promise.race([loading,new Promise(resolve=>setTimeout(resolve,300))]);
            const row=episodeRow(program),stats=quality.local();
            if(!row || !titleApi)return '';
            const baseline=stats.score(program.source,program.episode);
            const enabled=id=>sources.some(s=>s.checked!==false && s.dataset.liveSource===id);
            const ids=sources.filter(s=>s.checked!==false).map(s=>s.dataset.liveSource)
                .filter(id=>id!==program.source && stats.score(id)>Math.max(0,baseline))
                .sort((a,b)=>stats.score(b)-stats.score(a)).slice(0,2);
            if(!ids.length && stats.score(program.source)<=baseline)return '';
            const controller=new AbortController();
            const timer=setTimeout(()=>controller.abort(),4500);
            sourceControllers.add(controller);
            const read=async(kind,source,args)=>{
                const r=await shared.metadataRequest(kind,{source,...args},fetcher,controller.signal,false);
                if(!r.ok || controller.signal.aborted)return null;
                const data=await r.json();
                return data?.status==='ok' && data.source_id===source ? data : null;
            };
            try{
                const current=await read('detail',program.source,{page_url:row.page_url});
                if(!current || current.page_url!==row.page_url || current.item_id!==program.item)return '';
                const label=current.episodes?.find(e=>e.id===program.episode)?.title;
                const number=quality.number(label), title=cleanTitle(current.title);
                if(!number || !title)return '';
                let best=baseline,path='';
                const consider=(id,data)=>{
                    if(!enabled(id) || !Array.isArray(data?.episodes))return;
                    const matches=data.episodes.filter(e=>quality.number(e.title)===number);
                    const lines=matches.map(e=>quality.lineOf({source:id,episode:e.id}));
                    if(new Set(lines).size!==matches.length)return;
                    for(const e of matches){
                        const score=stats.score(id,e.id);
                        const link=shared.safeLaunchPath(id,data.item_id,e.id,e.launch_path);
                        if(link && score>Math.max(0,best)){best=score;path=link;}
                    }
                };
                consider(program.source,current);
                const year=globalThis.TogetherWatchHistory?.store?.metadata(program)?.year;
                await Promise.all(ids.map(async id=>{
                    try{
                        const search=await read('search',id,{q:title});
                        const hits=search?.results?.filter(r=>filmKey(cleanTitle(r.title))===filmKey(title)
                            && !(year && r.year && String(year)!==String(r.year)) && shared.safeResultUrl(id,r.page_url));
                        if(hits?.length!==1)return;
                        const url=hits[0].page_url;
                        const detail=await read('detail',id,{page_url:url});
                        if(detail?.page_url!==url || filmKey(cleanTitle(detail.title))!==filmKey(title)
                            || episodeRow({source:id,item:detail.item_id,episode:detail.episodes?.[0]?.id})?.page_url!==url)return;
                        consider(id,detail);
                    }catch{/* No result from this site: stay with the host. */}
                }));
                return !controller.signal.aborted && path && enabled(path.split('/')[3])?path:'';
            }catch{return '';}
            finally{clearTimeout(timer);sourceControllers.delete(controller);}
        }
        function skipUnavailable(source,url){
            const ctx=sourceContext;
            if(!ctx || ctx.playing || ctx.manual || !ctx.selected || ctx.selected.source!==source || ctx.selected.row.page_url!==url)return false;
            ctx.tried.add(url);
            const next=ctx.group.choices.find(c=>!ctx.tried.has(c.row.page_url) && !c.rank && filmKey(c.row.title)===filmKey(ctx.group.title));
            if(!next || ctx.tried.size>=3)return false;
            ctx.selected=next;sourceButtons();
            details.open(next.source,next.row,ctx.trigger);
            return true;
        }
        function detailLoaded(info) {
            const context=sourceContext;
            if (!context || info.source!==context.selected.source || info.page!==context.selected.row.page_url) return;
            if (context.selected.row.current_episode) {
                context.episodeLabel=info.currentTitle||context.episodeLabel;
                if (info.title && info.title!=='当前影片 · 选集' && context.group.title==='当前影片 · 选集') {
                    context.group.title=cleanTitle(info.title);
                    if ($('catalogSourceQuery') && !$('catalogSourceQuery').value) $('catalogSourceQuery').value=context.group.title;
                }
                if ($('catalogDetailFacts')) $('catalogDetailFacts').textContent='正在观看'+(context.episodeLabel?' · '+context.episodeLabel:'')+(context.guest?' · 仅更换我的来源':' · 换源后请确认对应集数');
            }
            maybeFindSources();
        }
        function maybeFindSources() {
            const context=sourceContext;
            if(!context || context.autoStarted || !$('discoveryDetail')?.open || pending>0 || !$('catalogSourceQuery')?.value)return;
            if(context.guest && !quality.number(context.episodeLabel))return;
            if(!picker && !context.fromFeed && filmKey(activeQuery)===filmKey(context.group.title))return;
            if(picker && globalThis.twSourceMetadata && globalThis.twSourceMetadata.supportsSourceSwitch!==true)return;
            context.autoStarted=true;findOtherSources(null,true);
        }
        function sourceButtons() {
            const context=sourceContext; if(!context)return;
            const choices=$('catalogSourceChoices');choices.replaceChildren();
            const counts=new Map();
            for(const choice of [...context.group.choices].sort((a,b)=>(a.rank||0)-(b.rank||0) || context.stats.score(b.source)-context.stats.score(a.source))) {
                const ordinal=(counts.get(choice.source)||0)+1;counts.set(choice.source,ordinal);
                const button=el('button',(choice.name||choice.source)+(ordinal>1?' · 条目 '+ordinal:''));
                if(choice.rank>0)button.textContent+=' · '+(choice.rank===1?'别名':'相似')+'：'+choice.row.title;
                else if(context.playing && filmKey(choice.row.title)!==filmKey(context.group.title))button.textContent+=' · '+choice.row.title;
                button.dataset.source=choice.source;button.type='button';
                if(!context.playing && !context.manual && choice===context.selected && context.group.choices.length>1)button.textContent+=' · 自动优选';
                button.setAttribute('aria-pressed',String(choice===context.selected));
                button.addEventListener('click',()=>{
                    if(sourceContext!==context)return;
                    context.manual=true;context.selected=choice;sourceButtons();
                    if($('catalogSourceStatus')) $('catalogSourceStatus').textContent=context.playing?'选择下方集数才会切换来源；房间保持连接。':'';
                    details.open(choice.source,{...choice.row,in_room:context.playing,suggested_episode:context.episodeLabel,guest:context.guest},context.trigger);
                });
                choices.append(button);
            }
            detailFacts();
        }
        function detailFacts() {
            const context=sourceContext;
            if(!context || context.playing || !$('catalogDetailFacts'))return;
            $('catalogDetailFacts').textContent=(context.group.year||'年份待核对')+' · '+context.group.choices.length+' 个来源条目'+(pending?' · 正在自动补齐来源':'');
        }
        async function findOtherSources(interactiveSource=null, automatic=false, verificationQuery='') {
            const context=sourceContext, input=$('catalogSourceQuery'), note=$('catalogSourceStatus');
            if(!context || !input || !note)return;
            if(picker && globalThis.twSourceMetadata && globalThis.twSourceMetadata.supportsSourceSwitch!==true) {
                note.textContent='播放中换源需要 Windows 0.6.23 / 安卓 0.3.27。旧版仍可选集，或返回找片页更换来源。';return;
            }
            const needle=shared.normalizeQuery(cleanTitle(context.guest?context.group.title:input.value));
            if(context.guest && (!quality.number(context.episodeLabel) || context.group.title==='当前影片 · 选集')){
                note.textContent='还没有确认本集，继续使用房主的来源。';return;
            }
            if(!needle){note.textContent='请输入片名，再查找其他来源。';input.focus();return;}
            input.value=needle;
            const terms=verificationQuery?[verificationQuery]:context.playing && switchIndex?titleApi.sourceTerms(needle,switchIndex):[needle];
            if(context.playing && context.lookup && filmKey(context.lookup)!==filmKey(needle)){
                context.group.choices=context.group.choices.filter((choice,i)=>!i || choice===context.selected);
                sourceButtons();
            }
            context.lookup=needle;
            cancelSourceSearch();context.autoStarted=true;const epoch=sourceEpoch;
            const queue=sources.filter(s=>s.checked!==false && (!interactiveSource || s.dataset.liveSource===interactiveSource)
                && !(automatic && challenged.has(s.dataset.liveSource)));
            if(!queue.length) {
                if(automatic && challenged.size) { note.textContent='已跳过需要验证的片源。'; return; }
                note.textContent='没有可搜索的片源，请先在首页「管理片源」里选择。';
                return;
            }
            const local=queue.filter(s=>shared.nativeMetadata(s.dataset.liveSource)), remote=queue.filter(s=>!local.includes(s));
            let finished=0;const issues=[];
            const alive=()=>sourceContext===context && epoch===sourceEpoch;
            $('catalogFindOtherSources').disabled=true;
            function report() {
                if(!alive())return;
                note.replaceChildren(el('span',finished<queue.length?`正在查找其他来源 ${finished} / ${queue.length}，找到后可直接选择。`:
                    `已列出 ${context.group.choices.length} 个来源条目。请核对片名、版本与集数。`));
                for(const issue of issues) {
                    const label=el('span',issue.name+(issue.skipped?'：已跳过。':issue.verify?'：需要本人验证。':'：暂未取得同名结果。'));note.append(label);
                    if(issue.verify && !issue.skipped && shared.nativeMetadata(issue.id)) {
                        const button=el('button','验证并重试');button.type='button';button.disabled=finished<queue.length;
                        button.addEventListener('click',()=>{if(alive())findOtherSources(issue.id,false,input.value===needle?issue.q:'');});note.append(button);
                        const skip=el('button','暂时跳过');skip.type='button';
                        skip.addEventListener('click',()=>{if(alive()){issue.skipped=true;report();}});note.append(skip);
                    }
                }
            }
            report();
            async function read(source) {
                const id=source.dataset.liveSource,name=source.dataset.sourceName||id,controller=new AbortController();sourceControllers.add(controller);
                const timer=setTimeout(()=>controller.abort(),shared.metadataTimeout(id,!!interactiveSource)+(shared.nativeMetadata(id)?60000:0));let matched=false,exact=false;
                function receive(data) {
                    if(!alive() || controller.signal.aborted || data?.source_id!==id || data.status!=='ok' || !Array.isArray(data.results))return;
                    const groups=groupResults([{source:id,name,rows:data.results}]);
                    for(const group of groups) {
                        const rank=filmKey(group.title)===filmKey(needle)?0:
                            context.playing && titleApi?titleApi.sourceRank(needle,group.title):-1;
                        if(rank<0 || (context.guest && rank>1) || (context.group.year && group.year && context.group.year!==group.year))continue;
                        matched=true;
                        if(rank<2)exact=true;
                        for(const choice of group.choices)choice.rank=rank;
                        for(const choice of group.choices)if(!context.group.choices.some(c=>c.source===choice.source && c.row.page_url===choice.row.page_url)) context.group.choices.push(choice);
                        // Exact-title follow-up results also enrich the original
                        // search card, not just this temporary detail panel.
                        if(activeQuery && !context.playing && !context.fromFeed) {
                            let record=records.find(r=>r.source===id);
                            if(!record){record={source:id,name,rows:[]};records.push(record);}
                            for(const choice of group.choices)if(record.rows.length<24 && !record.rows.some(r=>r.page_url===choice.row.page_url))record.rows.push(choice.row);
                        }
                    }
                    sourceButtons();
                    if(matched && activeQuery && !context.playing && !context.fromFeed)render();
                }
                try {
                    let verify=false,usedQuery='';
                    for(const q of terms){
                        if(!alive() || controller.signal.aborted)break;
                        usedQuery=q;
                        const response=await shared.metadataRequest('search',{source:id,q},fetcher,controller.signal,!!interactiveSource,receive);
                        if(!alive())return;
                        if(!response.ok)throw Error('unavailable');
                        const data=await response.json();if(!alive())return;
                        if(data.source_id!==id)break;
                        verify=data.status==='verification_required';
                        if(verify)challenged.add(id);
                        if(data.status!=='ok')break;
                        challenged.delete(id);clearPrompt(id);
                        receive(data);
                        if(exact || interactiveSource || id===context.group.choices[0].source)break;
                    }
                    if(!matched || verify)issues.push({id,name,verify,q:usedQuery});
                } catch {if(alive() && !matched)issues.push({id,name});}
                finally {clearTimeout(timer);sourceControllers.delete(controller);if(alive()){finished++;report();}}
            }
            async function worker(lane){while(alive() && lane.length)await read(lane.shift());}
            await Promise.all([worker(local),worker(local),worker(remote),worker(remote)]);
            if(alive())$('catalogFindOtherSources').disabled=false;
        }
        function openGroup(group, trigger, fromFeed = false) {
            quick?.cancel();
            cancelSourceSearch();
            const stats=quality?.local() || {score:()=>0}, guest=group.choices[0].row.guest===true;
            if(!group.choices[0].row.current_episode)
                group={...group,choices:[...group.choices].sort((a,b)=>stats.score(b.source)-stats.score(a.source))};
            sourceContext={group:{...group,choices:[...group.choices]},selected:group.choices[0],trigger,fromFeed,autoStarted:false,stats,guest,tried:new Set(),
                playing:!!group.choices[0].row.current_episode,episodeLabel:group.choices[0].row.current_label||''};
            $('discoveryDetail')?.setAttribute('data-playing',String(sourceContext.playing));
            const otherSources = $('catalogFindOtherSources');
            if (otherSources) {
                otherSources.hidden = false;otherSources.disabled=false;
                otherSources.onclick = () => findOtherSources();
            }
            const input=$('catalogSourceQuery');
            if(input) {
                input.readOnly=guest;
                input.value=group.title==='当前影片 · 选集'?'':cleanTitle(group.title);
                input.onkeydown=event=>{
                    if(event.key==='Enter' && !event.isComposing){event.preventDefault();findOtherSources();}
                };
            }
            if($('catalogSourceStatus')) $('catalogSourceStatus').replaceChildren();
            $('catalogDetailFacts').textContent = group.choices[0].row.current_episode ? '正在观看 · 房间保持连接' : (group.year || '年份待核对') + ' · ' + group.choices.length + ' 个条目';
            const poster = $('catalogDetailPoster'); poster.replaceChildren();
            shared.addPoster(doc, poster, group.poster, group.choices[0].row.page_url, group.title,group);
            sourceButtons();
            details.open(group.choices[0].source,group.choices[0].row,trigger);
            maybeFindSources();
        }
        function render() {
            const groups = groupResults(records,24); groupCount = groups.length;
            const needle = filmKey(activeQuery);
            const rank = group => filmKey(group.title) === needle ? 0
                : group.choices.some(c => !c.row.supplement) ? 1 : 2;
            groups.sort((a,b) => rank(a) - rank(b));
            const hint = $('catalogCorrection');
            if (hint) {
                const suggested = !directHit && groups[0]?.title;
                hint.hidden = !suggested || filmKey(suggested) === needle;
                if (!hint.hidden) {
                    hint.textContent = '你是不是想搜：' + suggested;
                    hint.onclick = () => chooseTitle(suggested);
                }
            }
            const nextCards=new Map(), used=new Set();
            for (const group of groups) {
                titles?.add(group.title);
                shared.registerPosters(doc,group);
                const identities=new Set(group.choices.map(c=>c.source+':'+c.row.page_url));
                let entry=[...cards.values()].find(e=>!used.has(e)
                    && e.group.choices.some(c=>identities.has(c.source+':'+c.row.page_url)));
                if (!entry) {
                    const card = el('article', null, 'catalog-film discovery-title-card');
                    const cover = el('button', null, 'catalog-film-poster discovery-title-art'); cover.type = 'button';
                    cover.setAttribute('aria-label', '查看 ' + group.title + ' 的来源和集数');
                    shared.addPoster(doc, cover, group.poster, group.choices[0].row.page_url, group.title,group);
                    cover.append(el('span',doc.documentElement?.dataset.quickPlay?'立即播放':'查看来源 / 选集 →','catalog-hover-action'));
                    const title = el('button', group.title, 'catalog-title'); title.type = 'button';
                    const facts = el('p'); card.append(cover, title, facts); results.append(card);
                    entry = { card, cover, title, facts, group, poster: group.poster };
                    bindFilm(card,cover,title,()=>entry.group,false);
                }
                entry.group = group;
                used.add(entry);nextCards.set(group.key,entry);
                entry.title.textContent=group.title;
                entry.cover.setAttribute('aria-label',doc.documentElement?.dataset.quickPlay?'播放 '+group.title:'查看 '+group.title+' 的来源和集数');
                if (!entry.poster && group.poster) {
                    entry.cover.replaceChildren();
                    shared.addPoster(doc, entry.cover, group.poster, group.choices[0].row.page_url, group.title,group);
                    entry.cover.append(el('span',doc.documentElement?.dataset.quickPlay?'立即播放':'查看来源 / 选集 →','catalog-hover-action')); entry.poster = group.poster;
                }
                entry.facts.textContent = (group.year || '年份待核对') + ' · ' + group.choices.length + (doc.documentElement?.dataset.quickPlay?' 个来源':' 个来源条目');
            }
            for(const entry of cards.values())if(!used.has(entry))entry.card.remove();
            // A late exact match can move ahead of suggestions without losing
            // the existing card, its click handlers, or the open source panel.
            let pos = 0;
            for (const {card} of nextCards.values()) {
                if (results.children[pos] !== card) results.insertBefore(card, results.children[pos]);
                pos++;
            }
            cards.clear();for(const [key,entry] of nextCards)cards.set(key,entry);
            const context=sourceContext;
            if(context && $('discoveryDetail')?.open && !context.playing && !context.fromFeed) {
                const match=groups.find(g=>g.choices.some(c=>c.source===context.selected.source && c.row.page_url===context.selected.row.page_url));
                if(match) {
                    const selected=match.choices.find(c=>c.source===context.selected.source && c.row.page_url===context.selected.row.page_url);
                    context.group=match;context.selected=selected;
                    sourceButtons();
                }
            }
            progress();
        }
        function progress() {
            detailFacts();
            $('catalogResultCount').textContent = groupCount + ' 部影片';
            status.textContent = pending ? (groupCount ? `已找到 ${groupCount} 部，可以直接选片 · 仍在搜索 ${pending} 个来源（已完成 ${completed} / ${sourceCount}）。`
                : `正在搜索“${activeQuery}”… 已完成 ${completed} / ${sourceCount} 个来源，找到后会立即显示。`)
                : groupCount ? `找到 ${groupCount} 部影片。`+(doc.documentElement?.dataset.quickPlay?'点封面播放，点「选集」挑集数。':'点封面直接选集，来源自动优选，也可以手动换。')
                : sourceCount ? '本次没有获得匹配影片，可换个关键词再试。' : managed && sources.length ? '还没有导入片源，点「管理片源」选择后再搜索。' : '自动搜索暂未开放，请稍后再试。';
            live.setAttribute('aria-busy', String(pending > 0));
            $('catalogSkeleton').hidden = !pending || groupCount > 0;
            $('catalogEmpty').hidden = pending > 0 || groupCount > 0 || picker || !sources.length;
            if ($('catalogSearchManage')) {
                $('catalogEmpty').dataset.needsSource = String(!sourceCount);
                $('catalogSearchManage').hidden = !library;
            }
            for (const button of retries) button.disabled = pending > 0;
            for (const {proceed} of prompts.values()) proceed.disabled = verifying;
            if(!pending)maybeFindSources();
        }
        async function searchSource(source, current, {interactive=false, notice=null, attempt=0, lane, step=-1} = {}) {
            const id = source.dataset.liveSource, name = source.dataset.sourceName || id;
            const extra = steps[step];
            const controller = new AbortController(); controllers.add(controller);
            // A queued search may yield to a slow detail reader, then resume.
            const timer = setTimeout(() => controller.abort(), shared.metadataTimeout(id,interactive)+(shared.nativeMetadata(id)&&!interactive?60000:0));
            let repeat=false, queued=false;
            function receive(data) {
                if(current!==generation || !controllers.has(controller) || controller.signal.aborted || data?.source_id!==id || data.status!=='ok' || !Array.isArray(data.results))return;
                let record=records.find(item=>item.source===id);
                if(!record){record={source:id,name,rows:[]};records.push(record);}
                // Preserve arrival order and prior rows when a dynamic page sends
                // an incomplete later snapshot. Replace metadata, not DOM cards.
                for(const row of data.results.slice(0,12)) {
                    const page=shared.safeResultUrl(id,row?.page_url);if(!page || typeof row.title!=='string')continue;
                    if (!filmKey(row.title) || (extra && !extra.accept(row.title))) continue;
                    if (!extra) directHit = true;
                    const index=record.rows.findIndex(old=>old.page_url===page);
                    if(index<0){if(record.rows.length<12)record.rows.push({...row, page_url:page, supplement:!!extra});}
                    else {const old=record.rows[index];record.rows[index]={...old,...row,year:row.year||old.year,poster_url:row.poster_url||old.poster_url};}
                }
                render();
            }
            function note(message, retryMode = null, allowOriginal = false, inspect = false) {
                const row = notice || el('div', null, 'catalog-query-note'); row.replaceChildren();
                row.append(el('span', name + '：' + message));
                if (retryMode) {
                    const button = el('button', retryMode==='verify'?'打开原站，手动验证':retryMode==='inspect'?'打开原站并重试':'重试此来源'); button.type = 'button'; retries.add(button);
                    button.disabled = pending > 0;
                    const retry = async () => {
                        const verify = retryMode==='verify';
                        if (current !== generation || verifying || (!verify && pending) || !retries.has(button)) return;
                        retries.delete(button);
                        clearPrompt(id);
                        if (verify) verifying = true;
                        pending++; completed--; progress();
                        row.replaceChildren(el('span', name + (retryMode==='verify'?'：请在原站手动完成验证；若验证码不显示或无法通过，可关闭窗口并换来源。':retryMode==='inspect'?'：正在打开原站查询，完成后结果会回到这里…':'：正在重试…')));
                        try {
                            await searchSource(source, current, {interactive:retryMode!=='retry', notice:row, step});
                        } finally {
                            if (verify && current === generation) { verifying = false; progress(); }
                        }
                    };
                    button.addEventListener('click', retry);
                    row.append(button);
                    if (retryMode==='verify' && !interactive) {
                        offerVerification(id, name, retry, () => {
                            row.replaceChildren(el('span',name+'：已跳过，可在这里重新验证。'),button);
                        });
                    }
                }
                if(inspect) {
                    const button=el('button','打开原站检查');button.type='button';retries.add(button);button.disabled=pending>0;
                    button.addEventListener('click',async()=>{
                        if(current!==generation || pending)return;
                        retries.delete(button);pending++;completed--;progress();
                        row.replaceChildren(el('span',name+'：正在打开原站…'));
                        await searchSource(source,current,{interactive:true,notice:row,step});
                    });row.append(button);
                }
                if (allowOriginal && !shared.nativeMetadata(id)) {
                    const url = shared.originalSearch(id, extra?.q || activeQuery);
                    if (url) {
                        const link = el('a', '在原站继续搜索');
                        link.href = url; link.target = '_self'; link.rel = 'noreferrer';
                        row.append(link);
                    }
                }
                if (!notice) $('catalogSearchNotesBody').append(row);
                $('catalogSearchNotes').hidden = false;
            }
            try {
                if (extra && directHit && !notice) return;
                const response = await shared.metadataRequest('search', { source: id, q: extra?.q || activeQuery }, fetcher, controller.signal, interactive,receive);
                if (current !== generation) return;
                if (!response.ok) throw new Error(response.status === 429 ? 'rate' : 'unavailable');
                const data = await response.json();
                if (current !== generation) return;
                if (data.source_id !== id) throw new Error('invalid');
                if (data.status === 'verification_required') {
                    challenged.add(id);
                    note('原站要求手动验证；若验证码无法显示或通过，请换一个来源。', shared.nativeMetadata(id)?'verify':null, true); return;
                }
                if (data.status === 'access_blocked') { note('原站拒绝了本次访问，不是普通验证码；请换一个来源。'); return; }
                if (data.status === 'cancelled') { note('已取消原站查询，其他结果不受影响。', interactive?'verify':'retry', true); return; }
                if (data.status === 'client_required') { note(id==='xingchen'?'请使用安卓 0.3.52 或 Windows 0.6.35 及以上版本查询。':'当前环境尚不支持此项查询，其他结果不受影响。', false, true); return; }
                if (data.status !== 'ok' || !Array.isArray(data.results)) throw new Error(data.status==='busy'?'busy':'unavailable');
                challenged.delete(id);
                receive(data);
                // Reuse this provider's pending slot. Original searches always
                // precede probes in each lane. Never probe a challenge or error.
                if (lane && !directHit && !controller.signal.aborted && steps[step+1]
                    && !records.find(record=>record.source===id)?.rows.length) {
                    queued = true;
                    lane.push({source, step:step+1, notice});
                    return;
                }
                if (notice) notice.replaceChildren(el('span', name + (records.some(r=>r.source===id && r.rows.length)
                    ? '：已完成，结果已合入上方影片。' : '：查询完成，暂无匹配影片。')));
            } catch (error) {
                repeat=current===generation && !extra && !interactive && error.message!=='rate' && error.message!=='invalid' && attempt<retryDelays.length;
                if(repeat) {
                    if(!notice){notice=el('div',null,'catalog-query-note');$('catalogSearchNotesBody').append(notice);}
                    notice.replaceChildren(el('span',name+`：暂未读取成功，正在自动补查（${attempt+1} / ${retryDelays.length}），已有结果可直接选片。`));
                    $('catalogSearchNotes').hidden=false;
                } else if (current === generation) note(error.message === 'rate' ? '查询较频繁，请稍后重试。' : '自动查询结束，仍未读取成功；已有结果保留，可以换来源或稍后重试。',
                    'retry', true, error.message!=='rate' && shared.nativeMetadata(id));
            } finally {
                clearTimeout(timer); controllers.delete(controller);
                if (current === generation && !repeat && !queued) { pending--; completed++; progress(); }
            }
            if(repeat) {
                const waiting=new AbortController();controllers.add(waiting);
                await new Promise(resolve=>{const timer=setTimeout(resolve,retryDelays[attempt]);waiting.signal.addEventListener('abort',()=>{clearTimeout(timer);resolve();},{once:true});});
                controllers.delete(waiting);
                if(current===generation)return searchSource(source,current,{notice,attempt:attempt+1,lane,step});
            }
        }
        async function run() {
            quality?.refresh();
            const value = shared.normalizeQuery(cleanTitle(query.value));
            if (!value) { home(); return; }
            stop(); activeQuery = value; query.value = value; const current = generation;
            steps = titles?.plan(value) || [];
            directHit = false;
            if ($('catalogCorrection')) $('catalogCorrection').hidden = true;
            feed?.setVisible(false);
            const queue = sources.filter(source => source.checked !== false);
            records = []; cards.clear(); results.replaceChildren(); groupCount = 0; completed = 0; pending = sourceCount = queue.length;
            welcome.hidden = true; live.hidden = false; $('discoveryClear').hidden = false;
            $('catalogSearchNotes').hidden = true; $('catalogSearchNotes').open = false; $('catalogSearchNotesBody').replaceChildren();
            $('catalogResultTitle').textContent = '“' + value + '”的搜索结果'; progress();
            // Server requests must not hold the two on-device WebView slots (or
            // vice versa). Bound each lane to two; never launch every site tab.
            const local=[], remote=[];
            for (const source of queue) {
                const lane = shared.nativeMetadata(source.dataset.liveSource) ? local : remote;
                lane.push({source});
            }
            async function worker(lane) {
                while (current === generation && lane.length) {
                    const job = lane.shift();
                    await searchSource(job.source, current, {lane, step:job.step, notice:job.notice});
                }
            }
            await Promise.all([worker(local),worker(local),worker(remote),worker(remote)]);
        }
        $('discoveryForm').addEventListener('submit', event => { event.preventDefault(); run(); });
        $('discoveryClear').addEventListener('click', home); $('catalogBack').addEventListener('click', home);
        const suggestions = $('catalogSuggestions');
        let selected = -1;
        function hideSuggestions() {
            if (!suggestions) return;
            selected = -1;
            suggestions.hidden = true;
            query.setAttribute('aria-expanded','false');
            query.removeAttribute('aria-activedescendant');
        }
        function chooseTitle(title) {
            query.value = title;
            $('discoveryForm').requestSubmit();
            doc.defaultView?.scrollTo?.({top:0,behavior:'instant'});
        }
        function showSuggestions() {
            if (!titles || !suggestions) return;
            hideSuggestions();
            const names = titles.suggest(shared.normalizeQuery(query.value));
            if (!names.length) return;
            suggestions.replaceChildren();
            for (const name of names) {
                const item = el('div', name);
                item.id = 'catalogOption' + suggestions.children.length;
                item.setAttribute('role','option');
                item.setAttribute('aria-selected','false');
                item.addEventListener('mousedown', e => e.preventDefault());
                item.addEventListener('click', () => chooseTitle(name));
                suggestions.append(item);
            }
            query.setAttribute('aria-expanded','true');
            suggestions.hidden = false;
        }
        query.addEventListener('input', e => {
            $('discoveryClear').hidden = !query.value;
            if (e?.isComposing) hideSuggestions(); else showSuggestions();
        });
        if (titles && suggestions) {
            query.addEventListener('compositionend', showSuggestions);
            query.addEventListener('keydown', e => {
                if (e.isComposing || e.keyCode === 229) return;
                if (suggestions.hidden && e.key === 'ArrowDown') showSuggestions();
                if (suggestions.hidden) return;
                const items = suggestions.children;
                if (e.key === 'Escape') {
                    e.preventDefault(); hideSuggestions();
                } else if (e.key === 'Enter' && selected >= 0) {
                    e.preventDefault(); chooseTitle(items[selected].textContent);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (selected >= 0) items[selected].setAttribute('aria-selected','false');
                    const down = e.key === 'ArrowDown';
                    selected = selected < 0 ? (down ? 0 : items.length - 1)
                        : (selected + (down ? 1 : -1) + items.length) % items.length;
                    items[selected].setAttribute('aria-selected','true');
                    items[selected].scrollIntoView({block:'nearest'});
                    query.setAttribute('aria-activedescendant', items[selected].id);
                }
            });
            const outside = e => { if (e.target !== query && !suggestions.contains(e.target)) hideSuggestions(); };
            doc.addEventListener('pointerdown', outside);
            doc.addEventListener('focusin', outside);
        }
        for (const button of root.querySelectorAll('[data-discovery-query]')) button.addEventListener('click', () => {
            query.value = button.dataset.discoveryQuery; run(); root.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
        });
        for (const button of root.querySelectorAll('[data-catalog-category]')) button.addEventListener('click', () => {
            const category = button.dataset.catalogCategory;
            if (activeQuery) home(false);
            for (const tab of root.querySelectorAll('[data-catalog-category]')) tab.setAttribute('aria-pressed', String(tab.dataset.catalogCategory === category));
            $('recommendationTitle').textContent = category === 'all' ? '浏览片库' : (button.dataset.categoryLabel || button.textContent.trim()) + '片单';
            feed?.reset(category);
            doc.defaultView?.scrollTo?.({top:0,behavior:'instant'});
        });
        for (const img of root.querySelectorAll('.catalog-film-poster img, .catalog-hero-image')) {
            const failed = () => { img.hidden = true; };
            img.addEventListener('error', failed); if (img.complete && !img.naturalWidth) failed();
        }
        if (!picker) {if (shared.normalizeQuery(query.value)) run(); else feed?.setVisible(true);}
        const navigation = { back, home, episodes, guestAllows, guestAuto, takeQuickPlay:quick?.take, pickerClosed:()=>pickerClosed };
        if (doc.defaultView) doc.defaultView.TogetherWatchCatalogNavigation = navigation;
        return { run, home, back, episodes, cancel: stop };
    }
    if (typeof module === 'object' && module.exports) module.exports = { groupResults, createBrowser, episodeRow };
    else document.addEventListener('DOMContentLoaded', () => createBrowser(document));
})();
