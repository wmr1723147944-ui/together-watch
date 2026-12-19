'use strict';
// Actual shared DOM and packaged Android bridge; native polling is simulated.
const {BrowserWindow}=require('electron');
const chooseSources=require('./choose-sources.cjs');
const {setTimeout:delay}=require('node:timers/promises');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
exports.run=async({server,output,until})=>{
    const win=new BrowserWindow({show:false,width:390,height:844,useContentSize:true,webPreferences:{offscreen:true,
        backgroundThrottling:false,contextIsolation:true,sandbox:true,nodeIntegration:false,partition:'switch-ui-'+Date.now()}});
    const wc=win.webContents,js=script=>wc.executeJavaScript(script);
    const probe=fs.readFileSync(path.resolve(__dirname,'../../android-app/app/src/main/assets/episode-picker-probe.js'),'utf8');
    const program={source:'kanju',item:'av_demo',episode:'ep-e2'};
    const check=(p=program)=>js(`(${probe})(${JSON.stringify(p)},${JSON.stringify(server)})`);
    try {
        const feeds=[];
        wc.session.webRequest.onBeforeRequest((request,done)=>{
            const url=new URL(request.url);
            if(url.pathname==='/api/discover/feed')feeds.push(url.searchParams.get('source'));
            done({cancel:url.origin!==server || url.pathname.startsWith('/api/discover/')});
        });
        await win.loadURL(server+'/?room=source-test-123');
        assert.ok(await js('roomEntry.open && !sourceLibrary.open'),'a direct invite takes priority over onboarding');
        await win.loadURL(server+'/');
        const selected=()=>js(`[...document.querySelectorAll('[data-live-source]:checked')].map(c=>c.dataset.liveSource).sort()`);
        assert.deepEqual(await selected(),[]);
        assert.ok(await js('sourceLibrary.open && !sourceLibraryList.querySelector("input:checked")'));
        assert.ok(await js('libraryShareQuality.checked && TogetherWatchSourceQuality.sharing(localStorage)'));
        await js('libraryShareQuality.click()');
        for(const width of [320,390,681,768,1024,1200]) {
            win.setSize(width,800);
            await until('source library fits '+width,()=>js(`innerWidth===${width} && sourceLibrary.scrollWidth<=sourceLibrary.clientWidth+1 && sourceLibrarySave.getBoundingClientRect().right<=innerWidth`));
            await delay(200);
            assert.ok(await js('manageSources.getBoundingClientRect().right<=innerWidth && discoveryForm.getBoundingClientRect().width>150 && document.documentElement.scrollWidth<=innerWidth+1'),'header fits '+width);
            fs.writeFileSync(path.join(output,`source-library-${width}.png`),(await wc.capturePage()).toPNG());
        }
        await js('sourceLibraryDismiss.click();catalogFeedRefresh.click()');
        assert.ok(await js('TogetherWatchSourceQuality.sharing(localStorage)'),'dismissing does not save the unchecked draft');
        await js('document.querySelector(".guide-shortcuts a").click()');
        assert.ok(await js('roomEntry.open'));
        await js('roomEntryClose.click();document.querySelector(".guide-shortcuts button").click()');
        assert.ok(await js('watchHistoryDialog.open'));
        await win.loadURL(server+'/discover');
        assert.ok(await js('!sourceLibrary.open && manageSources.getBoundingClientRect().width>0'));
        assert.deepEqual(await selected(),[]);
        assert.deepEqual(feeds,[]);
        assert.ok(await js('!catalogFeedGuide.hidden && getComputedStyle(document.querySelector(".catalog-spotlight")).display==="none"'));
        assert.equal(await js('catalogFeedGuide.dataset.state'),'start');
        await delay(200);
        fs.writeFileSync(path.join(output,'source-guide-desktop.png'),(await wc.capturePage()).toPNG());
        await js('catalogGuideManage.click();sourceLibraryList.querySelector("input").click()');
        assert.ok(await js('sourceLibrary.open && sourceLibraryCount.textContent==="已选 1 个"'));
        await js('sourceLibraryDismiss.click()');
        win.setSize(390,844);
        await until('compact guide',()=>js('innerWidth===390 && !catalogFeedGuide.hidden'));
        await delay(180);
        fs.writeFileSync(path.join(output,'source-guide-mobile.png'),(await wc.capturePage()).toPNG());
        await js('discoveryQuery.value="片名";discoveryForm.requestSubmit()');
        assert.ok(await js('!catalogEmpty.hidden && catalogEmpty.dataset.needsSource==="true"'));
        await js('catalogSearchManage.click()');
        assert.ok(await js('sourceLibrary.open'));
        await js('sourceLibraryDismiss.click();catalogBack.click()');
        await js('manageSources.click();libraryShareQuality.click();sourceLibrarySave.click()');
        assert.ok(await js('!TogetherWatchSourceQuality.sharing(localStorage)'));
        await win.loadURL(server+'/discover');
        await js('manageSources.click()');
        assert.ok(await js('!libraryShareQuality.checked'),'saved opt-out survives reload');
        await js('sourceLibraryDismiss.click()');
        await chooseSources(wc,['cupfox']);
        await until('failed feed can retry',()=>js('catalogFeedGuide.dataset.state==="failed" && !catalogGuideRetry.hidden'));
        await js('catalogGuideRetry.click()');
        await until('only opted-in recommendations',()=>feeds.length===2);
        assert.deepEqual(feeds,['cupfox','cupfox']);
        await chooseSources(wc,['xingchen']);
        assert.deepEqual(await selected(),['xingchen']);
        await chooseSources(wc,['kanju','pkavi']);
        win.setSize(390,844);
        await js('manageSources.click();sourceLibraryList.querySelector("input").click();TogetherWatchCatalogNavigation.back()');
        assert.deepEqual(await selected(),['kanju','pkavi']);
        await delay(180);
        fs.writeFileSync(path.join(output,'source-library-home.png'),(await wc.capturePage()).toPNG());
        assert.ok(await js('catalogFeedGuide.dataset.state==="search" && !catalogGuideSearch.hidden'));
        assert.ok(await js('catalogGuideSearch.click();document.activeElement===discoveryQuery'));
        await js('discoveryQuery.blur();manageSources.click()');
        await delay(180);
        fs.writeFileSync(path.join(output,'source-library-selected.png'),(await wc.capturePage()).toPNG());
        await win.loadURL(server+'/discover?picker=1');
        await js(fs.readFileSync(path.resolve(__dirname,'../../android-app/app/src/main/assets/catalog-metadata-bridge.js'),'utf8'));
        assert.deepEqual(await selected(),['kanju','pkavi']);
        assert.equal(await check(),'loading');
        await js(`document.getElementById('discoveryDetail').style.visibility='hidden';`);
        assert.equal(await check(),'waiting');
        await js(`document.getElementById('discoveryDetail').style.visibility='';`);
        assert.equal(await check(),'loading');
        await js(`window.first=__twMetadataQueue.drain();
            __twMetadataQueue.complete(first.token,first.requests[0].id,{status:'ok',title:'测试影片 第二季 第2集在线观看 - 看剧 AI',episodes:[{id:'ep-e1',title:'第1集'},{id:'ep-e2',title:'第2集'}]});`);
        await until('Android picker current episode',()=>js(`!!document.querySelector('#discoveryEpisodes [aria-current]')`));
        assert.equal(await check(),'ready');
        await js(`document.querySelector('.catalog-source-search').open=true;
            window.search=__twMetadataQueue.drain();window.peer=search.requests.find(r=>r.payload.source==='pkavi');
            __twMetadataQueue.update(search.token,peer.id,{status:'ok',results:[{title:'测试影片 第二季',page_url:'https://www.pkavi.com/mv/12.html'},
                {title:'测试影片 第一季',page_url:'https://www.pkavi.com/mv/13.html'}]});`);
        assert.deepEqual(await js('search.requests.map(r=>r.payload.source).sort()'),['kanju','pkavi']);
        assert.ok(await js("catalogSourceQuery.value==='测试影片 第二季' && search.requests.every(r=>r.payload.q===catalogSourceQuery.value)"));
        await until('partial alternative available before all finish',()=>js(`document.querySelectorAll('#catalogSourceChoices button').length===2`));
        assert.equal(await js('TogetherWatchCatalogNavigation.pickerClosed()'),false);
        assert.ok(await js(`document.getElementById('catalogFindOtherSources').disabled`));
        await js(`document.querySelector('#catalogSourceChoices [data-source=pkavi]').click();`);
        await delay(80);
        await js(`window.detail=__twMetadataQueue.drain();`);
        assert.equal(await js('detail.cancelled.length'),1);
        assert.equal(await js('detail.requests[0].kind'),'detail');
        await js(`__twMetadataQueue.complete(detail.token,detail.requests[0].id,{status:'ok',title:'测试影片 第二季',
            episodes:[{id:'13-1',title:'第01集'},{id:'1-1',title:'第1集'},{id:'1-2',title:'第2集'},{id:'5-1',title:'第1集'}]});`);
        await until('Android corresponding episode suggestion',()=>js(`!!document.querySelector('#discoveryEpisodes [data-suggested]')`));
        assert.equal(await js(`document.querySelector('#discoveryEpisodes [data-suggested]').getAttribute('href')`),'/discover/play/pkavi/12/1-2');
        assert.equal(await js(`document.querySelectorAll('#discoveryEpisodes [aria-current]').length`),0);
        assert.equal(await js('discoveryLines.querySelector("[aria-pressed=true]").value'),'线路 1');
        assert.equal(await js('discoveryEpisodes.children.length'),2);
        await js('discoveryLines.firstChild.click()');
        assert.equal(await js('discoveryEpisodes.children.length'),1);
        assert.equal(await js('discoveryEpisodes.firstChild.pathname'),'/discover/play/pkavi/12/13-1');
        await js('discoveryLines.children[1].click()');
        for(const width of [390,320,480]) {
            win.setSize(width,844);
            await until('picker fits width '+width,()=>js(`innerWidth===${width} && document.documentElement.scrollWidth<=innerWidth+1`));
            assert.ok(await js(`document.getElementById('catalogFindOtherSources').getBoundingClientRect().right<=innerWidth`));
            await delay(400);
            fs.writeFileSync(path.join(output,`source-switch-${width}.png`),(await wc.capturePage()).toPNG());
        }
        await js(`document.getElementById('discoveryDetailClose').click();
            __twMetadataQueue.update(search.token,peer.id,{status:'ok',results:[{title:'测试影片 第二季',page_url:'https://www.pkavi.com/mv/99.html'}]});`);
        assert.equal(await js('TogetherWatchCatalogNavigation.pickerClosed()'),true);
        assert.equal(await check(),'closed');
        assert.equal(await js(`document.querySelectorAll('#catalogSourceChoices button').length`),2);
        await win.loadURL(server+'/discover?picker=1');
        await js(fs.readFileSync(path.resolve(__dirname,'../../android-app/app/src/main/assets/catalog-metadata-bridge.js'),'utf8'));
        assert.equal(await check({source:'pkavi',item:'12',episode:'5-2'}),'loading');
        await js(`const batch = __twMetadataQueue.drain();
            __twMetadataQueue.complete(batch.token,batch.requests[0].id,{status:'ok',title:'多线路测试',
                episodes:[13,1,5].flatMap(line=>Array.from({length:19},(_,i)=>({
                    id:line+'-'+(i+1),title:'第'+String(i+1).padStart(2,'0')+'集'
                })))})`);
        await until('current line highlighted',()=>js('!!discoveryLines.querySelector("[aria-pressed=true]")'));
        assert.equal(await js('discoveryLines.querySelector("[aria-pressed=true]").value'),'线路 5');
        assert.equal(await js('discoveryEpisodes.children.length'),19);
        assert.equal(await js('discoveryEpisodes.querySelector("[aria-current]").pathname'),'/discover/play/pkavi/12/5-2');
        await delay(200);
        fs.writeFileSync(path.join(output,'episode-lines.png'),(await wc.capturePage()).toPNG());
        for (const [i,line] of [13,1,5].entries()) {
            await js('discoveryLines.children['+i+'].click()');
            assert.deepEqual(await js('[...discoveryEpisodes.children].map(a=>a.pathname)'),
                Array.from({length:19},(_,n)=>'/discover/play/pkavi/12/'+line+'-'+(n+1)));
        }
        for(const [source,item,episode] of [['kanju','av_demo','ep-e2'],['pkavi','123','1-2'],['xingchen','9129','2-4'],
            ['233dm','a'.repeat(24),'1-2'],['cupfox','123','ep2'],['yhdmoe','123','EP2']]) {
            await win.loadURL(server+'/discover?picker=1');
            await js(fs.readFileSync(path.resolve(__dirname,'../../android-app/app/src/main/assets/catalog-metadata-bridge.js'),'utf8'));
            assert.equal(await check({source,item,episode}),'loading',source+' must show its panel before metadata arrives');
            assert.deepEqual(await selected(),['kanju','pkavi'],'opening the current programme never imports its provider');
            assert.ok(await js(`document.getElementById('discoveryDetailClose').getBoundingClientRect().width>0`));
            await js(`document.getElementById('discoveryDetailClose').click();`);
            assert.equal(await check({source,item,episode}),'closed');
        }
        console.log('SOURCE SWITCH UI PASS: Android packaged bridge, automatic alternatives without clicking Search, one provider yields for detail, correct episode suggestion, no season mixing, close rejects late results, 320/390/480px layout.');
        console.log('PICKER VISIBILITY PASS: six provider entry points, visible DOM handshake, hidden-panel detection, close detection. Fixture data only; no live provider playback.');
        const backScript=fs.readFileSync(path.resolve(__dirname,'../../android-app/app/src/main/assets/catalog-back.js'),'utf8');
        const back=()=>js(`(${backScript})(${JSON.stringify(server)})`);
        await win.loadURL(server+'/discover');
        await js(`TogetherWatchCatalogNavigation.home(false);`);
        assert.equal(await back(),'home');
        for(const id of ['accountDialog','watchHistoryDialog']) {
            await js(`document.getElementById(${JSON.stringify(id)}).showModal();`);
            assert.equal(await back(),'handled');assert.equal(await back(),'home');
        }
        await js(fs.readFileSync(path.resolve(__dirname,'../../android-app/app/src/main/assets/catalog-metadata-bridge.js'),'utf8'));
        await chooseSources(wc,['kanju']);
        await js(`document.getElementById('discoveryQuery').value='返回测试';
            document.getElementById('discoveryForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));`);
        assert.deepEqual(await js('__twMetadataQueue.drain().requests.map(r=>r.payload.source)'),['kanju']);
        assert.deepEqual(feeds,['cupfox','cupfox']);
        console.log('SOURCE LIBRARY PASS: first run, skip, cancel, reload, feed, search, current programme and alternatives.');
        assert.equal(await back(),'handled');assert.equal(await back(),'home');
        console.log('ANDROID HOME BACK PASS: real catalogue home requests exit, account/history/search dismiss one layer, no playback bounce.');
    } finally {win.destroy();}
};
