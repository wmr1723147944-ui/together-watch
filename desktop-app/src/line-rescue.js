// Evaluated in the current player document. Never construct a media URL.
// "check" revalidates the failure after a slow directory search, without clicks.
((program, check = false) => {
    const ctx = window.TogetherWatchCatalogAdapters?.historyContext(document,location.href);
    if (!ctx || !['source','item','episode'].every(k=>ctx.program?.[k]===program[k])) return 'blocked';
    const visible = el => el.getClientRects().length && el.checkVisibility?.({visibilityProperty:true,opacityProperty:true})!==false;
    const shown = selector => Array.from(document.querySelectorAll(selector)).filter(visible);
    const text = el => (el.innerText || el.textContent || '').replace(/\s+/g,'').trim();
    if (window.__twMediaHold || shown('input[type=password],#challenge-form,[data-sitekey],iframe[src*="captcha"],input[autocomplete=one-time-code]').length ||
        /请完成(?:安全|人机)验证|登录后(?:才能|可)观看|请先登录|扫码登录后观看|付费观看/.test(document.body?.innerText || '')) return 'blocked';
    const videos = shown('video');
    if (videos.some(v=>v.mediaKeys || v.__twEncrypted || v.srcObject || v.loop ||
        v.closest('[data-ad="true"],[data-advertisement],.video-ad,.preroll,.vjs-ad-playing,.ima-ad-container'))) return 'blocked';
    const now = performance.now(), key = [program.source,program.item,program.episode].join('|');
    let state = window.__twLineRescue;
    if (state?.key!==key) {
        if (check) return 'blocked';
        state = window.__twLineRescue = {key,start:now,last:now,tried:[],opened:false};
    }
    // A user's pause, room pause or normal ending is never a line failure.
    if (videos.some(v=>!v.error && (v.ended || v.played?.length || v.readyState>=2 && v.currentTime>0))) return 'playing';
    const busy=shown('[data-player-busy="true"]').length>0;
    if (busy && now-state.last<21000) return 'busy';
    const failed = videos.some(v=>v.error) ||
        shown('[role=alert],.movie-player-frame-region,.vjs-error-display,.art-error,.dplayer-notice')
            .some(el=>/加载失败|播放失败|无法播放|线路失效|请更换线路/.test(text(el)));
    if (now-state.last < (failed ? 4000 : state.tried.length ? 9500 : 15000)) return 'waiting';
    const kanju = program.source==='kanju' && /^https:\/\/(www\.)?kanju\.ai$/.test(location.origin);
    const dialogs = shown('dialog[open],[aria-modal=true],[role=dialog]');
    const menu = el => /当前线路|切换线路|播放线路|卡顿[？?]换一条|普通线路|官方线路/.test(text(el));
    if (dialogs.some(el=>!kanju || !state.opened || !menu(el))) return 'blocked';
    if (busy || !kanju || check || state.tried.length>=3 || now-state.start>=45000) return 'search';
    const buttons = shown('button').filter(b=>!b.disabled && !b.form && !b.closest(
        'a,[data-directory-episode],[data-ad],[data-advertisement],[aria-disabled=true],[aria-pressed=true],[aria-selected=true],[aria-current=true]'));
    const inPlayer = el=>el.closest('.movie-player-shell-layout-grid,.movie-player-frame-region,.movie-player-sidebar,[data-player-controls]');
    const eligible = buttons.filter(b=>inPlayer(b) || dialogs.some(el=>el.contains(b)));
    const options = [];
    for (const el of eligible) {
        const label = text(el);
        if (!label || label.length>55 || /当前|已选|使用中|不可用|失效|失败|广告|会员|付费|登录|预告|下载|试看|验证|选集/.test(label)) continue;
        if (!/^(?:[48]K|[127]\d{2,3}[pP]|蓝光|超清|高清|标清|极速资源|红牛资源|1080zyk|线路\d+)/i.test(label)) continue;
        if (!el.hasAttribute('data-line-id') && !menu(el.closest('section,[role=dialog],dialog') || el.parentElement)) continue;
        if (state.tried.includes(label)) continue;
        const score = /1080|蓝光|1920/.test(label)?4:/4K|2160|超清/i.test(label)?3:/高清|720/.test(label)?2:1;
        options.push({el,label,score});
    }
    const best = options.sort((a,b)=>b.score-a.score)[0];
    const next = best?.el || eligible.find(el=>/^(?:卡顿[？?])?换一条$/.test(text(el)));
    if (next) {
        state.tried.push(best?.label || 'next');
        state.last=now; state.opened=false;
        next.click();
        return 'line';
    }
    if (!state.opened && !eligible.some(el=>state.tried.includes(text(el)))) {
        const open = eligible.find(el=>/^(换源|切换线路|换线路)$/.test(text(el)));
        if (open) { state.opened=true;state.openAt=now;open.click();return 'opening'; }
    }
    return state.opened && now-state.openAt<1800 ? 'waiting' : 'search';
})
