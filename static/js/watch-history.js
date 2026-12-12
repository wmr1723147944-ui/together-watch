/* Device-local episode identities and timing. Never persist stream URLs or room capabilities. */
(function (root) {
    'use strict';
    const KEY = 'tw_watch_history_v1';
    const sources = new Set(['kanju', 'huarw', 'cupfox', 'blender', 'yhdmoe', '233dm', 'pkavi', 'xingchen']);
    const adapters = typeof module === 'object' && module.exports ? require('./catalog-adapters.js') : null;
    function covers(values) {
        const policy = adapters || root.TogetherWatchCatalogAdapters;
        return [...new Set(values.slice(0, 48).map(v => policy?.safePosterUrl(v)).filter(Boolean))].slice(0, 6);
    }
    function posterMetadata(row) {
        const pages = { kanju:'https://www.kanju.ai/player/', huarw:'https://huarw.com/movie/',
            xingchen:'https://www.xingchenys.com/movie/',
            cupfox:'https://www.cupfox.in/vod-detail/', yhdmoe:'https://yhdmoe.com/watch/',
            '233dm':'https://www.233dm.com/anime/', pkavi:'https://www.pkavi.com/mv/', blender:'https://video.blender.org/videos/watch/' };
        if (!identity(row)) return {};
        const saved=covers([row.poster,...(Array.isArray(row.poster_candidates)?row.poster_candidates:[])]);
        const ordered=[];
        for(const url of saved) {
            // Legacy history stores the image URL, not necessarily a cover from
            // the playback host. Upgrade only the exact same public image file.
            let larger;
            if(/^https:\/\/yhdmoe\.com\/static\/img0?\/poster_s\/\d{1,20}\.jpg$/.test(url))
                larger=url.replace('/poster_s/','/poster/');
            else if(/^https:\/\/www\.cupfox\.in\/simg\/\d{1,20}\.jpg$/.test(url))
                larger=url.replace('/simg/','/uimg/');
            else if(/^https:\/\/image\.tmdb\.org\/t\/p\/(?:w92|w154|w185|w342)\/[a-zA-Z0-9]+\.jpg$/.test(url))
                larger=url.replace(/\/w\d+\//,'/w500/');
            if(larger && !ordered.includes(larger) && ordered.length<5)ordered.push(larger);
            if(!ordered.includes(url))ordered.push(url);
        }
        const candidates=covers(ordered);
        const suffix=row.source==='xingchen'?'/':['cupfox','233dm','pkavi'].includes(row.source)?'.html':'';
        return {source_id:row.source, page_url:pages[row.source]+encodeURIComponent(row.item)+suffix,
            title:row.title, year:row.year, poster_url:candidates[0] || '', poster_candidates:candidates};
    }
    function identity(p) {
        if (!p || !sources.has(p.source) || p.exact_episode === false || p.episode === 'page') return '';
        if (p.source==='xingchen' && !(adapters || root.TogetherWatchCatalogAdapters)?.selection(p.source,p.item,p.episode)) return '';
        const legacy = [p.item, p.episode].every(v => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,240}$/.test(v) && !v.includes('..'));
        if (!legacy && !(p.source==='kanju' && (adapters || root.TogetherWatchCatalogAdapters)?.selection('kanju',p.item,p.episode))) return '';
        // Keep existing keys byte-for-byte; encode colons inside identifiers, not the separators.
        return [p.source, encodeURIComponent(p.item), encodeURIComponent(p.episode)].join(':');
    }
    // Episode identity remains the unit for recording, sync and resume tickets.
    // Group only the reading view; legacy rows need no destructive migration.
    function titleKey(p) { return identity(p) ? p.source + ':' + encodeURIComponent(p.item) : ''; }
    // The newest episode represents each of 100 films. Independently keep
    // the 100 newest episode positions; overlapping records are stored once.
    function retainRows(rows) {
        const titles=new Set(), kept=[];
        const sorted=rows.filter(r=>identity(r) && Number.isFinite(r.time)).sort((a,b)=>b.updated-a.updated);
        for(const [index,row] of sorted.entries()){
            const title=titleKey(row),representative=titles.size<100 && !titles.has(title);
            if(representative)titles.add(title);
            if(index<100 || representative)kept.push(row);
        }
        return kept;
    }
    function listTitles(rows) {
        const titles = new Map();
        const byRecency = rows.filter(r => identity(r) && Number.isFinite(r.time))
            .sort((a,b)=>(Number(b.updated)||0)-(Number(a.updated)||0));
        for (const row of byRecency) {
            const key = titleKey(row), latest = titles.get(key);
            if (!latest) { titles.set(key,{...row}); continue; }
            // Only presentation data may be borrowed, never the episode label,
            // playback position or duration of an older viewing session.
            if (!latest.title || latest.title === latest.source + ' · 观看记录') latest.title = row.title || latest.title;
            if (!latest.year) latest.year = row.year;
            if (row.poster || row.poster_candidates?.length) {
                const artwork = covers([latest.poster,...(Array.isArray(latest.poster_candidates)?latest.poster_candidates:[]),
                    row.poster,...(Array.isArray(row.poster_candidates)?row.poster_candidates:[])]);
                if (artwork.length) { latest.poster=artwork[0]; latest.poster_candidates=artwork; }
            }
        }
        return [...titles.values()];
    }
    function createStore(storage, now = Date.now, storageKey = KEY) {
        const empty = () => ({ enabled: true, rows: [], meta: {}, deleted: [] });
        function read() {
            try { const s = JSON.parse(storage.getItem(storageKey)); return s && Array.isArray(s.rows) && s.meta && typeof s.meta==='object' && !Array.isArray(s.meta) && Array.isArray(s.deleted) ? s : empty(); }
            catch { return empty(); }
        }
        function write(s) { try { storage.setItem(storageKey, JSON.stringify(s)); return true; } catch { return false; } }
        function cleanMeta(p, meta = {}) {
            const candidates = covers([meta.poster, ...(Array.isArray(meta.poster_candidates) ? meta.poster_candidates : [])]);
            return { source:p.source, item:p.item, episode:p.episode,
                title:String(meta.title || p.source + ' · 观看记录').slice(0, 160), label:String(meta.label || '上次观看的集数').slice(0, 80),
                poster:candidates[0] || '', poster_candidates:candidates, year:/^(19|20)\d{2}$/.test(String(meta.year)) ? String(meta.year) : '' };
        }
        return {
            enabled: () => read().enabled !== false,
            setEnabled(value) { const s = read(); s.enabled = !!value; return write(s); },
            list: () => retainRows(read().rows),
            metadata(p) { const key = identity(p), s = read(); return s.meta[key] || s.rows.find(r => identity(r) === key) || null; },
            remember(p, meta) {
                const key = identity(p), s = read(); if (!key || s.enabled === false) return;
                const previous = s.meta[key] || s.rows.find(r => identity(r) === key) || {};
                const next = cleanMeta(p, meta), old = cleanMeta(p, previous);
                // Re-opening an episode without artwork must not erase a saved cover.
                next.poster_candidates = covers([...next.poster_candidates, ...old.poster_candidates]);
                next.poster = next.poster_candidates[0] || '';
                if (!meta?.title) next.title = old.title;
                if (!meta?.label) next.label = old.label;
                if (!next.year) next.year = old.year;
                delete s.meta[key]; s.meta[key] = next; s.deleted = s.deleted.filter(k => k !== key);
                for (const old of Object.keys(s.meta).slice(0, -150)) delete s.meta[old]; write(s);
            },
            enrich(p, meta) {
                const key=identity(p),s=read();
                if(!key || s.enabled===false || s.deleted.includes(key))return false;
                const row=s.rows.find(r=>identity(r)===key);
                const next=cleanMeta(p,{...row,...s.meta[key]});
                let changed=false;
                for(const [field,placeholder,id,limit] of [['title',p.source+' · 观看记录',p.item,160],['label','上次观看的集数',p.episode,80]]){
                    const value=typeof meta?.[field]==='string'?meta[field].trim().slice(0,limit):'';
                    if(!value || value===placeholder || value===id)continue;
                    if(next[field]===placeholder || next[field]===id){next[field]=value;changed=true;}
                    if(row && (!row[field] || row[field]===placeholder || row[field]===id)){row[field]=next[field];changed=true;}
                }
                if(!changed)return false;
                s.meta[key]=next;
                for(const old of Object.keys(s.meta).slice(0,-150))delete s.meta[old];
                return write(s);
            },
            record(p, sample) {
                const key = identity(p), s = read();
                if (!key || s.enabled === false || s.deleted.includes(key) || !sample?.ready || sample.active === false || sample.seeking
                    || !Number.isFinite(sample.time) || sample.time < 5 || sample.time > 604800) return false;
                const previous = s.rows.find(r => identity(r) === key);
                // A cached final sample is not a new viewing action. Otherwise
                // closing an old room can rewind a newer record from this device.
                const updated = Number.isFinite(sample.observedAt) ? Math.min(now(), sample.observedAt) : now();
                if (updated < 0 || (previous && previous.updated >= updated && Number.isFinite(sample.observedAt))) return false;
                const meta = s.meta[key] || previous || cleanMeta(p, { title:sample.title });
                const row = { ...cleanMeta(p, meta), time:sample.time,
                    duration:Number.isFinite(sample.duration) ? Math.max(0, Math.min(604800, sample.duration)) : 0, updated };
                s.rows = retainRows([row, ...s.rows.filter(r => identity(r) !== key)]); return write(s);
            },
            remove(p) { const key = identity(p), s = read(); s.rows = s.rows.filter(r => identity(r) !== key); delete s.meta[key]; s.deleted = [...s.deleted.filter(k => k !== key), key].slice(-199); if (s.resume?.key === key) delete s.resume; write(s); },
            removeTitle(p) {
                const title=titleKey(p), s=read();
                if(!title)return [];
                const keys=new Set(s.rows.filter(r=>titleKey(r)===title).map(identity));
                if(!keys.size)return [];
                s.rows=s.rows.filter(r=>!keys.has(identity(r)));
                for(const key of Object.keys(s.meta))if(key.startsWith(title+':'))delete s.meta[key];
                s.deleted=[...s.deleted.filter(k=>!keys.has(k)),...keys].slice(-199);
                if(s.resume?.key?.startsWith(title+':'))delete s.resume;
                return write(s)?[...keys]:[];
            },
            clear() { const s = read(); s.deleted = s.rows.map(identity); s.rows = []; s.meta = {}; delete s.resume; write(s); },
            prepare(p) { const s = read(), row = s.rows.find(r => identity(r) === identity(p)); if (!row) return; s.resume = { key:identity(row), time:row.time, expires:now()+120000 }; write(s); },
            takeResume(p, owner, alone) {
                const s = read(), ticket = s.resume;
                if (!ticket || ticket.key !== identity(p)) return null;
                delete s.resume; write(s);
                return owner && alone && ticket.expires > now() && Number.isFinite(ticket.time) ? ticket.time : null;
            },
        };
    }
    const api = { identity, listTitles, retainRows, createStore, posterMetadata, KEY };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else {
        try { api.store = createStore(root.localStorage); } catch { api.store = createStore({ getItem() {}, setItem() { throw Error('storage unavailable'); } }); }
        api.localStore = api.store;
        root.TogetherWatchHistory = api;
        root.document.addEventListener('DOMContentLoaded', () => {
            const doc = root.document, dialog = doc.getElementById('watchHistoryDialog'); if (!dialog) return;
            // Preserve old records, but only current server-enabled sources may
            // create a new room. Never launch a retired source through history.
            const available = new Set((dialog.dataset.enabledSources || '').split(',').filter(Boolean));
            const list = doc.getElementById('watchHistoryList'), shelf = doc.getElementById('continueWatching');
            const enabled = doc.getElementById('watchHistoryEnabled');
            const format = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2,'0')}`;
            function render() {
                const account = root.TogetherWatchAccount;
                const hint=doc.getElementById('watchHistoryScope'), clearHint=doc.getElementById('watchHistoryClearScope');
                if(hint)hint.textContent=account?.ready===false ? '正在确认账号状态，暂不改写历史。'+account.status : account?.user ? `账号「${account.user.display_name}」的观看历史 · ${account.status}` : '未登录：记录只在这台设备。登录后可同步到账号；本机记录不会自动上传。';
                if(clearHint)clearHint.textContent=account?.user?'确定清空这个账号在所有设备上的观看历史？':'确定清空这台设备的观看历史？';
                enabled.checked = api.store.enabled(); list.replaceChildren();
                const recent = doc.getElementById('continueWatchingList'); recent?.replaceChildren();
                const rows = listTitles(api.store.list()); let recentCount = 0;
                const launchPath = row => {
                    const path = `/discover/play/${row.source}/${row.item}/${row.episode}`;
                    return available.has(row.source) && root.TogetherWatchDiscovery?.safeLaunchPath(row.source,row.item,row.episode,path) ? path : '';
                };
                if (shelf) shelf.hidden = !rows.some(launchPath);
                if (!rows.length) list.textContent = '还没有观看记录。播放已确认集数的视频后，会在这里记住进度。';
                for (const row of rows) {
                    function card(removable) {
                        const path = launchPath(row);
                        const article = doc.createElement('article'), link = doc.createElement(path ? 'a' : 'div'); article.className = 'history-card';
                        if (path) { link.href = path; link.addEventListener('click', () => { api.store.remember(row,row); api.store.prepare(row); }); }
                        const art = doc.createElement('div'); art.className = 'history-cover';
                        const metadata = path ? posterMetadata(row) : {};
                        root.TogetherWatchDiscovery?.addPoster(doc,art,metadata.poster_url || '',metadata.page_url,row.title,metadata);
                        const title = doc.createElement('strong'); title.textContent = row.title;
                        const info = doc.createElement('small'); info.textContent = `${path ? '' : '来源已移除或未启用 · '}${row.label} · 看到 ${format(row.time)}${row.duration ? ' / '+format(row.duration) : ''}`;
                        const caption=doc.createElement('div');caption.className='history-caption';caption.append(title,info);
                        if(!removable && Number.isFinite(row.duration) && row.duration>0){
                            const progress=doc.createElement('progress');progress.max=row.duration;
                            progress.value=Math.min(row.duration,Math.max(0,row.time));progress.setAttribute('aria-label','观看进度');
                            caption.append(progress);
                        }
                        link.append(art,caption); article.append(link);
                        if (removable) { const remove = doc.createElement('button'); remove.type = 'button'; remove.textContent = '删除整部记录'; remove.title = '删除此片源下这部作品的各集历史'; remove.onclick = () => { api.store.removeTitle(row); render(); }; article.append(remove); }
                        return article;
                    }
                    list.append(card(true)); if (launchPath(row) && recentCount++ < 8) recent?.append(card(false));
                }
            }
            for (const button of doc.querySelectorAll('[data-watch-history]')) button.addEventListener('click', () => { render(); dialog.showModal(); });
            doc.getElementById('watchHistoryClose').onclick = () => dialog.close();
            // Android WebView does not provide window.confirm unless the host implements it.
            const confirmation=doc.getElementById('watchHistoryConfirm');
            doc.getElementById('watchHistoryClear').onclick = () => { confirmation.hidden=false; };
            doc.getElementById('watchHistoryConfirmNo').onclick = () => { confirmation.hidden=true; };
            doc.getElementById('watchHistoryConfirmYes').onclick = () => { api.store.clear();confirmation.hidden=true;render(); };
            dialog.addEventListener('close',()=>{confirmation.hidden=true;});
            enabled.onchange = () => api.store.setEnabled(enabled.checked);
            root.addEventListener('storage', e => { if (e.key === KEY) render(); });
            root.addEventListener('tw-account-change',render);
            root.addEventListener('tw-history-change',render);
            root.addEventListener('focus', render); render();
        });
    }
})(globalThis);
