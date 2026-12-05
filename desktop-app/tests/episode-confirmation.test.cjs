'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {episodeConfirmation}=require('../src/episode-confirmation.cjs');
function fixture(){
    let clock=0;const callbacks=new Map(),expired=[];
    const c=episodeConfirmation(r=>expired.push(r),{now:()=>clock,after:(fn,ms)=>{callbacks.set(fn,clock+ms);return fn;},stop:fn=>callbacks.delete(fn)});
    return {c,expired,at(t,fire=true){clock=t;if(fire)for(const [fn,end] of [...callbacks])if(end<=t)fn();}};
}
test('missing renderer callbacks expire without a tick or a page reply',()=>{
    const {c,at,expired}=fixture(),r={};c.start(r);at(44999);assert.deepEqual(expired,[]);
    at(45000);assert.deepEqual(expired,[r]);assert.equal(c.check(r),false);
});
test('DOM mismatch, reload, and an overdue success cannot extend the initial deadline',()=>{
    const {c,at,expired}=fixture(),r={};c.start(r);at(30000);c.ready(r);at(43000);c.ready(r);
    at(45001,false);assert.equal(c.check(r),false);assert.deepEqual(expired,[r]);
});
test('a new episode has its own timer; confirmation or leaving cancels it',()=>{
    const {c,at,expired}=fixture(),r={},next={};c.start(r);c.ready(r);at(18000);c.start(next);
    at(20000);assert.deepEqual(expired,[]);assert.equal(c.check(r),false);c.ready(next);
    at(39999);assert.ok(c.check(next));c.start(null);at(100000);assert.deepEqual(expired,[]);
});
