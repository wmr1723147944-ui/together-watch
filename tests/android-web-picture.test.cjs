const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const script=fs.readFileSync('android-app/app/src/main/assets/web-picture.js','utf8');
function fixture(){
    const target={duration:1200,readyState:3,getBoundingClientRect:()=>({width:640,height:360}),
        closest:()=>null,setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];}};
    const videos=[target],window={};
    const document={querySelectorAll:()=>videos,querySelector:()=>target,
        createElement:()=>({remove(){this.isConnected=false;}}),
        documentElement:{appendChild(style){style.isConnected=true;}}};
    const update=vm.runInNewContext(script,{window,document,getComputedStyle:()=>({filter:'contrast(1.07)'})});
    return {window,videos,target,update};
}
test('web picture modes update only the video and can be completely disabled',()=>{
    const {update,window,target}=fixture();
    for(const mode of ['efficiency','quality','ultra']){
        assert.equal(update(mode),true);
        const current=window.__twPicture;
        assert.equal(current.mode,mode);
        assert.equal(current.target,target);
        assert.match(current.style.textContent,/contrast\(1\./);
        update(mode);assert.equal(window.__twPicture,current);
        update('off');assert.equal(current.style.isConnected,false);
        assert.equal(target['data-tw-picture'],undefined);
    }
});
test('an isolated frame can be adjusted, but competing, protected and ad players are excluded',()=>{
    const {window,videos,target,update}=fixture();
    videos.length=0;
    assert.equal(update('quality'),false);
    window.__twSurface={valid:()=>true};
    assert.equal(update('quality'),true);
    window.__twSurface.valid=()=>false;
    videos.push(target,{...target});
    assert.equal(update('quality'),false);
    assert.equal(window.__twPicture,undefined);
    videos.pop();target.mediaKeys={};
    assert.equal(update('quality'),false);
    delete target.mediaKeys;target.closest=()=>({});
    assert.equal(update('quality'),false);
});
