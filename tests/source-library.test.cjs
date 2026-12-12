const {test}=require('node:test');
const assert=require('node:assert/strict');
const {KEY,read,mount}=require('../static/js/source-library.js');

test('a skipped setup differs from a new device or malformed preferences',()=>{
    const storage={getItem:key=>{assert.equal(key,KEY);return '[]';}};
    assert.deepEqual(read(storage),[]);
    for(const raw of [null,'bad','{}','[1]','[null]',JSON.stringify(Array(129).fill('cupfox'))]){
        assert.equal(read({getItem:()=>raw}),null);
    }
    assert.equal(read({getItem(){throw Error('blocked');}}),null);
});

function fixture(raw) {
    const sources=['kanju','cupfox'].map(id=>({checked:true,dataset:{liveSource:id}}));
    const notice={},events=[],storage={
        getItem:()=>raw,
        setItem(key,value){assert.equal(key,KEY);raw=value;},
    };
    const win={localStorage:storage,addEventListener(type,fn){this[type]=fn;}};
    const doc={defaultView:win,getElementById:id=>id==='sourceLibraryNotice'?notice:null};
    const enabled=()=>sources.filter(s=>s.checked).map(s=>s.dataset.liveSource);
    const api=mount(doc,sources,()=>events.push(enabled()));
    return {api,storage,win,notice,events,enabled};
}

test('saved IDs cannot enable new, removed or arbitrary sources; another tab can clear imports',()=>{
    const f=fixture('["removed","https://example.invalid/","kanju"]');
    assert.deepEqual(f.enabled(),['kanju']);
    f.api.persist(['cupfox','cupfox','removed']);
    assert.deepEqual(read(f.storage),['cupfox']);
    f.storage.setItem(KEY,'[]');
    f.win.storage({key:'other'});f.win.storage({key:KEY,storageArea:{}});
    assert.deepEqual(f.enabled(),['cupfox']);
    f.win.storage({key:KEY,storageArea:f.storage});
    f.win.storage({key:KEY,storageArea:f.storage});
    assert.deepEqual(f.events,[['cupfox'],[]]);
});

test('a storage write failure keeps the choice on this page and warns the user',()=>{
    const f=fixture(null);
    assert.deepEqual(f.enabled(),[]);
    f.storage.setItem=()=>{throw Error('full');};
    f.api.persist(['kanju']);
    assert.deepEqual(f.enabled(),['kanju']);
    assert.equal(read(f.storage),null);
    assert.match(f.notice.textContent,/仅在本页生效/);
});
