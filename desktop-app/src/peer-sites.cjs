'use strict';
const fs=require('node:fs'),path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'peer-index.js'),'utf8');
function startSites({session,WebContentsView},query,peer){
    const cleanups=[];
    peer.stopIndex=()=>{for(const fn of cleanups.splice(0))fn();};
    const ses=session.fromPartition('tw-peer-index',{cache:false});
    ses.setPermissionCheckHandler(()=>false);
    ses.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
    if(!ses.listenerCount('will-download'))ses.on('will-download',e=>e.preventDefault());
    ses.webRequest.onBeforeRequest((d,cb)=>{
        const u=new URL(d.url);
        cb({cancel:u.protocol!=='https:' || u.port!=='' || !/^(www\.)?(sidhub\.cc|seedog\.cc|2bt0\.com)$/.test(u.hostname)
            || !['mainFrame','script','stylesheet','xhr','other'].includes(d.resourceType)});
    });
    for(const host of ['sidhub.cc','www.2bt0.com']){
        const view=new WebContentsView({webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false}});
        const wc=view.webContents;
        wc.setAudioMuted(true);
        wc.setWindowOpenHandler(()=>({action:'deny'}));
        let stage=0,pending=false;
        const poll=setInterval(async()=>{
            if(pending || wc.isDestroyed() || wc.isLoadingMainFrame())return;
            pending=true;
            try{
                const r=await wc.executeJavaScriptInIsolatedWorld(992,[{code:script+'('+JSON.stringify(query)+','+stage+')'}]);
                if(r?.rows){
                    for(const row of r.rows)peer.offer(row.title,row.magnet);
                    clearInterval(poll);
                }
                if(r?.stage)stage=r.stage;
            }catch{}finally{pending=false;}
        },450);
        cleanups.push(()=>{clearInterval(poll);if(!view.webContents.isDestroyed())wc.close();});
        wc.loadURL('https://'+host+'/').catch(()=>{});
    }
}
module.exports={startSites};
