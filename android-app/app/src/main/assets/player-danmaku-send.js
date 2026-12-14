// Use the trusted room's normal send path without replacing the chat draft or its mode.
(function (text, revision) {
    if ((window.TogetherWatchMobile?.program()?.revision || 0) !== revision) return false;
    const mode = document.getElementById('messageMode');
    const input = document.getElementById('chatInput');
    const send = document.getElementById('sendBtn');
    if (!mode || !input || !send || send.disabled || !text.trim()) return false;
    const previous = mode.value, draft = input.value;
    const start = input.selectionStart, end = input.selectionEnd;
    try {
        mode.value = 'danmaku';
        if (mode.value !== 'danmaku') return false;
        input.value = text;
        send.click();
        return input.value === '';
    } finally {
        mode.value = previous;
        input.value = draft;
        if (start != null) input.setSelectionRange(start, end);
    }
})
