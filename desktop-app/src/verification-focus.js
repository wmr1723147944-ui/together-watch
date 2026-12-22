// Shared by the two interactive catalogue windows. Change only presentation:
// leave the original form, frames, events, focus and answers with the site.
(enabled => {
    const marker = 'data-tw-verification-away';
    const previous = document.querySelectorAll('[' + marker + ']');
    const away = new Set();
    function restoreUnused() {
        for (const node of previous) {
            if (away.has(node)) continue;
            const saved = node.getAttribute(marker);
            if (node.style.display === 'none' && node.style.getPropertyPriority('display') === 'important') {
                node.style.setProperty('display', saved.slice(1), saved.startsWith('!') ? 'important' : '');
            }
            node.removeAttribute(marker);
        }
    }
    if (!enabled || !document.body) return restoreUnused();

    const widget = [
        '.cf-turnstile', '.g-recaptcha', '.h-captcha', '.geetest_panel', '#tcaptcha_transform_dy',
        'iframe[src*="challenges.cloudflare.com/"]', 'iframe[src*="/recaptcha/"]',
        'iframe[src*="hcaptcha.com/"]', 'iframe[title*="验证"]', 'iframe[title*="captcha" i]'
    ].join(',');
    const field = [
        'input[autocomplete="one-time-code"]', 'input[name*="captcha" i]', 'input[id*="captcha" i]',
        'input[name*="verify" i]', 'input[id*="verify" i]', 'input[placeholder*="验证码"]',
        'input[placeholder*="校验码"]', 'input[type="password"]', 'input.mac_verify'
    ].join(',');
    const jump = '.mx-mac_msg_jump, .mac_msg_jump';
    const panel = jump + ', #challenge-form, #challenge-stage, #verify-box, .verify-box, .captcha-box, .captcha-panel, .mac_verify_box, .verify-form';
    const modal = 'dialog[open], [role="dialog"], [aria-modal="true"], .layui-layer, .modal.show';
    const advert = '.ad, .ads, .ad-banner, .ad-container, .advertisement, [data-ad-slot], ins.adsbygoogle, iframe[src*="doubleclick.net/"]';
    const visible = node => {
        if (!node.getClientRects().length || node.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
        for (let el = node; el; el = el.parentElement) {
            const css = getComputedStyle(el);
            if (css.visibility !== 'visible' || css.opacity === '0') return false;
        }
        return true;
    };
    const challengePage = /安全验证|人机验证|安全检查|访问验证|验证码|just a moment|security check/i.test(document.title);
    const action = '.verify_submit, .btnverify, [data-action="verify"]';
    const candidates = [field, '#challenge-form'];
    if (challengePage) candidates.push('input[type="number"], input[type="tel"], input[inputmode="numeric"], input[name="code" i], input#code');
    const roots = new Set();
    const fields = [...document.querySelectorAll(candidates.join(','))].filter(visible);
    // Some sites use a div with only a verification button. Others show a
    // status screen first, then insert the challenge into the same wrapper.
    if (challengePage) {
        for (const box of document.querySelectorAll(jump)) {
            if (visible(box) && [...box.querySelectorAll(action)].some(visible)) roots.add(box);
        }
    }
    // The provider footer may be a sibling, not part of the wrapper.
    const diagnostic = '.ray-id, #ray-id';
    if ((challengePage || /请稍候|attention required/i.test(document.title)) && document.querySelector(diagnostic)) {
        for (const box of document.querySelectorAll('.main-wrapper, #main-wrapper')) {
            if (visible(box) && box.querySelector('.main-content, #main-content')) roots.add(box);
        }
    }
    // A separate slider/iframe can appear after the form opens. It is not a
    // second form, and must remain visible without unmasking the rest of the site.
    const targets = fields.length || roots.size ? fields : [...document.querySelectorAll(widget)].filter(visible);
    for (const node of targets) {
        // Prefer the entire dialog/form, including labels, refresh and submit.
        // Never isolate an individual input whose other controls are unknown.
        let root = node.closest(modal) || node.closest('form, [role="form"]') || node.closest(panel);
        if (!root && node.matches(widget)) root = node.parentElement === document.body ? node : node.parentElement;
        if (!root || root === document.body || !document.body.contains(root)) return restoreUnused();
        roots.add(root);
    }
    const panels = [...roots];
    const root = panels.find(parent => panels.every(child => parent.contains(child)));
    if (!root) return restoreUnused();

    // Keep separate error messages, confirm/refresh controls and challenge
    // popups (some providers mount a second iframe directly under body).
    const keep = [modal, widget, field, action, diagnostic, '[role="alert"]', '[aria-live]', 'button[form]', 'input[form]',
        'img[src*="captcha" i]', 'img[src*="verify" i]', '.mac_verify_img', '[aria-describedby]', '.error', '.help-block'].join(',');
    const descriptions = new Set();
    for (const el of [root, ...root.querySelectorAll('[aria-labelledby], [aria-describedby]')]) {
        for (const attr of ['aria-labelledby', 'aria-describedby']) {
            for (const id of (el.getAttribute(attr) || '').split(/\s+/)) {
                if (id && document.getElementById(id)) descriptions.add(document.getElementById(id));
            }
        }
    }
    const protects = el => el.matches(keep) || el.querySelector(keep) || [...descriptions].some(label => el.contains(label));
    const content = 'script, style, link, meta, template, noscript';
    for (let branch = root; branch !== document.body; branch = branch.parentElement) {
        for (const sibling of branch.parentElement.children) {
            if (sibling === branch || sibling.matches(content) || protects(sibling)) continue;
            if (!sibling.matches(advert + ', header, footer, nav, aside') &&
                (sibling.matches('iframe, button, label, [role="button"], input[type="submit"]') ||
                sibling.querySelector('iframe, button, input[type="submit"], [role="button"]'))) continue;
            away.add(sibling);
        }
    }
    // An otherwise neutral sibling can enclose an ad iframe. Hide only the
    // identified slot, never an ancestor of the verification panel.
    for (const el of document.body.querySelectorAll(advert)) {
        if (!el.contains(root) && !protects(el) && !el.querySelector('input, button, label')) away.add(el);
    }
    restoreUnused();
    for (const el of away) {
        if (!el.hasAttribute(marker)) {
            const priority = el.style.getPropertyPriority('display') ? '!' : '-';
            el.setAttribute(marker, priority + el.style.display);
        }
        if (el.style.display !== 'none' || el.style.getPropertyPriority('display') !== 'important') {
            el.style.setProperty('display', 'none', 'important');
        }
    }
})
