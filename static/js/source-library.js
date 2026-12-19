// Import reviewed adapters into this device's catalogue, not arbitrary code or URLs.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.TogetherWatchSourceLibrary = factory();
})(globalThis, function () {
    'use strict';
    const KEY = 'tw.catalog.sources.v1';
    function read(storage) {
        try {
            const ids = JSON.parse(storage?.getItem(KEY) ?? 'null');
            return Array.isArray(ids) && ids.length <= 128 && ids.every(id => typeof id === 'string') ? ids : null;
        } catch { return null; }
    }
    function mount(doc, sources, onChange, {prompt=false}={}) {
        const win = doc.defaultView, $ = id => doc.getElementById(id);
        let storage; try { storage = win?.localStorage; } catch {}
        let saved = read(storage);
        const panel = $('sourceLibrary'), list = $('sourceLibraryList'), launch = $('manageSources');
        const sharing=win?.TogetherWatchSourceQuality?.sharing, share=$('libraryShareQuality');
        let initialSharing;
        const fields = new Map();
        function apply() {
            for (const source of sources) source.checked = !!saved?.includes(source.dataset.liveSource);
            const count=sources.filter(s=>s.checked).length;
            launch?.setAttribute('aria-label', '管理片源，已导入 ' + count + ' 个');
            const notice=$('sourceLibraryNotice');
            if(notice)notice.textContent='';
        }
        function updateCount() {
            const count=[...fields.values()].filter(box=>box.checked).length;
            $('sourceLibraryCount').textContent=count ? '已选 ' + count + ' 个' : '未选择';
        }
        function close() { if (panel?.open) panel.close(); }
        function persist(ids) {
            saved = [...new Set(ids)].filter(id=>sources.some(s=>s.dataset.liveSource===id));
            let stored=false;
            try { if(storage){storage.setItem(KEY,JSON.stringify(saved));stored=true;} } catch {}
            apply(); close(); onChange();
            if(!stored && $('sourceLibraryNotice')) $('sourceLibraryNotice').textContent='本机无法保存设置，选择仅在本页生效。';
        }
        function open() {
            if (!panel || panel.open) return;
            if(share && sharing)share.checked=initialSharing=sharing(storage);
            for (const [id,field] of fields) field.checked = !!saved?.includes(id);
            updateCount();
            $('sourceLibraryTitle').textContent = saved===null ? '选择要导入的片源' : '管理片源';
            $('sourceLibraryDismiss').textContent = saved===null ? '暂不导入' : '取消';
            panel.showModal();
        }
        function dismiss() { if(saved===null) persist([]); else close(); }
        apply();
        if(panel && list) {
            const feeds=new Set(Array.from(doc.querySelectorAll('[data-feed-source]'),n=>n.dataset.feedSource));
            for(const s of sources) {
                const id=s.dataset.liveSource,label=doc.createElement('label'),box=doc.createElement('input');
                const name=doc.createElement('span'),caption=doc.createElement('small');
                box.type='checkbox';box.value=id;name.textContent=s.dataset.sourceName || id;
                caption.textContent=feeds.has(id)?'搜片 + 片单':'搜片';
                if(feeds.has(id))label.className='has-feed';
                label.append(box,name,caption);list.append(label);fields.set(id,box);
            }
            if(!sources.length)list.textContent='暂无可导入的来源，可以先跳过。';
            list.addEventListener('change',updateCount);
            launch?.addEventListener('click',open);
            $('catalogGuideManage')?.addEventListener('click',open);
            $('catalogSearchManage')?.addEventListener('click',open);
            $('sourceLibrarySave').addEventListener('click',()=>{
                // A stale picker must not undo an opt-out in another window.
                if(share && sharing && share.checked!==initialSharing)sharing(storage,share.checked);
                persist([...fields].filter(([,box])=>box.checked).map(([id])=>id));
            });
            $('sourceLibraryDismiss').addEventListener('click',dismiss);
            panel.addEventListener('cancel',event=>{event.preventDefault();dismiss();});
            if(prompt && saved===null && sources.length && !$('roomEntry')?.open)open();
        }
        win?.addEventListener?.('storage',event=>{
            if((event.storageArea && event.storageArea!==storage) || (event.key!==KEY && event.key!==null))return;
            const next=read(storage);
            if(JSON.stringify(next)===JSON.stringify(saved))return;
            saved=next;apply();close();onChange();
        });
        return { dismiss, persist };
    }
    return { KEY, read, mount };
});
