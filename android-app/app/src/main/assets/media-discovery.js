/* Returns data to evaluateJavascript; exposes no Android methods to the page. */
(function discoverMedia() {
    const candidates = new Map();
    const visited = new Set();
    let protectedVideo = false;
    let longFormPlayers = 0;
    const playerSources=[];
    const players=[];
    const embedded=[];
    let visiblePlayers=0, opaquePlayers=0, readyBlobPlayers=0, inaccessibleFrames=0;
    function add(raw, active = false, position = 0, duration = 0, visible = false, base = location.href, attached=false, mime='') {
        try {
            if (!raw || typeof raw !== 'string') return;
            const url = new URL(raw, base);
            if (url.protocol !== 'https:' || url.username || url.password) return;
            const leaf=url.pathname.split('/').pop();
            // A decoded, visible <video>'s own currentSrc is media evidence;
            // a similarly named request, inactive <source> or poster is not.
            // Kanju CDN examples include both opaque IDs and a ".image" alias
            // on a stream the browser has actually decoded as a long video.
            const confirmed=!!(attached && visible && duration>0 && leaf && (mime==='application/x-mpegURL' || !leaf.includes('.') || /\.image$/i.test(leaf)));
            if (!confirmed && !/\.(mp4|m4v|webm|m3u8|mpd)$/i.test(url.pathname)) return;
            const prior = candidates.get(url.href);
            if (!prior || active || visible) candidates.set(url.href, { url: url.href, active, position, duration, visible, confirmed, mime, attached });
        } catch (_) { }
    }
    function scan(root, depth = 0) {
        if (!root || visited.has(root) || depth > 5) return;
        visited.add(root);
        for (const video of root.querySelectorAll('video')) {
            if (!video.__twEncryptionWatch && video.addEventListener) {
                video.__twEncryptionWatch = true;
                video.addEventListener('encrypted', () => { video.__twEncrypted = true; });
            }
            if (video.mediaKeys || video.__twEncrypted) { protectedVideo = true; continue; }
            const rect = video.getBoundingClientRect();
            const visible = rect.width > 100 && rect.height > 70 && !video.ended && !video.error
                && video.checkVisibility?.({opacityProperty:true,visibilityProperty:true})!==false;
            if(visible)visiblePlayers++;
            const active = visible && video.readyState >= 1 && !video.paused;
            if (visible && video.readyState >= 1 && Number.isFinite(video.duration) && video.duration >= 120) longFormPlayers++;
            const base=video.ownerDocument?.baseURI || location.href;
            const sources=Array.from(video.querySelectorAll('source[src]'));
            const attached=video.currentSrc || video.src || (sources.length===1 ? sources[0].src : '');
            const urls=new Set();
            if(visible && video.readyState>=1 && Number.isFinite(video.duration) && video.duration>=120){
                if(attached)playerSources.push(attached);
                players.push({active, attached, urls, area:rect.width*rect.height, position:video.currentTime,
                    large:rect.width>=240 && rect.height>=130,decoded:video.readyState>=2 && video.videoWidth>0 && !!video.currentSrc && !video.srcObject});
            }
            const record=(raw,bound,mime='')=>{
                add(raw,active,video.currentTime || 0,Number.isFinite(video.duration)?video.duration:0,visible && video.readyState>=1,base,bound,mime);
                try {
                    const url=new URL(raw,base).href,c=candidates.get(url);
                    if(c){
                        urls.add(url);c.referrerPolicy=video.getAttribute?.('referrerpolicy') || '';
                        c.featureSize=rect.width>=240 && rect.height>=130;
                    }
                } catch (_) { }
            };
            record(attached,!!video.currentSrc && !video.srcObject);
            if (String(attached).startsWith('blob:')) {
                if(visible)opaquePlayers++;
                if(visible && video.readyState>=1 && Number.isFinite(video.duration) && video.duration>=120)readyBlobPlayers++;
                // A blob is not playable outside this WebView. Only trust a
                // manifest from an HLS instance attached to this exact video.
                try {
                    const win=video.ownerDocument?.defaultView;
                    if (win?.__twMediaBindings?.read) {
                        for (const binding of win.__twMediaBindings.read(video)) record(binding.url,true,binding.mime);
                    } else for (const hls of [video.hls,win?.hls,win?.dp?.plugins?.hls]) {
                        if (hls?.media===video && hls.mediaSource?.readyState!=='closed' && typeof hls.url==='string') record(hls.url,true,'application/x-mpegURL');
                    }
                } catch (_) { }
            }
            if (visible && video.readyState===0 && video.preload==='none' && attached && !video.__twMetadataRequested) {
                // Request metadata, not playback: never autoplay the hidden site.
                video.__twMetadataRequested=true;
                video.preload='metadata';
            }
            for (const source of sources) add(source.src,false,0,0,false,base);
        }
        for (const frame of root.querySelectorAll('iframe')) {
            try {
                if(frame.contentDocument)scan(frame.contentDocument, depth + 1);
                else {
                    inaccessibleFrames++;
                    if (depth===0 && inaccessibleFrames<=12) {
                        const row=root.defaultView?.__twFrameEvidence?.(frame);
                        if (row?.protectedVideo) protectedVideo=true;
                        else if (row && /^[0-9a-f]{64}$/.test(row.hash) && /^[0-9a-f]{32}$/.test(row.salt) &&
                            Number.isFinite(row.duration) && row.duration>=120 && row.duration<=604800 &&
                            Number.isFinite(row.position) && row.position>=0 && row.position<=row.duration) embedded.push(row);
                    }
                }
            } catch (_) { inaccessibleFrames++; }
        }
        for (const element of Array.from(root.querySelectorAll('*')).slice(0, 3000)) {
            if (element.shadowRoot) scan(element.shadowRoot, depth + 1);
        }
    }
    scan(document);
    // Only collapse competing players when the decoded feature is provable.
    // Retain ambiguity for two active full-size videos or a paused previous episode.
    if (!protectedVideo && players.length>1) {
        const playing=players.filter(p=>p.active && p.large);
        const feature=playing[0];
        if(playing.length===1 && feature.decoded && feature.position>0 && feature.urls.size===1 &&
            players.every(p=>p===feature || !p.large || (!p.active && p.position===0 && p.area<=feature.area))) {
            for(const p of players)for(const url of p.urls)if(!feature.urls.has(url))candidates.delete(url);
            longFormPlayers=1;
            playerSources.splice(0,playerSources.length,feature.attached);
            readyBlobPlayers=String(feature.attached).startsWith('blob:')?1:0;
        }
    }
    if (!protectedVideo && longFormPlayers===0 && embedded.length===1) {
        const {hash,salt,position,duration,hls,at}=embedded[0];
        const id='tw-frame:'+hash;
        candidates.set(id,{url:id,salt,frameSample:at,position,duration,visible:true,attached:true,confirmed:true,
            mime:hls===true?'application/x-mpegURL':''});
        playerSources.push(id);longFormPlayers=1;
    }
    for (const entry of performance.getEntriesByType('resource').slice(-200)) add(entry.name);
    // Never mix recognized protected playback with a captured network URL.
    const all=Array.from(candidates.values());
    const playerUrls=all.filter(c=>c.visible);
    return { protectedVideo, longFormPlayers, visiblePlayers, opaquePlayers, readyBlobPlayers, inaccessibleFrames, playerSources:protectedVideo?[]:playerSources, candidates: protectedVideo ? [] : playerUrls.concat(all.filter(c=>!c.visible).reverse()).slice(0,24) };
})()
