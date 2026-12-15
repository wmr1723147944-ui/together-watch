'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'../src/room-surface.js'),'utf8');
const program={source:'kanju',item:'series',episode:'e2'};
function fixture(){
    let calls=0;
    const video={currentSrc:'https://cdn.example.com/episode.mp4',paused:true,currentTime:0,
        getBoundingClientRect:()=>({width:640,height:360}),closest:()=>false,querySelectorAll:()=>[],
        play(){calls++;return Promise.reject(new Error('requires input'));}};
    const rows={video:[video],'video,audio':[video],iframe:[]};
    const document={querySelectorAll:q=>rows[q]||rows.dialog||[]};
    const location=new URL('https://www.kanju.ai/player/demo');
    const window={TogetherWatchCatalogAdapters:{historyContext:()=>({program})}};
    vm.runInNewContext(script+'(()=>{})',{window,top:window,document,location,URL});
    return {window,video,rows,start:(p=program)=>window.__twSurface.prepare(p),calls:()=>calls};
}
test('muted preparation requests playback once; denial stays a manual fallback',()=>{
    const f=fixture();
    assert.equal(f.start({...program,episode:'other'}),false);
    assert.equal(f.start(),true);
    assert.equal(f.start(),false);
    assert.equal(f.calls(),1);
});
test('automatic web handoff requires the selected episode with no blocking dialog',()=>{
    const f=fixture();
    assert.equal(f.window.__twSurface.mayAssist(program),true);
    assert.equal(f.window.__twSurface.mayAssist({...program,episode:'other'}),false);
    f.rows.dialog=[{getClientRects:()=>[1]}];
    assert.equal(f.window.__twSurface.mayAssist(program),false);
});
test('never start an ad, encrypted, ambiguous, previously paused or parked player',()=>{
    for(const options of [{currentTime:2},{played:{length:1}},{paused:false},{mediaKeys:{}},{loop:true},
        {closest:()=>true},{error:{}},{duration:20},{checkVisibility:()=>false},{currentSrc:'https://www.qq.com/v.mp4'}]){
        const f=fixture();Object.assign(f.video,options);
        assert.equal(f.start(),false);assert.equal(f.calls(),0);
    }
    for(const change of [f=>f.window.__twMediaHold={},f=>f.rows.video.push(f.video),
        f=>f.rows.dialog=[{getClientRects:()=>[1]}]]){
        const f=fixture();change(f);
        assert.equal(f.start(),false);assert.equal(f.calls(),0);
    }
});
