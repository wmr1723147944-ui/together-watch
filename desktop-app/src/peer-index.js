/* Runs only on a disposable, origin-restricted search page. Never click a download or challenge. */
(function peerIndex(query,stage) {
    const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s:·._-]/g,'');
    if(!['sidhub.cc','www.sidhub.cc','seedog.cc','www.seedog.cc','www.2bt0.com','2bt0.com'].includes(location.hostname)
        || location.protocol!=='https:' || document.querySelector('input[type=password]:not([hidden]),iframe[src*="challenge"],[class*=captcha]'))return null;
    const rows=[];
    for(const a of Array.from(document.querySelectorAll('a[href^="magnet:"]')).slice(0,32)){
        const url=a.getAttribute('href');
        if(url.length>4096 || !/^magnet:\?xt=urn:btih:[0-9a-f]{40}(?:&|$)/i.test(url))continue;
        const title=new URLSearchParams(url.slice(8)).get('dn') || a.title || a.closest('li,tr,.item')?.innerText || a.innerText;
        if(title && title.length<=512 && clean(title).includes(clean(query)))rows.push({title,magnet:url.slice(0,60)});
        if(rows.length===4)break;
    }
    if(rows.length)return {rows};
    if(stage===0){
        const field=document.querySelector('input[type=search],input[name=wd],input[name=q],input[name=keyword],input[placeholder*="搜"],input[placeholder*="影片"]');
        if(!field || field.disabled || !field.getClientRects().length)return null;
        const form=field.form;
        const button=field.parentElement?.parentElement?.querySelector('button[type=submit],button.search,.search-btn,.el-input-group__append button');
        if(!form && !button)return null;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,query);
        field.dispatchEvent(new Event('input',{bubbles:true}));
        field.dispatchEvent(new Event('change',{bubbles:true}));
        if(form && form.method==='get')form.requestSubmit();
        else if(button)button.click();
        else return null;
        return {stage:1};
    }
    if(stage===1){
        const link=Array.from(document.querySelectorAll('a[href]')).slice(0,200)
            .find(a=>a.origin===location.origin && a.href!==location.href && clean(a.title||a.innerText).includes(clean(query)));
        if(link){location.assign(link.href);return {stage:2};}
    }
    return null;
})
