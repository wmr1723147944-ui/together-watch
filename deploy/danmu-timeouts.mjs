// The pinned danmu_api waits for all providers before returning. Bound each
// provider separately, preserving its own ID allocation and result order.
import {pathToFileURL} from 'node:url';

export function boundMethod(provider, method, ms) {
    const original=provider[method];
    if(typeof original!=='function')throw new Error('Unsupported danmu_api method: '+method);
    let retryAfter=0;
    provider[method]=async function(...args) {
        // The upstream HTTP retry loop can outlive this lookup. Don't pile
        // up another set of retries immediately for each viewer in a room.
        if(Date.now()<retryAfter)throw new Error('Danmaku provider cooling down');
        let timer;
        try {
            return await Promise.race([
                original.apply(this,args),
                new Promise((_,reject)=>{
                    timer=setTimeout(()=>{
                        retryAfter=Date.now()+15000;
                        reject(new Error('Danmaku provider timed out: '+method));
                    },ms);
                })
            ]);
        } finally {
            clearTimeout(timer);
        }
    };
}

export function installLimits(getSourceByKey) {
    // Both stages finish inside the app's 24s timeout. danmu_api isolates
    // each provider's detail store, so late results cannot enter the response.
    for(const [key,search,details] of [['tencent',8000,10000],['animeko',14000,7000],['bahamut',5000,6000]]){
        const source=getSourceByKey(key);
        boundMethod(source,'search',search);
        boundMethod(source,'handleAnimes',details);
        boundMethod(source,'getEpisodeDanmu',12000);
    }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
    await import('./danmu_api/worker.js');
    installLimits((await import('./danmu_api/sources/registry.js')).getSourceByKey);
    await import('./danmu_api/server.js');
}
