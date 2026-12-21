// Only evaluated inside the first-party hidden episode directory. No media,
// browser sessions or room credentials are passed to the search providers.
(async (program, attempted) => {
    const api = window.TogetherWatchDiscovery, titles = window.TogetherWatchCatalogAdapters;
    const quality = window.TogetherWatchSourceQuality;
    if (!api || !titles || !quality || !Array.isArray(attempted)) return '';
    const {source,item,episode} = program;
    const path = '/discover/play/' + [source,item,episode].join('/');
    if (!api.safeLaunchPath(source,item,episode,path)) return '';
    const sites = {
        kanju: id => 'https://www.kanju.ai/player/'+encodeURIComponent(id),
        xingchen: id => 'https://www.xingchenys.com/movie/'+id+'/',
        pkavi: id => 'https://www.pkavi.com/mv/'+id+'.html',
        '233dm': id => 'https://www.233dm.com/anime/'+id+'.html',
        cupfox: id => 'https://www.cupfox.in/vod-detail/'+id+'.html',
        yhdmoe: id => 'https://yhdmoe.com/watch/'+id,
        huarw: id => 'https://huarw.com/movie/'+id
    };
    const page = sites[source]?.(item);
    if (!page || api.safeResultUrl(source,page)!==page) return '';
    const enabled = () => Array.from(document.querySelectorAll('[data-live-source]'))
        .filter(el=>el.checked).map(el=>el.dataset.liveSource).filter(id=>Object.hasOwn(sites,id) && id!=='huarw');
    const stats = quality.local(), tried = new Set([...attempted,path]);
    const visited = [...tried].map(p=>p.split('/')[3]);
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),9000);
    async function read(kind,id,args) {
        if (controller.signal.aborted) return null;
        try {
            const response = await api.metadataRequest(kind,{source:id,...args},window.fetch.bind(window),controller.signal,false);
            const data = response.ok && await response.json();
            return data?.status==='ok' && data.source_id===id ? data : null;
        } catch { return null; }
    }
    try {
        const saved = window.TogetherWatchHistory?.store?.metadata(program);
        const cached = saved && ['source','item','episode'].every(k=>saved[k]===program[k])
            && saved.title && !saved.title.includes('观看记录') && saved.label;
        const current = await read('detail',source,{page_url:page}) || (cached ? {
            page_url:page,item_id:item,title:saved.title,episodes:[{id:episode,title:saved.label}]
        } : null);
        if (current?.page_url!==page || current.item_id!==item || !Array.isArray(current.episodes)) return '';
        const selected = current.episodes.filter(e=>e.id===episode);
        if (selected.length!==1) return '';
        const number = quality.number(selected[0].title);
        const movie = label => /^(?:正片|电影|高清|超清|蓝光|HD|BD|1080P|4K)$/i.test(String(label).trim());
        if (!number && !movie(selected[0].title)) return '';
        const choices = [];
        function collect(id,data) {
            if (!Array.isArray(data?.episodes) || !enabled().includes(id)) return;
            const rows = data.episodes.filter(e=>number ? quality.number(e.title)===number : movie(e.title));
            const lines = rows.map(e=>quality.lineOf({source:id,episode:e.id}));
            if (new Set(lines).size!==rows.length) return; // Ambiguous duplicate episodes.
            if (!number && data.episodes.some(e=>quality.number(e.title))) return;
            for (const e of rows) {
                const link = api.safeLaunchPath(id,data.item_id,e.id,e.launch_path);
                if (link && !tried.has(link)) choices.push({id,link,score:stats.score(id,e.id)});
            }
        }
        // Do not spend the whole startup budget on a site with dozens of mirrors.
        if (visited.filter(id=>id===source).length<3) collect(source,current);
        const best = () => choices.filter(c=>enabled().includes(c.id)).sort((a,b)=>b.score-a.score)[0]?.link || '';
        if (choices.length) return best();
        const title = titles.cleanTitle(current.title);
        const key = name => titles.filmKey(titles.cleanTitle(name));
        if (!title || !key(title)) return '';
        const year = current.year || saved?.year;
        const same = row => row && key(row.title)===key(title) && !(year && row.year && String(year)!==String(row.year));
        const queue = enabled().filter(id=>!visited.includes(id)).sort((a,b)=>stats.score(b)-stats.score(a));
        // The metadata bridge accepts at most two simultaneous reads.
        async function worker() {
            while (queue.length && !controller.signal.aborted) {
                const id = queue.shift();
                const search = await read('search',id,{q:title});
                const hits = search?.results?.filter(r=>same(r) && api.safeResultUrl(id,r.page_url)===r.page_url);
                if (hits?.length!==1) continue;
                const url = hits[0].page_url;
                const data = await read('detail',id,{page_url:url});
                if (same(data) && data.page_url===url && sites[id](data.item_id)===url) collect(id,data);
            }
        }
        await Promise.all([worker(),worker()]);
        return best();
    } finally { clearTimeout(timer); }
})
