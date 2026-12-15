'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = ['picture-clicks.js','player.js'].map(f=>fs.readFileSync(path.join(__dirname,'../ui',f),'utf8')).join('\n');
function setup(clock=Date) {
    const listeners = {}, timers = new Set(), streams = [],documentListeners={},windowListeners={},classes=new Set();
    const video = { currentTime:0,duration:120,readyState:0,videoWidth:0,frames:0,style:{},paused:true,
        getVideoPlaybackQuality() {return {totalVideoFrames:this.frames};},
        addEventListener(name, fn) { listeners[name] = fn; },
        pause() { this.paused = true; }, load() {}, removeAttribute() { this.src = ''; },
        getAttribute() { return this.src; }, canPlayType() { return ''; } };
    const notice = {textContent:'',hidden:false}, levels = {options:[],
        replaceChildren(option) { this.options = [option]; },add(option) { this.options.push(option); } };
    const elements = {video,notice,levels,fit:{setAttribute(){}},episodes:{disabled:true},'player-fullscreen':{setAttribute(){}},
        'source-level':{},'picture-menu':{matches:()=>false}};
    class Hls {
        static Events = {ERROR:'error',MANIFEST_PARSED:'manifest',FRAG_BUFFERED:'buffered'};
        static isSupported() { return true; }
        constructor(options) { this.options=options;this.config=options; this.events={}; this.levels=[]; streams.push(this); }
        on(name, fn) { this.events[name]=fn; }
        loadSource(url) { this.url=url; } attachMedia() {} stopLoad() { this.stopped=true; } destroy() { this.destroyed=true; }
    }
    let episodeCalls=0;
    const window = {Hls,twPlayer:{episodes:async()=>{episodeCalls++;}},addEventListener(k,f){windowListeners[k]=f;}}, document = {getElementById: id=>elements[id],addEventListener(k,f){documentListeners[k]=f;}, body:{classList:{
        add(...names){names.forEach(n=>classes.add(n));},remove(...names){names.forEach(n=>classes.delete(n));},toggle(n,enabled){if(enabled)classes.add(n);else classes.delete(n);}}}};
    video.ownerDocument=document;document.defaultView=window;
    vm.runInNewContext(source,{window,document,Hls,Date:clock,Option:function(text,value){this.text=text;this.value=value;},setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn)});
    return {api:window.__twBuiltin,video,notice,levels,streams,listeners,timers,elements,classes,documentListeners,windowListeners,episodeCalls:()=>episodeCalls};
}

test('mouse holds commit once, do not count toward a double click, and cancel on drag, blur or loss of capture',()=>{
    const handlers={},timers=new Set(),releases=[];
    const target={addEventListener(name,fn){handlers[name]=fn;}};
    const document={...target,defaultView:target},video={...target,ownerDocument:document};
    const window={};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../ui/picture-clicks.js'),'utf8'),
        {window,setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn)});
    let toggled=0,started=0;
    window.__twBindPictureClicks(video,()=>toggled++,{
        canStart:()=>true,begin:()=>{started++;return true;},end:commit=>releases.push(commit)
    });
    function send(type,extras={}) {
        handlers[type]({type,button:0,detail:1,pointerId:12,clientX:60,clientY:42,timeStamp:100,target:video,
            preventDefault(){},stopPropagation(){},...extras});
    }
    const fire=()=>{for(const fn of timers)fn();timers.clear();};
    send('pointerdown');send('pointermove',{clientX:99});fire();send('pointerup');
    assert.equal(started,0);
    send('pointerdown');fire();send('pointerup');send('click');
    send('pointerdown');send('pointerup');send('click',{detail:2});
    assert.equal(toggled,0);
    for(const reason of ['blur','lostpointercapture','pointercancel','loadstart']) {
        send('pointerdown');fire();send(reason);send('pointerup');
    }
    assert.deepEqual(releases,[true,false,false,false,false]);
});

test('only a nearby pair on the picture toggles once, even with native double-click delivery',()=>{
    const t=setup(), v=t.video;
    t.api.load({url:'https://example.com/a.mp4',kind:'mp4'});
    let toggles=0;
    v.play=()=>{v.paused=false;toggles++;return Promise.resolve();};
    v.pause=()=>{v.paused=true;toggles++;};
    const click=(timeStamp,clientX=100,extra={})=>{
        const e={type:'click',detail:1,target:v,button:0,clientX,clientY:120,timeStamp,
            preventDefault(){},stopPropagation(){},...extra};
        t.documentListeners[e.type](e);
    };
    click(0);click(900);click(1060,170); // far apart in time or distance
    click(1070,170,{target:t.elements.fit});click(1100,170);
    assert.equal(toggles,0);
    click(1450,177);
    assert.equal(toggles,1);
    click(1600);click(1800,100,{detail:2});click(1800,100,{type:'dblclick',detail:2});
    assert.equal(toggles,2);
    click(1900);t.listeners.loadstart();click(1980);
    click(2000,100,{button:2});click(2050);
    assert.equal(toggles,2);
});

