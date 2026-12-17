'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const match=require('../static/js/danmaku-match.js');
const script=fs.readFileSync(require.resolve('../static/js/room-danmaku.js'),'utf8');
const p={source:'xingchen',item:'22',episode:'13-7'};
const title='测试剧 第二季',meta={title,label:'线路 13 · 第07集'};
const row={title:'测试剧 S02',episode:'第七话 新的开始',id:'99'};
test('episode labels are independent from line, slug and season',()=>{
    const target=match.identify(p,meta);
    assert.deepEqual(target,{query:title,number:7});
    assert.equal(match.identify(p).number,7);
    assert.equal(match.identify({source:'kanju',episode:'ep-13456'}).number,null);
    assert.equal(match.identify({source:'huarw',episode:'788-5-3'}).number,null);
    assert.equal(match.identify({source:'cupfox',episode:'ep27'}).number,27);
    assert.equal(match.identify(p,{label:'原站选集 · 210',title:'斗破苍穹 年番'}).number,210);
    assert.equal(match.episodeNumber('第二十一话'),21);
    assert.equal(match.episodeNumber('EP０７'),7);
    assert.equal(match.episodeNumber('第7集-第8集'),null);
    for(const label of ['第7.5集','EP12.5','第7集 特别篇','预告','2024年','更新到第7集','第1-7话'])
        assert.equal(match.episodeNumber(label),null,label);
    assert.equal(match.pick(target,[{...row,title:'测试剧 第1季'},row]),row);
    assert.equal(match.pick(target,[row,{...row,id:'100'}]),null);
    assert.equal(match.pick(target,[{...row,number:2}]),null);
    assert.equal(match.pick(target,[{...row,episode:'新的开始',number:7}]).id,'99');
    assert.equal(match.pick(target,[{...row,episode:'特别篇',number:7}]),null);
    assert.equal(match.pick(target,[{...row,title:'测试剧'}]),null);
    assert.equal(match.pick(target,[{...row,title:'测试剧 第二季 剧场版'}]),null);
});
function harness(){
    const storage=new Map(),calls=[],shown=[],elements={};
    const el=id=>elements[id]??={value:'',options:[],replaceChildren(){this.options=[];},append(o){this.options.push(o);}};
    const context={AbortController,setTimeout,clearTimeout,
        document:{getElementById:el,createElement:()=>({})},TogetherWatchDanmakuMatch:match,
        localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
        fetch:(url,opts)=>new Promise(resolve=>calls.push({url,opts,reply:data=>resolve({ok:true,json:async()=>data})}))};
    vm.runInNewContext(script,context);
    const library=context.createRoomDanmaku(rows=>shown.push(rows));
    const reply=async(i,data)=>{calls[i].reply(data);await new Promise(resolve=>setImmediate(resolve));};
    return {library,reply,calls,shown,storage,el};
}
const status={available:true,custom:true,scope:'fixture',provider:'自定义弹幕服务'};
const aggregate={...status,aggregate:true,provider:'聚合弹幕'};
test('fourth season distinguishes arc, season and absolute Re:Zero episode numbers',()=>{
    const target={query:'从零开始的异世界生活第四季',number:14,year:'2026'};
    const hit={id:'24',title:'Re：從零開始的異世界生活 第四季 奪還篇',episode:'第80話',year:'2026'};
    const candidates=entries=>match.candidates(target,entries,true);
    assert.deepEqual(candidates([hit]),[hit]);
    assert.equal(candidates([{...hit,episode:'第3集'}]).length,1);
    assert.equal(candidates([{...hit,episode:'第14话',title:'Re:从零开始的异世界生活 第4季'}]).length,1);
    assert.equal(candidates([{...hit,episode:'第80话',number:5}]).length,0);
    for(const title of ['从零开始的异世界生活第三季','Re:从零开始的异世界生活 第四季 丧失篇','从零开始的异世界生活 新编集版']){
        assert.equal(candidates([{...hit,title}]).length,0);
    }
    for(const episode of ['第81话','第80话 预告','第3话 特别篇','第3集-第4集'])assert.equal(candidates([{...hit,episode}]).length,0);
});
test('split season queries its complete index and a new selection cancels pending comments',async()=>{
    const {library,reply,calls}=harness();
    await reply(0,aggregate);
    library.select('one',p,{title:'从零开始的异世界生活 第四季',label:'第14集'});
    assert.equal(decodeURIComponent(calls[1].url),'/api/danmaku/search?q=Re:从零开始的异世界生活 第四季');
    await reply(1,{results:[{id:'64',title:'Re:从零开始的异世界生活 第四季 夺还篇',episode:'第80话'}]});
    assert.equal(calls[2].url,'/api/danmaku/comments/64');
    library.select('two',p,meta);assert.ok(calls[2].opts.signal.aborted);
    library.destroy();
});
test('a failed numbered query can broaden the title but not the selected season',async()=>{
    const {library,reply,calls}=harness();
    await reply(0,aggregate);
    library.select('one',p,meta);
    await reply(1,{results:[]});
    assert.equal(decodeURIComponent(calls[2].url),'/api/danmaku/search?q=测试剧');
    await reply(2,{results:[{...row,title:'测试剧 第1季'}, {...row,id:'100'}]});
    assert.equal(calls[3].url,'/api/danmaku/comments/100');
    library.destroy();
});
test('danmu_api keeps year and season, never trusts the index of a filtered episode',()=>{
    const a={...row,platform:'tencent',category:'动漫',year:'2022'};
    const b={...a,id:'100',platform:'bilibili',category:'番剧'};
    const target=match.identify(p,{...meta,title:'测试剧 第二季（2022）'});
    assert.deepEqual(match.candidates(target,[{...a,year:'2012',id:'44'},b,a],true),[b,a]);
    assert.deepEqual(match.candidates(match.identify(p,meta),[a,{...b,year:'2012'}],true),[]);
    assert.deepEqual(match.candidates(target,[a,{...a,id:'110'}],true),[]);
    assert.deepEqual(match.candidates(target,[{...a,title:'测试剧 第1季'},{...b,episode:'预告片'}],true),[]);
    const annual={query:'测试年番',number:210};
    const hit={...a,title:'测试年番 第1季',episode:'第210集'};
    assert.deepEqual(match.candidates(annual,[hit,{...hit,id:'25',title:'测试年番 第2季'}],true),[hit]);
    const live=match.identify({source:'kanju',episode:'ep-public-id'},
        {title:'斗破苍穹 年番',label:'原站选集 · 第210集',year:'2022'});
    const qq={...a,title:'斗破苍穹年番',episode:'斗破苍穹年番 第210话',category:'3D动漫'};
    assert.deepEqual(match.candidates(live,[qq],true),[qq]);
    for(const episode of ['另一部剧 第210话','斗破苍穹年番 第209话','斗破苍穹年番 第210话 预告'])
        assert.deepEqual(match.candidates(live,[{...qq,episode}],true),[]);
});
test('danmu_api advances past empty providers and never reuses transient IDs',async()=>{
    const {library,reply,calls,shown,storage}=harness();
    storage.set('tw_danmaku_matches_fixture',JSON.stringify({one:{id:'999',label:'旧缓存'}}));
    await reply(0,aggregate);
    library.select('one',p,meta);
    const a={...row,platform:'tencent',category:'动漫',year:'2022'};
    await reply(1,{results:[a,{...a,id:'100',platform:'bilibili'}]});
    assert.equal(calls[2].url,'/api/danmaku/comments/99');
    await reply(2,{comments:[]});
    assert.equal(calls[3].url,'/api/danmaku/comments/100');
    await reply(3,{comments:[{text:'第二个来源'}]});
    assert.equal(shown[0][0].text,'第二个来源');
    library.destroy();
});
test('a combined search keeps the three editions separate and falls through to the last working source',async()=>{
    const {library,reply,calls,shown,el}=harness();
    const rows=['tencent','animeko','bahamut'].map((platform,i)=>({...row,platform,id:String(201+i),
        category:['动漫','TV动画','動畫'][i],year:'2026'}));
    await reply(0,aggregate);
    library.select('one',p,meta);
    await reply(1,{results:rows});
    await reply(2,{comments:[]});
    await reply(3,{comments:[]});
    await reply(4,{comments:[{text:'最后一个来源'}]});
    assert.deepEqual(calls.slice(2).map(c=>c.url),['201','202','203'].map(id=>'/api/danmaku/comments/'+id));
    assert.equal(shown.length,1);
    assert.match(el('publicDanmakuStatus').textContent,/巴哈姆特动画疯/);
    el('danmakuSearch').onclick();
    await reply(5,{results:rows});
    assert.deepEqual(el('danmakuEpisode').options.map(o=>o.textContent.split(' · ')[0]),['腾讯视频','Animeko','巴哈姆特动画疯']);
    library.destroy();
});
test('late metadata triggers one lookup, a late reply cannot cross an episode boundary',async()=>{
    const {library,reply,calls,shown}=harness();
    library.select('one',p);
    await reply(0,status);
    assert.equal(calls.length,1);
    library.update(null,meta);library.update(null,meta);
    assert.equal(calls.length,2);
    assert.ok(calls[1].url.endsWith('&episode=7'));
    await reply(1,{results:[row]});
    assert.equal(calls[2].url,'/api/danmaku/comments/99');
    library.select('two',{...p,episode:'13-8'},{title,label:'第8集'});
    assert.equal(calls[2].opts.signal.aborted,true);
    await reply(2,{comments:[{text:'上一集'}]});
    assert.equal(shown.length,0);
    await reply(3,{results:[{...row,id:'100',episode:'第8话'}]});
    await reply(4,{comments:[{text:'本集'}]});
    assert.equal(shown.length,1);assert.equal(shown[0][0].text,'本集');
    library.destroy();
});
test('ambiguity requires manual selection, selections stay inside their library',async()=>{
    const {library,reply,calls,storage,el}=harness();
    storage.set('tw_danmaku_matches_v1',JSON.stringify({one:{id:'111',label:'other'}}));
    await reply(0,status);
    library.select('one',p,meta);
    await reply(1,{results:[row,{...row,id:'100'}]});
    const picker=el('danmakuEpisode');
    assert.equal(calls.length,2);assert.equal(picker.options.length,2);
    picker.value='100';picker.selectedOptions=picker.options.slice(1);
    el('danmakuUse').onclick();
    await reply(2,{comments:[{text:'选定版本'}]});
    library.select('one',p,meta);
    assert.equal(calls[3].url,'/api/danmaku/comments/100');
    library.destroy();
});
test('unconfigured service, disabled auto switch and stale fallback requests stay quiet',async()=>{
    const {library,reply,calls}=harness();
    library.select('one',p,meta);await reply(0,{available:false});
    assert.equal(calls.length,1);
    const d=harness();d.storage.set('tw_danmaku_auto_v1','off');
    await d.reply(0,status);d.library.select('one',p,meta);
    assert.equal(d.calls.length,1);
    const auto=d.el('danmakuAuto');
    auto.checked=true;auto.onchange();
    assert.equal(d.calls.length,2);
    auto.checked=false;auto.onchange();
    await d.reply(1,{results:[row]});
    assert.equal(d.calls.length,2);
    d.library.destroy();
});
