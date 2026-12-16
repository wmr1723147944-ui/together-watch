'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { net } = require('electron');
const { setTimeout: delay } = require('node:timers/promises');
exports.run = async ({createDesktop, server, output, until}) => {
    const clients = [];
    const fixture = 'https://media.example.com/watch';
    async function candidates(client) {
        await client.action('scan-media');
        return client.win.webContents.executeJavaScript('Array.from(document.querySelector("#mediaChoices").options).filter(o=>o.value).map(o=>({id:o.value,label:o.textContent}))');
    }
    async function control(wc, script) {
        await wc.executeJavaScript(`document.addEventListener('keydown',()=>{${script}},{once:true})`);
        await wc.debugger.sendCommand('Input.dispatchKeyEvent', {type:'keyDown',key:'q',code:'KeyQ',windowsVirtualKeyCode:81});
        await wc.debugger.sendCommand('Input.dispatchKeyEvent', {type:'keyUp',key:'q',code:'KeyQ',windowsVirtualKeyCode:81});
    }
    async function pointerClick(wc,id) {
        const point=await wc.executeJavaScript(`(()=>{const r=document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
        await delay(100);
        const hit=await wc.executeJavaScript(`[document.elementFromPoint(${point.x},${point.y})?.id,document.body.className,innerWidth,innerHeight]`);
        assert.equal(hit[0],id,'pointer hit '+JSON.stringify({id,point,hit}));
        await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
        await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
    }
    async function doubleClickVideo(wc,separate=false){
        const point=await wc.executeJavaScript('(()=>{const r=video.getBoundingClientRect();return {x:r.x+r.width*.3,y:r.y+r.height*.35};})()');
        // Keep the interval deterministic even when a hidden window throttles timers.
        const start=Date.now()/1000-.15;
        for(const index of [0,1]){
            const clickCount=separate?1:index+1;
            const timestamp=start+index*.135;
            if(index && separate){
                point.x+=6;
                await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',timestamp,...point});
            }
            await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount,timestamp,...point});
            await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount,timestamp:timestamp+.01,...point});
        }
    }
    try {
        for (const name of ['builtin-alice','builtin-bob']) {
            const testMediaFetch=async (url,headers,signal)=>{
                assert.equal(new URL(url).hostname,'media.example.com','no remote fixture traffic');
                const response=await net.fetch(server+'/test-media.mp4',{signal,headers:headers.Range?{Range:headers.Range}:{}});
                return {url,status:response.status,headers:Object.fromEntries(response.headers),body:response.body};
            };
            const client = await createDesktop({server, testSource:'http://127.0.0.1:', visible:false,testMediaFetch}); clients.push(client);
            const nickname=process.env.TW_SMOKE_ROOM_DESIGN_ONLY==='1'?(name==='builtin-alice'?'阿青':'小月'):name;
            await client.start({nickname,room:'builtin-smoke',source:server+'/discover',consent:true});
            const ses = client.state().video.webContents.session;
            await ses.protocol.handle('https', async request => {
                if (request.url === 'https://v.qq.com/example') return new Response('<body>Web-only platform fixture</body>', {headers:{'content-type':'text/html'}});
                if (new URL(request.url).hostname !== 'media.example.com') return new Response('', {status:404});
                const html = `<style>body{margin:0}video{width:100%;height:80vh}</style><video controls preload="auto" crossorigin="anonymous" src="https://media.example.com/movie.mp4"></video>`;
                if (request.url === fixture || request.url.endsWith('/next')) return new Response(html, {headers:{'content-type':'text/html'}});
                return new Response('', {status:404}); // Source video deliberately fails; transfer can still succeed.
            });
            await client.action({type:'source',source:fixture});
            await until('fixture loaded', () => !client.state().video.webContents.isLoadingMainFrame());
            await client.win.webContents.executeJavaScript('document.getElementById("setup").hidden=true;document.getElementById("tools").hidden=false');
            // Observe candidate and start the isolated view, then supply a seekable
            // MP4 on HTTPS within that view's session. No production overrides.
            const list = await candidates(client); assert.equal(list.length, 1);
            assert.equal(client.state().video.getVisible(),false,'do not expose the original while resolving');
            assert.equal(client.state().video.webContents.isAudioMuted(),true,'hidden source stays silent');
            const playerSession = client.state().mediaSession;
            await playerSession.protocol.handle('https', async request => {
                if (new URL(request.url).hostname !== 'media.example.com') return new Response('', {status:404});
                if (request.url.endsWith('/broken.mp4')) return new Response('', {status:403,headers:{'access-control-allow-origin':'*'}});
                const response = await net.fetch(server + '/test-media.mp4', {headers: request.headers.has('range') ? {Range:request.headers.get('range')} : {}});
                const headers = new Headers(response.headers); headers.set('access-control-allow-origin','*');
                return new Response(response.body,{status:response.status,headers});
            });
            if (name==='builtin-alice') {
                // No automatic handoff from an errored player, even with metadata.
                const source=client.state().video.webContents;
                await until('source error',()=>source.executeJavaScript('!!document.querySelector("video").error'));
                await source.executeJavaScript("const v=document.querySelector('video');Object.defineProperties(v,{duration:{get:()=>2400},readyState:{get:()=>1}});true");
                await candidates(client);await candidates(client);
                assert.equal(client.state().builtin,null);
                // A recovered, paused player must work alongside an unrelated web-only widget.
                await source.executeJavaScript(`new Promise(resolve=>{
                    const f=document.createElement('iframe');f.onload=()=>resolve(true);
                    f.src='https://v.qq.com/example';document.body.appendChild(f);
                })`);
                await source.executeJavaScript("Object.defineProperty(v,'error',{value:null});true");
            } else {
                // Explicit media links need neither DOM metadata nor a visit to the original.
                await client.action({type:'source',source:'https://media.example.com/movie.mp4'});
            }
            await until('automatic isolated playback',()=>!!client.state().builtin);
            const wc = client.state().builtin.webContents;
            wc.debugger.attach('1.3'); await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
            await until('MP4 loaded', () => wc.executeJavaScript('document.querySelector("video").readyState>=3'));
            await until('player synchronized', () => client.state().selected?.frame.url === 'tw-app://desktop/player.html');
            assert.equal(await wc.executeJavaScript('typeof window.desktop'), 'undefined');
            assert.notEqual(playerSession, ses);
            assert.ok(client.state().video.webContents.isAudioMuted());
            if (name === 'builtin-alice') {
                await control(wc, 'document.querySelector("video").play()');
                await delay(2200);
                assert.equal(await wc.executeJavaScript('document.querySelector("video").paused'), false);
                assert.ok(await wc.executeJavaScript('document.querySelector("video").currentTime>1'));
            }
        }
        const [a,b] = clients, aw = a.state().builtin.webContents, bw = b.state().builtin.webContents;
        await control(aw,'document.querySelector("video").play()');
        await until('playing before double-click',()=>aw.executeJavaScript('!video.paused'));
        await until('peer playing before double-click',()=>bw.executeJavaScript('!video.paused'));
        await until('playing before mouse hold',()=>aw.executeJavaScript('!!window.__twDesktopPlayer?.canHold(205,165)'));
        assert.ok(await aw.executeJavaScript("document.getElementById('resolution').textContent.includes(video.videoWidth+' × '+video.videoHeight)"));
        assert.ok(await aw.executeJavaScript("document.getElementById('buffered').textContent.includes('秒')"));
        assert.equal(await aw.executeJavaScript("document.getElementById('next').hidden"),true);
        const holdMouse=type=>aw.debugger.sendCommand('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,x:205,y:165});
        await holdMouse('mousePressed');
        await until('mouse hold reaches 2x',()=>aw.executeJavaScript('video.playbackRate===2 && !document.getElementById("feedback").hidden'));
        await delay(1150);
        assert.equal(await bw.executeJavaScript('video.playbackRate'),1);
        await holdMouse('mouseReleased');
        await until('release restores 1x',()=>aw.executeJavaScript('video.playbackRate===1 && !video.paused'));
        await until('release catches up peer',async()=>Math.abs(await aw.executeJavaScript('video.currentTime')-await bw.executeJavaScript('video.currentTime'))<.8);
        await aw.executeJavaScript("window.tapEvents=[];for(const type of ['play','pause'])video.addEventListener(type,()=>tapEvents.push(type));true");
        await doubleClickVideo(aw,true);
        assert.ok(await aw.executeJavaScript('video.paused'),'two nearby single clicks must pause even without a native dblclick');
        await until('double-click pauses and synchronizes once',()=>bw.executeJavaScript('video.paused'));
        assert.equal(await aw.executeJavaScript('video.paused'),true);
        assert.deepEqual(await aw.executeJavaScript('tapEvents'),['pause'],'double-click sends one pause, not three toggles');
        assert.equal(a.state().full,false,'double-click must not toggle fullscreen');
        await delay(350);await doubleClickVideo(aw);
        await until('double-click resumes and synchronizes',()=>bw.executeJavaScript('!video.paused'));
        assert.equal(await aw.executeJavaScript('video.paused'),false);
        assert.deepEqual(await aw.executeJavaScript('tapEvents'),['pause','play'],'second double-click sends one resume');
        await pointerClick(aw,'play');
        await until('bottom pause button synchronizes',()=>bw.executeJavaScript('video.paused'));
        await pointerClick(aw,'mute');
        assert.equal(await aw.executeJavaScript('video.muted'),true);
        assert.equal(await bw.executeJavaScript('video.muted'),false);
        await pointerClick(aw,'mute');
        const seekPoint=await aw.executeJavaScript(`(()=>{
            const r=seek.getBoundingClientRect();
            return {x:r.left+6+(r.width-12)*12.3/video.duration,y:r.top+r.height/2};
        })()`);
        const beforeSeek=await aw.executeJavaScript('video.currentTime');
        await aw.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...seekPoint});
        await until('hover decodes an independent preview frame',()=>aw.executeJavaScript('!document.getElementById("thumb").hidden'));
        assert.equal(await aw.executeJavaScript('video.currentTime'),beforeSeek,'hover must not move the main player');
        await until('friend playback indicator',()=>a.state().roomView.webContents.executeJavaScript('document.getElementById("peerPlayers").textContent.includes("已就绪")'));
        await aw.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...seekPoint});
        assert.equal(await aw.executeJavaScript('document.getElementById("elapsed").textContent'), '00:12');
        assert.equal(await aw.executeJavaScript('video.currentTime'),beforeSeek,'only preview during drag');
        await aw.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...seekPoint});
        try { await until('built-in peer receives pause and seek', () => bw.executeJavaScript('document.querySelector("video").paused && Math.abs(document.querySelector("video").currentTime-12)<1')); }
        catch(error){
            for(const c of [a,b])console.log('SYNC DIAGNOSTIC',await c.state().builtin.webContents.executeJavaScript('({state:window.__twBuiltin.state(),sample:window.__twDesktopPlayer?.sample()})'),await c.state().roomView.webContents.executeJavaScript('document.getElementById("mobilePlayerStatus").textContent'));
            throw error;
        }
        if(process.env.TW_SMOKE_ENHANCEMENT==='1'){
            await pointerClick(aw,'picture');
            const snapshot=()=>aw.executeJavaScript('JSON.stringify([video.currentSrc,video.currentTime,video.paused,video.playbackRate,levels.value])');
            const before=await snapshot(), pictures=[];
            const capture=async label=>{
                const image=await aw.capturePage(),{width,height}=image.getSize();
                if(label)fs.writeFileSync(path.join(output,'windows-picture-'+label+'.png'),image.toPNG());
                // At minimum width the settings popover covers the right side.
                // Compare only picture pixels, never the menu or its shadow.
                return image.crop({x:Math.floor(width*.1),y:Math.floor(height*.3),width:Math.floor(width*.4),height:Math.floor(height*.35)}).toBitmap();
            };
            for(const mode of ['off','efficiency','quality','ultra','off']){
                await aw.executeJavaScript(`enhancement.value='${mode}';enhancement.dispatchEvent(new Event('change'));true`);
                await until('local enhancement '+mode,async()=>{
                    const msg=await aw.executeJavaScript("document.getElementById('enhancement-status').textContent");
                    if(msg)throw Error(msg);
                    return aw.executeJavaScript(`document.body.classList.contains('enhanced')===${mode!=='off'}`);
                });
                assert.equal(await aw.executeJavaScript('twPlayer.getEnhancement()'),mode);
                assert.equal(await bw.executeJavaScript('enhancement.value'),'off','peer display should be independent');
                assert.equal(await snapshot(),before,'enhancement must not reload, seek, play or alter the source track');
                await delay(180);
                const pixels=await capture(mode);let bright=0;
                for(let i=0;i<pixels.length;i+=4)if(pixels[i]+pixels[i+1]+pixels[i+2]>60)bright++;
                assert.ok(bright>pixels.length/100,mode+' image must not go black');
                pictures.push(pixels);
                if(mode==='ultra'){
                    const point=await aw.executeJavaScript('(()=>{const r=document.getElementById("compare").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
                    const mouse=(type)=>aw.debugger.sendCommand('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
                    await mouse('mousePressed');await delay(180);
                    assert.ok((await capture('compare')).equals(pictures[0]),'hold reveals the same paused original frame');
                    await mouse('mouseReleased');await delay(180);
                    assert.ok((await capture('release')).equals(pixels),'release restores the same enhanced frame');
                    assert.equal(await snapshot(),before);
                    assert.equal(await aw.executeJavaScript('twPlayer.getEnhancement()'),'ultra');
                }
            }
            assert.ok(!pictures[1].equals(pictures[0]),'efficiency must render a different image');
            assert.ok(!pictures[2].equals(pictures[1]),'quality must render a different image than efficiency');
            assert.ok(!pictures[3].equals(pictures[2]),'restoration must visibly change the output');
            assert.ok(pictures[4].equals(pictures[0]),'off should restore the original paused picture');
            await aw.executeJavaScript("enhancement.value='efficiency';enhancement.dispatchEvent(new Event('change'));true");
            await until('efficiency restored',()=>aw.executeJavaScript("document.body.classList.contains('enhanced')"));
            await control(aw,'video.play()');
            await until('peer continues playing normally',()=>bw.executeJavaScript('!video.paused'));
            await until('enhanced media clock advances',()=>aw.executeJavaScript('video.currentTime>13'));
            assert.equal(await bw.executeJavaScript('enhancement.value'),'off');
            await aw.executeJavaScript("enhancement.value='off';enhancement.dispatchEvent(new Event('change'));true");
            await aw.executeJavaScript('window.__twBuiltin.dismissPicture()');
            console.log('Enhancement GPU smoke: original / S / VL / Restore+VL; hold and release preserve paused pixels, peer and media clock.');
        }
        await control(bw, 'speed.value="1.5";speed.dispatchEvent(new Event("change"));video.play()');
        await until('built-in reverse play and speed', () => aw.executeJavaScript('!document.querySelector("video").paused && document.querySelector("video").playbackRate===1.5'));
        await aw.executeJavaScript('video.preservesPitch=false;video.playbackRate=.9;true');
        await until('repair unexpected playback rate and pitch',()=>aw.executeJavaScript('video.preservesPitch && video.playbackRate===1.5 && !video.paused'));
        assert.ok(await bw.executeJavaScript('video.preservesPitch && video.playbackRate===1.5'));
        const syncedTime=await aw.executeJavaScript('video.currentTime');
        await until('receiving media at selected speed',()=>aw.executeJavaScript('video.currentTime>'+syncedTime+'+.5'));
        const beforeRetry=await aw.executeJavaScript(`(()=>{
            const before=video.currentTime;
            window.reloaded=false;
            video.addEventListener('loadedmetadata',()=>{window.reloaded=true;},{once:true});
            Object.defineProperty(video,'error',{value:{code:2},configurable:true});
            video.dispatchEvent(new Event('error'));delete video.error;
            return before;
        })()`);
        try{await until('local network recovery continues at the room position',async()=>{
            const other=await bw.executeJavaScript('video.paused ? -1 : video.currentTime');
            return aw.executeJavaScript('window.reloaded && !video.paused && video.playbackRate===1.5 && video.currentTime>'+beforeRetry+' && Math.abs(video.currentTime-('+other+'))<1.5');
        },15000);}catch(e){
            for(const w of [aw,bw])console.log('RETRY DIAGNOSTIC',await w.executeJavaScript('({reloaded:window.reloaded,paused:video.paused,speed:video.playbackRate,time:video.currentTime,state:window.__twBuiltin.state()})'));
            throw e;
        }
        console.log('RECOVERY PASS: network fault reloads the same film without resetting the room clock.');
        const room = a.state().roomView.webContents;
        await a.action('back');
        assert.equal(a.state().browsing,true);
        assert.equal(aw.isAudioMuted(),true);
        assert.equal(a.state().video.webContents.isAudioMuted(),true);
        await until('Back pauses the local player',()=>aw.executeJavaScript('video.paused'));
        const parkedTime=await aw.executeJavaScript('video.currentTime');
        await aw.executeJavaScript('video.play().catch(()=>{});true',true);
        await delay(1700);
        assert.ok(await aw.executeJavaScript('video.paused && Math.abs(video.currentTime-'+parkedTime+')<.5'),'autoplay cannot resume the hidden player');
        assert.ok(await bw.executeJavaScript('!video.paused && video.currentTime>'+parkedTime+'+1'),'the other viewer keeps playing');
        assert.equal(a.state().roomView.webContents,room);
        await a.action('return-video');
        assert.equal(aw.isAudioMuted(),false);
        assert.equal(a.state().video.webContents.isAudioMuted(),true);
        await until('rejoin at the current room position',async()=>{
            const t=await bw.executeJavaScript('video.currentTime');
            return aw.executeJavaScript('!video.paused && Math.abs(video.currentTime-'+t+')<1.5');
        });
        console.log('BACK PASS: local video stays paused, peer keeps playing, explicit return resyncs.');
        if(process.env.TW_SMOKE_ROOM_DESIGN_ONLY==='1'){
            await require('./room-design-smoke.cjs').run({client:a,peer:b,server,output,until});
            return;
        }
        async function checkBar(name){
            await aw.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:70,y:100});
            await delay(230);
            const state=await aw.executeJavaScript(`(()=>{
                const bar=document.querySelector('footer'),r=bar.getBoundingClientRect();
                return [!video.controls && video.clientHeight===innerHeight, getComputedStyle(bar).opacity,
                    r.bottom===innerHeight,document.querySelector('.toolbar').scrollWidth<=bar.clientWidth,
                    document.getElementById('seek').getBoundingClientRect().bottom<=document.getElementById('play').getBoundingClientRect().top+1];
            })()`);
            assert.deepEqual(state,[true,'1',true,true,true],name);
            fs.writeFileSync(path.join(output,'windows-builtin-'+name+'.png'),(await aw.capturePage()).toPNG());
        }
        assert.ok(await a.win.webContents.executeJavaScript('document.getElementById("discover").hidden && document.getElementById("fullscreen").hidden'));
        await checkBar('toolbar');
        a.win.setContentSize(980,680);
        await checkBar('toolbar-small');
        a.win.setContentSize(1360,850);
        await delay(2700);
        assert.equal(await aw.executeJavaScript('getComputedStyle(document.querySelector("footer")).opacity'),'0');
        await pointerClick(aw,'picture');
        const pictureOpen=()=>aw.executeJavaScript('!!document.querySelector(":popover-open")');
        await until('windowed picture settings',pictureOpen);
        assert.equal(await aw.executeJavaScript('document.getElementById("source-level").hidden'),true);
        await aw.executeJavaScript('window.__twBuiltin.dismissPicture()');
        await pointerClick(aw,'player-fullscreen');
        await until('video control fullscreen',()=>a.state().full && a.win.isFullScreen());
        await delay(500); // Native Windows fullscreen transition is asynchronous.
        await pointerClick(aw,'player-fullscreen');
        try { await until('video control exit fullscreen',()=>!a.state().full); }
        catch (error) { console.log('FULLSCREEN STATE',a.state().full,a.win.isFullScreen(),await aw.executeJavaScript('!!document.fullscreenElement'));throw error; }
        await a.toggleFullscreen(true);
        assert.equal(a.state().builtin.getBounds().y, 0);
        assert.equal(a.state().builtin.getBounds().height, a.win.getContentSize()[1]);
        await doubleClickVideo(aw);
        await until('fullscreen double-click pauses peer',()=>bw.executeJavaScript('video.paused'));
        assert.equal(await aw.executeJavaScript('video.paused'),true);
        assert.equal(a.state().full,true,'double-click must stay in fullscreen');
        await delay(350);await doubleClickVideo(aw,true);
        await until('fullscreen double-click resumes peer',()=>bw.executeJavaScript('!video.paused'));
        assert.equal(await aw.executeJavaScript('video.paused'),false);
        assert.equal(a.state().full,true);
        await aw.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:300,y:350});
        await checkBar('toolbar-full');
        await pointerClick(aw,'picture');
        await until('fullscreen picture menu',pictureOpen);
        await pointerClick(aw,'fit');
        await until('crop active',()=>aw.executeJavaScript('video.style.objectFit==="cover"'));
        await aw.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        await aw.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        await until('escape closes menu only',async()=>!await pictureOpen());
        assert.equal(a.state().full,true);
        await aw.executeJavaScript("document.getElementById('picture').focus()");
        await delay(2800);
        assert.equal(await aw.executeJavaScript('getComputedStyle(document.querySelector("footer")).opacity'),'0','mouse focus must not pin fullscreen controls');
        await aw.executeJavaScript("video.addEventListener('mousemove', e=>e.stopPropagation(), {once:true});true");
        await aw.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:320,y:210});
        await until('fullscreen movement wakes dismissed controls',()=>aw.executeJavaScript('getComputedStyle(document.querySelector("footer")).opacity==="1"'));
        await checkBar('toolbar-full-wake');
        assert.ok(await aw.executeJavaScript('document.documentElement.scrollHeight<=innerHeight+1 && document.documentElement.scrollWidth<=innerWidth+1'),'no fullscreen scrollbar');
        await aw.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
        await aw.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
        await delay(2800);
        assert.equal(await aw.executeJavaScript('getComputedStyle(document.querySelector("footer")).opacity'),'1','keyboard-focused controls remain accessible');
        await aw.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:80,y:80});await delay(2800);
        assert.equal(await aw.executeJavaScript('getComputedStyle(document.querySelector("footer")).opacity'),'0','pointer movement exits keyboard mode');
        await a.toggleFullscreen(false);
        fs.writeFileSync(path.join(output,'windows-builtin-player.png'), (await aw.capturePage()).toPNG());
        if(process.env.TW_SMOKE_ROOM_DESIGN==='1')await require('./room-design-smoke.cjs').run({client:a,server,output,until});
        await a.action('original');
        assert.equal(a.state().builtin, null); assert.equal(a.state().roomView.webContents, room);
        assert.equal(a.state().video.webContents.isAudioMuted(), false);
        const old = (await candidates(a))[0].id;
        await until('original reattached',()=>!!a.state().selected);
        await a.state().selected.frame.executeJavaScript('window.__twDesktopPlayer.focus=()=>{window.testFocusWaiting=true;return new Promise(resolve=>setTimeout(()=>resolve(true),400))};true');
        const staleOpen = a.action({type:'play-media',id:old});
        await until('source transition pending',()=>a.state().video.webContents.executeJavaScript('window.testFocusWaiting===true'));
        await a.action({type:'source',source:fixture+'/next'});
        assert.equal((await staleOpen).ok,false);
        assert.equal(a.state().builtin,null);
        assert.equal(a.state().video.getVisible(),false,'manual web mode must not carry over to the next episode');
        await until('new page loaded', () => !a.state().video.webContents.isLoadingMainFrame());
        assert.equal((await a.action({type:'play-media',id:old})).ok,false);
        // The trusted player presents an error, never claims a 403 is playing.
        await bw.executeJavaScript('window.__twBuiltin.load({url:"https://media.example.com/broken.mp4",kind:"mp4"})');
        await until('403 error visible', () => bw.executeJavaScript('!!window.__twBuiltin.state().error'));
        assert.equal(b.state().video.getVisible(),false,'a decoder error must not reveal the website');
        await a.action({type:'source',source:'https://v.qq.com/example'});
        await until('web-only gate without loading the site',async()=>a.state().video.webContents.getURL()==='about:blank'
            && !a.state().video.getVisible() && await a.win.webContents.executeJavaScript('!placeholder.hidden && gateText.textContent.includes("原网页")'));
        assert.equal(a.state().selected,null);
        await a.action('original');
        await until('explicit action reveals the original',()=>a.state().video.getVisible() && a.state().video.webContents.getURL()==='https://v.qq.com/example');
        console.log('BUILTIN PASS: MP4 decode, solo advance, two-peer seek/pause/play/speed, isolated session, native and F11 fullscreen, actual mouse focus auto-hides, keyboard focus stays visible, no fullscreen scrollbar, original-page fallback, stale candidate/racing navigation rejection, 403 message.');
        if (process.env.TW_SMOKE_LIVE_MEDIA === '1') {
            // Real network media: an openly published trailer and HLS.js' public
            // demo. This does not validate third-party film catalogues.
            b.close(); a.close();
            const mp4 = 'https://media.w3.org/2010/05/sintel/trailer.mp4';
            for (const item of [{url:mp4,kind:'mp4'}, {url:'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',kind:'hls'}]) {
                const live = await createDesktop({server,testSource:'http://127.0.0.1:',visible:false}); clients.push(live);
                await live.start({nickname:'live-test',room:'live-media-'+item.kind,source:server+'/discover',consent:true});
                await live.state().video.webContents.session.setProxy({mode:'direct'});
                await live.state().mediaSession.setProxy({mode:'direct'});
                await live.action({type:'source',source:item.url});
                let list = [];
                await until('real '+item.kind+' candidate', async () => { list = await candidates(live); return list.length > 0; }, 30000);
                assert.equal((await live.action({type:'play-media',id:list[0].id})).ok,true);
                const wc = live.state().builtin.webContents;
                wc.on('console-message', (_event, _level, message) => console.log('LIVE CONSOLE:',message));
                wc.session.webRequest.onErrorOccurred(details => console.log('LIVE REQUEST:', new URL(details.url).pathname, details.error));
                wc.debugger.attach('1.3'); await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
                await until('real '+item.kind+' decoded', async () => {
                    const state = await wc.executeJavaScript('window.__twBuiltin.state()');
                    if (state.error) throw new Error(item.kind+': '+state.error);
                    return state.ready;
                }, 30000);
                await until('live bridge connected', () => live.state().selected?.frame.url === 'tw-app://desktop/player.html');
                await until('live room ready', () => live.state().roomView.webContents.executeJavaScript('document.querySelector("#mobilePlayerStatus").textContent.includes("同步已连接")'));
                await control(wc,'document.querySelector("video").play()');
                try {
                    const start = await wc.executeJavaScript('document.querySelector("video").currentTime');
                    await until('real '+item.kind+' advancing', () => wc.executeJavaScript(`document.querySelector("video").currentTime>${start+2} && !document.querySelector("video").paused`), 15000);
                } catch (error) {
                    console.log('LIVE FAILED STATE:',await wc.executeJavaScript('(()=>{const v=document.querySelector("video");return {time:v.currentTime,duration:v.duration,paused:v.paused,ready:v.readyState,seeking:v.seeking,error:v.error?.code,buffer:Array.from({length:v.buffered.length},(_,i)=>[v.buffered.start(i),v.buffered.end(i)])}})()'));
                    console.log('LIVE ROOM:',await live.state().roomView.webContents.executeJavaScript('document.querySelector("#mobilePlayerStatus").textContent'));
                    throw error;
                }
                if (item.kind === 'hls') {
                    assert.ok(await wc.executeJavaScript('document.querySelector("#levels").options.length>2'));
                    await control(wc,'document.querySelector("video").currentTime=30');
                    await until('real HLS seeking resumes',()=>wc.executeJavaScript('document.querySelector("video").currentTime>32 && !document.querySelector("video").paused'),20000);
                }
                console.log('LIVE '+item.kind.toUpperCase()+' PASS: real remote video decoded and advanced.');
                fs.writeFileSync(path.join(output, 'windows-live-'+item.kind+'.png'), (await wc.capturePage()).toPNG());
                live.close();
            }
        }
    } finally { for (const client of clients) if (!client.win.isDestroyed()) client.close(); }
};
