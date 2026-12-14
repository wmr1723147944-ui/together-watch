const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');

const source=fs.readFileSync(path.join(__dirname,'../android-app/app/src/main/assets/player-danmaku-send.js'),'utf8');
function room() {
    const sent=[];
    const elements={
        chatInput:{value:'没写完的聊天',selectionStart:1,selectionEnd:2,setSelectionRange(a,b){this.range=[a,b]}},
        messageMode:{value:'chat'},
        sendBtn:{click(){
            sent.push([elements.messageMode.value,elements.chatInput.value]);
            elements.chatInput.value='';
        }}
    };
    const send=vm.runInNewContext(source,{
        document:{getElementById:key=>elements[key]},
        window:{TogetherWatchMobile:{program:()=>({revision:42})}}
    });
    return {send,sent,...elements};
}

test('Android fullscreen danmaku uses existing sender and restores mode, draft and selection',()=>{
    const r=room();
    const text='你好！" </script> 这段真有意思';
    assert.equal(r.send(text,42),true);
    assert.deepEqual(r.sent,[['danmaku',text]]);
    assert.equal(r.messageMode.value,'chat');
    assert.equal(r.chatInput.value,'没写完的聊天');
    assert.deepEqual(r.chatInput.range,[1,2]);
});

test('Android fullscreen danmaku rejects stale episode, disconnected and unsupported rooms',()=>{
    const r=room();
    assert.equal(r.send('a',41),false);
    r.sendBtn.disabled=true;
    assert.equal(r.send('a',42),false);
    r.sendBtn.disabled=false;
    Object.defineProperty(r.messageMode,'value',{get:()=> 'chat',set:()=>{}});
    assert.equal(r.send('a',42),false);
    assert.deepEqual(r.sent,[]);
    assert.equal(r.chatInput.value,'没写完的聊天');
});
