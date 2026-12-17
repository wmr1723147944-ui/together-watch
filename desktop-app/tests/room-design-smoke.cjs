'use strict';
const {BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
exports.run=async({client,peer,server,output,until})=>{
    // The video and the chat rail are separate native surfaces. Only the top
    // toolbar belongs to the shell, so do not present its black canvas as video.
    const [width]=client.win.getContentSize();
    fs.writeFileSync(path.join(output,'room-lounge-toolbar.png'),(await client.win.capturePage({x:0,y:0,width,height:64})).toPNG());
    const win=new BrowserWindow({show:false,width:390,height:420,useContentSize:true,webPreferences:{
        offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:true,nodeIntegration:false,session:client.state().roomView.webContents.session}});
    try{
        const wc=win.webContents;await win.loadURL(server+'/mobile-room/'+client.state().current.room);
        await until('room rail connected',()=>wc.executeJavaScript('document.getElementById("mobileStatus").textContent.includes("已连接")'));
        await until('seats reflect live room presence',()=>wc.executeJavaScript('document.querySelectorAll("#memberSeats span").length>=2'));
        assert.ok(await wc.executeJavaScript("getComputedStyle(document.querySelector('.lounge-head'),'::after').backgroundImage.includes('room-evening.svg')"));
        await wc.executeJavaScript("document.querySelector('#chatInput').value='这个镜头好漂亮。';document.querySelector('#sendBtn').click()");
        await until('message visible in the original room',()=>client.state().roomView.webContents.executeJavaScript("document.querySelector('#chatContainer').textContent.includes('这个镜头好漂亮。')"));
        await (peer||client).state().roomView.webContents.executeJavaScript("document.querySelector('#chatInput').value='是啊，这里光影真好看。';document.querySelector('#sendBtn').click()");
        await until('own chat bubble aligned separately',()=>wc.executeJavaScript("document.querySelector('.own-line')?.textContent.includes('这个镜头好漂亮。') && [...document.querySelectorAll('.chat-line:not(.own-line)')].some(n=>n.textContent.includes('是啊，这里光影真好看。'))"));
        wc.debugger.attach('1.3');await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true});
        for(const [width,height] of [[390,420],[320,360],[400,786]]){
            win.setContentSize(width,height);await delay(150);
            for(const open of [false,true]){
                await wc.executeJavaScript(open?'openRoomSettings.click()':'closeRoomSettings.click()');
                const bounds=await wc.executeJavaScript('({width:innerWidth,scroll:document.documentElement.scrollWidth,form:document.getElementById("chatForm").getBoundingClientRect().toJSON(),height:innerHeight,chat:document.getElementById("chatContainer").getBoundingClientRect().height})');
                assert.ok(bounds.scroll<=bounds.width,'no horizontal overflow');
                assert.ok(bounds.form.bottom<=bounds.height+1 && bounds.chat>=48,'chat input remains on screen with settings open');
                await delay(180);fs.writeFileSync(path.join(output,'room-rail-'+width+'-'+(open?'settings':'chat')+'.png'),(await wc.capturePage()).toPNG());
                if(open){
                    assert.ok(await wc.executeJavaScript(`(()=>{
                        const list=roomSettings.querySelector('.lounge-preferences');
                        list.scrollTop=list.scrollHeight;
                        return roomSettings.open && list.scrollWidth<=list.clientWidth && closeRoomSettings.getBoundingClientRect().top>=0
                            && list.querySelector('.lounge-account').getBoundingClientRect().bottom<=innerHeight+1;
                    })()`),'entire panel is scrollable without losing the close button');
                    await wc.executeJavaScript('document.getElementById("callDock").classList.remove("hidden")');
                    const voice=await wc.executeJavaScript('({bottom:document.getElementById("chatForm").getBoundingClientRect().bottom,height:innerHeight})');
                    assert.ok(voice.bottom<=voice.height+1,'voice and settings must not push the composer off screen: '+JSON.stringify({width,...voice}));
                    await wc.executeJavaScript('document.getElementById("callDock").classList.add("hidden")');
                }
            }
        }
        await wc.executeJavaScript('document.querySelector(".lounge-account").click()');assert.equal(await wc.executeJavaScript('document.getElementById("accountDialog").open'),true);
        console.log('ROOM DESIGN PASS: 320/390/400px rail, settings collapse, composer stays visible, account dialog accessible.');
    }finally{win.destroy();}
};
