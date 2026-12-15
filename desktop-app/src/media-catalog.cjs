'use strict';
const crypto = require('node:crypto');
const { publicHttps } = require('./policy.cjs');
const { publicMediaUrl } = require('./media-transport.cjs');
const WEB_ONLY = ['iqiyi.com','youku.com','qq.com','mgtv.com','bilibili.com','youtube.com','youtu.be','netflix.com','disneyplus.com','douyin.com','kuaishou.com'];
function preferWeb(value) {
    try { const h = new URL(value).hostname.toLowerCase().replace(/\.$/, ''); return WEB_ONLY.some(x => h === x || h.endsWith('.' + x)); }
    catch { return true; }
}
// A web-only widget is neither evidence for nor against the main feature.
// Never inspect its descendants (including inherited about:blank frames).
function webOnlyChild(frame, root) {
    for(let node=frame;node && node!==root;node=node.parent) {
        if(node.url!=='about:blank' && preferWeb(node.url))return true;
    }
    return false;
}
function mediaKind(value, mime = '', attached = false) {
    if (!(attached ? publicMediaUrl(value) : publicHttps(value))) return '';
    const path = new URL(value).pathname.toLowerCase();
    const type = String(mime).split(';')[0].trim().toLowerCase();
    // Never treat manifests' fragments, key files, DASH or a blob URL as a movie.
    if (/\.(ts|m4s|aac|key|mpd)$/.test(path)) return '';
    if (/\.m3u8$/.test(path) || ['application/vnd.apple.mpegurl','application/x-mpegurl','audio/mpegurl','audio/x-mpegurl'].includes(type)) return 'hls';
    if (/\.(mp4|m4v)$/.test(path) || type === 'video/mp4') return 'mp4';
    if (/\.webm$/.test(path) || type === 'video/webm') return 'webm';
    return '';
}
// An episode page can keep a full-size second player paused for preloading.
// Don't break a tie on document order, network timing, or a guessed URL.
function featureIds(players) {
    const visible = players.filter(p => p.main && p.current && p.featureSize);
    const ids = [...new Set(visible.map(p => p.id))];
    if (ids.length <= 1) return ids;
    const playing = visible.filter(p => p.active);
    if (playing.length !== 1) return [];
    const feature = playing[0];
    if (!feature.id || feature.short || !feature.decoded || feature.position <= 0 ||
        visible.some(p => p.area > feature.area || (p.id !== feature.id && p.position > 0))) return [];
    return [feature.id];
}
// An opaque endpoint can already be playing in Chromium without providing
// a transferable URL. Its identity stays local, never guess a file type.
function compatibilitySource(players,ids) {
    if(ids.length!==1 || ids[0]!=='' || players.length!==1)return '';
    const p=players[0];
    if(!p.dom || !p.main || !p.current || !p.featureSize || !p.decoded || p.hls)return '';
    if(p.blobReady)return p.url;
    if(!publicMediaUrl(p.url) || preferWeb(p.url) || /\.(ts|m4s|aac|key|mpd)$/i.test(new URL(p.url).pathname))return '';
    return p.url;
}
// An explicit web-start assist needs more evidence than passive discovery:
// never take over a pause, a preloaded frame or a stationary buffering video.
function observePlayback(players, ids, previous) {
    if(ids.length!==1 || !ids[0])return null;
    const playing=players.filter(p=>p.main && p.current && p.featureSize && p.active);
    if(playing.length!==1)return null;
    const {id,decoded,position}=playing[0];
    if(id!==ids[0] || !decoded || !Number.isFinite(position) || position<=0)return null;
    return {id,position,advancing:previous?.id===id && position>previous.position};
}
class MediaCatalog {
    constructor() { this.reset(); }
    reset() { this.items = new Map(); this.protected = false; this.reason = ''; this.previousMain = ''; this.automaticId = ''; }
    // A performance entry outlives its video element and may be reported on
    // every subsequent scan. It must not keep an old player marked active.
    finishScan(visibleIds) {
        for (const [url,item] of this.items) {
            if (item.dom && !visibleIds.has(item.id)) this.items.delete(url);
        }
    }
    // Compare complete, consecutive DOM snapshots, not the accumulated network list.
    observeMain(ids) {
        const unique = [...new Set(ids)];
        const id = unique.length === 1 && this.get(unique[0]) ? unique[0] : '';
        this.automaticId = id && id === this.previousMain ? id : '';
        this.previousMain = id;
    }
    block(reason = '检测到受保护内容，请保留原网页播放。') { this.protected = true; this.reason = reason; this.items.clear(); }
    add(value, page, mime = '', details = {}) {
        if (this.protected || preferWeb(page) || !publicHttps(page)) return null;
        const decoded=details.dom && details.main && details.current && Number.isFinite(details.duration)
            && (details.duration>=120 || (details.short && details.decoded && details.duration>30 && details.position>0));
        if (!(decoded ? publicMediaUrl(value) : publicHttps(value))) return null;
        const url = new URL(value); url.hash = '';
        let item = this.items.get(url.href);
        const leaf=url.pathname.split('/').pop();
        // Chromium can decode a progressive Kanju CDN resource named ".image"
        // or with no extension. Never infer media from artwork/network hits.
        const kind = mediaKind(value, mime, decoded) || item?.kind || (decoded && leaf && (!leaf.includes('.') || /\.image$/i.test(leaf))?'mp4':'');
        if (!kind) return null;
        if (!item) {
            if (this.items.size >= 24) {
                if(!details.main)return null;
                const stale=[...this.items.entries()].find(([,i])=>!i.dom);
                if(!stale)return null;this.items.delete(stale[0]);
            }
            let file = url.pathname.split('/').pop() || '视频';
            try { file = decodeURIComponent(file); } catch { /* Use encoded label. */ }
            item = { id: crypto.randomBytes(12).toString('hex'), url: url.href, kind,
                label: `${kind.toUpperCase()} · ${url.hostname} · ${file.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 48)}`, position: 0, duration: 0, active: false };
            this.items.set(url.href, item);
        }
        if (details.dom) {
            if (decoded && kind==='hls' && item.kind!=='hls') {
                item.kind=kind;item.label=item.label.replace(/^[A-Z0-9]+ · /,'HLS · ');
            }
            item.dom=true;
            item.active = details.active === true;
            item.position = Number.isFinite(details.position) ? Math.max(0, Math.min(604800, details.position)) : 0;
            item.duration = Number.isFinite(details.duration) ? Math.max(0, Math.min(604800, details.duration)) : 0;
        }
        return item;
    }
    get(id) { return this.protected ? null : [...this.items.values()].find(item => item.id === id) || null; }
    summaries(currentOnly=false) {
        return [...this.items.values()].filter(item=>!currentOnly || item.dom).sort((a,b) => Number(b.active) - Number(a.active)).map(({id,label,active,duration}) => ({id,
            label: `${active ? '正在播放 · ' : ''}${label}${duration ? ' · ' + Math.round(duration) + '秒' : ''}`}));
    }
}
module.exports = { MediaCatalog, mediaKind, preferWeb, featureIds, webOnlyChild, observePlayback, compatibilitySource };
