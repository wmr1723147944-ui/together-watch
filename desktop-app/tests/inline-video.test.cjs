'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../src/inline-video.js'),'utf8');
function setup(){
    const attrs=new Map(),events=new Map(),root=new Map();
    const v={isConnected:true,currentSrc:'blob:https://www.kanju.ai/fixture',duration:2400,readyState:4,controls:false,
        getBoundingClientRect:()=>({width:800,height:450}),getAttribute:k=>attrs.get(k),setAttribute:(k,s)=>attrs.set(k,s),removeAttribute:k=>attrs.delete(k),
        addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)};
    let ready=true,modal=false,videos=[v],audio=[],listener,frames=[];
    const context=vm.createContext({window:{TogetherWatchCatalogAdapters:{episodeReady:(_d,ep)=>ready&&ep==='ep-1'}},document:{
        addEventListener:(name,fn)=>{listener=fn;},removeEventListener:()=>{listener=null;},
        querySelector:()=>modal,querySelectorAll:q=>q==='video,audio'?[...videos,...audio]:q==='iframe,frame'?frames:videos,
        documentElement:{getAttribute:k=>root.get(k),setAttribute:(k,v)=>root.set(k,v),removeAttribute:k=>root.delete(k)}}});
    v.ownerDocument={defaultView:new EventTarget(),addEventListener(){},removeEventListener(){}};
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui/picture-clicks.js'),'utf8'),context);
    const run=(mode,token='test',ep='ep-1')=>vm.runInContext(code+'('+JSON.stringify(mode)+','+JSON.stringify(token)+','+JSON.stringify(ep)+')',context);
    return {v,run,events,root,selected:b=>{ready=b;},modal:b=>{modal=b;},multiple:()=>{videos=[v,{...v}];},
        frames,audio:a=>{audio=[a];},play:target=>listener?.({target})};
}
test('layout ignores utility frames but stops on a visible or ambiguous player',()=>{
    const t=setup(),frame=size=>({tagName:'IFRAME',src:'https://player.example.com/video',getBoundingClientRect:()=>({width:size,height:size})});
    t.frames.push(frame(0),frame(1));
    assert.equal(t.run('frame'),'');assert.equal(t.run('start'),true);
    t.frames.push(frame(400));
    assert.equal(t.run('check'),false);assert.equal(t.run('frame'),t.frames[2].src);
    t.frames.push(frame(300));assert.equal(t.run('frame'),false);
});
test('only the selected video can play audio until compatibility mode is released',()=>{
    const t=setup(),other={tagName:'AUDIO',paused:false,pause(){this.paused=true;}};
    t.audio(other);assert.equal(t.run('start'),false);
    other.paused=true;assert.equal(t.run('start'),true);
    other.paused=false;t.play(other);assert.equal(other.paused,true);
    t.run('restore');other.paused=false;t.play(other);assert.equal(other.paused,false);
});
test('video-only compatibility keeps the original decoder and restores controls on exit',()=>{
    const t=setup();assert.equal(t.run('start'),true);assert.equal(t.v.controls,true);assert.equal(t.run('check'),true);
    assert.equal(t.run('check','stale'),false);t.run('restore','stale');assert.equal(t.run('check'),true);
    t.run('restore');assert.equal(t.v.controls,false);assert.equal(t.events.size,0);assert.equal(!!t.run('check'),false);
    assert.equal(t.root.size,0);
});
test('wrong episode, modal, multiple videos, short preview and DRM cannot be adopted',()=>{
    for(const change of [t=>t.selected(false),t=>t.modal(true),t=>t.multiple(),t=>t.v.duration=30,t=>t.v.mediaKeys={},t=>t.v.readyState=1]){
        const t=setup();change(t);assert.equal(t.run('start'),false);
    }
});
test('changed episode, changed URL, replacement and encryption invalidate video-only state',()=>{
    for(const change of [t=>t.selected(false),t=>t.v.currentSrc+='changed',t=>t.v.isConnected=false,t=>t.events.get('encrypted')(),t=>t.events.get('loadstart')()]){
        const t=setup();t.run('start');change(t);assert.equal(t.run('check'),false);
    }
});
