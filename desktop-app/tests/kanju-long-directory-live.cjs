'use strict';
// Opt-in public metadata check. Uses a fresh session; no media playback,
// credentials, verification interaction, or changes to the viewing room.
const {app,BrowserWindow}=require('electron');
const {api,script}=require('../src/catalog-adapters.cjs');
const {setTimeout:delay}=require('node:timers/promises');
app.whenReady().then(async()=>{
    if(process.env.TW_METADATA_LIVE!=='1')throw Error('Set TW_METADATA_LIVE=1 for the public metadata check');
    const mobile=process.env.TW_METADATA_HANDSET==='1';
    const win=new BrowserWindow({show:false,width:mobile?390:1050,height:mobile?844:760,webPreferences:{partition:'kanju-directory-check',sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
    const wc=win.webContents;wc.setAudioMuted(true);wc.setWindowOpenHandler(()=>({action:'deny'}));
    if(mobile)wc.setUserAgent('Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36');
    wc.session.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
    wc.session.webRequest.onBeforeRequest((r,cb)=>cb({cancel:r.resourceType==='media'}));
    async function read(req){
        wc.loadURL(req.url).catch(()=>{});
        let last={status:'unavailable'},first=0;
        for(let n=0;n<70;n++){
            await delay(450);
            if(!api.expectedPage(req,wc.getURL()))continue;
            try{
                const reply=await Promise.race([wc.executeJavaScriptInIsolatedWorld(991,[{code:script+';TogetherWatchCatalogAdapters.pollDirectory(document,'+JSON.stringify(req)+',"live-test")'}]),delay(1200).then(()=>null)]);
                if(reply){last=reply;if(!first)first=last.episodes?.length||0;}
                if(['access_blocked','verification_required'].includes(last.status) || last.status==='ok' && !last.directory_pending && (last.results?.length||last.episodes?.length))break;
            }catch{}
        }
        console.log(JSON.stringify({kind:req.kind,status:last.status,first,rows:last.episodes?.length??last.results?.length,scope:last.selection_scope}));
        return last;
    }
    try{
        const search=await read(api.request('search',{source:'kanju',q:'斗破苍穹 年番'}));
        console.log('匹配的公开片名：',search.results?.map(r=>r.title).join('、')||'无');
        const row=search.results?.find(r=>r.title.replace(/[\s·：:]/g,'')==='斗破苍穹年番');
        if(!row)throw Error('未能从公开搜索确认该作品');
        const data=await read(api.request('detail',{source:'kanju',page_url:row.page_url}));
        if(data.episodes?.length<200 || data.selection_scope!=='complete')throw Error('未确认原站的完整长目录');
    }finally{win.destroy();}
}).then(()=>app.exit(0),err=>{console.error(err.message);app.exit(1);});
