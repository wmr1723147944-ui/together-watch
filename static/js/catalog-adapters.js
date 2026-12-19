(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.TogetherWatchCatalogAdapters = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const posterDomains = ['img.ddys.io','video.blender.org','huarw.com','cupfox.in','yhdmoe.com','fcma.cc',
        '233dm.com','pkavi.com','kanju.ai','img.xingchenys.com','doubanio.com','image.tmdb.org',
        'www.lufys.com','img.ffzy888.com','www.mdzypic.com','img.lzipic.com',
        'snzypic.vip','p.bfvp26.com','img.picbf.com','pps.vodfeiss.com','img.liangzipic.com','i1.vvmp4.com','as.cfhls.top',
        'www.moduzytuuu.com','dbzy3.com','dbzy5.com','pic3.yzzyimg.online','pic.youkupic.com','pic3.yzzyimages.com'];
    function safePosterUrl(value, base) {
        if (typeof value!=='string' || !value || value.length>2048 || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
        try {
            const u=new URL(value,base || undefined);
            if(u.protocol!=='https:' || u.username || u.password || u.port || u.hash) return null;
            // Only the observed public cover format, never a general image proxy.
            if(u.hostname==='gimg0.baidu.com') return !u.search && /^\/gimg\/app=2001&n=0&g=0n&fmt=webp&src=img\.baipiaozhe\.com\/assets\/images\/[a-f0-9]{2}\/[a-f0-9]{64}\.webp$/.test(u.pathname) ? u.href : null;
            if(!posterDomains.some(d=>u.hostname===d || u.hostname.endsWith('.'+d))
                || !/\.(?:jpe?g|png|webp|avif|gif)$/i.test(u.pathname)
                || /placeholder|loading|favicon|spacer/i.test(u.pathname)
                || Array.from(u.searchParams.keys()).some(k=>!['w','h','width','height','q','quality','format','fit','auto','size','v'].includes(k))) return null;
            return u.href;
        } catch {return null;}
    }
    function posterCandidates(values, base) {
        return [...new Set((Array.isArray(values)?values:[]).slice(0,48).map(v=>safePosterUrl(v,base)).filter(Boolean))].slice(0,6);
    }
    function elementPosters(el, base) {
        // Prefer a declared responsive image near 640px / 2x, not the first
        // (often tiny) src. Keep original URLs as fallbacks; never invent a URL.
        const get=k=>el.getAttribute?.(k)||'', responsive=[];
        for(const attr of ['data-srcset','data-lazy-srcset','srcset']) {
            for(const part of get(attr).split(',').slice(0,24)) {
                const m=/^\s*(\S+)\s+(\d+(?:\.\d+)?)(w|x)\s*$/.exec(part);
                if(!m || !safePosterUrl(m[1],base))continue;
                const size=Number(m[2])*(m[3]==='x'?320:1);
                if(size>0 && size<=20000)responsive.push({url:m[1],size});
            }
        }
        responsive.sort((a,b)=>Number(b.size>=640)-Number(a.size>=640)
            || (a.size>=640?a.size-b.size:b.size-a.size));
        const values=[...responsive.map(v=>v.url),...['data-original','data-src','data-lazy-src','data-background','src'].map(get)];
        // Match the server's candidate budget: medium for a card, a declared
        // larger version for a showcase or high-density screen if needed.
        let hd=null;
        for(const v of responsive)if(v.size>responsive[0].size && v.size<=1920 && (!hd || v.size>hd.size))hd=v;
        if(hd)values.splice(1,0,hd.url);
        const background=/(?:background-image|background)\s*:\s*url\(\s*['"]?([^'"\s)]+)['"]?\s*\)/i.exec(get('style'));
        if(background)values.push(background[1]);
        const urls=posterCandidates(values,base), fallback=safePosterUrl(get('src'),base);
        if(fallback && !urls.includes(fallback))urls.splice(2,0,fallback);
        return urls.slice(0,6);
    }
    const sources = {
        xingchen: {host:'www.xingchenys.com', name:'星辰影视', nativeOnly:true, search:'/search/',
            detail:/^\/movie\/([1-9]\d{0,19})(?:\/|\.html)$/,
            play:/^\/watch\/([1-9]\d{0,19})-([1-9]\d{0,4})-([1-9]\d{0,4})\/$/},
        huarw: {host:'huarw.com', name:'华人影院', detail:/^\/movie\/(\d{1,20})$/,
            play:/^\/play\/(\d{1,20})((?:-\d{1,5}){1,3})$/, search:'/search'},
        kanju: {host:'www.kanju.ai', name:'看剧 AI', nativeOnly:true, search:'/collections/browse'},
        '233dm': {host:'www.233dm.com', name:'233 动漫', detail:/^\/anime\/([a-f0-9]{24})\.html$/,
            play:/^\/anime\/([a-f0-9]{24})\/play\/([1-9]\d{0,4})\/([1-9]\d{0,4})\.html$/, search:'/search/-------------.html'},
        pkavi: {host:'www.pkavi.com', name:'七味网', detail:/^\/mv\/([1-9]\d{0,19})\.html$/,
            play:/^\/py\/([1-9]\d{0,19})-([1-9]\d{0,4})-([1-9]\d{0,4})\.html$/, search:'/vs/-------------.html'},
    };
    const publicId = value => typeof value==='string' && /^[A-Za-z0-9_-]{1,160}(?::[A-Za-z0-9_-]{1,80})?$/.test(value);
    const text = (value, max=160) => typeof value === 'string'
        ? value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,max) : '';
    // Page titles often end in "第14集在线播放 - 站名". Strip only known
    // wrappers at the edges; hyphens, numbers, season and edition are meaningful.
    const siteLabel=/(?:看剧\s*AI|星辰(?:影院|影视|电影网)|七味网|233\s*动漫|茶杯狐|樱花动漫|华人影院|风车动漫|(?:www\.)?(?:kanju\.ai|xingchenys\.com|pkavi\.com|233dm\.com|cupfox\.in|yhdmoe\.com|huarw\.com|fcma\.cc))/i;
    const siteEnd=new RegExp('(?:^|[\\s|_·/—–:>-]+|【|\\[|\\()'+siteLabel.source+'(?:】|\\]|\\))?(?:\\s*[-_|:—].*)?$','i');
    const siteStart=new RegExp('^(?:【|\\[)?'+siteLabel.source+'(?:】|\\]|\\s*[-_|:—])\\s*','i');
    function cleanTitle(value) {
        let name=text(value).normalize('NFKC');
        if (/^https?:\/\//i.test(name))return '';
        for(let i=0;i<5;i++){
            const prev=name;
            name=name.replace(siteStart,'').replace(siteEnd,'').trim()
                .replace(/^(?:正在播放|在线播放|在线观看)\s*[:：-]?\s*/,'')
                .replace(/(年番|第[一二三四五六七八九十\d]+季)\s*\d{1,5}(?=在线(?:播放|观看))/,'$1')
                .replace(/(S\d{1,3})E\d{1,5}$/i,'$1')
                .replace(/[\s·|_—–-]*(?:(?:高清|免费|全集|完整版|在线)*(?:在线观看|在线播放|免费播放|免费观看|播放全集|全集观看)|(?:更新至|全)?第?\s*\d{1,5}\s*[集话話](?:完)?|EP\s*\d{1,5}|线路\s*\d+|(?:高清|免费)?全集|观看记录)$/i,'')
                .replace(/[\s·|_—–-]+$/,'').replace(/^《(.+)》$/,'$1').trim();
            if(name===prev)break;
        }
        return name;
    }
    function seasonText(value) {
        const digits='〇一二三四五六七八九';
        return String(value??'').normalize('NFKC').toLowerCase()
            .replace(/(^|[^a-z0-9])(?:season\s*|s)(\d{1,3})(?![a-z0-9])/g,(_,before,n)=>before+'第'+Number(n)+'季')
            .replace(/第\s*(\d{1,3}|[一二两三四五六七八九]?十[一二两三四五六七八九]?|[一二两三四五六七八九])\s*([季部])/g,(_,num,unit)=>{
                const [t,u]=num.replace(/两/g,'二').split('十');
                const n=/^\d+$/.test(num)?Number(num):u===undefined?digits.indexOf(t):(t?digits.indexOf(t):1)*10+(u?digits.indexOf(u):0);
                return '第'+n+unit;
            });
    }
    function filmKey(value) {return seasonText(value).replace(/[\s\u200b-\u200d\ufeff·•:._\-—]+/g,'');}
    function matchesTitle(value,query) {
        const hay=filmKey(value);
        return seasonText(query).trim().split(/\s+/).filter(Boolean).every(word=>hay.includes(filmKey(word)));
    }
    function urlFor(source, value) {
        if (typeof source !== 'string' || !Object.hasOwn(sources, source)) return null;
        const rule = sources[source];
        if (!rule || typeof value !== 'string' || value.length>1024 || value.includes('\\')) return null;
        try {
            const u = new URL(value, 'https://'+rule.host);
            const queryOk=source==='kanju' ? Array.from(u.searchParams.keys()).every(k=>['episode','line','from','resume','adult'].includes(k) && u.searchParams.getAll(k).length===1)
                && ['episode','line'].every(k=>!u.searchParams.has(k) || publicId(u.searchParams.get(k))) : !u.search;
            return u.protocol==='https:' && (u.host===rule.host || source==='kanju' && u.host==='kanju.ai') && !u.username && !u.password && queryOk && !u.hash ? u : null;
        } catch { return null; }
    }
    function detail(source, value) {
        if(source==='kanju') {
            const u=urlFor(source,value);
            try { const id=u?.pathname.startsWith('/player/') ? decodeURIComponent(u.pathname.slice(8)) : null;
                return publicId(id) ? {page:'https://www.kanju.ai/player/'+encodeURIComponent(id),item:id} : null;
            } catch {return null;}
        }
        const u=urlFor(source,value), match=u && sources[source].detail.exec(u.pathname);
        if(match && source==='xingchen')return {page:u.origin+'/movie/'+match[1]+'/',item:match[1]};
        return match ? {page:u.href,item:match[1]} : null;
    }
    function selection(source, item, episode) {
        if(source==='huarw') {
            if(typeof item!=='string' || !/^\d{1,20}$/.test(item) || typeof episode!=='string'
                || !new RegExp('^'+item+'(?:-\\d{1,5}){1,3}$').test(episode)) return null;
            return {source,item,episode,page:'https://huarw.com/play/'+episode,path:`/discover/play/${source}/${item}/${episode}`};
        }
        if(source==='kanju') {
            if(!publicId(item) || typeof episode!=='string' || !episode.startsWith('ep-') || !publicId(episode.slice(3))) return null;
            return {source,item,episode,page:`https://www.kanju.ai/player/${encodeURIComponent(item)}?episode=${encodeURIComponent(episode.slice(3))}`,
                path:`/discover/play/${source}/${item}/${episode}`};
        }
        if (typeof item!=='string' || typeof episode!=='string' || !/^([1-9]\d{0,4})-([1-9]\d{0,4})$/.test(episode)) return null;
        const [line, number]=episode.split('-');
        const page=source==='233dm' && /^[a-f0-9]{24}$/.test(item) ? `https://www.233dm.com/anime/${item}/play/${line}/${number}.html`
            : source==='xingchen' && /^[1-9]\d{0,19}$/.test(item) ? `https://www.xingchenys.com/watch/${item}-${episode}/`
            : source==='pkavi' && /^[1-9]\d{0,19}$/.test(item) ? `https://www.pkavi.com/py/${item}-${line}-${number}.html` : null;
        return page ? {source,item,episode,page,path:`/discover/play/${source}/${item}/${episode}`} : null;
    }
    function fromPage(value) {
        for (const [source, rule] of Object.entries(sources)) {
            if(source==='kanju') {
                const u=urlFor(source,value), d=detail(source,value);
                if(d && u.searchParams.has('episode')) {
                    const s=selection(source,d.item,'ep-'+u.searchParams.get('episode'));
                    const line=u.searchParams.get('line');
                    return s && line ? {...s,line,page:s.page+'&line='+encodeURIComponent(line)} : s;
                }
                continue;
            }
            const u=urlFor(source,value), match=u && rule.play.exec(u.pathname);
            if (match) return selection(source,match[1],source==='huarw'?match[1]+match[2]:match[2]+'-'+match[3]);
        }
        return null;
    }
    function request(kind, payload) {
        if (!payload || typeof payload.source!=='string' || !Object.hasOwn(sources,payload.source) || !['search','detail'].includes(kind)) return null;
        const source=payload.source;
        if (kind==='detail') {
            if (Object.keys(payload).some(k=>!['source','page_url'].includes(k))) return null;
            const d=detail(source,payload.page_url);
            return d ? {kind,source,url:d.page,item:d.item} : null;
        }
        if (Object.keys(payload).some(k=>!['source','q'].includes(k)) || typeof payload.q!=='string' || payload.q.length>300) return null;
        const q=text(payload.q.normalize('NFKC'),80);
        if(source==='xingchen') {
            if(!q || q==='.' || q==='..')return null;
            return {kind,source,q,url:'https://'+sources[source].host+sources[source].search+encodeURIComponent(q)+'/'};
        }
        const query=source==='kanju' ? 'path=%2Fv1%2Fbrowse%2Fcatalog&q='+encodeURIComponent(q)+'&page=1&limit=12' : 'wd='+encodeURIComponent(q);
        return q ? {kind,source,q,url:`https://${sources[source].host}${sources[source].search}?${query}`} : null;
    }
    function expectedPage(req, value) {
        try {
            if(req.kind==='detail') return detail(req.source,value)?.item===req.item;
            const u=new URL(value), wanted=new URL(req.url);
            if(req.source==='xingchen') {
                const match=/^\/search\/([^/]+)\/$/.exec(u.pathname);
                return u.origin===wanted.origin && !u.username && !u.password && !u.search && !u.hash
                    && !!match && decodeURIComponent(match[1])===req.q;
            }
            return u.origin===wanted.origin && (req.source==='kanju' ? u.pathname===wanted.pathname && u.search===wanted.search
                : req.source==='huarw' ? u.pathname===wanted.pathname && u.search===wanted.search
                : u.pathname.startsWith(req.source==='233dm'?'/search/':'/vs/'));
        } catch {return false;}
    }
    function normalizeResult(req, raw) {
        const result={source_id:req.source,status:'unavailable',cached:false};
        if (req.kind==='search') Object.assign(result,{query:req.q,results:[]});
        else Object.assign(result,{page_url:req.url,item_id:req.item,title:'',description:'',episodes:[],playback_verified:false});
        if (!raw || !['ok','verification_required','access_blocked','no_episodes','unavailable','cancelled','busy'].includes(raw.status)) return result;
        result.status=raw.status;
        if (raw.status !== 'ok') return result;
        const seen=new Set();
        if (req.kind==='search') {
            for (const row of (Array.isArray(raw.results)?raw.results:[]).slice(0,120)) {
                const d=detail(req.source,row?.page_url), title=cleanTitle(row?.title);
                if (!d || !title || seen.has(d.page) || !matchesTitle(title,req.q)) continue;
                seen.add(d.page); result.results.push({title,page_url:d.page,source_id:req.source,source_name:sources[req.source].name,
                    kind:'third_party_index',playback_verified:false,synchronization_verified:false,quality:'未核实',access:'以原站为准',
                    poster_url:posterCandidates([row.poster_url,...(Array.isArray(row.poster_candidates)?row.poster_candidates:[])],'https://'+sources[req.source].host)[0]||null,
                    poster_candidates:posterCandidates([row.poster_url,...(Array.isArray(row.poster_candidates)?row.poster_candidates:[])],'https://'+sources[req.source].host),
                    year:/^(19|20)\d{2}$/.test(String(row.year))?String(row.year):null});
                if (result.results.length>=12) break;
            }
        } else {
            result.title=cleanTitle(raw.title); result.description=text(raw.description,500);
            if(req.source==='kanju') result.selection_scope=['complete','partial'].includes(raw.selection_scope)?raw.selection_scope:'loaded_page';
            for (const e of (Array.isArray(raw.episodes)?raw.episodes:[]).slice(0,6000)) {
                const selected=selection(req.source,req.item,e?.id), title=text(e?.title,60);
                if (!selected || !title || seen.has(e.id)) continue;
                seen.add(e.id); result.episodes.push({id:e.id,title,line:req.source==='kanju'?'原站选集':req.source==='huarw'?'原站默认线路':'线路 '+e.id.split('-')[0],launch_path:selected.path});
            }
        }
        return result;
    }
    function visibleLogin(doc) {
        return Array.from(doc.querySelectorAll?.('input[type="password"]') || []).some(input => {
            if (input.hidden || input.closest?.('[hidden], [inert], [aria-hidden="true"]')) return false;
            // Detached HTML parsers have no layout. Explicit hidden/style flags
            // still count; live pages must have a visible, laid-out field.
            const view=doc.defaultView;
            for(let el=input;el;el=el.parentElement) {
                const style=view?.getComputedStyle ? view.getComputedStyle(el) : el.style;
                if(style && (style.display==='none' || ['hidden','collapse'].includes(style.visibility) || style.opacity==='0')) return false;
            }
            return !view || typeof input.getClientRects!=='function' || input.getClientRects().length>0;
        });
    }
    // Reads visible metadata and public page identities only; no media URLs,
    // account fields, storage, cookies, scripts or captcha controls are read.
    function readDocument(doc, req) {
        if (/attention required|access denied|访问被拒绝/i.test(doc.title)
            && /sorry, you have been blocked|you are unable to access|access denied|访问被拒绝/i.test((doc.body?.textContent||'').slice(0,6000))) return {status:'access_blocked'};
        if (/系统安全验证|安全检查|just a moment|security check|attention required/i.test(doc.title)
            || /请稍候/.test(doc.title) && /正在进行安全验证|验证您不是自动程序/.test((doc.body?.textContent||'').slice(0,6000))) return {status:'verification_required'};
        const links=Array.from(doc.querySelectorAll('a[href]')).slice(0,15000);
        if (req.kind==='search') {
            const rows=[];
            const covers=new Map();
            for(const a of links) {
                const d=detail(req.source,a.getAttribute('href'));
                if(!d) continue;
                for(const img of [a,...Array.from(a.querySelectorAll?.('img, source, [data-original], [data-src], [data-lazy-src], [data-srcset], [data-lazy-srcset], [data-background], [style]')||[]).slice(0,12)]) {
                    const urls=elementPosters(img,req.url);
                    if(urls.length)covers.set(d.page,posterCandidates([...(covers.get(d.page)||[]),...urls],req.url));
                }
            }
            for (const a of links) {
                const d=detail(req.source,a.getAttribute('href'));
                // Huarw has separate cover/title/play links. Read its title link,
                // not the cover's update badge or the neighbouring film's text.
                const card=req.source==='huarw'?a.closest?.('.search-box'):null;
                if(req.source==='huarw' && !a.closest?.('h3')) continue;
                const year=card?.querySelector('.thumb-else a[href^="/search/year/"]')?.textContent?.trim();
                const title=text(req.source==='xingchen' ? a.querySelector?.('img[alt]')?.getAttribute('alt') || a.getAttribute('title') || a.textContent
                    : req.source==='kanju' ? (a.getAttribute('aria-label')||'').replace(/^打开播放器[：:]\s*/,'') || a.getAttribute('title') || a.textContent
                    : a.getAttribute('title') || a.textContent);
                if (d && title) rows.push({title,page_url:d.page,poster_url:covers.get(d.page)?.[0],poster_candidates:covers.get(d.page),year});
            }
            const empty=/没有找到|暂无数据|没有相关|暂无相关/.test((doc.body?.textContent||'').slice(0,30000));
            return normalizeResult(req,{status:rows.length||empty?'ok':req.source==='kanju' && visibleLogin(doc)?'verification_required':'unavailable',results:rows});
        }
        if(req.source==='kanju') {
            const episodes=Array.from(doc.querySelectorAll('button[data-directory-episode]')).slice(0,6000)
                .map(el=>({id:'ep-'+el.getAttribute('data-directory-episode'),title:text(el.getAttribute('title')||el.textContent,60)}));
            const count=kanjuTotal(doc), countRead=new Set(episodes.filter(e=>publicId(e.id.slice(3))).map(e=>e.id)).size;
            const selection_scope=count && count===countRead?'complete':count>countRead || doc.querySelector('button.movie-episode-range-tab,button.movie-episode-expand-button')?'partial':'loaded_page';
            return normalizeResult(req,{status:episodes.length?'ok':visibleLogin(doc)?'verification_required':'unavailable',title:doc.querySelector('h1')?.textContent||doc.title,episodes,selection_scope});
        }
        const episodes=[];
        for (const a of links) {
            const u=urlFor(req.source,a.getAttribute('href'));
            const s=u && fromPage(u.href);
            if (!s || s.source!==req.source || s.item!==req.item) continue;
            const label=text(a.textContent,60);
            // Ignore hero "play now" links so real episode labels win.
            if (!label || /立即播放|马上播放/.test(label)) continue;
            episodes.push({id:s.episode,title:label});
        }
        return normalizeResult(req,{status:episodes.length?'ok':'no_episodes',title:doc.querySelector('h1')?.textContent || doc.title,
            description:doc.querySelector('meta[name="description"]')?.getAttribute('content'),episodes});
    }
    function kanjuTotal(doc) {
        const match=/当前[：:][^/]{0,100}\/\s*共\s*(\d{1,5})\s*集/.exec((doc.body?.textContent||'').slice(0,160000));
        return match ? Number(match[1]) : 0;
    }
    // Only the separate metadata view may open the provider's directory or
    // change its range. Never click an episode or navigate the actual player.
    function pollDirectory(doc,req,job) {
        const raw=readDocument(doc,req);
        if(req.source!=='kanju' || req.kind!=='detail' || !expectedPage(req,doc.location?.href)
            || !['ok','unavailable'].includes(raw.status) || visibleLogin(doc))return raw;
        const controls=selector=>Array.from(doc.querySelectorAll(selector)).filter(b=>!b.disabled && !b.hasAttribute('data-directory-episode') && b.getClientRects().length);
        const key=JSON.stringify([job,req.item]), slot=Symbol.for('tw.catalogue.directory');
        if(doc[slot]?.key!==key)doc[slot]={key,rows:new Map(),clicked:new Set(),readGroups:new Set(),expanded:false,expected:0};
        const s=doc[slot];
        for(const row of raw.episodes||[])if(s.rows.size<6000)s.rows.set(row.id,row);
        const ordinal=title=>Number((/^(\d+)$/.exec(title)||/第\s*(\d+)\s*[集话期]/.exec(title))?.[1])||0;
        const rows=[...s.rows.values()], numbers=new Set(rows.map(r=>ordinal(r.title)));
        if(rows.every(r=>ordinal(r.title)))rows.sort((a,b)=>ordinal(a.title)-ordinal(b.title));
        s.expected=Math.max(s.expected,kanjuTotal(doc));
        const result=(scope,pending=false)=>({...raw,status:rows.length?'ok':raw.status,episodes:rows,selection_scope:scope,directory_pending:pending});
        if(s.expected && rows.length===s.expected)return result('complete');
        const range=label=>/^(?:第\s*)?(\d{1,4})\s*(?:集\s*)?[-~～至–—－]\s*(\d{1,4})\s*集?$/.exec(label.trim());
        const tabs=controls('button.movie-episode-range-tab[role="tab"]').slice(0,150);
        const more=controls('button[aria-label^="查看更多，"]').slice(0,1);
        const groups=[...tabs,...more].map(b=>{
            const m=range(b.getAttribute('aria-label')?.replace(/^查看更多，/,'')||b.textContent);
            return m && +m[1]>0 && +m[2]>=+m[1] && +m[2]<=6000 && {b,lo:+m[1],hi:+m[2]};
        }).filter(Boolean).sort((a,b)=>a.lo-b.lo);
        const covered=g=>{if(s.readGroups.has(g.lo+'-'+g.hi))return true;for(let i=g.lo;i<=g.hi;i++)if(!numbers.has(i))return false;return true;};
        const selected=groups.find(g=>g.b.getAttribute('aria-selected')==='true');
        const ids=(raw.episodes||[]).map(e=>e.id);
        if(selected && ids.length===selected.hi-selected.lo+1 && !ids.some((_,i)=>ordinal(raw.episodes[i].title))
            && (!s.before || ids.some(id=>!s.before.has(id))))s.readGroups.add(selected.lo+'-'+selected.hi);
        const expand=controls('button.movie-episode-expand-button[aria-label="展开选集"]')[0];
        if(!tabs.length && !s.expanded && expand){s.expanded=true;expand.click();return result('partial',true);}
        for(const g of groups){
            if(covered(g))continue;
            const name=g.lo+'-'+g.hi;
            if(!s.clicked.has(name) && g.b.getAttribute('aria-selected')!=='true'){
                s.clicked.add(name);s.before=new Set(ids);g.b.click();return result('partial',true);
            }
            // React can select a tab before replacing the old episode buttons.
            // Wait for this range instead of treating the stale DOM as a new page.
            if(g.b.getAttribute('aria-selected')==='true' || s.clicked.has(name))return result('partial',true);
        }
        if(!s.expected && groups.length && groups[0].lo===1 && groups.every(covered)
            && rows.length===Math.max(...groups.map(g=>g.hi)) && !more.length)return result('complete');
        if(s.expected>rows.length || s.expanded && !groups.length && !rows.length)return result('partial',true);
        return result(groups.length?'partial':raw.selection_scope||'loaded_page');
    }
    // Confirmation uses the original UI's selected episode marker, not just its
    // URL (a page can ignore a query or still be loading the previous episode).
    function episodeReady(doc, episode) {
        if(typeof episode!=='string' || !episode.startsWith('ep-') || !publicId(episode.slice(3))) return false;
        const ids=new Set(Array.from(doc.querySelectorAll('button[data-directory-episode]'))
            .filter(el=>el.classList.contains('movie-button-primary') || el.getAttribute('aria-current')==='true' || el.getAttribute('aria-selected')==='true')
            .map(el=>el.getAttribute('data-directory-episode')));
        return ids.size===1 && ids.has(episode.slice(3));
    }
    // Read only public page identity and the selected episode label. Called on
    // every native sample, not only at room entry. No media URL/credentials.
    function historyContext(doc, href) {
        let page;try{page=new URL(href);}catch{return null;}
        let program=fromPage(href),label='';
        const kanju=detail('kanju',href);
        if(kanju){
            const selected=Array.from(doc.querySelectorAll('button[data-directory-episode]'))
                .slice(0,6000).filter(el=>publicId(el.getAttribute('data-directory-episode'))
                    && (el.classList.contains('movie-button-primary') || el.getAttribute('aria-current')==='true' || el.getAttribute('aria-selected')==='true'));
            const ids=[...new Set(selected.map(el=>'ep-'+el.getAttribute('data-directory-episode')))];
            if(ids.length!==1)return null;
            program=selection('kanju',kanju.item,ids[0]);
            label=text(selected[0].getAttribute('title')||selected[0].textContent,80);
        } else if(page.protocol==='https:' && !page.username && !page.password && !page.port){
            const cup=['cupfox.in','www.cupfox.in'].includes(page.hostname) && /^\/vod-detail\/(\d{1,20})\.html$/.exec(page.pathname);
            const sakura=['yhdmoe.com','www.yhdmoe.com'].includes(page.hostname) && /^\/watch\/(\d{1,20})$/.exec(page.pathname);
            if(cup || sakura){
                const active=Array.from(doc.querySelectorAll(cup?'span.play-btn[ep_slug]':'a.my-episode[play_ep]')).filter(el=>el.classList.contains(cup?'on':'disabled'));
                const ids=[...new Set(active.map(el=>el.getAttribute(cup?'ep_slug':'play_ep')))];
                if(ids.length!==1 || !(cup?/^ep\d{1,5}$/:/^EP\d{1,5}(?:\.\d{1,2})?$/).test(ids[0]))return null;
                program={source:cup?'cupfox':'yhdmoe',item:(cup||sakura)[1],episode:ids[0]};
                label=text(active[0].textContent,80);
            }
        }
        if(!program && page.protocol==='https:' && page.host==='video.blender.org' && !page.username && !page.password){
            const match=/^\/videos\/watch\/([0-9a-f-]{36})$/.exec(page.pathname);
            if(match)program={source:'blender',item:match[1],episode:'video'};
        }
        if(!program)return null;
        if(!label && ['233dm','pkavi','xingchen'].includes(program.source)){
            const [line,episode]=program.episode.split('-');label=`线路 ${line} · 第${episode}集`;
        }
        return {program:{source:program.source,item:program.item,episode:program.episode},
            title:cleanTitle(doc.querySelector('h1')?.textContent||''),label};
    }
    return {sources,text,cleanTitle,filmKey,matchesTitle,publicId,urlFor,detail,selection,fromPage,request,expectedPage,normalizeResult,readDocument,pollDirectory,episodeReady,historyContext,posterDomains,safePosterUrl,posterCandidates,elementPosters};
});
