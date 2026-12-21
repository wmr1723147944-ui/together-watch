'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const adapters=require('../../static/js/catalog-adapters.js');
const discovery=require('../../static/js/source-discovery.js');
const quality=require('../../static/js/source-quality.js');
const script=name=>fs.readFileSync(path.join(__dirname,'../src',name+'.js'),'utf8');
const program={source:'kanju',item:'demo',episode:'ep-five'};
function player(){
    let now=0;
    const video={closest:()=>null,getClientRects:()=>[1],readyState:1,currentTime:0,paused:true};
    const clicks=[],rows={video:[video],button:[]};
    const document={body:{},querySelectorAll:q=>rows[q]||[]};
    const window={TogetherWatchCatalogAdapters:{historyContext:()=>({program})}};
    const run=vm.runInNewContext(script('line-rescue'),{window,document,location:new URL('https://www.kanju.ai/player/demo'),performance:{now:()=>now}});
    function add(label,disabled=false){
        rows.button.push({innerText:label,disabled,getClientRects:()=>[1],click:()=>clicks.push(label),
            closest:q=>q.startsWith('.movie-player-')?{}:null,hasAttribute:()=>true});
    }
    return {video,add,clicks,rows,inspect:(ms,check=false,p=program)=>{now=ms;return run(p,check);}};
}
test('Kanju gives the site time, only tries enabled lines once, then offers a different site',()=>{
    const f=player();
    f.add('换源');
    assert.equal(f.inspect(0),'waiting');
    assert.equal(f.inspect(13000),'waiting');
    assert.equal(f.inspect(15000),'opening');
    f.add('高清');f.add('1080P-官方D 不可用');f.add('蓝光',true);f.add('极速资源 1920x1080');
    assert.equal(f.inspect(17000),'line');
    assert.equal(f.inspect(17500),'waiting');
    assert.equal(f.inspect(28000),'line');
    assert.equal(f.inspect(40000),'search');
    assert.deepEqual(f.clicks,['换源','极速资源 1920x1080','高清']);
    Object.assign(f.video,{readyState:4,currentTime:3});
    assert.equal(f.inspect(41000,true),'playing','late recovery cancels replacement, even if paused');
});
test('no line switch during verification, protected playback, manual pause, wrong episode or busy state',()=>{
    const f=player();f.add('换一条');f.inspect(0);
    assert.equal(f.inspect(30000,false,{...program,episode:'ep-six'}),'blocked');
    f.video.mediaKeys={};assert.equal(f.inspect(30000),'blocked');
    f.video.mediaKeys=null;f.rows['[data-player-busy="true"]']=[f.video];
    assert.equal(f.inspect(18000),'busy');
    assert.equal(f.inspect(31000),'search','stale busy indicators allow a catalogue fallback without clicking');
    f.rows['[data-player-busy="true"]']=[];
    f.video.played={length:1};assert.equal(f.inspect(35000),'playing');
    f.video.played=null;f.rows['dialog[open],[aria-modal=true],[role=dialog]']=[f.video];
    assert.equal(f.inspect(36000),'blocked');
    assert.equal(f.clicks.length,0);
});

function catalogue(){
    const title='示例 第四季', calls=[];
    const detail=(source_id,item_id,episodes)=>({source_id,item_id,status:'ok',title,year:2024,
        page_url:source_id==='kanju'?'https://www.kanju.ai/player/demo':'https://www.xingchenys.com/movie/'+item_id+'/',
        episodes:episodes.map(([id,title])=>({id,title,launch_path:adapters.selection(source_id,item_id,id).path}))});
    const data={kanju:detail('kanju','demo',[['ep-five','第5集']]),
        xingchen:detail('xingchen','99',[['1-4','第4集'],['1-5','第05集'],['2-5','第五集'],['3-5','第5集']])};
    const hits=[{title,year:2024,page_url:data.xingchen.page_url}];
    const document={querySelectorAll:()=>['kanju','xingchen','pkavi'].map(liveSource=>({dataset:{liveSource},checked:liveSource!=='pkavi'}))};
    const window={fetch(){},TogetherWatchCatalogAdapters:adapters,
        TogetherWatchSourceQuality:{...quality,local:()=>({score:(_,id)=>id==='3-5'?200:0})},
        TogetherWatchDiscovery:{...discovery,async metadataRequest(kind,{source},_,signal,interactive){
            calls.push([kind,source,interactive]);
            return {ok:true,json:()=>kind==='detail'?data[source]:{source_id:source,status:'ok',results:hits}};
        }}};
    const run=vm.runInNewContext(script('source-fallback'),{window,document,AbortController,setTimeout,clearTimeout});
    return {data,hits,calls,run,window};
}
test('tries another line on the same site before searching and skips attempted lines',async()=>{
    const f=catalogue(), current={source:'xingchen',item:'99',episode:'1-5'};
    assert.equal(await f.run(current,[]),'/discover/play/xingchen/99/3-5');
    assert.deepEqual(f.calls,[['detail','xingchen',false]]);
    assert.equal(await f.run(current,['/discover/play/xingchen/99/3-5','/discover/play/kanju/demo/ep-five']),'');
});
test('fallback is non-interactive, same season and episode, and only searches enabled sites',async()=>{
    const f=catalogue();
    assert.equal(await f.run(program,[]),'/discover/play/xingchen/99/3-5');
    assert.deepEqual(f.calls,[['detail','kanju',false],['search','xingchen',false],['detail','xingchen',false]]);
    f.hits[0].year=2019;assert.equal(await f.run(program,[]),'');
    f.hits[0].year=2024;f.data.xingchen.title='示例 第三季';assert.equal(await f.run(program,[]),'');
    f.data.xingchen.title=f.hits[0].title;f.hits.push(f.hits[0]);assert.equal(await f.run(program,[]),'');
});
test('when the original directory is down, require exact saved identity, never guess a movie or episode',async()=>{
    const f=catalogue();delete f.data.kanju;
    assert.equal(await f.run(program,[]),'');
    const meta={...program,title:f.hits[0].title,label:'第5集'};
    f.window.TogetherWatchHistory={store:{metadata:()=>meta}};
    assert.equal(await f.run(program,[]),'/discover/play/xingchen/99/3-5');
    meta.episode='ep-six';assert.equal(await f.run(program,[]),'');
});
test('restore resumes only a previously playing, unchanged feature on native startup failure',()=>{
    const video={tagName:'VIDEO',isConnected:true,readyState:4,currentSrc:'https://example.org/film.mp4',currentTime:30,
        duration:150,paused:false,muted:false,pause(){this.paused=true;},play(){this.paused=false;return Promise.resolve();}};
    const window={document:{querySelectorAll:s=>s==='iframe'?[]:[video],addEventListener(){},removeEventListener(){}}};
    const handoff=vm.runInNewContext(script('media-handoff'),{window});
    handoff('handoff');handoff('hold');
    assert.ok(video.paused && video.muted);
    handoff('resume');assert.ok(!video.paused && !video.muted);
    handoff('handoff');video.currentSrc+='?changed';handoff('resume');
    assert.ok(video.paused);
    handoff('handoff');handoff('resume');assert.ok(video.paused);
    video.paused=false;handoff('hold');handoff('restore');assert.ok(video.paused);
});