test('bottom controls expire in window and fullscreen, keyboard navigation remains usable',()=>{
    const t=setup();t.api.fullscreen(true,false);assert.ok(t.classes.has('show-controls'));
    t.documentListeners.pointerdown({clientY:0});t.documentListeners.focusin();
    [...t.timers].forEach(fn=>fn());assert.equal(t.classes.has('show-controls'),false);assert.equal(t.classes.has('keyboard-controls'),false);
    t.documentListeners.keydown({key:'Tab'});assert.ok(t.classes.has('keyboard-controls'));
    t.documentListeners.mousemove({clientY:500});assert.equal(t.classes.has('keyboard-controls'),false);
    assert.ok(t.classes.has('show-controls'));
    t.api.fullscreen(false,false);
    t.documentListeners.mouseleave();assert.equal(t.classes.has('show-controls'),false);
    t.documentListeners.mousemove({clientY:650});assert.ok(t.classes.has('show-controls'));
    t.windowListeners.blur();assert.equal(t.classes.has('show-controls'),false);
});

test('builtin episode control is available only for a selectable programme',async()=>{
    const t=setup();t.api.load({url:'https://example.com/a.mp4',kind:'mp4',episodes:true});
    assert.equal(t.elements.episodes.disabled,false);await t.elements.episodes.onclick();assert.equal(t.episodeCalls(),1);
    t.api.load({url:'https://example.com/b.mp4',kind:'mp4'});await t.elements.episodes.onclick();assert.equal(t.episodeCalls(),1);
});
test('loading a candidate preserves time without autoplay and releases previous media', () => {
    const t=setup(); t.api.load({url:'https://example.com/a.mp4',kind:'mp4',position:42});
    t.listeners.loadedmetadata(); assert.equal(t.video.currentTime,42); assert.equal(t.video.paused,true);
    t.video.readyState=4;t.video.videoWidth=640;t.video.frames=1;t.listeners.canplay();assert.equal(t.timers.size,0);
    t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
    const stream=t.streams[0];t.api.load({url:'https://example.com/b.mp4',kind:'mp4'});assert.equal(stream.destroyed,true);
});

test('metadata or canplay alone cannot claim a decoded video frame',()=>{
    const t=setup();t.api.load({url:'https://example.com/a.mp4',kind:'mp4'});
    t.video.readyState=4;t.video.videoWidth=640;t.listeners.canplay();
    assert.equal(t.api.state().ready,false);assert.equal(t.timers.size,1);
    t.video.frames=1;assert.equal(t.api.state().ready,true);
    t.listeners.encrypted();assert.equal(t.api.state().ready,false);
});
test('HLS uses anonymous requests and only lists actual available levels', () => {
    const t=setup();t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
    const stream=t.streams[0],xhr={withCredentials:true};stream.options.xhrSetup(xhr);
    assert.equal(xhr.withCredentials,false);assert.equal(stream.options.emeEnabled,false);
    stream.levels=[{height:720},{height:1080}];stream.events.manifest();
    assert.deepEqual(t.levels.options.map(o=>o.text),['自动','720p','1080p']);
    t.levels.value='1';t.levels.onchange();assert.equal(stream.currentLevel,1);
});
test('adaptive buffering preserves a manual variant across a reordered retry, never across films',()=>{
    let now=1000;
    const t=setup({now:()=>now});
    t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
    const stream=t.streams[0];
    stream.levels=[{height:720,bitrate:800000},{height:1080,bitrate:2000000}];
    stream.events.manifest();
    t.levels.value='1';t.levels.onchange();
    t.video.playbackRate=1;
    for (const [rate,target] of [[8000000,20],[3500000,32],[2200000,48]]) {
        stream.bandwidthEstimate=rate;
        stream.events.buffered();
        assert.equal(stream.config.maxBufferLength,target);
        assert.equal(stream.config.maxMaxBufferLength,target);
    }
    t.video.buffered={length:1,start:()=>0,end:()=>3.5};
    t.api.state();
    assert.match(t.notice.textContent,/已缓冲 3.5 秒/);
    t.video.paused=false;t.listeners.playing();
    now+=16000;t.api.state();[...t.timers].at(-1)();
    const retry=t.streams[1];
    retry.levels=stream.levels.slice().reverse();retry.events.manifest();
    assert.equal(retry.currentLevel,0);
    t.api.load({url:'https://example.com/b.m3u8',kind:'hls'});
    const other=t.streams[2];other.levels=stream.levels;other.events.manifest();
    assert.equal(other.currentLevel,undefined);
});
test('fatal 403 and DRM failures stay visible even if a late canplay event arrives', () => {
    const t=setup();t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
    t.streams[0].events.error(null,{fatal:true,response:{code:403}});
    assert.match(t.api.state().error,/拒绝/);t.listeners.canplay();assert.equal(t.notice.hidden,false);
    assert.equal(t.api.state().reusable,false);
    assert.equal(t.streams[0].stopped,true);assert.match(t.notice.textContent,/原网页/);
    t.api.load({url:'https://example.com/a.mp4',kind:'mp4'});t.listeners.encrypted();assert.match(t.api.state().error,/DRM/);
    assert.equal(t.api.state().reusable,false);
});

