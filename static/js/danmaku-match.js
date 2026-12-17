// Conservative by design: an uncertain match stays in the manual picker.
(function(root,factory){
    if(typeof module==='object' && module.exports)module.exports=factory(require('./catalog-adapters.js'));
    else root.TogetherWatchDanmakuMatch=factory(root.TogetherWatchCatalogAdapters);
})(globalThis,function(adapters){
    'use strict';
    const {filmKey,text}=adapters;
    function title(value){
        const name=text(value).normalize('NFKC')
            .replace(/\s*[-_|·]?\s*(?:在线(?:观看|播放)|免费(?:观看|播放))\s*$/,'')
            .replace(/\s*[-_|·]?\s*第\s*\d+\s*[话話集]\s*$/,'')
            .replace(/^《(.+)》$/,'$1').trim();
        return name.length<2 || name.length>80 || /:\/\/|[?&]\w+=|观看记录$/.test(name)?'':name;
    }
    const extra=/预告|花絮|番外|特别篇|特別篇|总集篇|特典|OVA|OAD|SP\d|上篇|下篇/i;
    // Season 4 is catalogued as 1–19, series episodes 67–85 or two arcs (11 + 8).
    // Only translate numbers with an explicit, known edition, never by row index.
    function fourthSeason(value){
        const key=filmKey(title(value));
        const hit=/^(?:re)?[从從]零[开開]始的[异異]世界生活第4[季期](?:([丧喪]失|夺还|奪還)[篇編编])?$/.exec(key);
        if(!hit)return null;
        return !hit[1]?'season':hit[1].endsWith('失')?'loss':'return';
    }
    function seasonEpisode(edition,n){
        if(!Number.isInteger(n) || n<1)return null;
        if(n>=67 && n<=85)n-=66;
        else if(edition==='return' && n<=8)n+=11;
        if(n>19 || (edition==='loss' && n>11) || (edition==='return' && n<12))return null;
        return n;
    }
    function seasonIndex(query){
        // Ask for the complete index: the provider's episode filter runs
        // before matching and would discard the absolute and split-arc IDs.
        return fourthSeason(query)?'Re:从零开始的异世界生活 第四季':'';
    }
    function fallbackQuery(query){
        const base=query.replace(/\s*(?:第\s*[一二三四五六七八九十两\d]+\s*[季部]|(?:season\s*|s)\d{1,3})$/i,'').trim();
        return base!==query && base.length>=2?base:'';
    }
    function episodeNumber(value,seriesTitle=''){
        let label=text(value).normalize('NFKC').replace(/\s+/g,'')
            .replace(/^(?:线路\d+|原站选集|原站默认线路)[·:|-]?/,'');
        // Some platforms repeat the series name before the episode. Require
        // that prefix to match; arbitrary leading numbers may be a season.
        const start=label.search(/第(?:\d+|[一二两三四五六七八九十]+)[集话話]/);
        if(start>0 && seriesTitle && filmKey(label.slice(0,start))===filmKey(seriesTitle))label=label.slice(start);
        if(!label || extra.test(label))return null;
        const m=/^(?:第?(\d{1,5}|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(?:集|话|話)|(?:ep|e|#)?(\d{1,5})$)/i.exec(label);
        if(!m || /^(?:[-~至到、+]|第?\d+(?:集|话|話))/.test(label.slice(m[0].length)))return null;
        const n=m[1]||m[2];
        if(/^\d+$/.test(n))return Number(n)||null;
        const digit=s=>'零一二三四五六七八九'.indexOf(s||'零');
        const [a,b]=n.replace(/两/g,'二').split('十');
        return b===undefined?digit(a):(a?digit(a):1)*10+digit(b);
    }
    function identify(program,meta={},context={}){
        let query=title(meta?.title)||title(context?.title);
        const suffix=/\s*\(((?:19|20)\d{2})\)$/.exec(query);
        const year=String(meta?.year||context?.year||suffix?.[1]||'');
        if(suffix)query=title(query.slice(0,suffix.index));
        let label=meta?.label;
        if(!label || label==='上次观看的集数' || label===program.episode)label=context?.label;
        let number=episodeNumber(label,query);
        if(!number && context?.label && label!==context.label && !extra.test(label) && !/\d/.test(label))
            number=episodeNumber(context.label,query);
        if(!label){
            const id=program.episode;
            // Kanju and Huarw identifiers are not display numbers.
            if(['cupfox','yhdmoe'].includes(program.source))number=episodeNumber(id);
            if(['xingchen','pkavi','233dm'].includes(program.source) && /^\d+-\d+$/.test(id))
                number=episodeNumber(id.split('-')[1]);
        }
        return {query,number,...(/^(19|20)\d{2}$/.test(year)?{year}:{})};
    }
    function candidates({query,number,year},rows,aggregate=false){
        if(!query || !number || rows.length>=500)return [];
        const key=filmKey(query),hits=new Map();
        const editionKey=aggregate && fourthSeason(query);
        const target=editionKey?seasonEpisode(editionKey,number):number;
        if(!target)return [];
        const series=k=>aggregate?k.replace(/第1季$/,''):k;
        for(const row of rows){
            const variant=editionKey && fourthSeason(row.title);
            if(!key || (editionKey?!variant:series(filmKey(title(row.title)))!==series(key)))continue;
            if(aggregate && ((year && row.year && year!==row.year) || /电影|剧场|特别篇|OVA|OAD/i.test(row.category)))continue;
            // Compatible libraries sometimes return only a subtitle in episodeTitle.
            // Never override a numbered, fractional, combined or special episode.
            let n=episodeNumber(row.episode,row.title);
            if(n===null && !extra.test(row.episode) && !/[0-9０-９]|第.+[集话話]/.test(row.episode))
                n=row.number;
            const convert=v=>variant?seasonEpisode(variant,v):v;
            if(convert(n)===target && (row.number==null || convert(row.number)===target))hits.set(row.id,row);
        }
        let matches=[...hits.values()];
        if(!aggregate || matches.length<2)return matches.length===1?matches:[];
        if(year && matches.some(r=>r.year===year))matches=matches.filter(r=>r.year===year);
        // Trust the configured source order only for the same edition. Two
        // results on one platform may be distinct cuts or similarly named works.
        const edition=r=>[r.year,/动画|动漫|番剧|国创|動畫|動漫|番劇|國創/.test(r.category)?'anime':r.category].join('/');
        if(matches.length>1 && (!matches.every(r=>r.year && r.platform && r.category) ||
            new Set(matches.map(edition)).size!==1 ||
            new Set(matches.map(r=>r.platform)).size!==matches.length))return [];
        return matches.slice(0,3);
    }
    const pick=(target,rows)=>candidates(target,rows)[0]||null;
    return {identify,pick,candidates,episodeNumber,fallbackQuery,seasonIndex};
});
