'use strict';
// Real Chromium media elements + public-style DOM. All responses are local fixtures.
const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const root=path.resolve(__dirname,'../..'),asset=n=>fs.readFileSync(path.join(root,n),'utf8');
let win;
app.setPath('userData',path.join(app.getPath('temp'),'tw-episode-handoff-'+process.pid));
async function until(name,fn){const end=Date.now()+12000;while(Date.now()<end){if(await fn())return;await delay(100);}throw Error('Timeout: '+name);}
async function run(){
    const media=fs.readFileSync(path.join(root,'.review-artifacts/desktop-smoke/inline-150s.mp4'));
    win=new BrowserWindow({show:false,width:900,height:500,webPreferences:{offscreen:true,backgroundThrottling:false,nodeIntegration:false,contextIsolation:true,partition:'episode-handoff-'+process.pid}});
    const wc=win.webContents,js=c=>wc.executeJavaScript(c);
    const frames=require('./java-player-script.cjs')('frames');
    const sample=require('./java-player-script.cjs')('surfaceSample');
    await wc.session.protocol.handle('https',request=>{
        const u=new URL(request.url);
        const html=body=>new Response('<!doctype html><script>'+frames+'</script>'+body,{headers:{'Content-Type':'text/html'}});
        if(u.host==='www.xingchenys.com')return html('<iframe width="700" height="400" src="https://www.pkavi.com/embed"></iframe>');
        if(u.host==='www.pkavi.com' && u.pathname==='/embed')return html('<video style="width:640px;height:360px" preload="auto" muted src="/current.mp4"></video>');
        if(!['www.kanju.ai','www.pkavi.com','www.233dm.com','www.cupfox.in','yhdmoe.com'].includes(u.host))throw Error('Unexpected external request');
        if(u.pathname.endsWith('.mp4') || u.pathname==='/movie'){
            const range=/bytes=(\d+)-(\d*)/.exec(request.headers.get('range')||'');
            const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),media.length-1):media.length-1;
            return new Response(media.subarray(start,end+1),{status:range?206:200,headers:{'Content-Type':'video/mp4','Accept-Ranges':'bytes',
                'Content-Length':String(end-start+1),...(range?{'Content-Range':`bytes ${start}-${end}/${media.length}`}:{})}});
        }
        return new Response(`<!doctype html><h1>本地切集回归测试</h1>
            <video controls preload="auto" style="width:640px;height:360px" src="/last.mp4"></video>
            <button data-directory-episode="five" title="第5集">5</button>
            <button data-directory-episode="last" title="第30集" class="movie-button-primary">30</button>
            <script>window.selectEpisode=id=>{document.querySelectorAll('button').forEach(b=>b.classList.toggle('movie-button-primary',b.dataset.directoryEpisode===id));};
            document.querySelectorAll('button').forEach(b=>b.onclick=()=>selectEpisode(b.dataset.directoryEpisode));</script>`,{headers:{'Content-Type':'text/html; charset=utf-8'}});
    });
    await win.loadURL('https://www.kanju.ai/player/drama?episode=five');
    await until('default episode metadata',()=>js('document.querySelector("video").duration>=120'));
    await js(asset('static/js/catalog-adapters.js')+';'+asset('android-app/app/src/main/assets/android-web-sync.js')+';'+asset('android-app/app/src/main/assets/episode-media-guard.js'));
    const productionScript=require('./java-player-script.cjs')({source:'kanju',item:'drama',episode:'ep-five'});
    const broken=productionScript.replace('function(){return (\n','function(){return ').replace('\n);})',';})');
    await assert.rejects(()=>js(broken),'0.3.35/36 bare return followed by asset comment/newline loses the scan');
    const scan=()=>js(productionScript);
    assert.equal((await scan()).episodeMatched,false);
    assert.equal(await js('window.__twAndroidPage.confirm("kanju","ep-five")'),false);
    assert.equal(await js('window.__twAndroidPage.confirm("kanju","ep-five")'),true);
    await delay(1650);assert.equal((await scan()).candidates.length,0,'UI is fifth but final-episode media must not escape');
    await js('document.querySelector("video").src="/fifth.mp4"');
    await until('requested media metadata',()=>js('document.querySelector("video").currentSrc.endsWith("/fifth.mp4")&&document.querySelector("video").readyState>=1'));
    assert.equal((await scan()).episodeSettled,false);await delay(1650);
    assert.equal((await scan()).candidates[0].url,'https://www.kanju.ai/fifth.mp4');
    // The source changes again between detection and the native handoff.
    await js('selectEpisode("last");document.querySelector("video").src="/last.mp4"');
    assert.equal((await scan()).episodeMatched,false,'final handoff must reject the late default restore');
    await js('selectEpisode("five");document.querySelectorAll("button").forEach(b=>b.classList.add("movie-button-primary"))');
    assert.equal((await scan()).episodeMatched,false,'ambiguous mobile/desktop directory markers');
    for(const [source,item,episode,url,marker] of [
        ['pkavi','12','1-2','https://www.pkavi.com/py/12-1-2.html',''],
        ['233dm','0123456789abcdef01234567','1-2','https://www.233dm.com/anime/0123456789abcdef01234567/play/1/2.html',''],
        ['cupfox','12','ep2','https://www.cupfox.in/vod-detail/12.html','<span class="play-btn on" ep_slug="ep2">第2集</span>'],
        ['yhdmoe','12','EP2','https://yhdmoe.com/watch/12','<a class="my-episode disabled" play_ep="EP2">第2集</a>']
    ]) {
        await win.loadURL(url);await js('document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(marker)+')');
        await until(source+' decoded metadata',()=>js('document.querySelector("video").readyState>=1'));
        const code=require('./java-player-script.cjs')({source,item,episode});
        assert.equal((await js(code)).episodeMatched,true,source);await delay(1650);
        assert.equal((await js(code)).candidates.length,1,source+' production scan');
        if(source==='pkavi'){
            await js(`(async()=>{
                const v=document.querySelector('video');v.muted=true;
                const next=document.createElement('video');next.preload='auto';next.style.cssText=v.style.cssText;
                next.src='/next.mp4';document.body.appendChild(next);
                await v.play();return true;
            })()`);
            await until('episode playing beside paused preload',()=>js('document.querySelector("video").currentTime>.2 && document.querySelectorAll("video")[1].duration>=120'));
            await js(code);await delay(1650);
            const resolved=await js(code);
            assert.equal(resolved.longFormPlayers,1);
            assert.equal(resolved.candidates.length,1);
            assert.equal(resolved.candidates[0].url,await js('document.querySelector("video").currentSrc'));
            await js(frames);
            const claim='window.__twSurface.probe('+JSON.stringify({source,item,episode})+')';
            assert.equal(await js(claim),false,'two full-size players must not be cropped');
            await js(`(async()=>{
                document.querySelectorAll('video')[1].remove();
                const v=document.querySelector('video');
                v.src=URL.createObjectURL(await (await fetch('/current.mp4')).blob());
                v.classList.add('video-ad');await v.play();return true;
            })()`);
            assert.equal(await js(claim),false,'do not adopt a pre-roll');
            await js('document.querySelector("video").classList.remove("video-ad")');
            await js(`document.body.insertAdjacentHTML('beforeend','<iframe style="display:none"></iframe>')`);
            await js(code);await delay(1650);
            const stable=await js(code);
            assert.equal(stable.readyBlobPlayers,1);
            assert.equal(stable.surfaceReady,true);
            await until('top-level blob is selected',()=>js(claim));
            assert.equal((await js(sample)).active,true);
            assert.equal(await js('getComputedStyle(document.querySelector("h1")).visibility'),'hidden');
            await js('window.__twSurface.park()');
            assert.equal(await js('document.querySelector("video").paused'),true);
            await js('document.querySelector("iframe").style.display="block"');
            assert.equal(await js(sample),null,'visible second frame revokes adoption');
            await js('window.__twSurface.stop()');
            assert.equal(await js('getComputedStyle(document.querySelector("h1")).visibility'),'visible');
        }
    }
    await win.loadURL('https://www.xingchenys.com/watch/123-2-6/');
    const probe=require('./java-player-script.cjs')({source:'xingchen',item:'123',episode:'2-6'});
    let found;
    await until('verified cross-origin media fingerprint',async()=>{ found=await js(probe);return found.candidates?.length===1; });
    const evidence=found.candidates[0];
    assert.equal(evidence.active,false,'paused preloads must not claim a manual start');
    assert.equal(evidence.url,'tw-frame:'+require('node:crypto').createHash('sha256').update(evidence.salt+'https://www.pkavi.com/current.mp4').digest('hex'));
    assert.ok(!JSON.stringify(found).includes('current.mp4'),'no frame URL may reach the parent');
    const frame=wc.mainFrame.frames[0], child=code=>frame.executeJavaScript(code);
    await child('document.querySelector("video").play().then(()=>true)');
    await until('playback evidence reaches the room',async()=>{
        const row=(await js(probe)).candidates[0];
        return row?.active && row.position>0;
    });
    await child('document.querySelector("video").src="/movie"');
    await until('decoded extensionless embedded episode',async()=>{
        const row=(await js(probe)).candidates[0];
        return row?.progressive===true && row.url==='tw-frame:'+require('node:crypto').createHash('sha256').update(row.salt+'https://www.pkavi.com/movie').digest('hex');
    });
    await child(`(async()=>{const v=document.querySelector('video');
        v.src=URL.createObjectURL(await (await fetch('/current.mp4')).blob());await v.play();return true;})()`);
    const claim='window.__twSurface.probe({source:"xingchen",item:"123",episode:"2-6"})';
    assert.equal(await js(claim),false,'cannot claim on the first scan');
    await until('stable decoded blob in one direct iframe',()=>js(claim));
    assert.equal(await js(claim.replace('2-6','2-7')),false,'not transferable to another episode');
    assert.equal(await child('document.querySelector("video").controls'),true);
    assert.equal(await js('getComputedStyle(document.querySelector("iframe")).position'),'fixed');
    let timing;
    await until('room receives a timing sample',async()=>{timing=await js(sample);return timing?.active && timing.ready;});
    assert.ok(!JSON.stringify(timing).includes('blob:'));
    const picture=asset('android-app/app/src/main/assets/web-picture.js');
    assert.equal(await js(picture+'("quality")'),true);
    assert.match(await js('getComputedStyle(document.querySelector("iframe")).filter'),/contrast/);
    await js(picture+'("off")');
    assert.equal(await js('getComputedStyle(document.querySelector("iframe")).filter'),'none');
    // Android keeps probing after a blob surface was adopted. Only a manifest
    // bound to this exact playing video can supply a fresh handoff sample.
    const live='if(window.__twSurface?.valid()){'+probe+'}else{null;}';
    await child('window.hls={media:document.querySelector("video"),url:"https://www.pkavi.com/live.m3u8"};true');
    let first;
    await until('late bound manifest after compatibility playback',async()=>{
        const row=(await js(live))?.candidates[0];
        if(!row?.active || !row.attached || row.mime!=='application/x-mpegURL')return false;
        first=row;return true;
    });
    await until('the same manifest is advancing',async()=>{
        const row=(await js(live))?.candidates[0];
        return row?.url===first.url && row.salt===first.salt && row.position>first.position && row.frameSample>first.frameSample;
    });
    await child('delete window.hls');
    const bar='document.querySelector("[data-tw-playback-bar]")?.shadowRoot.querySelector("div")';
    await js('window.__twSurface.fullscreen(true)');
    await until('Android embedded controls',()=>child(bar+'?.offsetHeight>0'));
    await until('Android controls expire',async()=>{await js(sample);return child(bar+'?.offsetHeight===0');});
    await child('document.querySelector("video").dispatchEvent(new PointerEvent("pointerup",{pointerType:"touch",bubbles:true}))');
    assert.ok(await child(bar+'?.offsetHeight>0'),'tap wakes the entire controls row');
    await js('window.__twSurface.fullscreen(false)');
    await until('return to embedded controls',()=>child('!document.querySelector("[data-tw-playback-bar]") && document.querySelector("video").controls'));
    assert.equal(await js('window.__twSurface.control("attach")'),true);
    assert.equal(await js('window.__twSurface.control("speed",1.75)'),true);
    await until('Android speed reaches the remote decoder and the room',async()=>{
        const report=await js(sample);
        return report?.events?.some(e=>e.type==='speed' && e.speed===1.75) &&
            await child('!document.querySelector("video").controls && document.querySelector("video").playbackRate===1.75');
    });
    const before=await child('document.querySelector("video").currentTime');
    const started=Date.now();
    await delay(850);
    const speed=(await child('document.querySelector("video").currentTime')-before)*1000/(Date.now()-started);
    assert.ok(speed>1.4 && speed<2.1,'measured video speed: '+speed);
    console.log('PASS Android verified web playback: measured '+speed.toFixed(2)+'x, no duplicate controls.');
    const state={session:timing.session,id:1,type:'state',seek:true,time:25,playing:false,speed:1,issuedAt:Date.now()};
    await js('window.__twAndroidPage.apply('+JSON.stringify(state)+')');
    await until('room pause and seek hit the selected decoder',()=>child('document.querySelector("video").paused && Math.abs(document.querySelector("video").currentTime-25)<0.5'));
    await child('document.querySelector("video").src="/replacement.mp4"');
    await until('new media revokes the old room surface',async()=>await js(sample)===null);
    assert.equal(await js('window.__twSurface.control("speed",2)'),false);
    await js('window.__twSurface.stop()');
    console.log('PASS Android bridge: extensionless feature, blob adoption, sync pause/seek and replacement revocation.');
    await js('document.querySelector("iframe").remove()');
    assert.equal((await js(probe)).candidates.length,0,'detached frame cannot be selected');
    console.log('PASS real DOM/media: target button, delayed video switch, stable correct media, late last-episode restore, ambiguous markers, embedded player fingerprint.');
}
app.whenReady().then(run).then(()=>{win?.destroy();app.exit(0);}).catch(e=>{console.error(e);win?.destroy();app.exit(1);});
