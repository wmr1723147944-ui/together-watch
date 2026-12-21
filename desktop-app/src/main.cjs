'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, protocol, net, dialog, clipboard, shell, session, powerMonitor } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
const policy = require('./policy.cjs');
const {PeerPlayer}=require('./peer-player.cjs');
const {startSites}=require('./peer-sites.cjs');
const clientUpdates = require('./client-updates.cjs');
const {liveContents,requestBelongsToView}=require('./view-lifecycle.cjs');
const siteDirectory = require('./site-directory.cjs');
const {createMetadataBrowser}=require('./metadata-browser.cjs');
const {verificationMode}=require('./verification-mode.cjs');
const {readPlayingMetadata}=require('./playing-metadata.cjs');
const {script:CATALOG_SCRIPT,api:catalogAdapters}=require('./catalog-adapters.cjs');
const { MediaCatalog, preferWeb, mediaKind, featureIds, webOnlyChild, observePlayback, compatibilitySource } = require('./media-catalog.cjs');
const {MediaTransport,anonymousHeaders,publicMediaUrl}=require('./media-transport.cjs');
const {PageLoadRecovery}=require('./page-load-recovery.cjs');
const {episodeConfirmation}=require('./episode-confirmation.cjs');
const AGENT = fs.readFileSync(path.join(__dirname, 'danmaku-overlay.js'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, 'player-agent.js'), 'utf8');
const MEDIA_SCAN = fs.readFileSync(path.join(__dirname, 'media-scan.js'), 'utf8');
const MEDIA_BINDINGS = fs.readFileSync(path.join(__dirname, 'media-bindings.js'), 'utf8');
const EPISODE_GUARD = fs.readFileSync(path.join(__dirname, '../ui/episode-media-guard.js'), 'utf8');
const ADJACENT = fs.readFileSync(path.join(__dirname, '../ui/next-episode.js'), 'utf8').trim();
function episodeProgram({source,item,episode,line}) {
    return {source,item,episode,...(line ? {line} : {})};
}
const INLINE = fs.readFileSync(path.join(__dirname,'inline-video.js'),'utf8');
const LINE_RESCUE = fs.readFileSync(path.join(__dirname,'line-rescue.js'),'utf8');
const SOURCE_FALLBACK = fs.readFileSync(path.join(__dirname,'source-fallback.js'),'utf8');
const SURFACE = fs.readFileSync(path.join(__dirname,'room-surface.js'),'utf8')+'(function(){\n'+AGENT+'\n});';
const PICTURE_CLICKS = fs.readFileSync(path.join(__dirname,'../ui/picture-clicks.js'),'utf8');
const MEDIA_HOLD = fs.readFileSync(path.join(__dirname,'media-handoff.js'),'utf8');
const PLAYER_URL = policy.APP_ORIGIN + '/player.html';
const FAST_SCAN_MS=24000, LATE_SCAN_MS=36000;
const SMOKE = !app.isPackaged && process.argv.includes('--smoke-test');
const PACKAGE_CHECK = process.argv.includes('--verify-package');
const shells = new Map();
const metadataControls = new Map();
const playerControls = new Map();
const playerPreferenceFrames = new Map();
const enhancementModes = new Set(['off','efficiency','quality','ultra']);
protocol.registerSchemesAsPrivileged([{ scheme: 'tw-app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream:true } }]);
app.enableSandbox();
if (SMOKE || PACKAGE_CHECK) app.setPath('userData', path.join(app.getPath('temp'), `tw-desktop-check-${process.pid}`));
else {
    // An older tray instance can own the lock and silently restore its own
    // window. Older builds don't understand second-instance version data.
    const marker=path.join(app.getPath('userData'),'running-version.txt');
    if(!app.requestSingleInstanceLock()){
        let version='';
        try {version=fs.readFileSync(marker,'utf8');} catch {}
        if(version!==app.getVersion())dialog.showErrorBox('一起看 · 另一个版本正在运行',
            '这次打开的 '+app.getVersion()+' 没有启动。请先退出正在运行的一起看。若右下角托盘还有图标，右键选择「彻底退出」，再打开本版本。');
        app.exit(0);
    }else{
        try {fs.writeFileSync(marker,app.getVersion(),'utf8');} catch {}
        app.once('will-quit',()=>{try {fs.unlinkSync(marker);} catch {}});
    }
}

const securePreferences = extra => ({ sandbox: true, contextIsolation: true, nodeIntegration: false,
    webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, ...extra });
const timeout = (promise, ms = 2500) => {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })]).finally(() => clearTimeout(timer));
};
function installAssets(ses, mediaTransport=null) {
    const assets = new Map(['index.html','shell.css','shell.js','player.html','player.css','picture-clicks.js','player.js','controls.js','app-icon.svg','enhancement.js','enhancement/efficiency.json','enhancement/quality.json','enhancement/ultra.json']
        .map(name => ['/' + name, path.join(__dirname, '..', 'ui', name)]));
    const bundledHls = path.join(__dirname, '..', 'ui', 'hls.min.js');
    assets.set('/hls.min.js', fs.existsSync(bundledHls) ? bundledHls : path.join(__dirname, '../../static/vendor/hls-1.5.18.min.js'));
    ses.protocol.handle('tw-app', request => {
        const url = new URL(request.url);
        if(mediaTransport && url.host==='desktop' && url.pathname.startsWith('/media/'))return mediaTransport.handle(request);
        if (url.host !== 'desktop' || !assets.has(url.pathname)) return new Response('Not found', { status: 404 });
        return net.fetch(pathToFileURL(assets.get(url.pathname)).href);
    });
}

