'use strict';
// Local synthetic pages only. The mock button is not a real captcha.
const {app,BrowserWindow,session}=require('electron');
const assert=require('node:assert/strict');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {createMetadataBrowser}=require('../src/metadata-browser.cjs');
const {api}=require('../src/catalog-adapters.cjs');
app.setPath('userData',path.join(app.getPath('temp'),'tw-metadata-fixture-'+process.pid));
const until=async(fn)=>{const end=Date.now()+10000;while(Date.now()<end){if(await fn())return;await delay(80);}throw Error('fixture timed out');};
app.whenReady().then(async()=>{
    const parent=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
    const ses=session.fromPartition('metadata-fixture-'+process.pid);
    let counter=0;
    await ses.protocol.handle('https',async request=>{
        const u=new URL(request.url),source=Object.keys(api.sources).find(s=>api.sources[s].host===u.hostname);
        if(!source)return new Response('blocked',{status:403});
        if(u.pathname==='/slow-cover.jpg'){await delay(14000);return new Response('',{headers:{'content-type':'image/jpeg'}});}
        if(u.pathname==='/poster.jpg')return new Response('',{headers:{'content-type':'image/jpeg'}});
        counter++;
        const item=source==='233dm'?'251f681f349a5832bcb61768':source==='kanju'?'test':'12';
        const detail=source==='233dm'?'/anime/'+item+'.html':source==='kanju'?'/player/'+item:source==='huarw'?'/movie/'+item:'/mv/'+item+'.html';
        const delayedDetail=source==='kanju' && u.pathname==='/player/slow-detail';
        const isDetail=u.pathname===detail || delayedDetail;
        const content=isDetail?(source==='kanju'?'<button data-directory-episode="one">第1集</button>':`<a href="${api.selection(source,item,source==='huarw'?item+'-1':'1-1').page}">第1集</a>`)
            :`<h3><a id="film" href="${detail}" title="测试">测试</a></h3><form hidden><input type="password"></form>${source==='pkavi'?'<img src="/slow-cover.jpg">':''}`;
        const html=`<!doctype html><body><script>
            function show(){document.title='影片目录';document.body.innerHTML=${JSON.stringify(content)};
                ${!isDetail && ['huarw','kanju'].includes(source)?'setTimeout(()=>document.getElementById("film")?.setAttribute("data-original","/poster.jpg"),900);':''}}
            if(sessionStorage.getItem('mock-approved')) {
                if(${!isDetail}) {document.title='Just a moment...';setTimeout(show,950);}
                else ${delayedDetail?'setTimeout(show,12000)':'show()'};
            }
            else{document.title='系统安全验证';document.body.innerHTML='<header style="display:flex!important">广告</header><main><aside>推荐</aside><form id="challenge-form"><label>输入验证码<input name="captcha" inputmode="numeric"></label><div class="ads">广告</div><button type="button" id="mock-human">Mock verification</button></form></main><button form="challenge-form" id="confirm">确认</button><div role="alert">提示</div>';document.getElementById('mock-human').onclick=()=>{sessionStorage.setItem('mock-approved','yes');show()}}
        </script></body>`;
        return new Response(html,{headers:{'content-type':'text/html; charset=utf-8'}});
    });
    const pages=new Map();
    const browser=createMetadataBrowser(parent,ses,{hidden:true,pages});
    const picker=createMetadataBrowser(parent,ses,{hidden:true,pages});
    try {
        for(const source of ['pkavi','233dm','kanju','huarw']) {
            const search={source,q:'测试'};
            const first=await browser.run(source+'-initial','search',search);
            assert.equal(first.status,'verification_required');
            const window=BrowserWindow.getAllWindows().find(w=>w!==parent && w.webContents.getURL().startsWith('https://'+api.sources[source].host));
            const id=window.id,requests=counter;
            const js=expression=>window.webContents.executeJavaScript(expression);
            // Exercise the interactive window's foreground timers without
            // showing a test UI. Hidden Chromium tabs can defer lazy posters.
            window.webContents.setBackgroundThrottling(false);
            assert.equal(await js('document.querySelector("header").style.display'),'flex','background checks do not change the page');
            const setMenu=window.setMenu.bind(window);
            let menu;
            window.setMenu=value=>{menu=value;setMenu(value);};
            const pending=browser.run(source+'-verify','search',search,true);
            await until(()=>browser.active.size===1);
            await until(()=>js('document.querySelector("header").style.display==="none"'));
            assert.equal(await js('["aside",".ads"].every(s=>!document.querySelector(s).offsetWidth) && ["input","#mock-human","#confirm","[role=alert]"].every(s=>document.querySelector(s).offsetWidth)'),true);
            assert.equal(await js('sessionStorage.getItem("mock-approved")'),null);
            await js('document.querySelector("input").focus();document.activeElement.value="123";');
            const [compact,full]=menu.items[0].submenu.items;
            full.click();
            await until(()=>js('document.querySelector("header").style.display==="flex"'));
            await delay(600);
            assert.equal(await js('document.querySelector("header").style.getPropertyPriority("display")==="important" && !document.querySelector("[data-tw-verification-away]")'),true);
            compact.click();
            await until(()=>js('document.querySelector("header").style.display==="none"'));
            assert.equal(await js('document.activeElement===document.querySelector("input") && document.activeElement.value==="123"'),true);
            if(source==='pkavi') {
                await js('document.querySelector("input").setAttribute("aria-describedby","message");document.body.insertAdjacentHTML("beforeend",\'<p id="message">输入四位数字</p>\')');
                await js('document.body.insertAdjacentHTML("beforeend",\'<div id="late" class="ad-banner">广告</div><iframe title="验证滑块"></iframe>\')');
                await until(()=>js('!document.getElementById("late").offsetWidth && document.querySelector("iframe").offsetWidth>0'));
                assert.equal(await js('document.getElementById("message").offsetWidth>0'),true);
                await js('document.querySelector("iframe").remove();document.querySelector("main").hidden=true');
                await until(()=>js('document.querySelector("header").style.display==="flex"'));
                await js('document.querySelector("main").hidden=false');
                await until(()=>js('document.querySelector("header").style.display==="none"'));
            }
            assert.equal((await picker.run(source+'-peer','search',search)).status,'busy');
            picker.cancelAll();
            assert.equal(browser.active.size,1,'picker teardown must not cancel a finder challenge');
            assert.equal((await browser.run(source+'-busy','search',search)).status,'busy');
            await window.webContents.executeJavaScript("document.getElementById('mock-human').click()",true);
            const success=await pending;
            window.webContents.setBackgroundThrottling(true);
            assert.equal(menu,null);
            assert.equal(success.status,'ok');assert.equal(success.results.length,1);
            if(['huarw','kanju'].includes(source))assert.equal(success.results[0].poster_url,'https://'+api.sources[source].host+'/poster.jpg','wait briefly for dynamic poster metadata, not image downloads');
            assert.equal(counter,requests,'interactive retry must not reload the challenge');
            assert.equal(window.isDestroyed(),false);assert.equal(window.isVisible(),false);
            const detail=await picker.run(source+'-detail','detail',{source,page_url:success.results[0].page_url});
            assert.equal(detail.status,'ok');assert.equal(detail.episodes.length,1);
            assert.equal(window.id,id);assert.equal(window.isDestroyed(),false);
            const again=await browser.run(source+'-again','search',search);
            assert.equal(again.status,'ok','search → detail → search preserves tab sessionStorage');
            const cancelled=browser.run(source+'-draft','search',{source,q:'旧关键词'});
            browser.cancel(source+'-draft');
            assert.equal((await cancelled).status,'cancelled');
            const resumed=await browser.run(source+'-next','search',{source,q:'测'});
            assert.equal(resumed.status,'ok','interrupting a query retains the verification session');
            assert.equal(resumed.results.length,1);
            assert.equal(window.isDestroyed(),false);
            const secondDetail=await picker.run(source+'-detail-again','detail',{source,page_url:success.results[0].page_url});
            assert.equal(secondDetail.status,'ok','cancelled cover loads must not fail a newer request');
            assert.equal(await window.webContents.executeJavaScript('typeof window.twSourceMetadata'),'undefined');
            assert.equal(await window.webContents.executeJavaScript('typeof require'),'undefined');
            console.log('PASS '+source+': manual challenge, no reload, retained sessionStorage, details, return search, no privileged bridge');
        }
        const delayed=await browser.run('slow-detail','detail',{source:'kanju',page_url:'https://www.kanju.ai/player/slow-detail'});
        assert.equal(delayed.status,'ok','detail DOM appearing after 12 seconds must not hit the old 10-second timeout');
        assert.equal(delayed.episodes.length,1);
        console.log('PASS delayed episode directory after 12 seconds');
        const pending=browser.run('cancel-case','search',{source:'pkavi',q:'没有匹配'});
        browser.cancel('cancel-case');assert.equal((await pending).status,'cancelled');
        assert.equal(browser.active.size,0);
        browser.destroy();assert.equal(BrowserWindow.getAllWindows().length,1);
        console.log('PASS cancellation and complete window cleanup');
        parent.destroy();app.exit(0);
    }catch(error){console.error(error);browser.destroy();parent.destroy();app.exit(1);}
}).catch(error=>{console.error(error);app.exit(1);});
