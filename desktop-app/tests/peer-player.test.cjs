'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {PeerPlayer,range}=require('../src/peer-player.cjs');

test('a lost peer stream requests fallback once and stops accepting new reads',async()=>{
    let failures=0;
    const p=new PeerPlayer('','',()=>{failures++;p.close();});
    p.proc={stdin:{write(){},end(){}},exitCode:1};
    p.input={next:async()=>({done:true})};
    p.bytes=Buffer.alloc(0);
    await assert.rejects(p.read(4096,64),/peer stopped/);
    await assert.rejects(p.read(4096,64),/peer stopped/);
    assert.equal(failures,1);
});

test('seek, suffix and invalid ranges',()=>{
    assert.deepEqual(range(null,10),[0,9]);
    assert.deepEqual(range('bytes=5-',10),[5,9]);
    assert.deepEqual(range('bytes=-3',10),[7,9]);
    assert.deepEqual(range('bytes=3-17',10),[3,9]);
    for(const r of ['bytes=10-','bytes=6-2','bytes=0-1,4-6','bytes=-0','bytes=-'])assert.equal(range(r,10),null);
});
test('only the current player may read a range; HEAD never waits for pieces',async()=>{
    const p=new PeerPlayer('','',()=>assert.fail());
    p.size=50;p.mime='video/mp4';
    const request=(url,method='GET')=>new Request(url,{method,headers:{Range:'bytes=12-15'}});
    assert.equal(p.handle(request(p.url+'1')).status,404);
    assert.equal(p.handle(request(p.url,'HEAD')).headers.get('content-range'),'bytes 12-15/50');
    p.read=async offset=>Buffer.from([offset,offset+1]);
    const r=p.handle(request(p.url));
    assert.equal(r.status,206);
    assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[12,13,14,15]);
    p.close();
    assert.equal(p.handle(request(p.url)).status,404);
});
test('public HTML indexes: strip tracker parameters, ignore challenges and unrelated origins',()=>{
    const src=fs.readFileSync(require.resolve('../src/peer-index.js'),'utf8');
    for(const hostname of ['www.2bt0.com','sidhub.cc','seedog.cc','unknown.invalid']){
        const magnet='magnet:?xt=urn:btih:'+'f'.repeat(40);
        const document={querySelector:()=>null,querySelectorAll:()=>[{getAttribute:()=>magnet+'&dn=Synthetic%20S04E14&tr=https://example.org'}]};
        const probe=vm.runInNewContext(src,{document,location:{hostname,protocol:'https:'},URLSearchParams});
        const r=probe('Synthetic',0);
        if(hostname.endsWith('.invalid'))assert.equal(r,null);
        else assert.equal(r.rows[0].magnet,magnet);
        document.querySelector=()=>({});
        assert.equal(probe('Synthetic',0),null);
    }
});
