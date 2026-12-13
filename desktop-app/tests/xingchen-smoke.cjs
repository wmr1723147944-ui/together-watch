'use strict';
// All pages, scripts and HLS segments are local. The player lives inside a
// separate origin; a prefetch and a smaller video must not win the handoff.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
exports.run=async options=>{
    await check(options,false);
    await check(options,true);
};
async function check({createDesktop,server,until},verify){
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
        await c.start({nickname:'fixture',consent:true,room:verify?'xingchen-verify':'xingchen-local',source:server+'/discover'});
        const source=c.state().video.webContents;
        const html=body=>new Response(body,{headers:{'content-type':'text/html'}});
        let pageLoads=0;
        const page='https://www.xingchenys.com/watch/9129-6-6/';
        await source.session.protocol.handle('https',req=>{
            const u=new URL(req.url);
            if(u.href===page && ++pageLoads===1 && verify)return new Response('<title>Just a moment...</title><form id="challenge-form"></form>',
                {status:403,headers:{'content-type':'text/html'}});
            if(u.host==='www.xingchenys.com')return html(`<style>body{margin:0}</style>
                <iframe style="width:100%;height:90vh" src="https://player.example.com/frame"></iframe>`);
            if(u.host!=='player.example.com')return new Response('',{status:404});
            if(u.pathname==='/frame')return html(`<style>body{margin:0}video{width:100%;height:100%}</style>
                <video muted autoplay id="feature"></video>
                <video muted autoplay id="promo" style="position:fixed;top:0;width:160px;height:90px"></video>
                <video muted id="preload"></video>
                <script src="/hls.js"></script><script>
                fetch('/trailer.m3u8');
                const engine=new Hls({enableWorker:false});
                engine.loadSource('/index.m3u8');engine.attachMedia(feature);
                const ad=new Hls({enableWorker:false});
                ad.loadSource('/promo.m3u8');ad.attachMedia(promo);
                const next=new Hls({enableWorker:false});
                next.loadSource('/next.m3u8');next.attachMedia(preload);
                </script>`);
            if(u.pathname==='/hls.js')return new Response(fs.readFileSync(path.resolve(__dirname,'../../static/vendor/hls-1.5.18.min.js')),{headers:{'content-type':'text/javascript'}});
            return resource(req.url.replace(/\/(?:promo|next)\.m3u8/,'/index.m3u8'));
        });
        await c.action({type:'source',source:page});
        if(verify){
            await until('explicit verification prompt',()=>c.win.webContents.executeJavaScript('gateText.textContent.includes("验证")'));
            assert.equal(c.state().video.getVisible(),false);
            await c.action('original');
            assert.equal(c.state().video.getVisible(),true);
            assert.equal(pageLoads,1,'must not reload a pending verification');
            await source.loadURL(page);
        }
        const frame=()=>source.mainFrame.framesInSubtree.find(f=>f.url==='https://player.example.com/frame');
        await until('source frame decodes',()=>frame()?.executeJavaScript('feature.readyState>=2 && feature.duration>=120 && promo.duration>=120 && preload.duration>=120 && preload.paused'));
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
        assert.equal(transfers[0],'https://player.example.com/index.m3u8');
        assert.ok(transfers.every(url=>!/trailer|promo|next/.test(url)));
        assert.ok(source.isAudioMuted() && !c.state().video.getVisible());
        assert.equal(await frame().executeJavaScript('feature.paused'),true);
        assert.ok(await frame().executeJavaScript('feature.play().catch(()=>{});new Promise(ok=>setTimeout(()=>ok(feature.paused && promo.paused),300))'),
            'delayed page autoplay must not run underneath the independent player');
        await c.action('original');
        await until('explicit original releases the hold',()=>frame().executeJavaScript('!window.__twMediaHold'));
        assert.ok(c.state().video.getVisible() && !source.isAudioMuted());
        console.log('XINGCHEN PASS: nested HLS, no prefetch handoff, source paused and room playing.');
    }finally{c.close();}
};
