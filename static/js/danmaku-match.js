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
    function episodeNumber(value){
        const label=text(value).normalize('NFKC').replace(/\s+/g,'')
            .replace(/^(?:线路\d+|原站选集|原站默认线路)[·:|-]?/,'');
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
        const query=title(meta?.title)||title(context?.title);
        let label=meta?.label;
        if(!label || label==='上次观看的集数' || label===program.episode)label=context?.label;
        let number=episodeNumber(label);
        if(!label){
            const id=program.episode;
            // Kanju and Huarw identifiers are not display numbers.
            if(['cupfox','yhdmoe'].includes(program.source))number=episodeNumber(id);
            if(['xingchen','pkavi','233dm'].includes(program.source) && /^\d+-\d+$/.test(id))
                number=episodeNumber(id.split('-')[1]);
        }
        return {query,number};
    }
    function pick({query,number},rows){
        if(!query || !number || rows.length>=500)return null;
        const key=filmKey(query),hits=new Map();
        for(const row of rows){
            if(!key || filmKey(title(row.title))!==key)continue;
            // Compatible libraries sometimes return only a subtitle in episodeTitle.
            // Never override a numbered, fractional, combined or special episode.
            let n=episodeNumber(row.episode);
            if(n===null && !extra.test(row.episode) && !/[0-9０-９]|第.+[集话話]/.test(row.episode))
                n=row.number;
            if(n===number && (row.number==null || row.number===number))hits.set(row.id,row);
        }
        return hits.size===1?hits.values().next().value:null;
    }
    return {identify,pick,episodeNumber};
});
