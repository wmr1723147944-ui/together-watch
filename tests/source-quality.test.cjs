const {test}=require('node:test');
const assert=require('node:assert/strict');
const {profile,number}=require('../static/js/source-quality.js');
test('local quality is per line, penalizes stalls and failures, and expires without persisting identities',()=>{
    let time=100000,saved='';
    const storage={getItem:()=>saved,setItem:(k,v)=>saved=v};
    const p=profile(storage,()=>time),program={source:'xingchen',item:'private-id',episode:'2-14'};
    const frame={session:12,ready:true,active:true,playing:true,videoHeight:1080};
    p.observe(program,frame);
    assert.equal(p.score('xingchen','2-15'),1080);
    assert.equal(p.score('xingchen','1-15'),0);
    time+=16000;p.observe(program,{...frame,ready:false});time+=2400;p.observe(program,frame);
    assert.ok(p.score('xingchen')<1080);
    p.observe({...program,episode:'3-14'},{active:false,playback_phase:'source_failed'});
    assert.ok(p.score('xingchen','3-14')<0);
    p.observe({...program,episode:'3-14'},{...frame,videoHeight:720});
    assert.equal(p.score('xingchen','3-14'),720);
    p.observe(program,{...frame,error:'error, https://private'});
    assert.ok(profile(storage,()=>time).score('xingchen','2-14')<0);
    assert.doesNotMatch(saved,/private|2-14/);
    time+=7*86400000;assert.equal(profile(storage,()=>time).score('xingchen'),0);
    assert.doesNotThrow(()=>profile({setItem(){throw Error();}}).observe(program,frame));
});
test('guest matching rejects ranges and specials',()=>{
    for(const label of ['第014集','线路 3 · 第14话','EP14'])assert.equal(number(label),14);
    for(const label of ['第14集 番外','14-15','第14集 下篇','EP14.5','第十四话',''])assert.equal(number(label),null);
});
