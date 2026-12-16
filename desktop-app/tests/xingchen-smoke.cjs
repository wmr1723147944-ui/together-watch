'use strict';
// All pages, scripts and HLS segments are local. The player lives inside a
// separate origin; a prefetch and a smaller video must not win the handoff.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const policy=require('../src/policy.cjs');
exports.run=async options=>{
    for (const selection of [
        'pkavi/514960/2-6','xingchen/9129/6-6','233dm/0123456789abcdef01234567/1-2',
        'cupfox/12/ep2','yhdmoe/12/EP2','blender/12345678-1234-1234-1234-123456789abc/video'
    ]) {
        await check(options,selection,false);
        if(selection.startsWith('xingchen/')){
            await check(options,selection,false,false,true);
            await check(options,selection,false,true);
        }
        if (/^(pkavi|xingchen)\//.test(selection)) await check(options,selection,true);
    }
};
async function check({createDesktop,server,until},selection,verify,assist=false,lazy=false){
    const dir=process.env.TW_HLS_FIXTURE||path.resolve(__dirname,'../../.review-artifacts/handoff-hls');
    const resource=url=>{
        const name=path.basename(new URL(url).pathname);
        if(!/^(index\.m3u8|part-\d+\.ts)$/.test(name))return new Response('',{status:404});
        return new Response(fs.readFileSync(path.join(dir,name)),{headers:{'content-type':name.endsWith('.ts')?'video/mp2t':'application/vnd.apple.mpegurl'}});
    };
    const transfers=[];
    const testMediaFetch=async url=>{
        transfers.push(url);
        const r=resource(url);
        return {url,status:r.status,headers:Object.fromEntries(r.headers),body:r.body};
    };
    const c=await createDesktop({server,visible:false,testMediaFetch});
    try {
        const shell=c.win.webContents, errors=[];
        if(assist)shell.on('console-message',(_event,detail)=>{
            if(['warning','error'].includes(detail.level))errors.push(detail.message);
        });
        const link=server+'/discover/play/'+selection;
        const {page}=policy.playSelection(link,server);
        await c.start({nickname:'fixture',consent:true,room:'source-fixture',source:server+'/discover'});
        const html=body=>new Response(body,{headers:{'content-type':'text/html'}});
        let pageLoads=0;
        await c.state().video.webContents.session.protocol.handle('https',req=>{
            const u=new URL(req.url);
            const isPage=u.href.split('#')[0]===page.split('#')[0];
            if(isPage && ++pageLoads===1 && verify)return new Response('<title>Just a moment...</title><form id="challenge-form"></form>',
                {status:403,headers:{'content-type':'text/html'}});
            if(isPage)return html(`<style>body{margin:0}</style>
                <span class="play-btn on" ep_slug="ep2"></span>
                <a class="my-episode disabled" play_ep="EP2"></a>
                <iframe style="width:100%;height:90vh" src="https://player.example.com/frame"></iframe>`);
            if(u.host!=='player.example.com')return new Response('',{status:404});
            if(u.pathname==='/frame')return html(`<style>body{margin:0}video{width:100%;height:100%}</style>
                <video muted autoplay id="feature"></video>
                <video muted autoplay id="promo" style="position:fixed;top:0;width:160px;height:90px"></video>
                <video muted id="preload"></video>
                <script src="/hls.js"></script><script>
                fetch('/trailer.m3u8');
                window.startEpisode=()=>{
                const engine=new Hls({enableWorker:false});
                engine.loadSource('/index.m3u8');engine.attachMedia(feature);
                const ad=new Hls({enableWorker:false});
                ad.loadSource('/promo.m3u8');ad.attachMedia(promo);
                const next=new Hls({enableWorker:false});
                next.loadSource('/next.m3u8');next.attachMedia(preload);
                ${selection.startsWith('xingchen/') && !verify ? `
                    // The library is private; only the currently selected source
                    // on a Video.js-style tech identifies the real playlist.
                    window.Hls=undefined;
                    window.videojs={getPlayers:()=>({main:{
                        tech:()=>({el:()=>feature}),currentSource:()=>({src:'/index.m3u8',type:'application/x-mpegURL'})
                    }})};
                ` : ''}
                };
                ${lazy || assist?`
                    feature.autoplay=false;
                    feature.muted=false;
                    preload.hidden=true;
                    window.attachStream=()=>{
                        window.waitingStream=new MediaSource();
                        feature.src=URL.createObjectURL(waitingStream);
                    };
                    feature.addEventListener('play',()=>{
                        window.startedWithoutGesture=!navigator.userActivation.hasBeenActive;
                        preload.hidden=false;
                        feature.autoplay=true;
                        startEpisode();
                    },{once:true});
                    ${lazy?'attachStream();':''}
                `:'startEpisode();'}
                </script>`);
            if(u.pathname==='/hls.js')return new Response(fs.readFileSync(path.resolve(__dirname,'../../static/vendor/hls-1.5.18.min.js')),{headers:{'content-type':'text/javascript'}});
            return resource(req.url.replace(/\/(?:promo|next)\.m3u8/,'/index.m3u8'));
        });
        const started=await c.start({nickname:'fixture',consent:true,source:link});
        assert.ok(started.ok,selection+': '+started.error);
        const source=c.state().video.webContents;
        if(verify){
            await until('explicit verification prompt',()=>c.win.webContents.executeJavaScript('gateText.textContent.includes("验证")'));
            assert.equal(c.state().video.getVisible(),false);
            await c.action('original');
            assert.equal(c.state().video.getVisible(),true);
            assert.equal(pageLoads,1,'must not reload a pending verification');
            await source.loadURL(page);
        }
        const frame=()=>source.mainFrame.framesInSubtree.find(f=>f.url==='https://player.example.com/frame');
        if(lazy){
            await until('automatic start in a muted child without any click',()=>frame()?.executeJavaScript('window.startedWithoutGesture===true'),15000);
            assert.ok(source.isAudioMuted() && !c.state().video.getVisible());
        }
        if(assist){
            assert.equal(shell.getURL(),policy.APP_ORIGIN+'/index.html');
            assert.ok(c.win.getTitle().endsWith(require('../package.json').version));
            await until('automatic gate visible',()=>shell.executeJavaScript('!placeholder.hidden && !!gateText.innerText'));
            assert.equal(await shell.executeJavaScript('!!document.getElementById("gateAssist")'),false);
            if(process.env.TW_SMOKE_CAPTURE==='1'){
                const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'tw-gate-'));
                const file=path.join(dir,'gate.png');
                fs.writeFileSync(file,(await shell.capturePage()).toPNG());
                console.log('Gate screenshot:',file);
            }
            await until('same document becomes visible without pressing any button',()=>c.state().video.getVisible() && !source.isAudioMuted(),15000);
            assert.equal(pageLoads,1);
            // The site supplies the stream late, after its player is visible.
            // Neither the shell nor the web player receives a user gesture.
            await frame().executeJavaScript('attachStream()');
            await until('a late paused player starts without clicking the page',()=>frame()?.executeJavaScript('window.startedWithoutGesture===true'),10000);
            assert.equal(pageLoads,1);
        }
        await until(selection+' source frame decodes',()=>frame()?.executeJavaScript('feature.readyState>=2 && feature.duration>=120 && promo.duration>=120 && preload.duration>=120 && preload.paused'));
        if(verify){
            await until('resume option',()=>c.win.webContents.executeJavaScript('!document.getElementById("resume-builtin").hidden'));
            await c.win.webContents.executeJavaScript('document.getElementById("resume-builtin").click()');
        }
        try{await until('nested HLS opens automatically',()=>!!c.state().builtin,15000);}
        catch(e){
            console.log('fixture',await frame()?.executeJavaScript('({ready:feature.readyState,playing:!feature.paused,bindings:window.__twMediaBindings?.read(feature),hasObserver:!!window.__twMediaBindings,hasEngine:!!window.Hls,size:[feature.clientWidth,feature.clientHeight],visible:feature.checkVisibility()})'),
                await c.win.webContents.executeJavaScript('({gate:gateText.innerText,choices:mediaChoices.innerText})'));
            throw e;
        }
        const wc=c.state().builtin.webContents;
        assert.equal(pageLoads,verify?2:1,'do not reload the playing episode when resuming');
        wc.debugger.attach('1.3');
        await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
        await until('room starts decoded feature without a second click',()=>wc.executeJavaScript('!video.paused && video.currentTime>0.5 && window.__twBuiltin.state().ready'));
        if(assist){
            assert.equal(await shell.executeJavaScript('placeholder.hidden'),true);
            assert.deepEqual(errors,[]);
        }
        assert.equal(transfers[0],'https://player.example.com/index.m3u8');
        assert.ok(transfers.every(url=>!/trailer|promo|next/.test(url)));
        assert.doesNotMatch(await c.win.webContents.executeJavaScript('mediaChoices.textContent'),/trailer|promo|next/);
        assert.ok(source.isAudioMuted() && !c.state().video.getVisible());
        assert.equal(await frame().executeJavaScript('feature.paused'),true);
        assert.ok(await frame().executeJavaScript('feature.play().catch(()=>{});new Promise(ok=>setTimeout(()=>ok(feature.paused && promo.paused),300))'),
            'delayed page autoplay must not run underneath the independent player');
        await c.action('original');
        await until('explicit original releases the hold',()=>frame().executeJavaScript('!window.__twMediaHold'));
        assert.ok(c.state().video.getVisible() && !source.isAudioMuted());
        if(selection.startsWith('cupfox/') || selection.startsWith('yhdmoe/')){
            await source.executeJavaScript("document.querySelector('.play-btn').classList.remove('on');document.querySelector('.my-episode').classList.remove('disabled')");
            await c.action('resume-builtin');
            assert.ok(c.state().video.getVisible() && !source.isAudioMuted(),'wrong episode must not be adopted even at the same URL');
        }
        console.log(selection,lazy?'automatic lazy start':assist?'web-start':verify?'verification':'automatic','PASS: nested HLS, no prefetch handoff, source paused and room playing.');
    }finally{c.close();}
};
