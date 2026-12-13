// Installed by the two clients only on their own catalogue. This link can
// request the native confirmation dialog, never change a preference itself.
((origin, enabled) => {
    if (location.origin !== origin || location.pathname !== '/discover') return;
    const intro = document.querySelector('#sourceLibrary .library-intro');
    if (!intro) return;
    let link = intro.querySelector('#keepVerification');
    if (!link) {
        link = document.createElement('a');
        link.id = 'keepVerification';
        link.href = origin + '/client/keep-verification';
        link.setAttribute('aria-haspopup', 'dialog');
        link.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:40px;margin:0 0 12px;padding:0 12px;border-radius:10px;background:var(--selection);color:inherit;text-decoration:none;font-size:14px';
        intro.append(link);
    }
    const status = document.createElement('span');
    status.textContent = (enabled ? '已开启' : '未开启') + '  ›';
    status.style.color = enabled ? 'var(--chip)' : 'var(--hint)';
    link.replaceChildren('保留验证',status);
})