test('compatibility fallback is limited to load/decode failures, never key or access failures',()=>{
    const t=setup();
    for(const data of [{type:'mediaError'},{type:'networkError'}]){
        t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
        const fail=()=>t.streams.at(-1).events.error(null,{fatal:true,...data});
        fail();
        if(data.type==='networkError'){
            assert.equal(t.api.state().reusable,false);
            const retry=[...t.timers].at(-1);t.timers.delete(retry);retry();fail();
        }
        assert.equal(t.api.state().reusable,true);
    }
    for(const data of [401,403,404,410,429].map(code=>({type:'networkError',response:{code}})).concat([{details:'keyLoadError'},{details:'keySystemNoKeys'}])){
        t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
        t.streams.at(-1).events.error(null,{fatal:true,...data});assert.equal(t.api.state().reusable,false);
        assert.equal(t.timers.size,0);
    }
    t.api.load({url:'https://example.com/a.mp4',kind:'mp4'});assert.equal(t.api.state().reusable,false);
});
test('stalled playback reopens the same source and position once, then stops retrying',()=>{
    let now=1000;
    const t=setup({now:()=>now});
    t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
    Object.assign(t.video,{currentTime:45,paused:false,readyState:4,videoWidth:640,frames:10});
    t.listeners.canplay();t.listeners.playing();
    now+=16000;assert.equal(t.api.state().ready,false);
    const retry=[...t.timers].at(-1);retry();
    assert.equal(t.streams.length,2);
    assert.equal(t.streams[1].url,t.streams[0].url);
    t.video.currentTime=0;t.listeners.loadedmetadata();assert.equal(t.video.currentTime,45);
    t.video.paused=false;t.listeners.playing();now+=16000;
    assert.match(t.api.state().error,/重试/);
    assert.equal(t.streams.length,2);
});
test('a paused player, a replaced stream and an access denial cannot restart from a retry',()=>{
    let now=1000;
    const t=setup({now:()=>now});
    t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
    Object.assign(t.video,{currentTime:32,paused:true,readyState:4,videoWidth:640,frames:10});
    t.listeners.canplay();t.listeners.playing();now+=60000;
    assert.equal(t.api.state().ready,true);assert.equal(t.timers.size,0);
    t.video.paused=false;t.listeners.playing();
    t.streams[0].events.error(null,{fatal:true,type:'networkError',response:{code:503}});
    const stale=[...t.timers].at(-1);
    t.api.load({url:'https://example.com/b.m3u8',kind:'hls'});stale();
    assert.equal(t.streams.length,2);
    t.listeners.playing();t.streams[1].events.error(null,{fatal:true,type:'networkError',response:{code:403}});
    assert.match(t.api.state().error,/拒绝/);assert.equal(t.timers.size,0);
});
test('startup timeout is bounded and callbacks from an old source cannot fail the new source', () => {
    const t=setup();t.api.load({url:'https://example.com/a.m3u8',kind:'hls'});
    const old=t.streams[0];t.api.load({url:'https://example.com/b.mp4',kind:'mp4'});
    old.events.error(null,{fatal:true,response:{code:404}});assert.equal(t.api.state().error,'');
    [...t.timers][0]();assert.match(t.notice.textContent,/重试/);
    const retry=[...t.timers].at(-1);t.timers.delete(retry);retry();
    [...t.timers][0]();assert.match(t.api.state().error,/20 秒/);assert.equal(t.video.paused,true);
});
test('MP4 and HLS recover before metadata once and keep the requested start position',()=>{
    for(const kind of ['hls','mp4']){
        const t=setup();
        t.api.load({url:'https://example.com/episode',kind,position:73});
        const drop=()=>{
            if(kind==='hls')t.streams.at(-1).events.error(null,{fatal:true,type:'networkError',response:{code:503}});
            else {t.video.error={code:2};t.listeners.error();}
        };
        drop();assert.equal(t.api.state().error,'');
        const retry=[...t.timers].at(-1);t.timers.delete(retry);retry();
        t.listeners.loadedmetadata();assert.equal(t.video.currentTime,73);
        drop();assert.ok(t.api.state().error);assert.equal(t.timers.size,0);
    }
});
