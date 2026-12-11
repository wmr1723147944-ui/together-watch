'use strict';
const assert=require('node:assert/strict');
const {net}=require('electron');
// Source pages and their cross-origin frame are local protocol fixtures. Use
// real MP4 metadata from Chromium, not stubbed duration/readyState.
exports.run=async({createDesktop,server,until})=>{
    const cdn='https://media.example.com', clients=[];
    const media=(headers,signal)=>net.fetch(server+'/test-media.mp4',{signal,headers});
    try {
        async function runCase(name,path,{late=false,retry=false,denied=false}={}){
            const transfers=[];
            const c=await createDesktop({server,visible:false,testMediaFetch:async(url,headers,signal)=>{
                assert.equal(url,cdn+'/feature.mp4');transfers.push(url);
                if(denied)throw Error('Non-public media host');
                const r=await media(headers.Range?{Range:headers.Range}:{},signal);
                return {url,status:r.status,headers:Object.fromEntries(r.headers),body:r.body};
            }});clients.push(c);
            await c.start({nickname:name,consent:true});await c.action('kanju');
            const ses=c.state().discoveryView.webContents.session;
            await ses.protocol.handle('https',async req=>{
                const u=new URL(req.url);
                if(req.url===cdn+'/feature.mp4')return media(req.headers.has('range')?{Range:req.headers.get('range')}:{});
                let html;
                const player='<video controls preload="none" style="width:640px;height:350px"><source src="'+cdn+'/feature.mp4" type="video/mp4"></video>';
                if(req.url===cdn+'/frame')html=player;
                else if(u.hostname==='www.kanju.ai')html='<button data-directory-episode="av_ep1" aria-selected="true">第1集</button>'+player;
                else if(u.hostname==='www.cupfox.in')html='<span class="play-btn on" ep_slug="ep1">1</span><div id="mount"></div>';
                else return new Response('',{status:404});
                return new Response(html,{headers:{'content-type':'text/html'}});
            });
            const entered=await c.start({nickname:name,consent:true,source:server+'/discover/play/'+path});
            assert.equal(entered.ok,true,entered.error);
            if(late){
                // Do not let Chromium see any video until the initial window expires.
                const label=retry?'未找到':'较慢';
                await until('recognition phase: '+label,()=>c.win.webContents.executeJavaScript('gateText.textContent.includes('+JSON.stringify(label)+')'),retry?85000:48000);
                assert.equal(c.state().builtin,null);
                if(retry)await c.action('scan-media');
                await c.state().video.webContents.executeJavaScript('const f=document.createElement("iframe");f.width=700;f.height=400;f.src="'+cdn+'/frame";document.querySelector("#mount").append(f);true');
            }
            try{await until(name+' automatic player without choosing a candidate',()=>!!c.state().builtin,late?30000:19000);}
            catch(err){
                const frames=c.state().video.webContents.mainFrame.framesInSubtree;
                console.log('DISCOVERY DIAGNOSTIC',name,await c.win.webContents.executeJavaScript('JSON.stringify([gateText.textContent,modeLabel.textContent,document.querySelector("#status").textContent,mediaChoices.options.length])'),
                    JSON.stringify(await Promise.all(frames.map(f=>f.executeJavaScript('(()=>{const v=document.querySelector("video"),r=v?.getBoundingClientRect();return [location.pathname,document.visibilityState,v?.preload,v?.readyState,v?.duration,v?.error?.code,document.querySelectorAll("iframe").length,innerWidth,innerHeight,r?.width,r?.height,v?.__twEncryptedListener,v?.querySelectorAll("source").length]})()').catch(()=>null)))));
                throw err;
            }
            const wc=c.state().builtin.webContents;
            if(denied){
                await until('specific non-public DNS failure',()=>wc.executeJavaScript('window.__twBuiltin?.state().error.includes("公网 IPv4")'));
                assert.equal(await wc.executeJavaScript('window.__twBuiltin.state().reusable'),false);
                assert.equal(c.state().video.getVisible(),false);
                console.log('DISCOVERY PASS: rejected non-public address explained without changing mode');return;
            }
            await until(name+' real decoded frame',()=>wc.executeJavaScript('(()=>{const v=document.querySelector("video");return v?.readyState>=2 && v.videoWidth>0 && v.duration>=120})()'));
            assert.ok(transfers.length);
            assert.equal(c.state().video.getVisible(),false);
            console.log('DISCOVERY PASS:',name,'automatically decoded with original page hidden');
        }
        const results=await Promise.allSettled([
            runCase('lazy-kanju','kanju/av_fixture/ep-av_ep1'),
            runCase('late-frame','cupfox/123/ep1',{late:true}),
            runCase('retry-frame','cupfox/456/ep1',{late:true,retry:true}),
            runCase('blocked-address','kanju/av_fixture/ep-av_ep1',{denied:true})
        ]);
        for(const r of results)if(r.status==='rejected')throw r.reason;
    }finally{for(const c of clients)c.close();}
};
