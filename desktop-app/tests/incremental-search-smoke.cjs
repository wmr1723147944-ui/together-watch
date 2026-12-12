'use strict';
// Real catalogue DOM + Android's packaged queue. Native WebView polling is
// simulated here; this is not a physical-phone or public-source playback test.
const {BrowserWindow,net,nativeImage}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
exports.run=async({server,output,until})=>{
    const waiting=[];
    const win=new BrowserWindow({show:false,width:390,height:844,useContentSize:true,webPreferences:{
        offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:true,nodeIntegration:false,partition:'search-stream-'+Date.now()}});
    const wc=win.webContents,js=script=>wc.executeJavaScript(script);
    wc.on('console-message',(_event,details)=>{if(details.level==='error')console.error('SEARCH RENDERER:',details.message);});
    const json=data=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
    try{
        await wc.session.protocol.handle('http',async request=>{
            const url=new URL(request.url);
            if(url.origin!==server)return new Response('',{status:404});
            if(url.pathname==='/api/discover/feed'){
                const source=url.searchParams.get('source');
                const results=source==='cupfox'?[{title:'片单测试',page_url:'https://www.cupfox.in/vod-detail/123.html'}]:[];
                return json({source_id:source,category:'all',page:1,status:'ok',results,has_more:false});
            }
            if(url.pathname==='/api/discover/search'){
                const data=await request.json();
                if(['斗破苍弯','斗破苍穹'].includes(data.q))return json({source_id:data.source,status:'ok',
                    results:data.q==='斗破苍穹'?[{title:data.q,page_url:'https://www.cupfox.in/vod-detail/456.html'}]:[]});
                return new Promise(resolve=>waiting.push(()=>resolve(json({source_id:data.source,status:'ok',results:[]}))));
            }
            return net.fetch(request,{bypassCustomProtocolHandlers:true});
        });
        const bytes=Buffer.alloc(400*600*4,180),poster=nativeImage.createFromBitmap(bytes,{width:400,height:600}).toPNG();
        await wc.session.protocol.handle('https',request=>new URL(request.url).hostname==='image.tmdb.org'
            ?new Response(poster,{headers:{'Content-Type':'image/png'}}):new Response('',{status:404}));
        await win.loadURL(server+'/discover');
        await require('./choose-sources.cjs')(wc,['yhdmoe']);
        await until('empty category',()=>js('!catalogFeedGuide.hidden && catalogFeedGuide.dataset.state==="empty"'));
        await require('./choose-sources.cjs')(wc,['cupfox']);
        await until('real recommendations replace the guide',()=>js(`catalogFeedGuide.hidden && catalogHeroTitle.textContent==="片单测试" &&
            document.querySelector(".catalog-spotlight").offsetHeight>0 && catalogFeedGrid.offsetHeight>0`));
        for (const width of [390,1280]) {
            win.setContentSize(width,844);
            await until('search viewport',()=>js(`innerWidth===${width}`));
            await js(`discoveryQuery.focus();discoveryQuery.value='pdcs';
                discoveryQuery.dispatchEvent(new Event('input',{bubbles:true}));`);
            assert.ok(await js(`!catalogSuggestions.hidden && catalogSuggestions.textContent.includes('片单测试') &&
                document.documentElement.scrollWidth<=innerWidth+1 && (()=>{
                    const box=catalogSuggestions.getBoundingClientRect();
                    return catalogSuggestions.contains(document.elementFromPoint(box.x+30,box.y+22));
                })()`));
            assert.equal(waiting.length,0);
            await js(`discoveryQuery.value='斗破苍弯';discoveryForm.requestSubmit()`);
            await until('correction painted',()=>js(`catalogSuggestions.hidden && !catalogCorrection.hidden &&
                discoveryLiveResults.textContent.includes('斗破苍穹')`));
            await js('catalogCorrection.click()');
            await until('accepted correction',()=>js(`discoveryQuery.value==='斗破苍穹' && catalogCorrection.hidden &&
                discoveryLiveResults.textContent.includes('斗破苍穹')`));
            await js('catalogBack.click()');
        }
        win.setContentSize(390,844);
        await js(fs.readFileSync(path.resolve(__dirname,'../../android-app/app/src/main/assets/catalog-metadata-bridge.js'),'utf8'));
        await require('./choose-sources.cjs')(wc,['pkavi','kanju']);
        await js(`discoveryQuery.value='测试'; discoveryForm.requestSubmit();
            window.requests=__twMetadataQueue.drain();
            for(const r of requests.requests)__twMetadataQueue.complete(requests.token,r.id,{status:'verification_required'})`);
        await until('per-source verification choices',()=>js('!catalogVerification.hidden && catalogVerificationList.children.length===2'));
        for(const width of [320,390,1280]){
            win.setContentSize(width,844);
            await until('check prompt width',()=>js(`innerWidth===${width}`));
            assert.ok(await js(`document.documentElement.scrollWidth<=innerWidth+1 &&
                [...catalogVerificationList.querySelectorAll('button')].every(b=>{const r=b.getBoundingClientRect();
                return r.height>=40 && document.elementFromPoint(r.x+10,r.y+16)===b;})`));
        }
        await js(`catalogVerificationList.firstChild.lastChild.click()`);
        assert.equal(await js('__twMetadataQueue.drain().requests.length'),0);
        assert.equal(await js('catalogVerificationList.children.length'),1);
        await js(`catalogVerificationList.querySelector('button').click();window.manual=__twMetadataQueue.drain()`);
        assert.ok(await js('manual.requests.length===1 && manual.requests[0].interactive && catalogVerification.hidden'));
        await js(`__twMetadataQueue.complete(manual.token,manual.requests[0].id,{status:'ok',results:[{title:'测试',page_url:
            manual.requests[0].payload.source==='pkavi'?'https://www.pkavi.com/mv/56.html':'https://www.kanju.ai/player/av_test'}]})`);
        await until('verified results return',()=>js('discoveryLiveResults.textContent.includes("测试")'));
        await js('catalogBack.click()');
        win.setContentSize(390,844);
        await require('./choose-sources.cjs')(wc,['cupfox','yhdmoe','kanju','pkavi']);
        await js(`document.getElementById('discoveryQuery').value='渐进测试';document.getElementById('discoveryForm').requestSubmit();
            window.batch=__twMetadataQueue.drain();window.nativeRequests=batch.requests;`);
        await until('server requests held',()=>waiting.length===2);
        assert.equal(await js('nativeRequests.length'),2,'native jobs must start while server jobs are held');
        await js(`window.firstJob=nativeRequests.find(r=>r.payload.source==='kanju');
            window.firstResult={status:'ok',results:[{title:'渐进测试 第一部',page_url:'https://www.kanju.ai/player/av_first'}]};
            __twMetadataQueue.update(batch.token,firstJob.id,firstResult);`);
        await until('partial result painted',()=>js(`document.querySelectorAll('#discoveryLiveResults .catalog-film').length===1 && document.getElementById('catalogSkeleton').hidden`));
        assert.equal(await js(`document.getElementById('discoveryLive').getAttribute('aria-busy')`),'true');
        await js(`window.firstCard=document.querySelector('#discoveryLiveResults .catalog-film');
            firstResult.results[0].poster_url='https://image.tmdb.org/t/p/w500/stream-fixture.png';
            __twMetadataQueue.update(batch.token,firstJob.id,firstResult);`);
        await until('cover enriches existing card',()=>js(`firstCard.querySelector('img')?.naturalWidth>0`));
        assert.ok(await js(`firstCard===document.querySelector('#discoveryLiveResults .catalog-film') && firstCard.getBoundingClientRect().height>0`));
        assert.ok(await js('document.documentElement.scrollWidth<=innerWidth+1'));
        fs.writeFileSync(path.join(output,'mobile-incremental-first-result.png'),(await wc.capturePage()).toPNG());
        await js(`firstCard.querySelector('button').click();`);
        await delay(80);
        await js(`window.detailBatch=__twMetadataQueue.drain();`);
        const detail=await js('detailBatch.requests[0]');
        assert.equal(detail.kind,'detail');assert.equal(detail.payload.source,'kanju');
        assert.equal(await js('detailBatch.cancelled.length'),1,'only the same-provider search yields to detail');
        await js(`window.peerJob=nativeRequests.find(r=>r.payload.source==='pkavi');
            window.peerResult={status:'ok',results:[{title:'渐进测试 第1部',page_url:'https://www.pkavi.com/mv/12.html'}]};
            __twMetadataQueue.update(batch.token,peerJob.id,peerResult);`);
        await until('late source joins the same card and open detail',()=>js(`document.querySelectorAll('#discoveryLiveResults .catalog-film').length===1 && document.querySelectorAll('#catalogSourceChoices button').length===2`));
        await js(`__twMetadataQueue.complete(detailBatch.token,${JSON.stringify(detail.id)},
            {status:'ok',title:'渐进测试 第一部',episodes:[{id:'ep-e1',title:'第1集'}]});`);
        await until('early result can open episodes',()=>js(`document.querySelectorAll('#discoveryEpisodes .discovery-episode').length===1`));
        await js(`__twMetadataQueue.complete(batch.token,peerJob.id,peerResult);`);
        let resumed=false;
        for(let n=0;n<6;n++) {
            await delay(60);
            const resumedBatch=await js(`__twMetadataQueue.drain()`);
            for(const request of resumedBatch.requests) {
                assert.equal(request.kind,'search');
                if(request.payload.source==='kanju')resumed=true;
                await js(`__twMetadataQueue.complete(${JSON.stringify(resumedBatch.token)},${JSON.stringify(request.id)},${request.payload.source==='kanju'?'firstResult':"{status:'ok',results:[]}"});`);
            }
        }
        assert.ok(resumed,'interrupted search restarts automatically');
        waiting.splice(0).forEach(resolve=>resolve());
        await until('search automatically finishes',()=>js(`document.getElementById('discoveryLive').getAttribute('aria-busy')==='false'`));
        await js(`document.getElementById('discoveryDetailClose').click();
            __twMetadataQueue.update(batch.token,firstJob.id,{status:'ok',results:[{title:'渐进测试 迟到条目',page_url:'https://www.kanju.ai/player/av_late'}]});`);
        await delay(120);
        assert.equal(await js(`document.getElementById('discoveryQuery').value`),'渐进测试');
        assert.ok(await js(`firstCard===document.querySelector('#discoveryLiveResults .catalog-film') && !document.getElementById('discoveryLiveResults').textContent.includes('迟到条目')`));
        console.log('INCREMENTAL SEARCH PASS: native partial paints first, one merged card and live source choices, detail preempts only its provider, interrupted search resumes without clicks, Back retains results, stale updates ignored.');
    }finally{waiting.forEach(resolve=>resolve());win.destroy();}
};