async function createDesktop({ server = policy.SERVER, testSource = '', visible = true, testUpdates = false, testMediaFetch = null } = {}) {
    if (!SMOKE && server !== policy.SERVER) throw new Error('Untrusted server');
    const win = new BrowserWindow({ title: '一起看 · Windows '+app.getVersion(), width: 1360, height: 850, minWidth: 980, minHeight: 680,
        backgroundColor: '#111020', show: visible, autoHideMenuBar: true, icon: path.join(__dirname, '../assets/app.ico'),
        webPreferences: securePreferences({ preload: path.join(__dirname, 'preload.cjs') }) });
    win.setMenu(null);
    win.on('page-title-updated',event=>event.preventDefault());
    // Retain host rights when returning to setup in this window session. Never
    // place the capability in invitations, renderers or source-site views.
    const ownedRooms = new Map();
    let video = null, roomView = null, discoveryView = null, current = null, generation = 0, timer = null;
    let browsing = false, cinema = false, pendingEpisode = null, selectionFailed = false;
    const confirmation=episodeConfirmation(request=>{
        if(request!==pendingEpisode)return;
        pendingEpisode=null;selectionFailed=true;selected=null;
        layout();status('确认集数超时，仍在当前房间。可重试本集，或在选集面板换源。');
        const wc=liveContents(video);
        if(wc)timeout(wc.executeJavaScript("document.querySelectorAll('video').forEach(v=>v.pause())")).catch(()=>{});
    });
    function confirmEpisode(request){pendingEpisode=request;confirmation.start(request);}
    let videoGeneration = 0;
    let selected = null, playerSession = 0, full = false, crop = false, searchingSince = 0;
    let micApproved = false, switching = false;
    let builtin = null, scanning = null, lastScan = 0, lastOriginalPause = 0, sourcePage = '';
    let sourceHeld = false;
    let playbackProof=null, handoffPending=false, failedHandoff='', lineProbeAt=0, searchedEpoch=-1, webReadyEpoch=-1;
    const attemptedPaths=new Set();
    let manualWeb = false, requestedPage = '', resolveUntil = 0, autoAttempted = false;
    let assist = null;
    let peer=null, peerTried=false;
    const peerPref=path.join(app.getPath('userData'),'peer-mode-v1');
    let peerEnabled=false;
    try{peerEnabled=!SMOKE && fs.readFileSync(peerPref,'utf8')==='yes';}catch{}
    function stopPeer(){
        const old=peer;peer=null;old?.close();
    }
    let inline=null,surfaceScans=0,lastSurface='',scanWindowStarted=false,fallbackUntil=0,scanHint='';
    const restartScanWindow=()=>{ autoAttempted=false;resolveUntil=Date.now()+FAST_SCAN_MS+LATE_SCAN_MS; };
    const slowScan=()=>Date.now()>=resolveUntil-LATE_SCAN_MS;
    const pageLoad=new PageLoadRecovery();
    function loadVideoDocument(page,retry=false){
        const wc=liveContents(video);if(!wc)return;
        const blank=!manualWeb && (preferWeb(page)||!!mediaKind(page));
        if(!retry){if(blank)pageLoad.clear();else pageLoad.begin(page);}
        const ticket=pageLoad.current;
        wc.loadURL(blank?'about:blank':page).catch(error=>{
            if(wc===liveContents(video)&&ticket===pageLoad.current&&!blank){pageLoad.fail(page,Number(error.errno)||-2);layout();}
        });
    }
    function preparePlayback(page,recovery=false) {
        if(!recovery)attemptedPaths.clear();
        stopPeer();peerTried=recovery;
        leaveInline();
        requestedPage = page; manualWeb = false; autoAttempted = false; assist=null;
        surfaceScans=0;lastSurface='';scanWindowStarted=false;fallbackUntil=0;scanHint='';
        restartScanWindow();
        liveContents(video)?.setAudioMuted(true);
    }
    const scanTime = () => Math.max(0,Math.floor((Date.now()+FAST_SCAN_MS+LATE_SCAN_MS-resolveUntil)/1000));
    const gateText = () => peer && !builtin ? '正在尝试 P2P，连不上会自动切回网页解析…'
        : pageLoad.current?.verification ? '请在原网页完成验证，再点「接回内置播放」，不用重新进房。'
        : pageLoad.message || (selectionFailed ? '还没确认是哪一集。可重试本集、换来源，或打开原网页核对。'
        : catalog.reason || (preferWeb(requestedPage) ? '这个平台需要在原网页播放。'
        : pendingEpisode ? '正在加载并确认所选集数 · '+scanTime()+' 秒'
        : autoAttempted || Date.now() >= resolveUntil ? scanHint || '网页还没有加载出播放器。请重试本集或换来源。'
        : slowScan() && scanHint ? scanHint
        : canAssist() ? '正在尝试网页播放，识别到本集后会自动接回…'
        : slowScan() ? '正在继续查找本集的视频 · '+scanTime()+' 秒'
        : '正在为这一集准备内置播放 · '+scanTime()+' 秒'));
    let draft = null, managed = null, finderMode = 'catalog', selecting = false;
    let toolsExpanded = false;
    let currentProgram = null, openingEpisodes = false, builtinHistory = null, historyProbeAt=0;
    let episodeView=null, episodeTimer=null, episodeGeneration=0, autoPicker=false;
    // Keep search context and the most recent original-site page, not a growing
    // collection of background tabs. Login state stays in videoPartition.
    const finderViews = new Map();
    const parkedFinders = new WeakSet();
    let finderGeneration = 0;
    const catalog = new MediaCatalog(), requests = new Map();
    const activeVideo = () => builtin || video;
    function inactiveSample(phase) {
        const data={active:false,playback_phase:phase,program_revision:managed?.revision||0};
        if(managed?.local && !managed.owner)data.local_program=episodeProgram(currentProgram);
        status({playbackPhase:phase});
        return roomView.webContents.executeJavaScript('window.TogetherWatchMobile.receive('+JSON.stringify(data)+');window.TogetherWatchMobile.drain()');
    }
    const status = data => { if (!win.isDestroyed()) win.webContents.send('desktop:status', typeof data === 'string' ? { message: data } : data); };
    let updateBusy=false,updatePrompt=false,updateTimer=null,updateResult=null;
    // "Later" lasts for this launch, not across tomorrow's/new app launch.
    // Keep a result received out of focus/in a room so it can be offered later.
    const notifiedVersions=new Set();
    async function checkUpdates(manual=false) {
        if(updateBusy || updatePrompt || win.isDestroyed())return;
        updateBusy=true;status({updateChecking:true});
        let result;
        try {result=await clientUpdates.check(net.fetch,server,app.getVersion());}
        catch {result={state:'offline'};}
        updateBusy=false;if(win.isDestroyed())return;
        updateResult=result;
        status({updateChecking:false,updateAvailable:result.state==='available'});
        return notifyUpdate(manual);
    }
    async function notifyUpdate(manual=false) {
        if(updatePrompt || win.isDestroyed())return;
        const result=updateResult;
        if(!clientUpdates.mayNotify(result,{manual,notifiedVersions,watching:!!current || !win.isFocused()}))return;
        updatePrompt=true;
        if(result.state==='available')notifiedVersions.add(result.version);
        try {
            if(result.state!=='available') {
                const message=result.state==='current'?'当前已经是最新版本':result.state==='unpublished'?'服务器尚未发布安装包':'暂时无法检查更新';
                await dialog.showMessageBox(win,{type:'info',title:'一起看 · 检查更新',message,
                    detail:'当前 Windows 版本：'+app.getVersion()+'。你可以继续使用，稍后再检查。',buttons:['知道了']});return;
            }
            const answer=await dialog.showMessageBox(win,{type:'info',title:'一起看 · 发现新版本',message:'发现 Windows '+result.version+'，是否更新？',
                detail:result.notes.join('\n')+'\n\n点击「立即更新」打开官方下载页；下载后退出旧版，完整解压到新文件夹即可。稍后再说：本次不再提醒，下次启动时重新检查。不会自动安装或退出房间。',
                buttons:['立即更新','稍后再说'],defaultId:0,cancelId:1});
            if(win.isDestroyed())return;
            if(answer.response===0)await shell.openExternal(policy.SERVER+'/downloads');
        } catch {status('无法打开更新页面，可稍后再试。');}
        finally {updatePrompt=false;}
    }
    win.on('focus',()=>notifyUpdate(false));
    win.on('closed',()=>clearInterval(updateTimer));
    const roomTrusted = wc => !!current && wc === roomView?.webContents && policy.isRoomUrl(wc.getURL(), current.room, server);
    const sourceAllowed = url => !!policy.publicHttps(url) || (SMOKE && testSource && typeof url === 'string' && url.startsWith(testSource));
    const roomPartition = session.fromPartition(SMOKE ? `room-test-${win.id}` : 'persist:tw-room');
    const videoPartition = session.fromPartition(SMOKE ? `video-test-${win.id}` : 'persist:tw-video');
    const metadataTabs=new Map();
    const metadataBrowser=createMetadataBrowser(win,videoPartition,{hidden:SMOKE,pages:metadataTabs});
    const episodeMetadataBrowser=createMetadataBrowser(win,videoPartition,{hidden:SMOKE,pages:metadataTabs});
    const verification=verificationMode(win,server,{
        smoke:SMOKE || PACKAGE_CHECK,
        park() {
            closeViews();
            metadataBrowser.flush();
        },
        reopen() {
            status({finder:true,message:'已回到找片页。'});
            showDiscovery().catch(()=>status('找片页打开失败，请点推荐首页重试。'));
        }
    });
    // No source-site cookies, login state or general shell bridge in the
    // independent player. Its preload exposes only guarded playback controls.
    const playerPartition = session.fromPartition(`player-${win.id}-${crypto.randomBytes(6).toString('hex')}`);
    const mediaTransport=new MediaTransport(SMOKE ? testMediaFetch || undefined : undefined,(info,resource)=>{
        if(SMOKE)console.log('media-transport',JSON.stringify(info));
        const player=liveContents(builtin);
        if(player?.getURL()===PLAYER_URL && /^(PRIVATE_HOST|PROTECTED_PLAYLIST|UNSAFE_MEDIA_URL|UNSAFE_REDIRECT|HTTP_\d{3})$/.test(info.code))
            player.executeJavaScript('window.__twBuiltin?.networkFailure(...'+JSON.stringify([resource,info.code])+')').catch(()=>{});
    }), mediaHeaders=new Map();
    installAssets(playerPartition,{handle:req=>req.url.startsWith('tw-app://desktop/media/peer/')
        ? peer?.handle(req) ?? new Response(null,{status:404}) : mediaTransport.handle(req)});
    const playerFullscreen = (wc, permission) => permission === 'fullscreen' && !!wc && wc === liveContents(builtin) && wc.getURL() === PLAYER_URL;
    playerPartition.setPermissionCheckHandler(playerFullscreen);
    playerPartition.setPermissionRequestHandler((wc, permission, callback) => callback(playerFullscreen(wc, permission)));
    playerPartition.webRequest.onBeforeRequest((details, callback) => callback({ cancel:
        !(details.url.startsWith(policy.APP_ORIGIN + '/') || policy.publicHttps(details.url) || details.url.startsWith('blob:tw-app:')) }));
    playerPartition.webRequest.onBeforeSendHeaders((details, callback) => {
        const headers = { ...details.requestHeaders };
        for (const name of Object.keys(headers)) if (/^(cookie|authorization|proxy-authorization)$/i.test(name)) delete headers[name];
        callback({ requestHeaders: headers });
    });
    playerPartition.on('will-download', event => event.preventDefault());

    function reportMedia(message) { status({ candidates: catalog.summaries(supportsHandoff()), builtin: !!builtin, inline:!!inline, ...(message ? { message } : {}) }); }
    let pendingSurface=null;
    function leaveInline() {
        // The child can acknowledge a claim just before the user selects
        // original mode. Cancel that claim even if no parent is mounted yet.
        if(pendingSurface && !pendingSurface.isDestroyed())
            pendingSurface.executeJavaScript('window.__twSurface?.stop()').catch(()=>{});
        pendingSurface=null;
        const old=inline;if(!old)return;
        if(selected && !selected.frame.isDestroyed())
            selected.frame.executeJavaScript('window.__twDesktopPlayer?.focus(false,false)').catch(()=>{});
        inline=null;selected=null;
        video?.setVisible(false);
        if(old.wc.isDestroyed())return;
        old.wc.setAudioMuted(true);
        if(!browsing)holdHelpers(old,false);
        if(old.embedded){
            old.wc.executeJavaScript('window.__twSurface?.stop()').catch(()=>{});
            return;
        }
        old.wc.removeInsertedCSS(old.css).catch(()=>{});
        old.wc.executeJavaScriptInIsolatedWorld(991,[{code:INLINE+"('restore',"+JSON.stringify(old.token)+")"}]).catch(()=>{});
    }
    async function prepareWaitingVideo(wc,epoch,session){
        const p=currentProgram;
        // Some sites create the video only once the automatic handoff makes
        // their page visible. Never start an explicitly opened original page.
        const allowed=()=>epoch===videoGeneration && wc===liveContents(video) && currentProgram===p &&
            !autoAttempted && (!episodeView || autoPicker) && !verification.parked && !wc.isLoadingMainFrame() &&
            !win.isMinimized() && (!visible || win.isVisible()) &&
            (session ? assisting(session) && video.getVisible() && Date.now()<session.startUntil && !session.started
                : !manualWeb && scanWindowStarted && Date.now()<resolveUntil && scanTime()>=1 && eligiblePage() && wc.isAudioMuted());
        if(!allowed())return;
        if(nestedPlayer()){
            const frames=wc.mainFrame.frames;
            if(frames.length>32)return;
            await Promise.all(frames.filter(f=>sourceAllowed(f.url) && !webOnlyChild(f,wc.mainFrame))
                .map(f=>timeout(f.executeJavaScript(SURFACE+'true')).catch(()=>false)));
        }
        if(!allowed())return;
        const code=CATALOG_SCRIPT+';'+SURFACE+'window.__twSurface?.prepare('+JSON.stringify(episodeProgram(p))+','+!!session+')';
        await timeout(wc.executeJavaScript(code));
    }
    async function useLoadedVideo(expectedBuiltin=null) {
        const wc=liveContents(video),p=currentProgram,epoch=videoGeneration;
        const allowed=()=>wc && !wc.isDestroyed() && wc===liveContents(video) && epoch===videoGeneration && builtin===expectedBuiltin && !manualWeb && !browsing && !pendingEpisode && !selectionFailed && !catalog.protected;
        if(inline || !allowed() || !supportsHandoff() || p.episode==='page')return false;
        if(!await confirmedPage(wc) || !allowed() || currentProgram!==p)return false;
        // A hidden metrics frame is not a second player. Inspect actual layout
        // in the isolated world and bind only an unambiguous direct child.
        if(wc.mainFrame.framesInSubtree.length>32)return false;
        const src=await timeout(wc.executeJavaScriptInIsolatedWorld(991,[{code:INLINE+"('frame')"}]));
        if(!allowed() || currentProgram!==p || typeof src!=='string')return false;
        if(src){
            if(!nestedPlayer() || !sourceAllowed(src) || preferWeb(src))return false;
            const children=wc.mainFrame.frames.filter(f=>sourceAllowed(f.url) && new URL(f.url).origin===new URL(src).origin);
            const frame=children[0];
            if(children.length!==1 || webOnlyChild(frame,wc.mainFrame))return false;
            // Leave the document muted and behind the gate until both the
            // selected episode and the exact child decoder have attested.
            await timeout(frame.executeJavaScript(SURFACE+'true'));
            if(!allowed())return false;
            const code=CATALOG_SCRIPT+';'+SURFACE+'window.__twSurface?.probe('+JSON.stringify(episodeProgram(p))+')';
            pendingSurface=wc;
            if(!await timeout(wc.executeJavaScript(code)))return false;
            if(pendingSurface!==wc || !allowed() || currentProgram!==p || !matchesProgram(wc) || frame.isDestroyed() ||
                frame.parent!==wc.mainFrame || !sourceAllowed(frame.url) || webOnlyChild(frame,wc.mainFrame)){
                if(!wc.isDestroyed())wc.executeJavaScript('window.__twSurface?.stop()').catch(()=>{});
                return false;
            }
            pendingSurface=null;
            if(builtin)closeBuiltin(true);
            inline={wc,embedded:frame};selected=null;playerSession++;videoGeneration++;
            holdHelpers(inline,true);
            autoAttempted=true;wc.setAudioMuted(false);layout();reportMedia('已接上本集，使用兼容播放。');return true;
        }
        const token=crypto.randomUUID(), mark='video[data-tw-inline="'+token+'"]',root='html[data-tw-inline-mode="'+token+'"]';
        // Even a removed/replaced video leaves a black surface, never a page of
        // ads. The user must explicitly select original-page mode to reveal it.
        const css=await wc.insertCSS([
            root+','+root+' body{background:#000!important;overflow:hidden!important}',
            root+' body *,'+root+' body *::before,'+root+' body *::after{visibility:hidden!important;pointer-events:none!important}',
            root+' *:has('+mark+'){transform:none!important;contain:none!important;overflow:visible!important}',
            root+' '+mark+'{visibility:visible!important;pointer-events:auto!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;z-index:2147483647!important;object-fit:contain!important;background:black!important}',
            root+' '+mark+'[controls]::-webkit-media-controls{display:flex!important;visibility:visible!important;pointer-events:auto!important}',
            root+' canvas[data-tw-overlay="'+token+'"]{visibility:visible!important}'
        ].join('\n'),{cssOrigin:'user'});
        let adopted=false;
        try{
            if(!allowed())return false;
            const args=JSON.stringify(['start',token,p.episode,{source:p.source,item:p.item,episode:p.episode}]);
            const ok=await timeout(wc.executeJavaScriptInIsolatedWorld(991,[{code:CATALOG_SCRIPT+';'+PICTURE_CLICKS+';'+INLINE+'(...'+args+')'}]));
            if(!ok || !allowed() || currentProgram!==p || !matchesProgram(wc))return false;
            if(builtin)closeBuiltin(true);
            inline={wc,css,token};adopted=true;selected=null;playerSession++;videoGeneration++;
            holdHelpers(inline,true);
            autoAttempted=true;wc.setAudioMuted(false);layout();reportMedia('已在房间接上本集，只显示视频。');return true;
        }finally{
            if(!adopted && !wc.isDestroyed()){
                wc.removeInsertedCSS(css).catch(()=>{});
                wc.executeJavaScriptInIsolatedWorld(991,[{code:INLINE+"('restore',"+JSON.stringify(token)+")"}]).catch(()=>{});
            }
        }
    }
    function closeBuiltin(resume=false) {
        stopPeer();
        if (!builtin) return;
        mediaTransport.reset();
        const old = builtin; builtin = null; selected = null; videoGeneration++;
        if(resume && handoffPending)failedHandoff=playbackProof?.id || '';
        if(sourceHeld && !browsing)holdMedia(liveContents(video),false,resume && handoffPending);
        sourceHeld=false;handoffPending=false;playbackProof=null;
        if(!win.isDestroyed())win.contentView.removeChildView(old);
        liveContents(old)?.close();
        liveContents(video)?.setAudioMuted(browsing || !manualWeb);
        reportMedia();
    }
    function resetMedia() {
        playbackProof=null;failedHandoff='';
        if(!builtin)stopPeer();
        assist=null;
        surfaceScans=0;lastSurface='';scanHint='';
        catalog.reset(); requests.clear(); lastScan = 0;
        mediaHeaders.clear();
        // A user-supplied media URL need not render as an HTML document first.
        if (mediaKind(sourcePage)) catalog.add(sourcePage, sourcePage);
        reportMedia();
    }
    // Observe only requests already made by this source view. No crawler, credential
    // copying or token forwarding to the server is involved.
    videoPartition.webRequest.onBeforeRequest((details, callback) => {
        if (requestBelongsToView(details,video) && requests.size < 512) {
            try {
                if(!webOnlyChild(details.frame,video.webContents.mainFrame))requests.set(details.id, videoGeneration);
            } catch { /* Detached frame: never offer its requests. */ }
        }
        callback({});
    });
    videoPartition.webRequest.onBeforeSendHeaders((details,callback)=>{
        if(requestBelongsToView(details,video) && requests.get(details.id)===videoGeneration && publicMediaUrl(details.url)){
            mediaHeaders.delete(details.url);mediaHeaders.set(details.url,anonymousHeaders(details.requestHeaders));
            if(mediaHeaders.size>256)mediaHeaders.delete(mediaHeaders.keys().next().value);
        }
        callback({});
    });
    videoPartition.webRequest.onResponseStarted(details => {
        if (!requestBelongsToView(details,video) || requests.get(details.id) !== videoGeneration
            || ![200, 206].includes(details.statusCode)) return;
        const type = Object.entries(details.responseHeaders || {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1];
        if (catalog.add(details.url, sourcePage, Array.isArray(type) ? type[0] : type)) reportMedia();
    });
    videoPartition.webRequest.onCompleted(details => requests.delete(details.id));
    videoPartition.webRequest.onErrorOccurred(details => requests.delete(details.id));

    function scanMedia() {
        if (scanning) return scanning;
        if (!video || pendingEpisode || selectionFailed) return Promise.resolve(false);
        lastScan = Date.now();
        scanning = collectMedia().catch(() => false).finally(() => { scanning = null; });
        return scanning;
    }
    // Kanju has a separate per-episode guard and only accepts top-frame video.
    function nestedPlayer() {
        return ['xingchen','pkavi','233dm','cupfox','yhdmoe','huarw','blender'].includes(currentProgram?.source);
    }
    function supportsHandoff() {
        return nestedPlayer() || (currentProgram?.source==='kanju' && currentProgram.episode!=='page');
    }
    function eligiblePage(){
        const wc=liveContents(video);
        return !!wc && !builtin && !inline && !browsing && !pendingEpisode && !selectionFailed &&
            !catalog.protected && !pageLoad.blocked && !pageLoad.current?.verification &&
            !preferWeb(requestedPage) && matchesProgram(wc);
    }
    function canAssist(){
        // Give the decoder a chance to finish an in-progress video-only
        // handoff. Do not wait for the whole scan budget on a stalled site.
        return !manualWeb && !autoAttempted && scanWindowStarted && Date.now()<resolveUntil &&
            scanTime()>=(surfaceScans || catalog.previousMain ? 14 : 6) &&
            !playbackProof?.advancing && (!episodeView || autoPicker && searchedEpoch!==videoGeneration) && !verification.parked &&
            !win.isMinimized() && (!visible || win.isVisible()) && eligiblePage() &&
            !video.webContents.isLoadingMainFrame();
    }
    function assisting(session){
        return !!session && session===assist && manualWeb && session.epoch===videoGeneration &&
            session.program===currentProgram && Date.now()<session.until && eligiblePage();
    }
    function readyToReturn(session,id){
        return assisting(session) && session.playback?.advancing && session.playback.id===id && catalog.automaticId===id;
    }
    function matchesProgram(wc, checkingPrompt=false) {
        if (!supportsHandoff()) return false;
        const url=wc.getURL();
        if(!sourceAllowed(url))return false;
        const page=new URL(url);
        // A challenge can add a temporary query. Ignore it only to display
        // the prompt; playback still requires an exact canonical episode.
        if(checkingPrompt) {
            const requested=new URL(requestedPage);
            return page.origin===requested.origin && page.pathname===requested.pathname;
        }
        if(['cupfox','yhdmoe','blender'].includes(currentProgram.source)) return page.href===requestedPage;
        const actual=catalogAdapters.fromPage(page.href);
        return actual?.source===currentProgram.source && actual.item===currentProgram.item && actual.episode===currentProgram.episode;
    }
    // Some sites keep the same page URL when the user changes episodes.
    // Only the initial selection may click; a later check must never do so.
    function episodeButton(source, episode, select) {
        const sakura=source==='yhdmoe';
        const buttons=document.querySelectorAll(sakura?'a.my-episode[play_ep]':'span.play-btn[ep_slug]');
        const button=Array.from(buttons).find(n=>n.getAttribute(sakura?'play_ep':'ep_slug')===episode);
        if(!button)return false;
        const active=sakura?'disabled':'on';
        if(select && !button.classList.contains(active))button.click();
        return button.classList.contains(active);
    }
    function checkEpisodeButton(wc, program, select=false) {
        const args=JSON.stringify([program.source, program.episode, select]);
        return timeout(wc.executeJavaScriptInIsolatedWorld(991,[{code:'('+episodeButton.toString()+')(...'+args+')'}])).catch(()=>false);
    }
    async function confirmedPage(wc) {
        if(!matchesProgram(wc))return false;
        return !['cupfox','yhdmoe'].includes(currentProgram.source) || checkEpisodeButton(wc,currentProgram);
    }
    async function collectMedia() {
        const epoch = videoGeneration, wc = video.webContents;
        const nested=nestedPlayer(), session=assist;
        try {
            if (preferWeb(sourcePage)) catalog.block('该平台需保留原网页登录与播放，不转移会员或受保护视频。');
            else {
                const results = await Promise.all(wc.mainFrame.framesInSubtree.slice(0, 32).map(async frame => {
                    try {
                        if (!sourceAllowed(frame.url) && frame.url !== 'about:blank') return null;
                        if(webOnlyChild(frame,wc.mainFrame))return null;
                        if(frame===wc.mainFrame && frame.url!=='about:blank' && preferWeb(frame.url))return {data:{protected:true},page:frame.url};
                        const program = currentProgram?.source==='kanju' && frame===wc.mainFrame ? currentProgram : null;
                        const code=program ? CATALOG_SCRIPT+';'+EPISODE_GUARD+';window.__twEpisodeMediaGuard.read('+JSON.stringify(program)+',()=>{const d='+MEDIA_SCAN+';return {...d,protectedVideo:d.protected,longFormPlayers:d.candidates.filter(c=>c.main).length,playerSources:d.candidates.filter(c=>c.main).map(c=>c.url),candidates:d.candidates.map(c=>({...c,visible:c.main,attached:c.current}))};})' : MEDIA_SCAN;
                        // The main preload does not run in a nested player. Install the
                        // same page-only Hls observer there, without any native bridge.
                        const data = await timeout(frame.executeJavaScript(nested && frame!==wc.mainFrame
                            ? MEDIA_BINDINGS+'\n;'+code : code));
                        return { data, mainFrame:frame===wc.mainFrame, page: frame.url === 'about:blank' ? wc.getURL() : frame.url };
                    } catch { return null; }
                }));
                if (epoch !== videoGeneration || wc !== video?.webContents) return false;
                const sameEpisode=!nested || await confirmedPage(wc);
                if (epoch !== videoGeneration || wc !== video?.webContents) return false;
                const mainIds = [], players = [], visibleIds=new Set();let playingPreview=false;
                for (const result of results.filter(Boolean)) {
                    if (result.data?.protected || preferWeb(result.page)) { catalog.block(); break; }
                    // Only the main document was checked against Kanju's active
                    // episode. A separate promotion frame must not win or veto it.
                    if (currentProgram?.source==='kanju' && !result.mainFrame) continue;
                    for (const item of (result.data?.candidates || []).slice(0, 200)) {
                        if(item.dom && item.active && item.featureSize && !item.main)playingPreview=true;
                        const entry = catalog.add(item.url, result.page, item.hls && item.main?'application/x-mpegurl':'', item);
                        if(entry && item.dom && (!supportsHandoff() || (item.current && item.main && sameEpisode && item.featureSize)))visibleIds.add(entry.id);
                        if (item.main && sameEpisode && (!item.short || supportsHandoff())) {
                            if (supportsHandoff()) players.push({...item, id:entry?.id || ''});
                            else mainIds.push(entry?.id || '');
                        }
                    }
                }
                if (supportsHandoff()) {
                    if(playingPreview && players.every(p=>!p.active && !p.position))visibleIds.clear();
                    else mainIds.push(...featureIds(players));
                    // When a playing feature wins, do not leave its paused
                    // prefetch available as a second "line" for this episode.
                    if (mainIds.length===1 && mainIds[0]) {
                        for (const id of visibleIds) if (id!==mainIds[0]) visibleIds.delete(id);
                    }
                }
                catalog.finishScan(visibleIds);
                catalog.observeMain(mainIds);
                const surface=compatibilitySource(players,mainIds);
                playbackProof=observePlayback(players,mainIds,playbackProof);
                if(assisting(session)){
                    session.playback=playbackProof;
                    if(players.some(p=>p.active || p.position>0))session.started=true;
                }
                scanHint=players.length>1 && !mainIds.length ? '检测到多个视频，请在原网页播放正片后点「接回内置播放」。'
                    : surface ? '网页已解码正片，正在尝试兼容播放。也可手动打开原网页。'
                    : !sameEpisode ? '还没确认所选集数，请在原网页核对后重试。'
                    : !mainIds.length && wc.mainFrame.framesInSubtree.length>1 ? '嵌入播放器还没提供可用线路。请在原网页点播放后重试。' : '';
                surfaceScans=surface && !catalog.protected ? (surface===lastSurface?Math.min(2,surfaceScans+1):1) : 0;
                lastSurface=surface;
                if(sameEpisode && !playingPreview && (players.length===0 || (players.length===1 && !players[0].active)) && !results.some(r=>r?.data?.waitingSwitch))
                    await prepareWaitingVideo(wc,epoch,session).catch(()=>{});
            }
            if (catalog.protected && builtin) { closeBuiltin(); layout(); }
            reportMedia(); return true;
        } catch { return false; }
    }
    async function openBuiltin(id, automatic = false, session = null) {
        const finderEpoch=finderGeneration;
        if (browsing) return {ok:false,error:'请先回到播放页。'};
        if (!automatic && !await scanMedia()) return { ok: false, error: '页面仍在识别或选集，请稍后重试。' };
        if (browsing || finderEpoch!==finderGeneration) return {ok:false,error:'播放页已切换。'};
        const item = catalog.get(id);
        if (!item) return { ok: false, error: catalog.reason || '候选已过期，请重新识别。' };
        if (supportsHandoff() && !item.dom) return {ok:false,error:'这条线路已不在当前播放器中，请重新选择。'};
        if(currentProgram?.source==='kanju' && id!==catalog.automaticId)return {ok:false,error:'尚未确认这条线路属于当前集，请等待识别完成。'};
        const sourceEpoch = videoGeneration;
        const history = await readHistoryContext();
        await focusPlayer(false);
        if(supportsHandoff() && (!liveContents(video) || !await confirmedPage(video.webContents) || (automatic && catalog.automaticId!==id)))
            return {ok:false,error:'播放页已变化，正在重新确认本集。'};
        if (sourceEpoch !== videoGeneration || !video || !current || !catalog.get(id) || browsing || finderEpoch!==finderGeneration ||
            (automatic && (session ? !readyToReturn(session,id) : manualWeb))) return { ok: false, error: '播放页已切换，请重新选择视频。' };
        if(automatic && supportsHandoff() && (!playbackProof?.advancing || playbackProof.id!==id ||
            !['source','item','episode'].every(k=>history?.program?.[k]===currentProgram[k]))){
            if(session)session.playback=null;
            return {ok:false,error:'请在原网页核对当前集数。'};
        }
        leaveInline();closeBuiltin();
        return mountBuiltin(item,history,automatic && supportsHandoff());
    }
    async function mountBuiltin(item,history,playingWeb=false) {
        assist=null;
        manualWeb = false; autoAttempted = true;
        selected = null; videoGeneration++;
        const epoch = videoGeneration;
        builtin = new WebContentsView({ webPreferences: securePreferences({ session: playerPartition, backgroundThrottling: false, preload:path.join(__dirname,'player-preload.cjs') }) });
        builtinHistory = history;
        historyProbeAt=0;
        const view = builtin, wc = view.webContents;
        const playerId=wc.id;
        playerPreferenceFrames.set(playerId,event=>event.sender===wc && event.senderFrame===wc.mainFrame
            && event.senderFrame.url===PLAYER_URL && builtin===view);
        playerControls.set(playerId,(event,action)=>{
            if(!playerPreferenceFrames.get(playerId)?.(event) || browsing)return false;
            if(action==='episodes')return showEpisodes();
            if(action==='previous' || action==='next')return showEpisodes(action==='previous' ? -1 : 1);
            if(action==='fullscreen')return toggleFullscreen();
            if(action==='fit'){crop=!crop;return focusPlayer(full);}
            return false;
        });
        wc.on('destroyed',()=>{playerControls.delete(playerId);playerPreferenceFrames.delete(playerId);});
        wc.on('will-navigate', event => event.preventDefault());
        wc.on('will-redirect', event => event.preventDefault());
        wc.setWindowOpenHandler(() => ({ action: 'deny' }));
        wc.on('before-input-event', keyHandler);
        wc.on('enter-html-full-screen', () => { if(browsing || builtin!==view || win.isDestroyed())return;full = true; win.setFullScreen(true); layout(); focusPlayer(true); });
        wc.on('leave-html-full-screen', () => { if(builtin!==view || win.isDestroyed())return;full = false; win.setFullScreen(false); layout(); focusPlayer(false); });
        wc.on('render-process-gone', () => { if (builtin === view) { closeBuiltin(); full=false; win.setFullScreen(false); layout(); status('内置播放器已退出，可换来源或手动打开原网页。'); } });
        watchParkedMedia(wc);
        win.contentView.addChildView(view);
        video.webContents.setAudioMuted(true);
        handoffPending=playingWeb;
        sourceHeld=nestedPlayer() || playingWeb;
        if(sourceHeld)holdMedia(video.webContents,true,playingWeb);
        else pauseOriginal().catch(() => {});
        layout();
        try {
            await wc.loadURL(PLAYER_URL);
            if (epoch !== videoGeneration || builtin !== view) return { ok: false, error: '播放页已切换。' };
            const localUrl=item.peerUrl || mediaTransport.start(item,{'User-Agent':video.webContents.getUserAgent(),...mediaHeaders.get(item.url)},mediaHeaders);
            await wc.executeJavaScript(`window.__twBuiltin.load(${JSON.stringify({ url: localUrl, kind: item.kind, position: item.position,
                episodes:!!currentProgram && (!managed || !!managed.owner || canSwitchLocally()), localSwitch:canSwitchLocally(), canStep:canStepEpisode() })})`);
            toolsExpanded=false;layout();
            reportMedia('正在接入房间进度…');
            return { ok: true };
        } catch {
            if (builtin === view) {
                if(handoffPending && !browsing)restoreFailedHandoff();
                else {closeBuiltin();layout();}
            }
            return { ok: false, error: '内置播放器未能打开，请保留原网页播放。' };
        }
    }
    async function pauseOriginal() {
        const wc=liveContents(video);if(!wc)return;
        await Promise.all(wc.mainFrame.framesInSubtree.slice(0, 32).map(frame =>
            timeout(frame.executeJavaScript("document.querySelectorAll('video,audio').forEach(v=>v.pause())")).catch(() => {})));
    }
    function restoreFailedHandoff(){
        manualWeb=true;assist=null;
        closeBuiltin(true);
        layout();status('内置播放未能启动，已回到本集网页播放。');
    }
    function holdMedia(wc, hold, handoff=false) {
        if (!wc || wc.isDestroyed()) return;
        // Mute the entire renderer immediately, including inaccessible frames.
        // The page guard also stops delayed autoplay and preserves the position.
        if (hold) wc.setAudioMuted(true);
        const script=MEDIA_HOLD+(handoff ? hold?"('handoff')":"('resume')" : hold?"('hold')":"('restore')");
        for (const frame of wc.mainFrame.framesInSubtree.slice(0,32)) {
            if (!frame.isDestroyed()) timeout(frame.executeJavaScript(script)).catch(()=>{});
        }
    }
    function holdHelpers({wc,embedded},hold) {
        const script=MEDIA_HOLD+(hold?"('hold')":"('restore')");
        for(const frame of wc.mainFrame.framesInSubtree.slice(0,32)){
            if(frame!==wc.mainFrame && frame!==embedded && !frame.isDestroyed())
                timeout(frame.executeJavaScript(script)).catch(()=>{});
        }
    }
    function watchParkedMedia(wc) {
        wc.on('media-started-playing',()=>{
            if(sourceHeld && wc===liveContents(video)){holdMedia(wc,true);return;}
            if(!browsing && inline?.wc===wc)holdHelpers(inline,true);
            if (browsing && (wc===liveContents(video) || wc===liveContents(builtin))) holdMedia(wc,true);
        });
    }
    function parkPlayback() {
        if(peer){closeBuiltin();restartScanWindow();}
        assist=null;
        selected=null;
        confirmation.clear();
        if(inline?.embedded)inline.wc.executeJavaScript('window.__twSurface?.park()').catch(()=>{});
        holdMedia(liveContents(video),true);
        holdMedia(liveContents(builtin),true);
        // An inactive sample saves progress and detaches the playback socket
        // without broadcasting a pause or ending the user's voice call.
        if (roomTrusted(liveContents(roomView))) inactiveSample('identifying').catch(()=>{});
    }
    function restorePlayback() {
        if (!browsing) return;
        browsing=false;
        holdMedia(liveContents(video),sourceHeld);
        if(inline)holdHelpers(inline,true);
        holdMedia(liveContents(builtin),false);
        liveContents(video)?.setAudioMuted((!manualWeb && !inline) || !!builtin);
        liveContents(builtin)?.setAudioMuted(false);
        if (pendingEpisode) confirmation.start(pendingEpisode);
        if (!autoAttempted) restartScanWindow();
    }

    function guardSession(ses, isRoom) {
        ses.setPermissionCheckHandler((wc, permission, origin, details) => {
            if (permission === 'fullscreen') return (manualWeb || !!inline) && wc === video?.webContents;
            return isRoom && micApproved && permission === 'media' && origin === server
                && details.isMainFrame && details.mediaType === 'audio' && roomTrusted(wc);
        });
        ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
            if (permission === 'fullscreen') return callback((manualWeb || !!inline) && wc === video?.webContents);
            const url = details.requestingUrl || '';
            if (!isRoom || permission !== 'media' || !details.isMainFrame || !roomTrusted(wc)
                || !policy.isRoomUrl(url, current.room, server) || !Array.isArray(details.mediaTypes)
                || details.mediaTypes.length !== 1 || details.mediaTypes[0] !== 'audio') return callback(false);
            const epoch = generation;
            const result = await dialog.showMessageBox(win, { type: 'question', title: '加入语音',
                message: '允许一起看房间使用麦克风吗？', detail: '只用于你主动加入的房间通话，视频来源网页无法获得麦克风权限。',
                buttons: ['暂不允许', '允许本次通话'], defaultId: 0, cancelId: 0 });
            micApproved = result.response === 1 && epoch === generation && roomTrusted(wc);
            callback(micApproved);
        });
        ses.on('will-download', event => { event.preventDefault(); status('已拦截网页下载。此测试版不下载视频或安装其他软件。'); });
    }
    guardSession(roomPartition, true); guardSession(videoPartition, false);

    function layout() {
        if (win.isDestroyed()) return;
        const blocked=pageLoad.blocked && !pageLoad.current?.verification;
        status({advanced:toolsExpanded,browsing,cinema,gate:!!current && !builtin && !inline && (!manualWeb || blocked) && !browsing,gateText:gateText(),manualWeb,inline:!!inline,
            canResumeBuiltin:manualWeb && !blocked && !browsing && supportsHandoff() && !selectionFailed});
        const [width, height] = win.getContentSize();
        if (!video || !roomView) {
            const top = finderMode === 'catalog' ? 72 : 200;
            layoutFinder({x:0,y:top,width,height:Math.max(1,height-top)}, browsing);
            return;
        }
        const bounds = policy.panelBounds(width, height, full, toolsExpanded);
        video.setBounds(bounds.video); roomView.setBounds(bounds.room);
        if (builtin) { builtin.setBounds(bounds.video); builtin.setVisible(!browsing || full); }
        layoutFinder(bounds.video, browsing && !full);
        video.setVisible(((manualWeb && !blocked) || !!inline) && !builtin && (!browsing || full));
        roomView.setVisible(!full);
        if(episodeView) {
            const area=bounds.video, drawer=Math.min(area.width,420);
            episodeView.setBounds({x:area.x+area.width-drawer,y:area.y,width:drawer,height:area.height});
        }
    }
    function layoutFinder(bounds, visible) {
        if (!liveContents(discoveryView)) return;
        discoveryView.setBounds(bounds);
        if (visible) {
            parkedFinders.delete(discoveryView);
            discoveryView.setVisible(true);
            discoveryView.webContents.setAudioMuted(false);
        } else parkFinder(discoveryView).catch(() => {});
    }
    function keyHandler(_event, input) {
        if (input.type !== 'keyDown') return;
        if (episodeView && !autoPicker && ['Escape','BrowserBack'].includes(input.key)) {_event.preventDefault();closeEpisodePicker();}
        else if (input.key === 'F11') { _event.preventDefault(); toggleFullscreen(); }
        else if (input.key === 'Escape' && full) {
            _event.preventDefault();
            const view=builtin;
            if(!view)toggleFullscreen(false);
            else view.webContents.executeJavaScript('window.__twBuiltin?.dismissPicture()').catch(()=>false).then(closed=>{
                if(!closed && full && builtin===view)toggleFullscreen(false);
            });
        }
        else if (input.key === 'Escape' && toolsExpanded) { _event.preventDefault(); toolsExpanded=false; layout(); }
        else if (input.key.toLowerCase() === 'z' && full && input.control) { _event.preventDefault(); crop = !crop; focusPlayer(full); }
        else if (input.key === 'BrowserBack' || (input.key === 'ArrowLeft' && input.alt)) { _event.preventDefault(); goBack().catch(() => {}); }
    }
    async function focusPlayer(enabled) {
        if (builtin && !builtin.webContents.isDestroyed()) {
            try { await builtin.webContents.executeJavaScript(`window.__twBuiltin?.fullscreen(${full},${crop})`); } catch {}
            return;
        }
        if (!selected) return;
        try {
            await timeout(selected.frame.executeJavaScript(`window.__twDesktopPlayer?.focus(${Boolean(enabled)},${crop},${full})`));
            // The verified inline surface already sizes the entire frame path.
            if(inline)return;
            // Expand the iframe chain as well as its video, without rewriting
            // cross-origin security headers or moving content between sites.
            let child = selected.frame;
            while (child.parent) {
                const parent = child.parent;
                await timeout(parent.executeJavaScript(`(${function(childUrl, childName, enabled) {
                    const key = '__twDesktopFrameStyles';
                    if (!enabled) { for (const [el, style] of window[key] || []) { if (style === null) el.removeAttribute('style'); else el.setAttribute('style', style); } window[key] = null; return; }
                    if (window[key]) return;
                    const frames = Array.from(document.querySelectorAll('iframe'));
                    const frame = frames.find(f => childName && f.name === childName) || frames.find(f => f.src === childUrl) || (frames.length === 1 ? frames[0] : null);
                    if (!frame) return;
                    window[key] = [[frame, frame.getAttribute('style')]];
                    let node = frame.parentElement;
                    while (node) { window[key].push([node, node.getAttribute('style')]); node.style.setProperty('transform','none','important'); node.style.setProperty('contain','none','important'); node.style.setProperty('overflow','visible','important'); node = node.parentElement; }
                    frame.style.cssText += ';position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;border:0!important;z-index:2147483647!important;background:black!important';
                }.toString()})(${JSON.stringify(child.url)},${JSON.stringify(child.name)},${Boolean(enabled)})`));
                child = parent;
            }
        } catch { /* Frame navigation invalidates old handles. */ }
    }
    async function toggleFullscreen(value = !full) {
        if (!video || (value && (browsing || (!manualWeb && !inline && !builtin)))) return;
        if (!value && builtin && !builtin.webContents.isDestroyed()) {
            await builtin.webContents.executeJavaScript('document.fullscreenElement ? document.exitFullscreen() : undefined').catch(()=>{});
        }
        full = !!value;
        win.setFullScreen(full); layout();
        await focusPlayer(full || cinema);
        if (full) status('全屏：Esc / F11 返回，Ctrl+Z 切换完整画面和铺满裁边');
    }
    function closeViews(keepFinders = false) {
        closeEpisodePicker();
        keepFinders = keepFinders === true; // Window close passes an event, not a flag.
        pageLoad.clear();
        toolsExpanded=false;
        ++finderGeneration; metadataBrowser.cancelAll();
        leaveInline();closeBuiltin(); sourcePage = ''; resetMedia();
        ++generation; clearTimeout(timer); timer = null; selected = null; current = null; micApproved = false;
        full = false;
        if (!win.isDestroyed()) win.setFullScreen(false);
        const closingViews=new Set([video, roomView, ...(keepFinders ? [] : finderViews.values())]);
        // Invalidate owners before closing native views: close can dispatch
        // network/fullscreen callbacks synchronously.
        video = roomView = null;
        if(!keepFinders)discoveryView=null;
        for (const view of closingViews) if (view) {
            if (!win.isDestroyed()) win.contentView.removeChildView(view);
            liveContents(view)?.close();
        }
        if (keepFinders) { for (const view of finderViews.values()) parkFinder(view).catch(() => {}); }
        else { finderViews.clear(); discoveryView = null; }
        browsing = false; confirmEpisode(null); selectionFailed = false;
        draft = managed = null;
        currentProgram=null;
    }
    function setupView(view, isRoom) {
        const wc = view.webContents;
        wc.on('before-input-event', keyHandler);
        wc.on('will-attach-webview', event => event.preventDefault());
        wc.on('will-navigate', (event, url) => {
            if (isRoom ? !policy.isRoomUrl(url, current?.room, server) : !sourceAllowed(url)) event.preventDefault();
        });
        wc.on('will-redirect', (event, url) => {
            if (isRoom ? !(url === server + '/' || policy.isRoomUrl(url, current?.room, server)) : !sourceAllowed(url)) event.preventDefault();
            else if(!isRoom && wc===liveContents(video))pageLoad.redirect(url);
        });
        wc.setWindowOpenHandler(({ url }) => {
            if (!isRoom && manualWeb && !builtin && sourceAllowed(url)) {
                // No hidden popups. Let the user decide whether this is a
                // requested playback/login page rather than an advertisement.
                const epoch = generation;
                dialog.showMessageBox(win, { type: 'question', message: '播放页想打开一个新页面',
                    detail: new URL(url).hostname + '\n是否在左侧打开？当前播放会停止。',
                    buttons: ['取消', '打开'], defaultId: 0, cancelId: 0 }).then(result => {
                    if (result.response === 1 && epoch === generation) navigateVideo(url);
                });
            }
            return { action: 'deny' };
        });
        wc.on('render-process-gone', () => {
            if(!isRoom && wc===liveContents(video) && !builtin){pageLoad.fail(pageLoad.current?.final,-2);layout();}
            status(isRoom ? '房间进程中断，请重新设置并入房' : pageLoad.message || '播放页进程中断，请重试本集');
        });
        wc.on('did-fail-load', (_e, code, _description, _url, mainFrame) => {
            if (mainFrame && code !== -3) {
                if(!isRoom && wc===liveContents(video)){pageLoad.fail(_url,code);layout();}
                status(isRoom ? '房间加载失败，请检查网站和网络' : pageLoad.message || '视频页加载失败，请重试本集');
            }
        });
        if (!isRoom) {
            watchParkedMedia(wc);
            wc.on('dom-ready',async()=>{
                const ticket=pageLoad.current, epoch=videoGeneration;
                if(!ticket || wc!==liveContents(video) || !matchesProgram(wc,true))return;
                const challenge=await timeout(wc.executeJavaScriptInIsolatedWorld(991,[{code:`
                    /just a moment|security check|请稍候|安全验证|安全检查/i.test(document.title) ||
                    !!document.querySelector('form#challenge-form, #challenge-running')
                `}])).catch(()=>false);
                if(ticket!==pageLoad.current || epoch!==videoGeneration || wc!==liveContents(video))return;
                ticket.verification=challenge;
                layout();
            });
            wc.on('frame-created',(_event,{frame})=>{
                // A short-lived advert may navigate away before this callback.
                frame?.on('dom-ready',()=>{
                    if(wc!==liveContents(video) || !nestedPlayer() || frame.isDestroyed()
                        || !matchesProgram(wc) || !sourceAllowed(frame.url) || preferWeb(frame.url))return;
                    frame.executeJavaScript(MEDIA_BINDINGS+'\n;window.__twMediaBindings?.read(null);').catch(()=>{});
                });
            });
            wc.on('did-start-navigation', (_e, url, _inPlace, main) => {
                if(!main && !_inPlace && inline?.embedded && inline.wc===wc &&
                    (!_e.frame || inline.embedded.isDestroyed() || _e.frame.frameTreeNodeId===inline.embedded.frameTreeNodeId)){
                    leaveInline();resetMedia();restartScanWindow();layout();return;
                }
                if(main && inline)leaveInline();
                if (main && !builtin) { if (sourceAllowed(url)) sourcePage = url; videoGeneration++; selected = null; resetMedia(); layout(); }
            });
            wc.on('did-navigate', (_e, url, httpStatus) => {
                if(wc===liveContents(video) && pageLoad.current)pageLoad.current.verification=false;
                if(wc===liveContents(video)){pageLoad.loaded(url,httpStatus);layout();}
                if (pendingEpisode && url !== pendingEpisode.page) {
                    const actual=policy.programSelection(url,server);
                    if(actual?.source!==pendingEpisode.source || actual?.item!==pendingEpisode.item || actual?.episode!==pendingEpisode.episode){confirmEpisode(null);selectionFailed=true;}
                }
                selected = null; searchingSince = Date.now(); status({ source: sourceAllowed(url)?url:requestedPage, message: manualWeb?'已打开原网页，请点播放。':gateText() });
            });
            wc.on('enter-html-full-screen', () => { if(browsing || (!manualWeb && !inline) || builtin)return; full = true; win.setFullScreen(true); layout(); });
            wc.on('leave-html-full-screen', () => { full = false; win.setFullScreen(false); layout(); focusPlayer(cinema); });
        }
    }
    async function navigateVideo(url, selection = null, finderEpoch = finderGeneration, recovery=false) {
        if (!sourceAllowed(url) || !video) return { ok: false, error: '请输入公开的 HTTPS 链接' };
        closeEpisodePicker();
        if(!managed)currentProgram=policy.programSelection(url,server);
        toolsExpanded=false;
        const keepFull = full && !!builtin && !!selection && !browsing;
        preparePlayback(url,recovery); closeBuiltin(); sourcePage = url; resetMedia();
        const navigation = ++videoGeneration;
        if(!keepFull)await toggleFullscreen(false);
        if (navigation !== videoGeneration || !video) return { ok: false, error: '播放页已切换' };
        selected = null; searchingSince = Date.now();
        // A Back pressed while fullscreen was closing takes precedence.
        if (finderEpoch===finderGeneration) browsing = false;
        selectionFailed = false;
        if (selection) cinema = true;
        confirmEpisode(['cupfox', 'yhdmoe', 'kanju'].includes(selection?.source) ? { ...selection } : null);
        if(browsing)confirmation.clear();
        layout();
        loadVideoDocument(url);
        return { ok: true };
    }
    async function programApi(route, method = 'GET', selection = null, owner = '') {
        const response = await net.fetch(server + route, {method, redirect:'error', credentials:'omit',
            signal:AbortSignal.timeout(12000), headers:{'Content-Type':'application/json', ...(owner ? {Authorization:'Bearer ' + owner} : {})},
            ...(selection ? {body:JSON.stringify({selection})} : {})});
        if (!response.ok) throw new Error(response.status === 404 ? '房间不存在、已过期，或服务器尚未更新到邀请选片版' : '房间选片失败，请重试或确认房主权限');
        const text = await response.text();
        if (text.length > 8192) throw new Error('房间返回内容无效');
        const data = JSON.parse(text);
        if (!policy.programTarget(data, server)) throw new Error('房间片源无效，未打开任何外部地址');
        return data;
    }
    async function chooseSource(url, selection = null, stepFrom = null) {
        if (selecting) return;
        const originalEntry = siteDirectory.siteForUrl(url);
        const entry = siteDirectory.siteHandoff(url, server) || (originalEntry?.url === url && originalEntry);
        if (entry) return showDiscovery('site:' + entry.id);
        const descriptor = policy.programSelection(url, server);
        if (stepFrom?.line && stepFrom===currentProgram && descriptor?.source==='kanju' && descriptor.item===stepFrom.item)
            descriptor.line=stepFrom.line;
        if (!descriptor && policy.isKanju(url)) return showDiscovery('kanju');
        if (!current) {
            if (!descriptor) { status('请先选择具体集数；看剧 AI 请打开播放页后点“用当前页建房”。'); return; }
            if (!draft) {
                await parkFinder(discoveryView); browsing = false; layout();
                status({setup:true,pendingSource:url,message:'正在准备所选影片…'});
                return;
            }
            selecting = true;
            try {
                const result = await start({...draft, source:url});
                if (!result.ok) status(result.error);
            } finally { selecting = false; }
            return;
        }
        if (managed) {
            if (!managed.owner) return {ok:false,error:'由房主选片 / 换集；你会自动跟随，无需粘贴视频链接。'};
            if (!descriptor) return {ok:false,error:'此页面还没有可共享的集数标识，请从找片页选集。'};
            const authority = managed, roomId = current.room;
            selecting = true;
            try {
                const next = await programApi(`/api/watch-rooms/${roomId}/program`, 'PUT', descriptor, authority.owner);
                if (authority !== managed || current?.room !== roomId) return {ok:false,error:'操作已取消'};
                if (browsing && next.revision===authority.revision) await returnToPlayback();
                else await followProgram(next);
                return {ok:true};
            } catch (e) { status(e.message); return {ok:false,error:e.message}; }
            finally { selecting = false; }
        }
        return navigateVideo(selection?.page || url, selection);
    }
    async function followProgram(value) {
        const target = policy.programTarget(value, server);
        if (!target || !managed || target.revision <= managed.revision) return;
        const authority = managed, finderEpoch = finderGeneration;
        // Claim the revision before awaiting: the HTTP reply and socket event
        // may arrive together. Only one navigation should win.
        authority.revision = target.revision;
        authority.local=false;
        authority.canonical=null;
        currentProgram=episodeProgram(value.program);
        // Stop the old native socket before navigation. Late samples are also
        // rejected server-side by program_revision.
        await inactiveSample('identifying');
        if (managed !== authority || authority.revision !== target.revision) return;
        await navigateVideo(target.page, target, finderEpoch);
        if (managed !== authority || authority.revision !== target.revision) return;
        selectionFailed = !target.exact;
        await roomView.webContents.executeJavaScript(`window.TogetherWatchMobile.applyProgram(${target.revision})`);
        if(managed===authority && target.revision===authority.revision && !authority.owner){
            status({host:false,localSwitch:canSwitchLocally()});
            if(canSwitchLocally())void showEpisodes(0,true);
        }
        status(target.exact ? '已打开房主所选集数，加载后自动接上房间进度。' : '已打开同一页面：请核对集数，再点“重连同步”。此来源未提供稳定集数标识。');
    }
    async function parkFinder(view) {
        if (!view || view.webContents.isDestroyed() || parkedFinders.has(view)) return;
        parkedFinders.add(view);
        view.setVisible(false);
        view.webContents.setAudioMuted(true);
        if (view === finderViews.get('catalog')) metadataBrowser.cancelAll();
        // Do not let hidden source pages keep playing while the user searches.
        await Promise.all(view.webContents.mainFrame.framesInSubtree.slice(0,32).map(frame =>
            timeout(frame.executeJavaScript('document.querySelectorAll("video,audio").forEach(media=>media.pause())')).catch(() => {})));
    }
    async function showDiscovery(mode = 'catalog') {
        if(verification.parked)return;
        closeEpisodePicker();
        toolsExpanded=false;
        const epoch = ++finderGeneration;
        await toggleFullscreen(false);
        if (epoch !== finderGeneration || win.isDestroyed()) return;
        const entry = mode.startsWith('site:') ? siteDirectory.siteById(mode.slice(5)) : null;
        if (mode.startsWith('site:') && !entry) { status('这个站点不在已核对的目录中'); return; }
        if (discoveryView && finderMode !== mode) {
            const previous=discoveryView;
            discoveryView=null;
            metadataBrowser.cancelAll();
            await parkFinder(previous);
            if (epoch !== finderGeneration || win.isDestroyed()) return;
        }
        discoveryView = finderViews.get(mode) || null;
        if (discoveryView?.webContents.isDestroyed()) { finderViews.delete(mode); discoveryView = null; }
        // Evict the previous original site when opening a different one.
        if (mode !== 'catalog') for (const [key, view] of finderViews) if (key !== 'catalog' && key !== mode) {
            finderViews.delete(key);
            win.contentView.removeChildView(view);
            if (!view.webContents.isDestroyed()) view.webContents.close();
        }
        finderMode = mode;
        if (!discoveryView) {
            discoveryView = new WebContentsView({ webPreferences: securePreferences({ session: mode==='catalog'?roomPartition:videoPartition,
                ...(mode==='catalog'?{preload:path.join(__dirname,'discovery-preload.cjs')}:{}) }) });
            finderViews.set(mode, discoveryView);
            const wc = discoveryView.webContents;
            if(mode==='catalog') {
                wc.on('dom-ready',()=>verification.render(wc));
                let metadataNavigation=0;
                const control={
                    trusted:event=>browsing && discoveryView?.webContents===wc && !wc.isDestroyed() && !!event.senderFrame && event.sender===wc && event.senderFrame===wc.mainFrame && policy.isDiscoveryUrl(event.senderFrame.url,server),
                    request:async data=>{
                        if(!data || typeof data!=='object') return {status:'unavailable'};
                        const epoch=metadataNavigation, finderEpoch=finderGeneration;
                        let enabled;
                        try { enabled=await wc.executeJavaScript('Array.from(document.querySelectorAll("[data-live-source]")).map(n=>n.dataset.liveSource)'); }
                        catch { return {status:'unavailable'}; }
                        if(epoch!==metadataNavigation || finderEpoch!==finderGeneration || !browsing || !enabled.includes(data.payload?.source) || wc.isDestroyed() || discoveryView?.webContents!==wc || !policy.isDiscoveryUrl(wc.getURL(),server)) return {status:'unavailable'};
                        return metadataBrowser.run(data.id,data.kind,data.payload,data.interactive);
                    },
                    cancel:id=>{if(typeof id==='string')metadataBrowser.cancel(id);return true;},
                };
                metadataControls.set(wc.id,control);
                const id=wc.id;
                wc.on('destroyed',()=>{metadataControls.delete(id);metadataBrowser.cancelAll();});
                wc.on('did-start-navigation',(_e,_url,inPlace,isMainFrame)=>{if(isMainFrame && !inPlace){metadataNavigation++;metadataBrowser.cancelAll();}});
            }
            discoveryView.setBackgroundColor('#171423');
            win.contentView.addChildView(discoveryView);
            const view = discoveryView, approved = new Set();
            let asking = false;
            const allowed = url => entry ? siteDirectory.siteNavigation(entry, url, approved)
                : mode === 'kanju' ? policy.isKanju(url) : policy.isDiscoveryUrl(url, server);
            const requestNavigation = async url => {
                if (asking || !browsing || discoveryView !== view || !sourceAllowed(url)) return;
                asking = true;
                try {
                    const answer = await dialog.showMessageBox(win, {type:'question', title:'原站请求打开页面',
                        message:'是否在软件内打开这个页面？', detail:new URL(url).hostname + '\n原站可能正在跳转到播放、登录或广告页面。此确认不会把新域名加入自动搜片或邀请片源。',
                        buttons:['取消','打开'], defaultId:0, cancelId:0});
                    if (answer.response !== 1 || discoveryView !== view || wc.isDestroyed()) return;
                    approved.add(new URL(url).origin);
                    await wc.loadURL(url);
                } catch { status('页面打开失败，可返回目录换一个来源。'); }
                finally { asking = false; }
            };
            const navigate = (event, url) => {
                if(mode==='catalog' && url===server+'/client/keep-verification') {
                    event.preventDefault();
                    if(browsing && discoveryView===view)verification.confirm(wc);
                    return;
                }
                if(mode==='catalog' && url===server+'/downloads' && policy.isDiscoveryUrl(wc.getURL(),server)) {
                    event.preventDefault();checkUpdates(true);return;
                }
                // Catalogue navigation must not become a third-party playback
                // URL or open a web room outside the native sync session.
                if (mode === 'catalog' && (url === server + '/#roomEntry' || url === server + '/')) {
                    event.preventDefault();
                    if (url.endsWith('#roomEntry')) action('settings'); else showDiscovery();
                    return;
                }
                if (allowed(url)) return;
                event.preventDefault();
                if (!browsing || discoveryView !== view) return;
                if (entry) { requestNavigation(url); return; }
                const selection = policy.playSelection(url, server);
                if (mode === 'catalog' && (selection || siteDirectory.siteHandoff(url, server) || sourceAllowed(url))) chooseSource(url, selection);
            };
            wc.on('will-navigate', navigate);
            wc.on('will-redirect', (event, url) => {
                if (allowed(url)) return;
                event.preventDefault();
                if (entry && browsing && discoveryView === view) status('原站自动跳到了未核对的域名，已暂停。可用“浏览器打开”自行查看；不会自动添加镜像站。');
            });
            wc.on('before-input-event', keyHandler);
            wc.on('will-attach-webview', event => event.preventDefault());
            wc.setWindowOpenHandler(({url}) => { if (entry) requestNavigation(url); return { action: 'deny' }; });
            wc.on('did-fail-load', (_e, code, _d, _u, main) => { if (browsing && discoveryView === view && main && code !== -3) status(entry ? '原站加载失败。可重试、在浏览器打开，或返回目录换来源；没有修改房间影片。' : '找片页加载失败，请检查服务器更新或网络'); });
            wc.loadURL(entry ? entry.url : mode === 'kanju' ? 'https://www.kanju.ai/' : server + '/discover').catch(() => {});
        }
        if (!browsing) {
            browsing=true;
            if (current) parkPlayback();
        }
        layout(); status({finderMode:mode, message:entry ? (['233dm','pkavi'].includes(entry.id)
            ? `${entry.name}：可返回找片页统一搜索、选集；也可在原站打开具体集数后点“用当前页建房”。`
            : `${entry.name}：在原站搜索；若实际出现登录或验证，请自行完成。尚未支持此站邀请自动选集。`) : mode === 'kanju' ? '看剧 AI 原站：搜索并打开播放页后，用当前页建房 / 换片。登录、验证码在原站完成。' : current ? '房主选集后，朋友自动跟随；原站动态选集请核对版本。' : '点封面直接播放，也可以先选集。'});
    }

    async function pickDirectoryPage() {
        const view = discoveryView, wc = view?.webContents;
        if (!wc || selecting) return;
        const url = wc.getURL();
        if (policy.programSelection(url, server)) return chooseSource(url);
        if (!finderMode.startsWith('site:') || !sourceAllowed(url)) return {ok:false,error:'请先打开具体播放页。'};
        if (managed) return {ok:false,error:'此站尚无邀请自动选集适配，不能替换当前共享片源。可留在原站浏览，或返回首页建立兼容房间。'};
        selecting = true;
        try {
            // Only inspect presence, never cookies or stream URLs. Ads can also
            // contain video: the user still has to confirm the actual episode.
            const found = await Promise.all(wc.mainFrame.framesInSubtree.slice(0,32).map(frame =>
                timeout(frame.executeJavaScript('!!document.querySelector("video")')).catch(() => false)));
            if (!found.some(Boolean)) return {ok:false,error:'还未找到视频。请在原站完成验证、选择剧集并开始播放，再试一次。'};
            const answer = await dialog.showMessageBox(win, {type:'question', title:'使用兼容房间',
                message:'确认当前播放的是想看的那一集？', detail:'该站暂不支持邀请自动选集。兼容房间可尝试同步播放器，但朋友仍需各自打开同一播放页并完成原站验证。账号和验证凭据不会共享。',
                buttons:['暂不建房','继续'], defaultId:0, cancelId:0});
            if (answer.response !== 1 || discoveryView !== view || wc.isDestroyed() || wc.getURL() !== url) return;
            if (!current && !draft) {
                await parkFinder(discoveryView); browsing=false; layout();
                status({setup:true,pendingSource:url,message:'影片已确认，正在准备兼容房间…'});
                return {ok:true,pending:true};
            }
            return current ? navigateVideo(url) : start({...draft, source:url});
        } finally { selecting = false; }
    }
    async function start(data) {
        if(verification.parked)return {ok:false,error:'请先打开一起看。'};
        if (switching) return { ok: false, error: '正在打开，请稍候' };
        switching = true;
        try { return await startImpl(data); }
        catch { return {ok:false,error:'打开失败，请检查网络或服务器版本后重试'}; }
        finally { switching = false; }
    }
    async function startImpl(data) {
        if (!data || data.consent !== true || typeof data.nickname !== 'string' || !data.nickname.trim()) return { ok: false, error: '请填写昵称并同意使用说明' };
        if (!data.room && !data.source) {
            closeViews(true); draft = {nickname:data.nickname,consent:true};
            await showDiscovery(); status({finder:true});
            return {ok:true,browsing:true};
        }
        let initialSource = data.source || server + '/discover';
        const descriptor = policy.programSelection(initialSource, server);
        let roomProgram = null;
        const requestEpoch = generation;
        const requestedRoom = data.room ? policy.roomFrom(data.room, server) : '';
        if (data.room && !requestedRoom) return {ok:false,error:'房间号或邀请链接无效'};
        // Only known descriptors are shared; arbitrary signed media URLs remain
        // local legacy playback and are never placed into an invitation.
        try {
            if (requestedRoom && /^[a-f0-9]{24}$/.test(requestedRoom)) roomProgram = await programApi(`/api/watch-rooms/${requestedRoom}/program`);
            else if (!requestedRoom && descriptor) roomProgram = await programApi('/api/watch-rooms', 'POST', descriptor);
        } catch (e) { return {ok:false,error:e.message}; }
        if (requestEpoch !== generation) return {ok:false,error:'操作已取消'};
        if (roomProgram) initialSource = policy.programTarget(roomProgram, server).page;
        if (!sourceAllowed(initialSource) && !policy.isDiscoveryUrl(initialSource, server)) return { ok: false, error: '请填写公开的 HTTPS 视频页或视频直链' };
        const id = requestedRoom || roomProgram?.room || 'legacy-' + crypto.randomBytes(12).toString('hex');
        if (!id) return { ok: false, error: '房间号或邀请链接无效' };
        if (roomProgram?.owner) {
            ownedRooms.set(server + '/' + id, roomProgram.owner);
            while (ownedRooms.size > 100) ownedRooms.delete(ownedRooms.keys().next().value);
        }
        closeViews(true);
        current = { room: id, nickname: data.nickname.trim().slice(0, 32) };
        managed = roomProgram ? {owner:roomProgram.owner || ownedRooms.get(server + '/' + id) || '', revision:roomProgram.revision} : null;
        currentProgram=roomProgram ? episodeProgram(roomProgram.program) : descriptor;
        preparePlayback(initialSource); sourcePage = initialSource; resetMedia();
        const epoch = generation;
        video = new WebContentsView({ webPreferences: securePreferences({ session: videoPartition, backgroundThrottling: false, preload:path.join(__dirname,'media-preload.cjs') }) });
        roomView = new WebContentsView({ webPreferences: securePreferences({ session: roomPartition, backgroundThrottling: false }) });
        video.webContents.setAudioMuted(true);
        video.setBackgroundColor('#000000'); roomView.setBackgroundColor('#171427');
        for (const view of [video, roomView]) win.contentView.addChildView(view);
        setupView(video, false); setupView(roomView, true); layout();
        searchingSince = Date.now();
        if (policy.isDiscoveryUrl(initialSource, server)) await showDiscovery();
        else loadVideoDocument(initialSource);
        const target = roomProgram && policy.programTarget(roomProgram, server);
        if (target && !target.exact) selectionFailed = true;
        if (['cupfox','yhdmoe','kanju'].includes(target?.source)) confirmEpisode({...target});
        try {
            await roomView.webContents.loadURL(server + '/');
            if (epoch !== generation || new URL(roomView.webContents.getURL()).origin !== server) throw new Error('navigation changed');
            // The user explicitly accepted the same site's terms in the shell.
            await roomView.webContents.executeJavaScript(`localStorage.setItem('tw_username',${JSON.stringify(current.nickname)});localStorage.setItem('tw_legal_notice_version','2026-07-28');true`);
            await roomView.webContents.loadURL(server + '/mobile-room/' + encodeURIComponent(id));
            if (epoch !== generation) throw new Error('session changed');
            const ready = await roomView.webContents.executeJavaScript('!!window.TogetherWatchMobile');
            if (!ready) throw new Error('mobile bridge unavailable');
            if (managed) await roomView.webContents.executeJavaScript(`window.TogetherWatchMobile.applyProgram(${managed.revision})`);
            if(!SMOKE && supportsHandoff() && !fs.existsSync(peerPref))await action('peer-mode');
            if(epoch!==generation)throw new Error('session changed');
            timer = setTimeout(() => tick(epoch), 200);
            if(canSwitchLocally())void showEpisodes(0,true);
            status({joined:id, source:initialSource, host:!managed || !!managed.owner,localSwitch:canSwitchLocally(),
                message:target && !target.exact ? '已打开同一页面：请核对集数，再点“重连同步”。此来源未提供稳定集数标识。' : managed ? '已打开房间所选播放页，加载后自动同步进度。' : '兼容房间：该链接尚不支持自动带出片源。'});
            return { ok: true, room: id };
        } catch {
            if (epoch === generation) closeViews(true);
            return { ok: false, error: '无法连接新版房间页面，请确认网站已更新并检查网络' };
        }
    }
    async function readHistoryContext() {
        const wc=liveContents(video);if(!wc || wc.isLoadingMainFrame())return null;
        try {return await timeout(wc.executeJavaScriptInIsolatedWorld(991,[{code:CATALOG_SCRIPT+';TogetherWatchCatalogAdapters.historyContext(document,location.href)'}]));}
        catch{return null;}
    }
    function peerFailed(job){
        if(job!==peer)return;
        const mounted=!!builtin;
        stopPeer();
        if(mounted)closeBuiltin();
        if(!video || !current || browsing || manualWeb)return;
        restartScanWindow();layout();
        if(mounted)loadVideoDocument(requestedPage);
        status('P2P 暂时不可用，已切回本集网页解析。');
    }
    function tryPeer(history,stillCurrent){
        if(!history?.title || !history.label || !history.program ||
            !['source','item','episode'].every(k=>history.program[k]===currentProgram?.[k]))return;
        const root=app.isPackaged?path.join(process.resourcesPath,'tw-peer'):path.resolve(__dirname,'../../.review-artifacts/tw-peer');
        const job=peer=new PeerPlayer(root,app.getPath('temp'),()=>peerFailed(job));
        job.timer=setTimeout(()=>peerFailed(job),13000);
        job.start(history).then(async url=>{
            if(peer!==job)return;
            job.stopIndex?.();
            if(!stillCurrent() || !eligiblePage() || manualWeb || !peerEnabled)return peerFailed(job);
            const result=await mountBuiltin({peerUrl:url,kind:'file',position:0},history);
            if(!result.ok && !builtin && !manualWeb && !browsing && current && video)restartScanWindow();
        }).catch(()=>peerFailed(job));
        try{startSites({WebContentsView,session},history.title,job);}catch{job.stopIndex?.();}
    }
    async function tick(epoch) {
        if (epoch !== generation || !current || !video || !roomTrusted(roomView.webContents)) return;
        const videoEpoch = videoGeneration, finderEpoch=finderGeneration;
        const stillCurrent = () => epoch === generation && videoEpoch === videoGeneration && !browsing && finderEpoch===finderGeneration;
        try {
            if (browsing) return;
            if (managed) {
                const program = await timeout(roomView.webContents.executeJavaScript('window.TogetherWatchMobile.program()'));
                if (!stillCurrent()) return;
                if (program?.revision > managed.revision) { await followProgram(program); return; }
            }
            const wc = activeVideo().webContents;
            const documentLoad=pageLoad.current;
            if(!builtin && !inline && !browsing && documentLoad?.phase==='ready' && !documentLoad.blankChecked
                && Date.now()-documentLoad.started>12000 && !wc.isLoadingMainFrame()){
                documentLoad.blankChecked=true;
                const empty=await timeout(wc.executeJavaScript('!!document.body && !document.body.innerText.trim() && !document.querySelector("video,audio,iframe,canvas,img,button,input,a,form")')).catch(()=>false);
                if(!stillCurrent())return;
                if(empty && documentLoad===pageLoad.current)pageLoad.fail(documentLoad.final,-2);
            }
            if(!builtin && !inline && (pageLoad.blocked || pageLoad.current?.verification)){
                if(!browsing){
                    const retry=!pageLoad.current?.verification && pageLoad.due();
                    if(retry)loadVideoDocument(retry,true);
                    else if(pageLoad.current?.phase==='failed' && pageLoad.current.attempts>0)probeLine(true);
                    layout();status(gateText());
                    await timeout(inactiveSample('source_failed'));
                }
                return;
            }
            if (builtin && Date.now() - lastOriginalPause > 2000) {
                lastOriginalPause = Date.now(); pauseOriginal().catch(() => {});
            }
            // Slow third-party frames must not stall the playback sync loop.
            if(!scanWindowStarted && !pendingEpisode && !selectionFailed && !wc.isLoadingMainFrame()){
                scanWindowStarted=true;restartScanWindow();
            }
            if (Date.now() - lastScan > (!manualWeb && slowScan()?3000:1300) && !builtin && !browsing && (manualWeb || inline || (!autoAttempted && Date.now() < resolveUntil))) scanMedia();
            if (!stillCurrent()) return;
            if (pendingEpisode) {
                const request = pendingEpisode;
                const actual = request.source==='kanju' ? policy.programSelection(wc.getURL(),server) : null;
                const wanted = request.source==='kanju' ? policy.programSelection(request.page,server) : null;
                const loaded = !wc.isLoadingMainFrame() && (request.source==='kanju'
                    ? actual?.source==='kanju' && actual.item===wanted?.item && actual.episode===wanted?.episode
                    : wc.getURL() === request.page);
                if(loaded)confirmation.ready(request);
                if(pendingEpisode!==request)return;
                const clicked = loaded && (request.source==='kanju'
                    ? await timeout(wc.executeJavaScriptInIsolatedWorld(991,[{code:CATALOG_SCRIPT+';TogetherWatchCatalogAdapters.episodeReady(document,'+JSON.stringify(request.episode)+')'}]))
                    : await checkEpisodeButton(wc,request,true));
                if (!stillCurrent()) return;
                if(pendingEpisode!==request || !confirmation.check(request))return;
                if(clicked){confirmEpisode(null);scanWindowStarted=true;restartScanWindow();}
            }
            if(!peerTried && peerEnabled && !manualWeb && currentProgram && !autoAttempted && eligiblePage()){
                if(wc.isLoadingMainFrame() && scanTime()<6)return;
                const history=await readHistoryContext();
                if(!stillCurrent() || manualWeb || !eligiblePage())return;
                if(!history?.title && scanTime()<3)return;
                peerTried=true;
                if(peerEnabled)tryPeer(history,stillCurrent);
            }
            if(peer && !builtin){
                if(!eligiblePage())peerFailed(peer);
                status({gateText:gateText()});
                await timeout(inactiveSample('identifying'));
                return;
            }
            if(inline){
                const s=inline;
                const ok=s.embedded ? !s.embedded.isDestroyed() && s.embedded.parent===s.wc.mainFrame &&
                    sourceAllowed(s.embedded.url) && !webOnlyChild(s.embedded,s.wc.mainFrame)
                    && await timeout(s.wc.executeJavaScript('window.__twSurface?.valid()')).catch(()=>false)
                    : await timeout(s.wc.executeJavaScriptInIsolatedWorld(991,[{code:INLINE+"('check',"+JSON.stringify(s.token)+")"}]));
                if(!stillCurrent() || s!==inline)return;
                if(!ok || !matchesProgram(s.wc) || s.wc.mainFrame.framesInSubtree.length>32){
                    leaveInline();resetMedia();restartScanWindow();layout();return;
                }
            }
            if(assist && !assisting(assist))assist=null;
            if(!builtin && !inline)probeLine(false);
            if(inline && !manualWeb && playbackProof?.advancing && playbackProof.id!==failedHandoff && playbackProof.id===catalog.automaticId){
                await openBuiltin(playbackProof.id,true);
                return;
            }
            if(readyToReturn(assist,catalog.automaticId)){
                await openBuiltin(catalog.automaticId,true,assist);
                return;
            }
            if (!builtin && !inline && !manualWeb) {
                if (!stillCurrent()) return;
                await timeout(inactiveSample(selectionFailed || (!pendingEpisode && (autoAttempted || Date.now()>=resolveUntil))?'source_failed':'identifying'));
                if (!stillCurrent() || manualWeb || browsing) return;
                status({gateText:gateText()});
                if (!pendingEpisode && !selectionFailed && !autoAttempted && Date.now() < resolveUntil && !catalog.protected) {
                    const id = (mediaKind(requestedPage) && catalog.add(requestedPage,requestedPage)?.id) || catalog.automaticId;
                    if (id && (!supportsHandoff() || playbackProof?.advancing && playbackProof.id===id)) {
                        const result=await openBuiltin(id,true); if(result.error && !manualWeb)status(result.error);
                    }
                    else if(surfaceScans>=2)await useLoadedVideo();
                    if(stillCurrent() && canAssist())await action('assist-play');
                }
                return;
            }
            let raw;
            if (!pendingEpisode && !selectionFailed && selected && !selected.frame.isDestroyed()) raw = await timeout(selected.frame.executeJavaScript('window.__twDesktopPlayer?.sample()'));
            if (!stillCurrent()) return;
            if (!raw && !pendingEpisode && !selectionFailed) {
                selected = null;
                const frames = inline?[inline.embedded || wc.mainFrame]:wc.mainFrame.framesInSubtree.slice(0, 32);
                const candidates = await Promise.all(frames.map(async frame => {
                    try {
                        if (!(builtin && wc === builtin.webContents && frame.url === PLAYER_URL) && !sourceAllowed(frame.url) && frame.url !== 'about:blank') return null;
                        const sample = await timeout(frame.executeJavaScript(AGENT + ';window.__twDesktopPlayer.sample()'));
                        return sample && sample.area > 0 ? { frame, raw: sample } : null;
                    } catch { return null; }
                }));
                const best = candidates.filter(Boolean).sort((a,b) => b.raw.area - a.raw.area)[0];
                if (!stillCurrent()) return;
                if (best) { selected = { frame: best.frame, serial: best.raw.serial }; raw = best.raw; playerSession++; if (full || cinema) await focusPlayer(true); }
            }
            if (!stillCurrent()) return;
            if (!raw || !selected) {
                await timeout(inactiveSample(selectionFailed?'source_failed':pendingEpisode?'identifying':manualWeb?'web':'awaiting_frame'));
                if (!browsing && !selectionFailed && !pendingEpisode && Date.now() - searchingSince > 10000) status('当前页面尚未出现可播放视频，可以重试本集或在原网页点播放。');
            } else {
                if (raw.serial !== selected.serial) { selected.serial = raw.serial; playerSession++; }
                const sample = policy.timingSample(raw, playerSession);
                if (!sample) throw new Error('invalid player data');
                sample.title = video.webContents.getTitle().slice(0,160);
                if(builtin && (builtinHistory?.program || currentProgram) && (!builtinHistory?.title || !builtinHistory?.label) && Date.now()-historyProbeAt>8000){
                    const locked=builtinHistory,expected=locked?.program||currentProgram,view=builtin;
                    historyProbeAt=Date.now();
                    readHistoryContext().then(meta=>{
                        if(builtin===view && builtinHistory===locked && meta?.program && ['source','item','episode'].every(k=>expected[k]===meta.program[k]))
                            builtinHistory={program:meta.program,title:locked?.title||meta.title,label:locked?.label||meta.label};
                    });
                }
                sample.history_context = builtin ? builtinHistory : await readHistoryContext();
                sample.program_revision = managed?.revision || 0;
                if(managed?.local && !managed.owner)sample.local_program=episodeProgram(currentProgram);
                if(managed?.local && managed.owner && managed.canonical &&
                    ['source','item','episode'].every(k=>sample.history_context?.program?.[k]===currentProgram[k]))
                    sample.history_context={...sample.history_context,program:managed.canonical};
                if(!builtin && sample.ready && sample.time>0)webReadyEpoch=videoGeneration;
                if(!stillCurrent())return;
                if (builtin) {
                    const playback = await timeout(wc.executeJavaScript('window.__twBuiltin?.state()'));
                    if(!stillCurrent())return;
                    if(peer && playback?.error){peerFailed(peer);return;}
                    if(peer && playback?.ready)clearTimeout(peer.timer);
                    if(playback?.ready){sample.videoHeight=playback.videoHeight;handoffPending=false;}
                    if(!playback?.ready){
                        sample.ready=false;
                        // Only explicit UI events leave the built-in agent. A seek can
                        // empty the buffer just before a pause or speed change.
                    }
                    if (playback?.error) {
                        if(playback.reusable && !browsing){
                            if(!fallbackUntil)fallbackUntil=Date.now()+8000;
                            if(Date.now()<fallbackUntil && await useLoadedVideo(builtin))return;
                            if(!stillCurrent())return;
                        }
                        if(handoffPending && !browsing){restoreFailedHandoff();return;}
                        sample.error = playback.error; sample.ready = false; sample.events = [];
                    }
                }
                if (!stillCurrent()) return;
                sample.playback_phase=sample.error?'source_failed':!sample.ready?'awaiting_frame':builtin?'builtin':inline?'inline':'web';
                status({playbackPhase:sample.playback_phase});
                const reply = await timeout(roomView.webContents.executeJavaScript(`window.TogetherWatchMobile.context?.(${JSON.stringify({owner:!!managed?.owner,danmakuStyle:true})});window.TogetherWatchMobile.receive(${JSON.stringify(sample)});window.TogetherWatchMobile.drain()`));
                if (!stillCurrent()) return;
                const overlay = policy.danmakuOverlay(reply?.overlay,playerSession);
                if (overlay) await timeout(selected.frame.executeJavaScript(`window.__twDesktopPlayer?.overlay(${JSON.stringify(overlay)})`));
                for (const value of (Array.isArray(reply?.commands) ? reply.commands : []).slice(0, 4)) {
                    if (!stillCurrent() || !selected) return;
                    const command = policy.playbackCommand(value, playerSession);
                    if(assist && command?.type==='state' && !command.playing)assist.started=true;
                    if (command) await timeout(selected.frame.executeJavaScript(`window.__twDesktopPlayer?.apply(${JSON.stringify(command)})`));
                }
                if (!browsing) status(sample.error || (!sample.ready?'播放器已打开，等待首帧…':full ? '全屏：Esc / F11 返回，Ctrl+Z 切换铺满' : builtin ? '内置播放 · 播放器已连接' : inline?'房间播放 · 仅显示本集视频':assist?'网页点播 · 正片开始后尝试自动接回':'网页播放 · 播放器已连接'));
            }
        } catch { if (stillCurrent()) { selected = null; if(!selectionFailed)status('播放页发生变化，正在重新连接播放器…'); } }
        finally { if (epoch === generation) timer = setTimeout(() => tick(epoch), selected ? 350 : 1200); }
    }
    async function catalogNavigation(method) {
        const wc = discoveryView?.webContents;
        if (finderMode !== 'catalog' || !wc || wc.isDestroyed() || !policy.isDiscoveryUrl(wc.getURL(), server)) return false;
        try { return await timeout(wc.executeJavaScript(`window.TogetherWatchCatalogNavigation?.${method}() === true`)); }
        catch { return false; }
    }
    function closeEpisodePicker() {
        autoPicker=false;openingEpisodes=false;
        ++episodeGeneration;clearTimeout(episodeTimer);episodeTimer=null;
        episodeMetadataBrowser.cancelAll();
        const view=episodeView;episodeView=null;
        if(view) {
            const wc=liveContents(view);
            if(wc)metadataControls.delete(wc.id);
            if(!win.isDestroyed())win.contentView.removeChildView(view);
            wc?.close();
        }
        if(!win.isDestroyed())liveContents(activeVideo())?.focus();
    }
    function canStepEpisode() {
        return !!managed?.owner && ['cupfox','yhdmoe','kanju','pkavi','233dm','xingchen'].includes(currentProgram?.source)
            && currentProgram.episode!=='page';
    }
    // Use the same first-party directory and adjacent-episode checks as Android.
    // A single click never navigates to an inferred URL or another source.
    async function stepFromPicker(wc, program, direction, alive) {
        const script=ADJACENT+'(document,'+JSON.stringify(server)+','+JSON.stringify(program)+',true,'+direction+')';
        const deadline=Date.now()+15000;
        while (alive() && Date.now()<deadline) {
            if (!policy.isDiscoveryUrl(wc.getURL(),server)) return false;
            const href=await timeout(wc.executeJavaScript(script));
            if (!alive()) return 'cancelled';
            if (href==='waiting' || href==='more') {
                await new Promise(resolve=>setTimeout(resolve,200));
                continue;
            }
            if (href==='start' || href==='end') return href;
            const next=policy.pickerSelection(href,program,server);
            if (!next || next.source!==program.source || next.item!==program.item || !canStepEpisode()
                || selecting || Date.now()>=deadline) return false;
            closeEpisodePicker();
            const result=await chooseSource(href,null,program);
            return !!result?.ok;
        }
        return alive() ? false : 'cancelled';
    }
    function canSwitchLocally(){
        return !!managed && !managed.owner && currentProgram?.episode!=='page' &&
            ['cupfox','yhdmoe','kanju','pkavi','233dm','xingchen'].includes(currentProgram?.source);
    }
    const launchPath=p=>'/discover/play/'+[p.source,p.item,p.episode].join('/');
    function canRescue(ticket){
        return current && managed && (canStepEpisode() || canSwitchLocally()) &&
            ticket.epoch===videoGeneration && ticket.program===currentProgram && ticket.finder===finderGeneration &&
            !browsing && !selecting && !builtin && !inline && !peer && !verification.parked &&
            !catalog.protected && !pageLoad.current?.verification && !win.isMinimized() && (!visible || win.isVisible()) &&
            (!manualWeb || assisting(assist)) && webReadyEpoch!==ticket.epoch && !playbackProof?.advancing &&
            (ticket.failed ? pageLoad.current?.phase==='failed' && pageLoad.current.attempts>0 :
                eligiblePage() && !video.webContents.isLoadingMainFrame());
    }
    async function inspectLine(ticket,check){
        const code=CATALOG_SCRIPT+';'+LINE_RESCUE+'('+JSON.stringify(ticket.program)+','+check+')';
        return timeout(video.webContents.executeJavaScriptInIsolatedWorld(991,[{code}])).catch(()=>null);
    }
    async function probeLine(failed){
        const ticket={epoch:videoGeneration,program:currentProgram,finder:finderGeneration,failed};
        if(episodeView || openingEpisodes || attemptedPaths.size>=6 || searchedEpoch===ticket.epoch ||
            Date.now()<lineProbeAt || !canRescue(ticket))return;
        lineProbeAt=Date.now()+1500;
        const state=failed?'search':await inspectLine(ticket,false);
        if(!canRescue(ticket) || episodeView || openingEpisodes)return;
        if(state==='line'){
            catalog.observeMain([]);playbackProof=null;lastScan=0;
            if(assist){assist.playback=null;assist.started=false;assist.startUntil=Date.now()+10000;}
            status('当前线路不通，正在尝试本集的其他线路…');
        }
        if(state!=='search' || searchedEpoch===ticket.epoch)return;
        searchedEpoch=ticket.epoch;
        attemptedPaths.add(launchPath(currentProgram));
        status('正在查找同一集的其他线路和来源…');
        await showEpisodes(0,true,ticket);
    }
    async function showEpisodes(direction=0,automatic=false,rescue=null) {
        if(autoPicker && !automatic)closeEpisodePicker();
        if(automatic && (episodeView || (rescue ? !canRescue(rescue) : !canSwitchLocally() || builtin || inline || browsing || manualWeb)))return false;
        if (openingEpisodes || !current) return false;
        if (direction && (!canStepEpisode() || !builtin || episodeView || selecting || browsing)) return false;
        const guest=!!rescue || canSwitchLocally();
        if (managed && !managed.owner && !guest) {status('这个来源没有可核对的集数，将跟随房主。');return false;}
        if(episodeView){episodeView.webContents.focus();return true;}
        const program=currentProgram;
        if(!program || !['cupfox','yhdmoe','huarw','kanju','pkavi','233dm','xingchen'].includes(program.source)) {
            status('此链接没有可用剧集目录，可到「更多」换片或使用原网页选集。');return false;
        }
        openingEpisodes=true;autoPicker=automatic;
        const epoch=++episodeGeneration, player=builtin, finder=finderGeneration;
        try {
            const view=new WebContentsView({webPreferences:securePreferences({session:roomPartition,backgroundThrottling:false,preload:path.join(__dirname,'discovery-preload.cjs')})});
            episodeView=view;const wc=view.webContents,id=wc.id;
            const alive=()=>episodeView===view && epoch===episodeGeneration && program===currentProgram && !wc.isDestroyed()
                && (!direction || (player===builtin && !browsing && finder===finderGeneration));
            if (direction || automatic) view.setVisible(false);
            const authority=managed,revision=managed?.revision;
            async function localSwitch(url){
                if(!guest || !alive() || browsing || authority!==managed || revision!==authority.revision ||
                    !policy.isDiscoveryUrl(wc.getURL(),server))return;
                const next=policy.pickerSelection(url,program,server);
                if(!next)return;
                if(rescue && (!canRescue(rescue) || attemptedPaths.has(launchPath(next)) ||
                    !rescue.failed && await inspectLine(rescue,true)!=='search'))return;
                if(!automatic){
                    const path=new URL(url).pathname;
                    if(!await timeout(wc.executeJavaScript(`window.TogetherWatchCatalogNavigation?.guestAllows?.(${JSON.stringify(path)})===true`))){
                        status('未能核对本集，没有切换来源。');return;
                    }
                }
                if(!alive() || authority!==managed || revision!==managed.revision || browsing ||
                    (automatic && (rescue ? !canRescue(rescue) : builtin || inline || manualWeb || selected || pageLoad.current?.verification)))return;
                closeEpisodePicker();
                // Do not assign a new programme until the last sample is
                // detached. Otherwise the old video could report as the new one.
                const ticket=episodeGeneration;
                await timeout(inactiveSample('identifying')).catch(()=>{});
                if(managed!==authority || currentProgram!==program || revision!==managed.revision || browsing ||
                    ticket!==episodeGeneration || (automatic && (rescue ? !canRescue(rescue) : builtin || inline || manualWeb || selected)))return;
                if(!managed.local)managed.canonical=episodeProgram(program);
                currentProgram=next;managed.local=true;
                const target=policy.playSelection(url,server);
                await navigateVideo(target.page,target,finderGeneration,!!rescue);
                if(currentProgram===next)status(automatic?'已优选本集来源，正在同步。':'只更换你的来源，正在接回房间进度。');
            }
            const pendingReads=new Map();
            metadataControls.set(id,{
                trusted:event=>alive() && event.sender===wc && event.senderFrame===wc.mainFrame && policy.isDiscoveryUrl(event.senderFrame.url,server),
                request:async data=>{
                    const req=catalogAdapters.request(data?.kind,data?.payload);
                    if(!alive() || !req || (automatic && data.interactive) || !['search','detail'].includes(data?.kind) || !['kanju','pkavi','233dm','xingchen'].includes(req.source)
                        || typeof data.id!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(data.id)
                        || typeof data.interactive!=='boolean')return {status:'unavailable'};
                    if(pendingReads.size>=2 || pendingReads.has(data.id))return catalogAdapters.normalizeResult(req,{status:'busy'});
                    const token={};pendingReads.set(data.id,token);
                    const valid=()=>alive() && pendingReads.get(data.id)===token;
                    try {
                        if(!data.interactive && data.kind==='detail' && req.source==='kanju' && req.source===program.source && req.item===program.item) {
                            const playing=liveContents(video);
                            const pageEpoch=videoGeneration;
                            const result=await timeout(readPlayingMetadata(playing,req,()=>valid() && pageEpoch===videoGeneration && liveContents(video)===playing),2000).catch(()=>null);
                            if(!valid())return catalogAdapters.normalizeResult(req,{status:'cancelled'});
                            if(result?.status==='ok' && result.episodes?.length){
                                if(result.selection_scope!=='partial')return result;
                                const full=await episodeMetadataBrowser.run(data.id,data.kind,data.payload,data.interactive);
                                if(!valid())return catalogAdapters.normalizeResult(req,{status:'cancelled'});
                                return (full.status==='unavailable' || full.status==='ok' && result.episodes.length>full.episodes.length)?result:full;
                            }
                        }
                        if(!valid())return catalogAdapters.normalizeResult(req,{status:'cancelled'});
                        return await episodeMetadataBrowser.run(data.id,data.kind,data.payload,data.interactive);
                    } finally {if(pendingReads.get(data.id)===token)pendingReads.delete(data.id);}
                },cancel:id=>{pendingReads.delete(id);if(alive())episodeMetadataBrowser.cancel(id);return true;}
            });
            wc.on('destroyed',()=>metadataControls.delete(id));
            wc.on('before-input-event',keyHandler);
            wc.setWindowOpenHandler(()=>({action:'deny'}));
            wc.on('will-navigate',(event,url)=>{
                event.preventDefault();if(!alive() || direction || automatic)return;
                if(!policy.isDiscoveryUrl(wc.getURL(),server) || !policy.pickerSelection(url,program,server))return;
                if(guest){localSwitch(url).catch(()=>status('换源失败，请重新选择。'));return;}
                chooseSource(url).then(result=>{if(result?.error)status(result.error);}).catch(()=>status('换集失败，当前影片未改变。'));
            });
            wc.on('will-redirect',event=>event.preventDefault());
            view.setBackgroundColor('#171b25');win.contentView.addChildView(view);layout();
            const watchClose=async()=>{
                if(!alive())return;
                try{if(await timeout(wc.executeJavaScript('window.TogetherWatchCatalogNavigation?.pickerClosed?.() === true')) && alive()) {closeEpisodePicker();return;}}catch{}
                if(alive())episodeTimer=setTimeout(watchClose,350);
            };
            if(automatic){
                episodeTimer=setTimeout(()=>{if(alive())closeEpisodePicker();},rescue?13000:6000);
                await wc.loadURL(server+'/discover?picker=1');
                if(!alive() || !policy.isDiscoveryUrl(wc.getURL(),server))return false;
                const request=rescue ? SOURCE_FALLBACK+'('+JSON.stringify(program)+','+JSON.stringify([...attemptedPaths])+')'
                    : `window.TogetherWatchCatalogNavigation?.guestAuto?.(${JSON.stringify(program)})`;
                const path=await timeout(wc.executeJavaScript(request),rescue?10500:5000);
                if(typeof path==='string' && path.startsWith('/discover/play/'))await localSwitch(server+path);
                return true;
            }
            wc.loadURL(server+'/discover?picker=1').catch(()=>{if(alive()){closeEpisodePicker();status('选集页面加载失败，请重试。');}});
            if(!direction)episodeTimer=setTimeout(watchClose,350);
            for(let attempt=0;attempt<40;attempt++) {
                if(!alive())return 'cancelled';
                if(policy.isDiscoveryUrl(wc.getURL(),server) && !wc.isLoadingMainFrame()) {
                    const result=await timeout(wc.executeJavaScript(`typeof window.TogetherWatchCatalogNavigation?.episodes === 'function' ? window.TogetherWatchCatalogNavigation.episodes(${JSON.stringify(program)},${guest}) : null`));
                    if(!alive())return 'cancelled';
                    if(result!==null) {
                        if(direction)return result && await stepFromPicker(wc,program,direction,alive);
                        if(!result)closeEpisodePicker();
                        status(result?'选集面板已打开，关闭即可继续观看。':'此来源没有可用集数目录，可用原网页选集。');return result;
                    }
                }
                await new Promise(resolve=>setTimeout(resolve,250));
            }
            if(!alive())return 'cancelled';
            closeEpisodePicker();
            status('选集入口尚未加载。请刷新找片页；如果仍无入口，请先更新服务器。');return false;
        } catch {
            if(epoch!==episodeGeneration)return 'cancelled';
            closeEpisodePicker();if(!automatic)status('选集暂时无法打开，请重试；房间和当前影片未改变。');return false;
        } finally {
            if((direction || automatic) && epoch===episodeGeneration)closeEpisodePicker();
            if(epoch===episodeGeneration)openingEpisodes=false;
        }
    }
    async function returnToPlayback() {
        toolsExpanded=false;
        const epoch=++finderGeneration;
        await parkFinder(discoveryView);
        if (epoch!==finderGeneration || !current) return;
        restorePlayback(); layout();
        if (current) status({joined:current.room, source:sourcePage});
    }
    async function goBack() {
        if (switching || selecting) return;
        if (episodeView && !autoPicker) {closeEpisodePicker();return;}
        if (full) { await toggleFullscreen(false); return; }
        if (toolsExpanded) { toolsExpanded=false; layout(); return; }
        if (browsing && discoveryView) {
            if (finderMode === 'catalog') {
                if (await catalogNavigation('back')) return;
                if (current) await returnToPlayback();
                else status('已经在推荐首页；搜索或选择一部影片开始。');
            } else if (discoveryView.webContents.navigationHistory.canGoBack()) discoveryView.webContents.navigationHistory.goBack();
            else await showDiscovery();
            return;
        }
        if (manualWeb && !builtin && video?.webContents.navigationHistory.canGoBack()) { video.webContents.navigationHistory.goBack(); return; }
        // Includes the confirmation form: cancel selection without losing the
        // already loaded results, open detail dialog or original-site history.
        await showDiscovery(finderMode);
        if (!current) status({finder:true});
    }
    async function action(value) {
        if(verification.parked)return;
        if(value==='peer-mode'){
            const answer=await dialog.showMessageBox(win,{type:'question',message:'本机 P2P 优先 · '+(peerEnabled?'已开启':'已关闭'),
                detail:'开启后会向蜜柑计划、ACG.RIP、SeedHub 和不太灵查询片名。下载时也可能上传分片、占用流量和缓存，其他节点可见你的网络地址。仅用于你有权分享的内容。连不上会自动切回本集网页解析。',
                buttons:['开启','仅网页解析','取消'],defaultId:2,cancelId:2});
            if(answer.response===2)return;
            const enabled=answer.response===0;
            try{fs.writeFileSync(peerPref,enabled?'yes':'no');}catch{return status('无法保存播放偏好。');}
            peerEnabled=enabled;
            if(!enabled && peer)peerFailed(peer);
            status(enabled?'已开启 P2P 优先，重新加载或下一集生效。':'已关闭 P2P。');
            return;
        }
        if(value==='check-updates')return checkUpdates(true);
        if (value?.type === 'tools' && current && typeof value.expanded === 'boolean') { toolsExpanded=value.expanded; layout(); return; }
        if (value && typeof value === 'object' && value.type === 'source') return chooseSource(value.source, policy.playSelection(value.source,server));
        if (value === 'terms' || value === 'privacy') { await shell.openExternal(policy.SERVER + '/' + value); return; }
        if (value === 'settings' || value === 'leave') {
            if (current) {
                const room=current;
                const answer=await dialog.showMessageBox(win,{type:'question',message:'离开当前房间？',detail:'将断开本机的同步和通话。之后可以输入邀请加入其他房间；刚才的搜索仍会保留。',buttons:['继续观看','离开房间'],defaultId:0,cancelId:0});
                if(answer.response!==1 || current!==room)return;
            }
            closeViews(true);
            if (value === 'leave') {await showDiscovery();status({finder:true,message:'已离开房间，选好影片即可再次开始。'});}
            else status({setup:true,message:'粘贴朋友的邀请；自己的影片直接在首页选择。'});
            notifyUpdate(false);
            return;
        }
        if (value === 'back' || value === 'finder-back') return goBack();
        if (value === 'episodes') return showEpisodes();
        if (value === 'home') { await showDiscovery(); await catalogNavigation('home'); if (!current) status({finder:true}); return; }
        if (value === 'kanju' && (draft || current || browsing)) return showDiscovery('kanju');
        if (['finder-reload','finder-browser'].includes(value) && discoveryView) {
            const wc = discoveryView.webContents;
            if (value === 'finder-reload') wc.reload();
            if (value === 'finder-browser' && policy.publicHttps(wc.getURL())) await shell.openExternal(wc.getURL());
            return;
        }
        if (value === 'pick-current' && discoveryView) {
            const result = finderMode.startsWith('site:') ? await pickDirectoryPage() : await chooseSource(discoveryView.webContents.getURL());
            if (result?.error) status(result.error);
            return result;
        }
        if (value === 'discover' && (draft || browsing)) return showDiscovery();
        if (!current) return;
        if(value==='resume-builtin'){
            const wc=liveContents(video);
            if(!wc || !manualWeb || browsing || builtin || !supportsHandoff())return;
            if(pageLoad.current?.verification || pageLoad.blocked)return status('请先完成原网页的验证。');
            const epoch=videoGeneration;
            if(selectionFailed || !await confirmedPage(wc))return status('网页已切换，请回到房间所选的这一集。');
            if(epoch!==videoGeneration || wc!==liveContents(video) || !manualWeb || browsing || builtin)return;
            assist=null;manualWeb=false;toolsExpanded=false;selected=null;
            playbackProof=null;attemptedPaths.clear();searchedEpoch=-1;
            catalog.observeMain([]);lastScan=0;
            wc.setAudioMuted(true);
            restartScanWindow();layout();status('正在接回本集，请稍候。');
            return;
        }
        if (value?.type === 'play-media') return openBuiltin(value.id);
        if (value === 'scan-media') {
            const resumeAuto=!builtin && !inline && !manualWeb && !browsing && !selectionFailed && !pendingEpisode && !catalog.protected && !preferWeb(requestedPage);
            if(resumeAuto)restartScanWindow();
            const ok = await scanMedia();
            if(resumeAuto){if(!builtin && !inline && !manualWeb && !browsing)status(catalog.reason || '正在重新查找本集，确认正片后会自动打开内置播放器。');return;}
            reportMedia(!ok ? '正在识别，请稍后再试。' : catalog.reason || (catalog.summaries(supportsHandoff()).length ? '核对时长，选好线路后点「内置播放」。' : '未找到可用线路，请换源或手动打开原网页。'));
        }
        else if (value === 'original' || value==='assist-play') {
            const help=value==='assist-play',sourceEpoch=videoGeneration;
            if(help){
                if(!canAssist() || !await confirmedPage(video.webContents) || sourceEpoch!==videoGeneration || !canAssist())return;
                const code=CATALOG_SCRIPT+';'+SURFACE+'window.__twSurface?.mayAssist('+JSON.stringify(episodeProgram(currentProgram))+')';
                if(!await timeout(video.webContents.executeJavaScript(code)) || sourceEpoch!==videoGeneration || !canAssist())return;
            }
            const epoch=generation, page=requestedPage, finderEpoch=finderGeneration;
            await parkFinder(discoveryView); if(epoch!==generation || page!==requestedPage || finderEpoch!==finderGeneration || !video)return;
            if(help && (sourceEpoch!==videoGeneration || !canAssist()))return;
            assist=help?{epoch:sourceEpoch,program:currentProgram,until:Date.now()+90000,startUntil:Date.now()+12000,started:false}:null;
            if(help){catalog.observeMain([]);lastScan=0;toolsExpanded=false;}
            restorePlayback();
            leaveInline();manualWeb=true; closeBuiltin(); video.webContents.setAudioMuted(false); cinema=false;
            const loaded=video.webContents.getURL();
            if (!help && sourceAllowed(page) && ((pageLoad.blocked && !pageLoad.current?.verification) || !sourceAllowed(loaded) || new URL(loaded).origin!==new URL(page).origin)) {
                // Explicit original mode may load web-only/direct pages too.
                const ticket=pageLoad.begin(page),wc=video.webContents;
                wc.loadURL(page).catch(error=>{if(ticket===pageLoad.current&&wc===liveContents(video)){pageLoad.fail(page,Number(error.errno)||-2);layout();}});
            }
            await focusPlayer(false); layout(); status(help?'正在尝试自动播放，确认正片后会接回内置播放器。':'已手动打开原网页。'); }
        else if (value === 'discover') await showDiscovery();
        else if (value === 'return-video') await returnToPlayback();
        else if (value === 'cinema') { if (browsing) await returnToPlayback(); if (browsing || !current) return; cinema = !cinema; layout(); await focusPlayer(full || cinema); status(cinema ? '影院模式：只显示视频，可用原生控制条' : '网页模式：可在原站登录、选集或调整设置'); }
        else if (value === 'invite') { clipboard.writeText(`${server}/room/${encodeURIComponent(current.room)}`); status(managed ? '邀请已复制。朋友在新版 Windows 客户端粘贴即可打开同一片源并同步；不需要再填视频链接。' : '邀请已复制。此兼容房间尚未记录片源，朋友仍需打开同一集。'); }
        else if (value === 'copy-room') { clipboard.writeText(current.room); status('房间号已复制；朋友粘贴后点击加入，不要再单独创建新房间。'); }
        else if (value === 'fullscreen') await toggleFullscreen();
        else if (value === 'detect') { await focusPlayer(false); selected = null; selectionFailed = false; confirmEpisode(null); searchingSince = Date.now(); status('正在重新识别播放器'); }
        else if (value === 'reload' || value === 'retry-source') {
            if (browsing && discoveryView) discoveryView.webContents.reload();
            else {
                const p=currentProgram, selection=p&&policy.playSelection(`${server}/discover/play/${p.source}/${p.item}/${p.episode}`,server);
                await navigateVideo(requestedPage,selection);
                status('正在重新加载本集，房间和通话保持连接。');
            }
        }
    }
    const senderIsShell = event => event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
        && event.senderFrame.url === policy.APP_ORIGIN + '/index.html';
    // Source playback preload only observes media instances in the page world;
    // it exposes no IPC/native APIs. Catalogue uses its metadata-only bridge.
    shells.set(win.webContents.id, { senderIsShell, start, action });
    const shellId = win.webContents.id;
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('before-input-event', keyHandler);
    win.on('resize', layout);
    win.on('leave-full-screen', () => { full = false; focusPlayer(cinema); layout(); });
    let closing=false;
    win.on('close',event=>{
        if(closing){event.preventDefault();return;}
        if(verification.onClose(event))return;
        closing=true;
        closeViews();
        episodeMetadataBrowser.cancelAll();
        metadataBrowser.destroy();
        if(!SMOKE && !PACKAGE_CHECK){
            event.preventDefault();
            win.hide();
            // Let Chromium finish writing site-authorized persistent cookies.
            timeout(metadataBrowser.flush(),1500).catch(()=>{}).finally(()=>{
                if(!win.isDestroyed())win.destroy();
            });
        }
    });
    win.on('closed', () => shells.delete(shellId));
    const suspend = () => { if (activeVideo()) activeVideo().webContents.setAudioMuted(true); if (roomTrusted(roomView?.webContents)) roomView.webContents.executeJavaScript('window.TogetherWatchMobile.suspend()').catch(() => {}); };
    const resume = () => { if(browsing)return; liveContents(video)?.setAudioMuted((!manualWeb && !inline) || !!builtin); liveContents(builtin)?.setAudioMuted(false); };
    powerMonitor.on('suspend', suspend); powerMonitor.on('resume', resume);
    win.on('closed', () => { powerMonitor.removeListener('suspend', suspend); powerMonitor.removeListener('resume', resume); });
    await win.loadURL(policy.APP_ORIGIN + '/index.html');
    // Do not wait for the remote catalogue before checking at startup.
    if((!SMOKE || testUpdates) && !PACKAGE_CHECK) {
        checkUpdates(false);
        updateTimer=setInterval(()=>checkUpdates(false),6*60*60*1000);
    }
    if (!PACKAGE_CHECK) { await showDiscovery(); status({finder:true}); }
    return { win, start, action, close: () => win.close(), state: () => ({ video, builtin, inline:!!inline, mediaSession: playerPartition, roomView, discoveryView, episodeView, browsing, cinema, selected, full, current }), toggleFullscreen,
        ...(SMOKE ? {checkUpdates,notifyUpdate,verification} : {}) };
}

