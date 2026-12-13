'use strict';
// Only the system tray icon and the confirmation dialog are simulated. Use a
// real tab-scoped test marker, never a real account, challenge, or website.
const {BrowserWindow,dialog,session}=require('electron');
const assert=require('node:assert/strict');
exports.run=async({createDesktop,server,until})=>{
    const client=await createDesktop({server,visible:false});
    const oldDialog=dialog.showMessageBox;
    const finder=()=>client.state().discoveryView?.webContents;
    const choice=()=>finder()?.executeJavaScript('document.getElementById("keepVerification")?.textContent || ""');
    const search=q=>finder().executeJavaScript('twSourceMetadata.request("fixture","search",{source:"pkavi",q:'+JSON.stringify(q)+'})');
    try {
        let answer=1,prompts=0;
        dialog.showMessageBox=async(_,args)=>{
            assert.match(args.message,/保留验证/);prompts++;return {response:answer};
        };
        await until('opt-in default off',async()=>(await choice())?.includes('未开启'));
        const click=()=>finder().executeJavaScript('document.getElementById("keepVerification").click();true',true);
        await click();
        await until('native confirmation',()=>prompts===1);
        assert.match(await choice(),/未开启/);
        answer=0;await click();
        await until('opted in',async()=>(await choice()).includes('已开启'));
        await session.fromPartition('video-test-'+client.win.id).protocol.handle('https',async req=>{
            if(new URL(req.url).host!=='www.pkavi.com')return new Response('',{status:404});
            return new Response(`<title>Just a moment...</title><body><script>
                if(sessionStorage.getItem('local-test'))setTimeout(()=>{
                    document.title='本地测试';
                    document.body.innerHTML='<h3><a href="/mv/12.html" title="测试">测试</a></h3>';
                },3000);
            </script>`,{headers:{'Content-Type':'text/html; charset=utf-8'}});
        });
        assert.equal((await search('测试')).status,'verification_required');
        const tab=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('https://www.pkavi.com/'));
        await tab.webContents.executeJavaScript('sessionStorage.setItem("local-test","yes")');
        const opened=await client.start({nickname:'fixture',consent:true,room:'verification-demo',source:'https://www.pkavi.com/mv/12.html'});
        assert.ok(opened.ok,opened.error);
        const {video,roomView}=client.state(), videoContents=video.webContents,roomContents=roomView.webContents;
        client.close();
        await until('park closes video and voice room',()=>client.verification.parked && !client.state().current && videoContents.isDestroyed() && roomContents.isDestroyed());
        assert.ok(!tab.isDestroyed() && !tab.isVisible() && tab.webContents.isAudioMuted());
        assert.equal((await client.start({nickname:'hidden',consent:true})).ok,false);
        client.verification.restore();
        await until('reopen in finder',async()=>(await choice())?.includes('已开启'));
        assert.equal((await search('测')).status,'ok','slow returning check should resolve without a prompt');
        assert.equal(prompts,2);
        client.close();
        await until('park again',()=>client.verification.parked);
        client.verification.quit();
        await until('full exit releases tabs',()=>tab.isDestroyed() && client.win.isDestroyed());
        console.log('VERIFICATION PASS: opt-in, cancel, stop room, retain source tab, slow check, restore, full quit.');
    } finally {
        dialog.showMessageBox=oldDialog;
        if(!client.win.isDestroyed())client.verification.quit();
    }
};
