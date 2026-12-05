document.addEventListener('DOMContentLoaded', () => {
    if (window.TW_LEGAL_GATE_BLOCKED) return;
    const room = document.getElementById('roomData').value;
    const username = localStorage.getItem('tw_username') || '观影成员';
    let clientKey = localStorage.getItem('tw_client_key') || '';
    if (!/^[A-Za-z0-9_-]{16,96}$/.test(clientKey)) {
        clientKey = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
        localStorage.setItem('tw_client_key', clientKey);
    }
    const status = document.getElementById('mobileStatus');
    const seats = document.getElementById('memberSeats'), count = document.getElementById('onlineCount');
    function clearMembers() { seats.replaceChildren(); count.textContent = ''; }
    const playerStatus = document.getElementById('mobilePlayerStatus');
    function phaseText(phase) {
        switch(phase){
            case 'source_failed':return '来源未能打开，可重试或换源';
            case 'awaiting_frame':return '播放器已打开，等待首帧…';
            case 'web':return '网页播放 · 在上方页面操作';
            case 'identifying':return '正在识别本集的视频…';
            default:return '等待播放器就绪…';
        }
    }
    const messages = document.getElementById('chatContainer');
    const input = document.getElementById('chatInput');
    const send = document.getElementById('sendBtn');
    const volumeSlider = document.getElementById('mobileVideoVolume');
    const volumeValue = document.getElementById('mobileVideoVolumeValue');
    const storedVolume = localStorage.getItem('tw_video_volume');
    let videoVolume = storedVolume !== null && Number.isFinite(Number(storedVolume))
        ? Math.max(0, Math.min(100, Number(storedVolume))) : 100;
    volumeSlider.value = String(videoVolume);
    volumeValue.textContent = `${videoVolume}%`;
    let companion = null;
    let nativeSession = null;
    let commands = [];
    let lastProbe = 0;
    let receivedAt = 0;
    let roomProgram = null;
    let appliedProgramRevision = 0;
    function acceptProgram(value) {
        if (!value || !Number.isSafeInteger(value.revision) || value.revision < 1 || !value.program) return;
        if (roomProgram && value.revision <= roomProgram.revision) return;
        roomProgram = value;
        experience.program(value);
        stopNative();
        playerStatus.textContent = '房间已选片，正在打开房主的播放页…';
    }
    function queueCommand(command) {
        commands = commands.filter(item => item.type !== command.type);
        commands.push(command);
    }
    volumeSlider.addEventListener('input', () => {
        videoVolume = Math.max(0, Math.min(100, Number(volumeSlider.value) || 0));
        volumeValue.textContent = `${videoVolume}%`;
        localStorage.setItem('tw_video_volume', String(videoVolume));
        if (nativeSession !== null) queueCommand({ type: 'volume', session: nativeSession, value: videoVolume / 100 });
        else if (socket.connected) socket.emit('companion_command', { room, command: 'set_volume', value: videoVolume / 100 });
    });
    function addMessage(message, author = '', mine = false) {
        if (!message) return;
        const row = document.createElement('p');
        row.className = author ? (mine ? 'chat-line own-line' : 'chat-line') : 'room-event';
        if (author) {
            const sender = document.createElement('strong');
            sender.textContent = author;
            row.appendChild(sender);
        }
        row.appendChild(document.createTextNode(String(message).slice(0, 500)));
        messages.appendChild(row);
        while (messages.children.length > 100) messages.firstElementChild.remove();
        messages.scrollTop = messages.scrollHeight;
    }
    const socket = io({ transports: ['websocket', 'polling'] });
    const call = window.createVoiceCallController({ socket, roomId: room, username,
        addSystemMessage: text => addMessage(text) });
    socket.on('connect', () => {
        socket.emit('join', { room, username, client_key: clientKey });
        socket.emit('request_room_program', { room }, reply => acceptProgram(reply?.selection));
        status.textContent = '房间已连接';
        status.dataset.connected = 'true';
        send.disabled = false;
        call.handleSocketReconnect();
    });
    socket.on('disconnect', () => {
        status.textContent = '房间正在重连…';
        delete status.dataset.connected;
        clearMembers();
        send.disabled = true;
        call.handleSocketDisconnect();
    });
    socket.on('connect_error', () => { status.textContent = '连接失败，正在重试…'; delete status.dataset.connected; clearMembers(); });
    socket.on('presence', data => {
        clearMembers();
        if (!Number.isSafeInteger(data?.count) || data.count < 0) return;
        count.textContent = `${data.count} 人在线`;
        for (const member of (Array.isArray(data.members) ? data.members : []).slice(0, Math.min(3, data.count))) {
            const name = typeof member?.username === 'string' ? member.username.trim() : '';
            if (!name) continue;
            const seat = document.createElement('span');
            seat.textContent = Array.from(name)[0]; seat.title = name;
            seats.appendChild(seat);
        }
    });
    socket.on('chat_message', data => addMessage(data.message, data.username, !!socket.id && data.sender_id === socket.id));
    socket.on('status', data => addMessage(data.msg));
    socket.on('app_error', data => addMessage(data.message));
    socket.on('room_program', acceptProgram);
    function sendChat() {
        const message = input.value.trim();
        if (!message || !socket.connected) return;
        if (document.getElementById('messageMode').value === 'danmaku') {
            if (!experience.send(message)) return;
        } else socket.emit('chat_message', { room, message });
        input.value = '';
    }
    send.addEventListener('click', sendChat);
    document.getElementById('chatForm').addEventListener('submit', event => {
        event.preventDefault(); sendChat();
    });
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); sendChat(); }
    });
    const sync = new window.TogetherWatchNativeSync({
        clientId: () => companion?.id,
        emit: (name, data, ack) => {
            if (!companion?.connected) return;
            // Socket.IO treats an explicit undefined callback as a second
            // payload (serialized to null), not as an omitted argument.
            if (typeof ack === 'function') companion.emit(name, { ...data, room, program_revision: appliedProgramRevision }, ack);
            else companion.emit(name, { ...data, room, program_revision: appliedProgramRevision });
        },
        command: queueCommand,
        cancelCommand: () => { commands = commands.filter(item => item.type !== 'state'); },
    });
    const experience = window.createRoomExperience({socket,room,addMessage,seek:time => {
        if (!sync.sample || !companion?.connected) return false;
        sync.receive(sync.sample,[{type:'seek',time,speed:sync.sample.speed}]);
        const id=++sync.commandId;sync.awaitingCommand=id;
        queueCommand({type:'state',session:nativeSession,id,time,speed:sync.sample.speed,
            playing:sync.sample.playing,seek:true,issuedAt:Date.now()});
        return true;
    }});
    function stopNative() {
        companion?.removeAllListeners();
        companion?.disconnect();
        companion = null;
        commands = [];
        nativeSession = null;
        sync.reset();
    }
    function startNative(session) {
        stopNative();
        nativeSession = session;
        companion = io({ transports: ['websocket', 'polling'], forceNew: true });
        companion.on('connect', () => {
            commands = [];
            sync.reset();
            companion.emit('join', { room, username, client_key: clientKey, role: 'companion' });
            queueCommand({ type: 'volume', session: nativeSession, value: videoVolume / 100 });
        });
        companion.on('disconnect', () => { commands = []; sync.reset(); playerStatus.textContent = '播放器正在重连…'; });
        for (const name of ['room_state', 'sync_video', 'playback_ack', 'buffering_state']) {
            companion.on(name, data => {
                if (data?.program_revision && data.program_revision !== appliedProgramRevision) return;
                sync.state(data, name);
            });
        }
        companion.on('sync_pong', data => {
            const sample = Number(data.server_time) - (Number(data.client_time) + Date.now()) / 2000;
            if (Number.isFinite(sample)) sync.offset = sample;
        });
        companion.on('companion_command', data => {
            if (data.command === 'set_volume') queueCommand({ type: 'volume', session: nativeSession, value: data.value });
        });
        companion.on('app_error', data => addMessage(data.message));
    }
    // Android polls this object only while the top-level page is our HTTPS
    // mobile room. No Java interface is exposed to a third-party video page.
    window.TogetherWatchMobile = {
        context(data) { experience.context(data); },
        program() { return roomProgram; },
        applyProgram(revision) {
            if (!Number.isSafeInteger(revision) || revision < 1) return false;
            stopNative();
            appliedProgramRevision = revision;
            return true;
        },
        receive(data) {
            receivedAt = Date.now();
            if (roomProgram && roomProgram.revision !== appliedProgramRevision) {
                if(!data?.active && data?.program_revision===roomProgram.revision)playerStatus.textContent=phaseText(data.playback_phase);
                return;
            }
            if(data?.program_revision && data.program_revision!==appliedProgramRevision)return;
            if (!data?.active) {
                experience.receive(data,false);
                if (companion) stopNative();
                playerStatus.textContent = phaseText(data?.playback_phase);
                return;
            }
            const actual=data.history_context?.program;
            if(actual && roomProgram && ['source','item','episode'].some(k=>actual[k]!==roomProgram.program[k])) {
                // Preserve local history for the actual episode, but never
                // publish its timing under the previous room episode.
                experience.receive(data,true);
                if(companion)stopNative();
                playerStatus.textContent='原站已切换集数，观看历史按当前集保存；请用软件「选集」让朋友同步换集。';
                return;
            }
            if (nativeSession !== data.session) startNative(data.session);
            if (!companion?.connected) {
                playerStatus.textContent = data.error || (!data.ready?phaseText('awaiting_frame'):'播放器已打开，正在连接房间同步…');
                return;
            }
            if (Date.now() - lastProbe > 10000) {
                lastProbe = Date.now();
                companion.emit('sync_ping', { room, client_time: Date.now() });
                companion.emit('request_room_state', { room });
            }
            sync.receive(data, data.events || []);
            experience.receive(data,sync.initialized && !sync.awaitingCommand);
            const mode=data.playback_phase==='web'?'网页播放':data.playback_phase==='inline'?'房间播放':data.playback_phase==='builtin'?'内置播放':'播放';
            playerStatus.textContent = data.error || (!data.ready ? phaseText('awaiting_frame')
                : !sync.initialized ? '正在获取房间进度…' : mode+' · 同步已连接');
            if (sync.roomDuration > 0 && data.duration > 0 && Math.abs(sync.roomDuration - data.duration) > 10) {
                playerStatus.textContent = '影片时长不同，请确认双方打开同一集、同一版本';
            }
        },
        suspend() {
            experience.save?.();
            window.TogetherWatchAccount?.flush({keepalive:true});
            stopNative();
            document.getElementById('leaveCallBtn').click();
            playerStatus.textContent = '已暂停，返回 APP 后重新同步';
        },
        drain() { const result = { version: 1, commands, overlay:experience.overlay(nativeSession) }; commands = []; return result; },
    };
    const watchdog = setInterval(() => {
        if (companion && Date.now() - receivedAt > 12000) {
            stopNative();
            playerStatus.textContent = '播放器连接已暂停，返回 APP 后恢复';
        }
    }, 3000);
    window.addEventListener('beforeunload', () => {
        experience.destroy();
        window.TogetherWatchAccount?.flush({keepalive:true});
        clearInterval(watchdog); stopNative(); call.destroy(); socket.disconnect();
    });
});
