'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MediaCatalog, mediaKind, preferWeb, featureIds, observePlayback, compatibilitySource } = require('../src/media-catalog.cjs');
test('only a single decoded public feature without a transferable address can use the existing decoder',()=>{
    const film={url:'https://media.example.com/play.php?ep=5',id:'',dom:true,main:true,current:true,featureSize:true,decoded:true};
    const source=(...players)=>compatibilitySource(players,featureIds(players));
    assert.equal(source(film),film.url);
    assert.equal(source(film,film),'');
    for(const change of [{dom:false},{decoded:false},{id:'native'},{hls:true},{current:false},{url:'https://127.0.0.1/movie.php'},
        {url:'https://iqiyi.com/play.php'},{url:'https://media.example.com/part.ts'}]){
        assert.equal(source({...film,...change}),'');
    }
});
test('web-start requires two advancing observations of the same single playing feature',()=>{
    const film={id:'film',main:true,current:true,featureSize:true,active:true,decoded:true,position:6};
    const first=observePlayback([film],['film']);
    assert.equal(first.advancing,false);
    assert.equal(observePlayback([film],['film'],first).advancing,false);
    const moving={...film,position:7};
    assert.equal(observePlayback([moving],['film'],first).advancing,true);
    assert.equal(observePlayback([moving],['film'],{id:'other',position:3}).advancing,false);
    for(const update of [{position:0},{active:false},{current:false},{decoded:false},{featureSize:false}]){
        assert.equal(observePlayback([{...moving,...update}],['film'],first),null);
    }
    assert.equal(observePlayback([moving,film],['film'],first),null);
    assert.equal(observePlayback([moving],[],first),null);
});
test('nested players: pick a decoded feature alongside an idle preload, never an ambiguous player',()=>{
    const live={id:'feature',main:true,current:true,featureSize:true,area:400000,active:true,decoded:true,position:5};
    const idle={...live,id:'next',active:false,position:0};
    assert.deepEqual(featureIds([idle,live]),['feature']);
    assert.deepEqual(featureIds([live,idle,{...live,featureSize:false,id:'ad'}]),['feature']);
    for(const change of [{decoded:false},{active:false},{position:0},{id:''},{area:90000}]){
        assert.deepEqual(featureIds([idle,{...live,...change}]),[]);
    }
    assert.deepEqual(featureIds([live,{...idle,active:true}]),[]);
    assert.deepEqual(featureIds([{...live,short:true},idle]),[]);
    assert.deepEqual(featureIds([live,{...idle,position:20}]),[]);
});
const page = 'https://video.example.com/episode/1';
test('a public non-default TLS port requires an attached feature; it is not a page or a passive request',()=>{
    const catalog=new MediaCatalog(),url='https://cdn.example:8443/current.m3u8';
    const live={dom:true,main:true,current:true,duration:600};
    assert.equal(mediaKind(url),'');
    assert.equal(catalog.add(url,page),null);
    assert.equal(catalog.add(url,page,'',{...live,current:false}),null);
    assert.equal(catalog.add(url,page,'',live).kind,'hls');
    assert.equal(catalog.add('https://localhost:8443/current.m3u8',page,'',live),null);
});
test('a past DOM video cannot be picked again from stale resource timing entries',()=>{
    const c=new MediaCatalog(),details={dom:true,active:true,main:true,current:true,duration:600};
    const old=c.add('https://cdn.example.com/old.mp4',page,'',details);
    c.finishScan(new Set([old.id]));
    const live=c.add('https://cdn.example.com/live.mp4',page,'',details);
    c.finishScan(new Set([live.id]));
    c.add(old.url,page);
    assert.equal(c.get(old.id),null);
    assert.deepEqual(c.summaries(true).map(s=>s.id),[live.id]);
});
test('candidate types require a public HTTPS address and a complete media resource', () => {
    assert.equal(mediaKind('https://cdn.example.com/a.MP4?t=secret'), 'mp4');
    assert.equal(mediaKind('https://cdn.example.com/stream', 'application/vnd.apple.mpegurl; charset=utf-8'), 'hls');
    assert.equal(mediaKind('https://cdn.example.com/a.webm'), 'webm');
    for (const u of ['http://cdn.example.com/a.mp4', 'blob:https://example.com/video', 'file:///a.mp4',
        'https://127.0.0.1/a.mp4', 'https://[::1]/a.mp4','https://u:p@cdn.example.com/a.mp4',
        'https://cdn.example.com/a.m4s','https://cdn.example.com/a.ts','https://cdn.example.com/a.mpd',
        'https://cdn.example.com/key.key','https://example.com/page.html','https://host.local/a.mp4']) assert.equal(mediaKind(u), '', u);
});
test('protected platforms use exact domains and subdomains, not misleading substrings', () => {
    assert.equal(preferWeb('https://v.qq.com/a'), true);
    assert.equal(preferWeb('https://qq.com./a'), true);
    assert.equal(preferWeb('https://qq.com.example.com/a'), false);
});
test('catalog bounds, deduplication, opaque IDs and labels without query secrets', () => {
    const c = new MediaCatalog();
    const a = c.add('https://cdn.example.com/a.mp4?signature=secret#fragment', page);
    assert.equal(c.add('https://cdn.example.com/a.mp4?signature=secret', page).id, a.id);
    assert.doesNotMatch(JSON.stringify(c.summaries()), /signature|secret|https:/);
    for (let i = 0; i < 50; i++) c.add(`https://cdn.example.com/${i}.mp4`, page);
    assert.equal(c.items.size, 24);
    assert.equal(c.get(a.id), a);
    c.reset(); assert.equal(c.get(a.id), null);
});
test('DOM candidates keep current position and rank playing video first, not network ads', () => {
    const c = new MediaCatalog();
    c.add('https://cdn.example.com/ad.mp4', page);
    const a = c.add('https://cdn.example.com/film.mp4', page, '', { dom: true, active: true, position: 128, duration: 3600 });
    assert.equal(c.summaries()[0].id, a.id); assert.equal(a.position, 128);
    c.add(a.url, page); assert.equal(a.position, 128);
    c.add(a.url, page, '', { dom: true, active: false, position: 130, duration: 3600 });
    assert.equal(a.active, false); assert.equal(a.position, 130);
});
test('DRM detection invalidates every candidate until the page changes', () => {
    const c = new MediaCatalog();
    const a = c.add('https://cdn.example.com/a.mp4', page);
    c.block(); assert.equal(c.get(a.id), null); assert.deepEqual(c.summaries(), []);
    assert.equal(c.add(a.url, page), null);
    c.reset(); assert.ok(c.add(a.url, page));
    assert.equal(c.add(a.url, 'https://v.qq.com/a'), null);
});
test('automatic playback needs two unambiguous current snapshots, never a historical/network hit', () => {
    const c=new MediaCatalog();
    const a=c.add('https://cdn.example.com/episode.mp4',page).id;
    const b=c.add('https://cdn.example.com/preview.mp4',page).id;
    for(const ids of [[],[a],[a,b],[a],[],[b],[b,''],[a]]) {
        c.observeMain(ids);assert.equal(c.automaticId,'');
    }
    c.observeMain([a,a]);assert.equal(c.automaticId,a);
    c.block();c.observeMain([a]);assert.equal(c.automaticId,'');
    c.reset();assert.equal(c.previousMain,'');
});

