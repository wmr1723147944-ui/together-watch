const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
test('sharing starts by default on the local guest line and stops immediately when disabled',()=>{
    const sent=[],events={},storage=new Map([['tw_client_key','room-client-0123456789']]);
    const elements=new Map(),document={getElementById(id){
        if(!elements.has(id))elements.set(id,{value:'',addEventListener(k,fn){this[k]=fn;}});
        return elements.get(id);
    },addEventListener(name,cb){cb();}};
    const window={createVoiceCallController:()=>({}),addEventListener(){},
        TogetherWatchSourceQuality:require('../static/js/source-quality.js'),
        TogetherWatchNativeSync:class{initialized=true;reset(){} receive(){}},
        createRoomExperience:()=>({program(){},context(){},receive(){}})};
    vm.runInNewContext(fs.readFileSync(require.resolve('../static/js/mobile-room.js'),'utf8'),{
        window,document,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},setInterval(){},
        io:()=>({connected:true,on:(k,fn)=>{events[k]=fn;},emit(k,data){if(k==='source_quality')sent.push(data);},
            disconnect(){},removeAllListeners(){}})
    });
    const bridge=window.TogetherWatchMobile,share=elements.get('shareSourceQuality');
    const program={source:'pkavi',item:'hidden',episode:'3-12'};
    const sample={active:true,ready:true,session:1,program_revision:2,videoHeight:720,playing:true,
        local_program:program,history_context:{program}};
    events.room_program({revision:2,program:{source:'kanju',item:'hidden',episode:'ep-12'}});
    bridge.context({owner:false});bridge.applyProgram(2);
    assert.equal(share.checked,true);
    bridge.receive({...sample,program_revision:1});
    assert.equal(sent.length,0);
    bridge.receive(sample);
    assert.equal(sent.length,1);
    share.checked=false;share.change();
    assert.equal(storage.get('tw.share-source-quality.v1'),'0');
    bridge.receive({...sample,error:'private'});
    assert.deepEqual(sent,[{revision:2,source:'pkavi',line:'3',kind:'ready',height:720,wait:0}]);
});
test('播放状态与房间连接分开，未确认的版本只显示提示而不接受采样',()=>{
    const elements=new Map(),events={},samples=[];
    const document={getElementById(id){
        if(!elements.has(id))elements.set(id,{value:'',addEventListener(){}});
        return elements.get(id);
    },addEventListener(name,cb){cb();}};
    const window={createVoiceCallController:()=>({}),addEventListener(){},TogetherWatchNativeSync:class{
        initialized=true;reset(){} receive(s){samples.push(s);}
    },createRoomExperience:()=>({program(){},receive(){}})};
    vm.runInNewContext(fs.readFileSync(require.resolve('../static/js/mobile-room.js'),'utf8'),{
        window,document,localStorage:{getItem:()=> 'room-client-0123456789'},setInterval(){},
        io:()=>({connected:true,on:(k,fn)=>{events[k]=fn;},emit(){},disconnect(){},removeAllListeners(){}})
    });
    const bridge=window.TogetherWatchMobile,status=elements.get('mobilePlayerStatus');
    events.room_program({revision:2,program:{source:'kanju',item:'test',episode:'ep-2'}});
    for(const [phase,label] of [['identifying','正在识别'],['source_failed','来源未能打开'],['awaiting_frame','等待首帧'],['web','网页播放']]){
        bridge.receive({active:false,playback_phase:phase,program_revision:2});assert.ok(status.textContent.includes(label));
    }
    bridge.receive({active:true,ready:true,session:1,program_revision:1});assert.equal(samples.length,0);
    bridge.applyProgram(2);bridge.receive({active:false});assert.doesNotMatch(status.textContent,/网页/);
    bridge.receive({active:true,session:2,ready:false,program_revision:2});assert.match(status.textContent,/等待首帧/);
    bridge.receive({active:true,session:2,ready:true,program_revision:2,playback_phase:'web'});assert.match(status.textContent,/网页播放 · 同步已连接/);
});
