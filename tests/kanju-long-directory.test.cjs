'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const a=require('../static/js/catalog-adapters.js'),h=require('../static/js/watch-history.js');
const req=a.request('detail',{source:'kanju',page_url:'https://www.kanju.ai/player/show'});
test('read all public ranges, including delayed DOM replacement, without clicking any episode',()=>{
    let start=0,opened=false,pending=null;const clicks=[],total=217,size=45;
    const el=(text,attrs={},click=()=>{throw Error('Unexpected episode click');})=>({textContent:text,hasAttribute:k=>k in attrs,getAttribute:k=>attrs[k]??null,getClientRects:()=>[{}],click});
    const tabs=()=>Array.from({length:5},(_,i)=>el((i*size+1)+'-'+Math.min(total,(i+1)*size),{'aria-selected':String(i===(pending??start))},()=>{clicks.push(i);pending=i;}));
    const doc={location:{href:req.url},body:{textContent:'当前：第1集/共217集'},title:'斗破苍穹年番',querySelector:()=>null,
        querySelectorAll:s=>s==='button[data-directory-episode]'?Array.from({length:Math.min(size,total-start*size)},(_,i)=>{
            const n=start*size+i+1;return el('第'+n+'集',{'data-directory-episode':'public:'+n});
        }):s.startsWith('button.movie-episode-range-tab')?(opened?tabs():[]):s.startsWith('button.movie-episode-expand')&&!opened?[el('展开选集',{},()=>{opened=true;})]:[]};
    assert.equal(a.readDocument(doc,req).episodes.length,45);assert.equal(opened,false);
    let result=a.pollDirectory(doc,req,'job');
    for(let n=0;n<18 && result.directory_pending;n++){
        result=a.pollDirectory(doc,req,'job');
        if(pending!==null && n%2){start=pending;pending=null;}
    }
    assert.deepEqual(clicks,[1,2,3,4]);assert.equal(result.episodes.length,217);
    assert.equal(a.normalizeResult(req,result).selection_scope,'complete');
    assert.equal(result.episodes[199].launch_path,'/discover/play/kanju/show/ep-public:200');
});
test('partial directory is never called complete when a range does not respond',()=>{
    const doc={location:{href:req.url},body:{textContent:'当前：第42集/共217集'},title:'长剧',querySelector:()=>null,
        querySelectorAll:s=>s==='button[data-directory-episode]'?[{getAttribute:k=>k==='title'?'第42集':'opaque'}]:[]};
    for(let i=0;i<8;i++){const r=a.pollDirectory(doc,req,'job');assert.equal(r.episodes.length,1);assert.equal(r.selection_scope,'partial');}
});
test('guest history with colons survives reopening, resumes, and deletes only this title',()=>{
    const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
    const first={source:'kanju',item:'series',episode:'ep-legacy'},p={source:'kanju',item:'series:special',episode:'ep-season:200'};
    let store=h.createStore(storage);for(const row of [p,first]){store.remember(row,{title:row.item});assert.ok(store.record(row,{ready:true,time:150}));}
    store=h.createStore(storage);assert.equal(store.list().length,2);store.prepare(p);assert.equal(store.takeResume(p,true,true),150);
    store.removeTitle(first);assert.equal(store.metadata(p).title,'series:special');
    assert.deepEqual(store.removeTitle(p),['kanju:series%3Aspecial:ep-season%3A200']);
    assert.equal(h.identity(first),'kanju:series:ep-legacy');
    assert.equal(h.identity({...p,episode:'ep-a%3Ab'}),'');
});
