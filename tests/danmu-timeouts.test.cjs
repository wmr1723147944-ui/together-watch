'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');

test('a slow provider cannot suppress another search result or start a retry storm',async()=>{
    const {boundMethod}=await import('../deploy/danmu-timeouts.mjs');
    let finish,calls=0;
    const slow={search(){calls++;return new Promise(resolve=>{finish=resolve;});}};
    const fast={id:'animeko',async search(title){return [this.id,title];}};
    boundMethod(slow,'search',15);
    boundMethod(fast,'search',15);
    const [a,b]=await Promise.allSettled([slow.search('测试'),fast.search('测试')]);
    assert.equal(a.status,'rejected');
    assert.match(a.reason.message,/timed out/);
    assert.deepEqual(b.value,['animeko','测试']);
    await assert.rejects(slow.search('测试'),/cooling down/);
    assert.equal(calls,1);
    finish('late');
    assert.deepEqual(await fast.search('另一集'),['animeko','另一集']);
});
