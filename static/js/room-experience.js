/* Shared Windows/Android room UI. Playback commands remain owned by NativeSync. */
(function(root){
    'use strict';
    function bindAppearance($){
        const key='tw_danmaku_style_v1',normalize=root.TogetherWatchDanmaku.appearance;
        const dialog=$('roomSettings');
        $('openRoomSettings').onclick=()=>{
            dialog.showModal();
            dialog.querySelector('.lounge-preferences').scrollTop=0;
        };
        $('closeRoomSettings').onclick=()=>dialog.close();
        let stored;
        try{stored=JSON.parse(root.localStorage.getItem(key));}catch{}
        const style=normalize(stored);
        const fields={size:$('danmakuSize'),transparency:$('danmakuTransparency'),area:$('danmakuArea')};
        function render(save){
            for(const [name,input] of Object.entries(fields)){
                const value=style[name];
                input.value=value;
                const label=name==='area'?({25:'上 ¼ 屏',50:'上半屏',75:'上 ¾ 屏',100:'全屏'})[value]:
                    value+(name==='transparency'?'%':'');
                input.nextElementSibling.value=label;
                input.setAttribute('aria-valuetext',name==='area'?'顶部 '+value+'%':label);
            }
            if(save)try{root.localStorage.setItem(key,JSON.stringify(style));}catch{}
        }
        for(const [name,input] of Object.entries(fields)){
            input.oninput=()=>{style[name]=Number(input.value);render(true);};
        }
        $('danmakuReset').onclick=()=>{Object.assign(style,normalize());render(true);};
        render(false);
        return style;
    }
    root.createRoomExperience=function({socket,room,addMessage,seek}){
        const doc=root.document,$=id=>doc.getElementById(id),store=root.TogetherWatchHistory.store;
        const timeline=new root.TogetherWatchDanmaku.Timeline();
        let selection=null,revision=0,sample=null,owner=false,count=0,publicRows=[],roomRows=[],epoch=0,lastSaved=0,contextReady=false,resumeChecked=false;
        let lastHistoryRequest=0,recordable=null,programMeta=null;
        let historyKey='',lastMetadata='',resumePending=null,recordScope=null,lastMedia=null,confirmedMedia=null,equivalentKey='';
        const scope=()=>root.TogetherWatchAccount?.user?.id || 'guest';
        function saveHistory(){
            if(recordable && recordScope===scope() && root.TogetherWatchAccount?.ready!==false)
                store.record(recordable.program,recordable.sample);
        }
        root.addEventListener('tw-history-save',saveHistory);
        const options={public:false,room:true,offset:0,extended:false};
        const style=bindAppearance($);
        function rebuild(){timeline.set(publicRows,roomRows,options);}
        function key(){return root.TogetherWatchHistory.identity(selection);}
        const library=root.createRoomDanmaku(rows=>{
            publicRows=rows;
            options.public=$('publicDanmakuEnabled').checked=rows.length>0;
            rebuild();
        });
        function requestRoom(){
            if(!socket.connected || !selection)return;
            const current=epoch;lastHistoryRequest=Date.now();
            socket.emit('request_danmaku',{room,program_revision:revision},reply=>{if(current!==epoch||!reply?.ok)return;
                const ids=new Set(roomRows.map(r=>r.id));roomRows=[...(reply.items||[]).filter(r=>!ids.has(r.id)),...roomRows].slice(-300);rebuild();});
        }
        socket.on('connect',requestRoom);
        socket.on('presence',data=>{count=Number(data.count)||0;});
        socket.on('danmaku_message',item=>{
            if(item.program_revision!==revision || roomRows.some(r=>r.id===item.id))return;
            roomRows.push(item);roomRows=roomRows.slice(-300);rebuild();addMessage('〔弹幕〕'+item.text,item.username);
        });
        $('roomDanmakuEnabled').onchange=e=>{options.room=e.target.checked;rebuild();};
        $('publicDanmakuEnabled').onchange=e=>{options.public=e.target.checked;rebuild();};
        $('danmakuOffset').onchange=e=>{options.offset=Math.max(-600,Math.min(600,Number(e.target.value)||0));e.target.value=options.offset;rebuild();};
        return{
            program(value){if(!value || value.revision===revision)return;saveHistory();recordable=null;historyKey='';resumePending=null;lastSaved=0;epoch++;selection=value.program;revision=value.revision;
                sample=null;publicRows=[];roomRows=[];resumeChecked=false;options.offset=0;$('danmakuOffset').value='0';
                options.public=false;$('publicDanmakuEnabled').checked=false;rebuild();
                programMeta=store.metadata(selection);
                library.select(key(),selection,programMeta);requestRoom();},
            context(data){
                owner=data?.owner===true;
                const supported=data?.danmakuStyle===true;
                if(!contextReady || supported!==options.extended){
                    options.extended=supported;
                    $('danmakuStyleInfo').textContent=supported?'只在本机生效':'更新客户端后，样式才会生效';
                    rebuild();
                }
                contextReady=true;
            },
            receive(data,initialized,localEquivalent=false){
                sample=data;
                equivalentKey=localEquivalent && !owner ? root.TogetherWatchHistory.identity(data?.history_context?.program) : '';
                if(!data?.active){saveHistory();recordable=null;return;}
                if(!data.ready || data.seeking || !selection || !initialized || root.TogetherWatchAccount?.ready===false)return;
                // New clients report the episode actually selected by the page,
                // including original-site next-episode actions. Do not assume the
                // room's first selection still describes the video being watched.
                const context=Object.hasOwn(data,'history_context')
                    ? data.history_context || (data.session!=null && confirmedMedia?.session===data.session ? confirmedMedia.context : null)
                    : {program:selection};
                const program=context?.program, nextKey=root.TogetherWatchHistory.identity(program);
                if(!nextKey){saveHistory();recordable=null;return;}
                // Sites often select the next button before replacing the old
                // video. Wait for its media session/loadedmetadata boundary.
                if(lastMedia && nextKey!==lastMedia.key && data.session!=null && data.session===lastMedia.session){
                    saveHistory();recordable=null;confirmedMedia=null;return;
                }
                lastMedia={key:nextKey,session:data.session};
                confirmedMedia={context,session:data.session};
                if(historyKey!==nextKey || recordScope!==scope()){
                    saveHistory();recordable=null;historyKey=nextKey;recordScope=scope();resumeChecked=false;resumePending=null;lastSaved=0;
                    lastMetadata='';
                    // The picker/history write can arrive after the room revision.
                    if(nextKey===key() || nextKey===equivalentKey){
                        programMeta=store.metadata(program);
                        library.update(programMeta,context);
                    }
                }
                if(context.title || context.label){
                    const signature=JSON.stringify([context.title,context.label]);
                    if(signature!==lastMetadata){
                        if(nextKey===key() || nextKey===equivalentKey)library.update(programMeta,context);
                        store.enrich(program,context);lastMetadata=signature;
                    }
                }
                if(Date.now()-lastHistoryRequest>15000)requestRoom();
                // Wait for ownership/presence before recording the startup frame.
                // A resume seek is asynchronous; never save its pre-seek sample.
                if(!resumeChecked){
                    if(!contextReady || count<1)return;
                    resumeChecked=true;
                    const time=store.takeResume(program,owner && nextKey===key(),count===1);
                    if(time!==null && (!data.duration || time<data.duration-5))resumePending={time,tries:0,at:0};
                }
                if(resumePending){
                    if(Math.abs(data.time-resumePending.time)<=3 || (data.events||[]).some(e=>e.type==='seek'))resumePending=null;
                    else {
                        if(resumePending.tries<3 && (!resumePending.at || Date.now()-resumePending.at>4000)){
                            resumePending.at=Date.now();resumePending.tries++;seek(resumePending.time);
                            if(resumePending.tries===3)addMessage('续播进度尚未确认，已保留原观看记录；可手动拖到要看的位置。');
                        }
                        return;
                    }
                }
                const wasPlaying=recordable?.sample.playing;
                const observedAt=recordable && recordable.sample.time===data.time && wasPlaying===data.playing
                    ? recordable.sample.observedAt : Date.now();
                recordable={program:{...program},sample:{...data,observedAt}};
                if(Date.now()-lastSaved>5000 || wasPlaying===true && !data.playing || (data.events||[]).some(e=>e.type==='seek')){
                    lastSaved=Date.now();saveHistory();
                }
            },
            overlay(session){return {session,enabled:options.room||options.public,opacity:(100-style.transparency)/100,
                size:style.size,area:style.area,items:sample?.active && (!historyKey || historyKey===key() || historyKey===equivalentKey)?timeline.at(sample.time):[]};},
            send(text){
                if(!sample?.active||!sample.ready){addMessage('播放器还未就绪，请稍后发弹幕');return false;}
                if(text.length>80){addMessage('弹幕最多 80 个字');return false;}
                socket.timeout(8000).emit('danmaku_message',{room,message:text,time:sample.time,program_revision:revision},(err,reply)=>{if(err||!reply?.ok)addMessage(reply?.error||'弹幕未发送成功，请重试');});return true;
            },
            save:saveHistory,
            destroy(){saveHistory();recordable=null;epoch++;library.destroy();root.removeEventListener('tw-history-save',saveHistory);},
        };
    };
})(globalThis);