app.whenReady().then(async () => {
    const preferenceFile=path.join(app.getPath('userData'),'player-enhancement.txt');
    let enhancement='off';
    try {const saved=fs.readFileSync(preferenceFile,'utf8').trim();if(enhancementModes.has(saved))enhancement=saved;} catch {}
    ipcMain.handle('desktop:player-enhancement',(event,mode)=>{
        if(!playerPreferenceFrames.get(event.sender.id)?.(event))return 'off';
        if(enhancementModes.has(mode) && mode!==enhancement){
            fs.writeFileSync(preferenceFile,mode,'utf8');enhancement=mode;
        }
        return enhancement;
    });
    ipcMain.handle('desktop:player-control',(event,action)=>playerControls.get(event.sender.id)?.(event,action) ?? false);
    ipcMain.handle('desktop:metadata',(event,data)=>{
        const control=metadataControls.get(event.sender.id);
        return control?.trusted(event)?control.request(data):{status:'unavailable'};
    });
    ipcMain.handle('desktop:metadata-cancel',(event,id)=>{
        const control=metadataControls.get(event.sender.id);
        return control?.trusted(event)?control.cancel(id):false;
    });
    for (const command of ['start', 'action']) ipcMain.handle('desktop:' + command, (event, data) => {
        const control = shells.get(event.sender.id);
        return control?.senderIsShell(event) ? control[command](data) : { ok: false };
    });
    installAssets(session.defaultSession);
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    if (SMOKE) {
        try { await require('../tests/smoke.cjs').run(createDesktop); app.exit(0); }
        catch (error) { console.error('SMOKE FAILED:', error.stack); app.exit(1); }
    } else if (PACKAGE_CHECK) {
        try {
            const client = await createDesktop({ visible: false });
            const ready = await client.win.webContents.executeJavaScript('typeof window.desktop?.start === "function" && !!document.getElementById("startForm")');
            if (!ready) throw new Error('packaged shell unavailable');
            if(!client.win.getTitle().endsWith(app.getVersion()) || await client.win.webContents.executeJavaScript('!!document.getElementById("gateAssist")'))
                throw new Error('packaged shell version or automatic handoff mismatch');
            const iconReady = await client.win.webContents.executeJavaScript('document.querySelector(".brand img")?.naturalWidth > 0');
            if (!iconReady || !fs.existsSync(path.join(__dirname, '../assets/app.ico'))) throw new Error('packaged app icon unavailable');
            const player = new WebContentsView({ webPreferences: securePreferences({session:client.state().mediaSession}) });
            await player.webContents.loadURL(PLAYER_URL);
            const playerReady = await player.webContents.executeJavaScript('typeof Hls === "function" && typeof window.__twBuiltin?.load === "function" && typeof window.desktop === "undefined"');
            player.webContents.close();
            if (!playerReady) throw new Error('packaged independent player or HLS library unavailable');
            const rules=require('./catalog-adapters.cjs');
            if(rules.api.selection('xingchen','9129','2-4')?.page!=='https://www.xingchenys.com/watch/9129-2-4/') throw new Error('packaged Xingchen rules unavailable');
            if (!rules.api.request('search',{source:'pkavi',q:'test'}) || !rules.script.includes('readDocument')) throw new Error('packaged catalogue rules unavailable');
            const discovery=new WebContentsView({webPreferences:securePreferences({session:client.state().mediaSession,preload:path.join(__dirname,'discovery-preload.cjs')})});
            await discovery.webContents.loadURL(PLAYER_URL);
            const bridgeReady=await discovery.webContents.executeJavaScript('typeof window.twSourceMetadata?.request === "function" && window.twSourceMetadata.supportedSources.includes("xingchen") && typeof require === "undefined"');
            const rejected=await discovery.webContents.executeJavaScript('window.twSourceMetadata.request("package-test","search",{source:"pkavi",q:"test"})');
            discovery.webContents.close();
            if(!bridgeReady || rejected.status!=='unavailable') throw new Error('packaged metadata bridge or sender guard unavailable');
            console.log('PACKAGE CHECK PASS: shell, branded icon, preload, independent player, HLS, catalogue rules and metadata IPC sender guard.');
            app.exit(0);
        } catch (error) { console.error(error); app.exit(1); }
    } else await createDesktop();
});
app.on('window-all-closed', () => { if (!SMOKE) app.quit(); });
