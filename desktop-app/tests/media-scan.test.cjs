'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../src/media-scan.js'),'utf8');
function scan(options={}){
    const video={currentSrc:'blob:https://www.kanju.ai/video',src:'',duration:3000,currentTime:31,readyState:4,paused:true,
        getBoundingClientRect:()=>({width:800,height:450}),addEventListener(){},querySelectorAll:()=>[],...options.video};
    const hls={media:options.other?{}:video,url:'https://cdn.example.com/movie.m3u8'};
    const context={window:{...(options.hls?{hls}:{}),...options.window},document:{querySelectorAll:q=>q==='video'?[video]:[]},performance:{getEntriesByType:()=>[]}};
    const result=vm.runInNewContext(code,context);
    options.onVideo?.(video);
    return result;
}
test('only an HLS instance attached to this video can identify its manifest',()=>{
    const data=scan({hls:true});assert.equal(data.candidates[0].hls,true);assert.equal(data.candidates[0].url,'https://cdn.example.com/movie.m3u8');
    const other=scan({hls:true,other:true});assert.equal(other.candidates[0].hls,false);assert.equal(other.candidates[0].blobReady,true);
});
test('decoded opaque current media, undecoded placeholders and DRM remain distinct',()=>{
    const data=scan({video:{currentSrc:'https://cdn.example.com/movie.image'}});assert.equal(data.candidates[0].current,true);assert.equal(data.candidates[0].main,true);
    assert.equal(scan({video:{readyState:0}}).candidates[0].blobReady,false);
    assert.equal(scan({video:{mediaKeys:{}}}).protected,true);
});
test('lazy players request metadata only; an unselected source is never treated as the main feature',()=>{
    let calls=0;
    const lazy={currentSrc:'',src:'',readyState:0,duration:NaN,preload:'none',
        querySelectorAll:()=>[{src:'https://cdn.example.com/movie.mp4'}],
        play:()=>assert.fail('must not autoplay'),load:()=>assert.fail('must not reset playback')};
    const run=(extra={})=>scan({video:{...lazy,...extra},onVideo:v=>{if(v.preload==='metadata')calls++;}});
    assert.equal(run().candidates.some(c=>c.main),false);
    assert.equal(calls,1);
    for(const extra of [{mediaKeys:{}},{srcObject:{}},{error:{}},{getBoundingClientRect:()=>({width:0,height:0})},{querySelectorAll:()=>[]}])run(extra);
    assert.equal(calls,1);
    assert.equal(scan({video:{duration:15}}).candidates[0].main,false);
});
test('an unavailable optional binding does not swallow other evidence or the whole frame',()=>{
    const window={__twMediaBindings:{read(){throw Error('binding unavailable');}}};
    assert.equal(scan({window}).candidates[0].blobReady,true);
    assert.equal(scan({hls:true,window}).candidates[0].url,'https://cdn.example.com/movie.m3u8');
});
test('Xingchen feature evidence excludes small, hidden, ended and failed players',()=>{
    assert.equal(scan().candidates[0].featureSize,true);
    for(const [innerWidth,innerHeight] of [[0,0],[1,360],[640,1]]){
        const c=scan({window:{top:{},innerWidth,innerHeight},video:{paused:false}}).candidates[0];
        assert.equal(c.main,false);assert.equal(c.active,false);
    }
    for(const video of [{getBoundingClientRect:()=>({width:160,height:90})},
        {checkVisibility:()=>false},{ended:true},{error:{code:3}}]){
        const c=scan({video}).candidates[0];
        assert.equal(c.featureSize,false);assert.equal(c.main,false);assert.equal(c.blobReady,false);
    }
});
test('a short episode needs a playing decoded feature, not a loop, preview, ad or prefetch',()=>{
    const short={duration:119,currentTime:3,paused:false,videoWidth:960};
    assert.equal(scan({video:short}).candidates[0].main,true);
    for(const change of [{duration:30},{currentTime:0},{paused:true},{loop:true},{videoWidth:0},{closest:()=>({})}]){
        assert.equal(scan({video:{...short,...change}}).candidates[0].main,false);
    }
});
