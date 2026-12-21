'use strict';
// Exercise the actual hidden directory, room and media handoff. All site
// requests stay in a test partition and use local HTML and the fixture MP4.
const assert=require('node:assert/strict');
const {net}=require('electron');
exports.run=async({createDesktop,server,until})=>{
    const visited=[],cdn='https://media.example.com/feature.mp4';
    const media=headers=>net.fetch(server+'/test-media.mp4',{headers});
    const client=await createDesktop({server,visible:false,testMediaFetch:async(url,headers)=>{
        assert.equal(url,cdn);
        const r=await media(headers.Range?{Range:headers.Range}:{});
        return {url,status:r.status,headers:Object.fromEntries(r.headers),body:r.body};
    }});
    try{
        await client.start({nickname:'rescue',consent:true});await client.action('kanju');
        const ses=client.state().discoveryView.webContents.session;
        await ses.protocol.handle('https',async req=>{
            const u=new URL(req.url);
            const html=body=>new Response('<h1>测试动画 第四季</h1>'+body,{headers:{'content-type':'text/html;charset=utf-8'}});
            if(req.url===cdn)return media(req.headers.has('range')?{Range:req.headers.get('range')}:{});
            visited.push(u.pathname);
            if(u.hostname==='www.kanju.ai')return html(
                '<button data-directory-episode="five" aria-selected="true">第5集</button>'+
                '<div class="movie-player-frame-region">加载失败<button onclick="fetch(\'/clicked\');this.disabled=true">换一条</button></div>');
            if(u.hostname!=='www.xingchenys.com')return new Response('',{status:404});
            if(u.pathname==='/movie/99/')return html('<a href="/watch/99-1-6/">第6集</a><a href="/watch/99-1-5/">第5集</a><a href="/watch/99-2-5/">第5集</a>');
            if(u.pathname==='/watch/99-1-5/')return html('<div role="alert">加载失败</div>');
            if(u.pathname==='/watch/99-2-5/')return html('<video style="width:640px;height:360px" muted preload="auto" src="'+cdn+'"></video>');
            return html('<a href="/movie/99/" title="测试动画 第四季">测试动画 第四季</a>');
        });
        const result=await client.start({nickname:'rescue',consent:true,source:server+'/discover/play/kanju/demo/ep-five'});
        assert.ok(result.ok,result.error);
        const room=client.state().roomView.webContents;
        await room.executeJavaScript('localStorage.setItem("tw.catalog.sources.v1",JSON.stringify(["kanju","xingchen"]))');
        await until('initial room programme',()=>room.executeJavaScript('!!window.TogetherWatchMobile.program()?.revision'));
        const before=await room.executeJavaScript('window.TogetherWatchMobile.program()');
        await until('Kanju line switch',()=>visited.includes('/clicked'),16000);
        await until('local source switch',()=>visited.includes('/watch/99-1-5/'),23000);
        await until('same episode on line two',()=>visited.includes('/watch/99-2-5/'),24000);
        await until('built-in handoff',()=>client.state().builtin?.webContents.executeJavaScript('!!window.__twBuiltin?.state().ready'),24000);
        assert.ok(!visited.includes('/watch/99-1-6/'));
        const after=await room.executeJavaScript('window.TogetherWatchMobile.program()');
        assert.equal(after.revision,before.revision);
        assert.equal(after.program.source,'kanju');
        assert.equal(after.program.episode,'ep-five');
        assert.equal(client.state().video.webContents.isAudioMuted(),true);
        console.log('RESCUE PASS: Kanju line, alternate site, alternate numbered line, decoded native frame, unchanged room.');
    }catch(e){
        console.log('RESCUE DIAGNOSTIC',visited,await client.win.webContents.executeJavaScript('document.querySelector("#status").textContent'));
        throw e;
    }finally{client.close();}
};
