'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const quick=require('../static/js/catalog-quick-play');
const {episodeRow}=require('../static/js/catalog-browser');
const title='星光 第二季',year='2025',source='xingchen',item='123';
const page_url='https://www.xingchenys.com/movie/123/';
const row={title,page_url,year},choice={source,row},group={title,year,choices:[choice]};
const episode=(id,title)=>({id,title,launch_path:'/discover/play/xingchen/123/'+id});
const episodes=[episode('2-14','第14集'),episode('1-1','第01集'),episode('2-1','第1集')];
const detail={source_id:source,item_id:item,status:'ok',title,page_url,episodes};
const pick=(data,history)=>quick.select(group,choice,data,history,{score:(_,id)=>id.startsWith('2-')?1080:720},episodeRow);
const response=data=>({ok:true,json:async()=>data});
const flush=()=>new Promise(r=>setImmediate(r));

test('one tap selects first episode by label and strongest available line, not DOM order or a preview',()=>{
    assert.equal(pick(detail).path,episodes[2].launch_path);
    assert.equal(pick({...detail,episodes:[episode('2-1','预告'),episode('1-1','正片')]}).program.episode,'1-1');
    assert.equal(pick({...detail,episodes:[episode('2-1','花絮'),episode('1-1','第12集')]}),null);
    assert.equal(pick({...detail,episodes:[episode('1-1','第1集'),episode('1-2','第1集')]}),null);
});
test('one tap rejects mismatched season, year, item, unverified pages and forged launch paths',()=>{
    for(const change of [{title:'星光 第三季'},{year:2024},{item_id:'2'},{page_url:page_url+'x'},
        {episodes:[{...episodes[1],launch_path:'https://www.example.org/x'}]},{status:'verification_required'}])
        assert.equal(pick({...detail,...change}),null);
});
test('verification falls through to another enabled exact match, never an inactive provider',async()=>{
    const calls=[],alt='https://www.cupfox.in/vod-detail/4.html';
    const fetcher=async(url,opts)=>{
        const req=JSON.parse(opts.body);calls.push(req.source);
        if(req.source===source)return response({...detail,status:'verification_required'});
        return response({source_id:'cupfox',status:'ok',...(req.q?{results:[{title,year,page_url:alt}]}:
            {page_url:alt,title,item_id:'4',episodes:[{id:'ep1',title:'第1集',launch_path:'/discover/play/cupfox/4/ep1'}]})});
    };
    const result=await quick.resolve(group,[source,'cupfox'],null,fetcher,new AbortController().signal,episodeRow);
    assert.equal(result.path,'/discover/play/cupfox/4/ep1');
    assert.deepEqual(calls,[source,'cupfox','cupfox']);
});
function fixture(transport='gesture'){
    const links=[],actions=[],calls=[],handlers={},saved={source,item,episode:'2-14',label:'第14集',year};
    const store={list:()=>[saved],remember:p=>actions.push(p.episode),prepare:()=>actions.push('resume')};
    const win={location:{assign:path=>links.push(path)},twSourceMetadata:{quickPlay:transport},
        TogetherWatchHistory:{store},addEventListener(){}};
    const dialog={open:false,showModal(){this.open=true;},close(){this.open=false;},addEventListener(){}};
    const doc={defaultView:win,documentElement:{dataset:{}},addEventListener(){},
        getElementById:id=>id==='catalogQuickPlay'?dialog:{addEventListener:(_,fn)=>handlers[id]=fn}};
    const api=quick.mount(doc,{sources:[{checked:true,dataset:{liveSource:source}}],episodeRow,
        fetcher:(_,opts)=>new Promise(resolve=>calls.push({signal:opts.signal,resolve})),openGroup:()=>actions.push('manual')});
    return {api,actions,links,calls,handlers,dialog,click:()=>api.play(group,null,false,{isTrusted:true})};
}
test('Android ticket requires an explicit tap and returns a validated result only once; resume stays on the exact item',async()=>{
    const f=fixture();
    f.click();await flush();
    const token=f.links[0].split('/').pop();
    assert.match(token,/^[0-9]{1,16}-[0-9]{1,9}$/);
    assert.equal(f.api.take(token),'pending');
    f.calls[0].resolve(response(detail));await flush();
    assert.equal(f.api.take('other'),'');
    assert.deepEqual(f.actions,[]);
    assert.equal(f.api.take(token),episodes[0].launch_path);
    assert.equal(f.api.take(token),'');
    assert.deepEqual(f.actions,['2-14','resume']);
});
test('back, manual selection and a later tap cancel stale results',async()=>{
    const f=fixture('direct');
    f.click();await flush();f.api.cancel();
    f.click();await flush();f.handlers.catalogQuickManual();
    f.click();await flush();f.click();await flush();
    for(const c of f.calls.slice(0,3)){assert.ok(c.signal.aborted);c.resolve(response(detail));}
    await flush();assert.deepEqual(f.links,[]);assert.deepEqual(f.actions,['manual']);
    f.calls[3].resolve(response(detail));await flush();
    assert.deepEqual(f.links,[episodes[0].launch_path]);assert.equal(f.dialog.open,false);
});
test('no synthetic auto launches, no automatic guessing when an episode cannot be matched',async()=>{
    const f=fixture('direct');
    f.api.play(group,null,false,{isTrusted:false});assert.deepEqual(f.calls,[]);
    f.click();await flush();
    f.calls[0].resolve(response({...detail,episodes:episodes.slice(1)}));await flush();
    assert.deepEqual(f.links,[]);assert.deepEqual(f.actions,['manual','manual']);
});