test('opaque and image-named streams require decoded current main-video evidence',()=>{
    const c=new MediaCatalog(), evidence={dom:true,main:true,current:true,duration:3600};
    for(const url of ['https://cdn.example.com/opaqueID','https://cdn.example.com/clip.image']){
        assert.equal(c.add(url,page),null);
        assert.equal(c.add(url,page,'',{...evidence,current:false}),null);
        assert.equal(c.add(url,page,'',{...evidence,duration:30}),null);
        assert.equal(c.add(url,page,'',evidence).kind,'mp4');
    }
    for(const url of ['blob:https://kanju.ai/abc','https://127.0.0.1/opaque','https://cdn.example.com/a.key','https://cdn.example.com/a.ts'])assert.equal(c.add(url,page,'',evidence),null);
});

test('network candidates cannot crowd the decoded main video out of the catalog',()=>{
    const c=new MediaCatalog();for(let i=0;i<24;i++)c.add('https://cdn.example.com/'+i+'.mp4',page);
    const item=c.add('https://cdn.example.com/movie.image',page,'',{dom:true,main:true,current:true,duration:3600});
    assert.ok(item);assert.equal(c.items.size,24);c.observeMain([item.id]);c.observeMain([item.id]);assert.equal(c.automaticId,item.id);
});
