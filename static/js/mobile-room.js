document.addEventListener('DOMContentLoaded', () => {
    if (window.TW_LEGAL_GATE_BLOCKED) return;
    const room = document.getElementById('roomData').value;
    const qualityApi=window.TogetherWatchSourceQuality, quality=qualityApi?.local();
    let guest=false;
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
    const peers = new Map(), peerBox = document.getElementById('peerPlayers');
    let lastReport = 0, lastPhase = '', localReport = null, offline = [];
    const positionAt = (p, now) => p.time + (p.playing ? (now - p.at) * p.speed / 1000 : 0);
    function renderPeers(now) {
        if (!peerBox) return;
        const rows = [];
        for (const [id, peer] of peers) {
            if (now - peer.at > 10000) { peers.delete(id); continue; }
            let note = {loading:'正在加载',buffering:'缓冲中',ready:'已就绪',failed:'加载失败',
                away:'已离开播放页',mismatch:'片长不一致'}[peer.phase];
            if (peer.phase === 'ready' && localReport?.phase === 'ready' && now-localReport.at < 5000) {
                const diff = positionAt(peer, now) - positionAt(localReport, now);
                if (Math.abs(diff) >= .8) note += ' · 比你' + (diff > 0 ? '快' : '慢') + '约 ' + Math.abs(diff).toFixed(1) + ' 秒';
                else if (peer.playing === localReport.playing) note += peer.playing ? ' · 已同步' : ' · 已暂停';
                if (peer.playing !== localReport.playing) note += peer.playing ? ' · 播放中' : ' · 已暂停';
            }
            rows.push(peer.username + '  ·  ' + note);
        }
        const text = rows.join('\n');
        if (peerBox.textContent !== text) peerBox.textContent = text;
        peerBox.hidden = !rows.length;
    }
    function report(data, phase) {
        const now = Date.now();
        // Compare against the latest local frame, not the last report we sent.
        localReport = {phase, at:now, time:data?.time, speed:data?.speed, playing:data?.playing};
        // Suspend may be the last callback the OS lets us run.
        const leaving=phase==='away' && lastPhase!=='away';
        if (socket.connected && (leaving || now-lastReport >= (phase === lastPhase ? 2500 : 1000))) {
            const payload = {room, phase, program_revision: roomProgram?.revision || appliedProgramRevision};
            if (phase === 'ready') Object.assign(payload, {time:data.time, speed:data.speed, playing:data.playing});
            socket.emit('player_report',payload);
            lastPhase = phase; lastReport = now;
        }
        renderPeers(now);
    }
    function acceptProgram(value) {
        if (!value || !Number.isSafeInteger(value.revision) || value.revision < 1 || !value.program) return;
        if (roomProgram && value.revision <= roomProgram.revision) return;
        roomProgram = value;
        peers.clear(); localReport = null; lastReport = 0; renderPeers(Date.now());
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
    const share=document.getElementById('shareSourceQuality');
    const contributor=qualityApi?.reporter(data=>{
        if(socket.connected && share?.checked && qualityApi.sharing(localStorage))socket.emit('source_quality',data);
    });
    if(share && qualityApi){
        share.checked=qualityApi.sharing(localStorage);
        share.addEventListener('change',()=>{
            contributor.reset();
            share.checked=qualityApi.sharing(localStorage,share.checked);
        });
        window.addEventListener('storage',()=>{
            const enabled=qualityApi.sharing(localStorage);
            if(share.checked!==enabled){share.checked=enabled;contributor.reset();}
        });
    }
    function measure(program,data){
        if(!share?.checked || !socket.connected || !roomProgram || data.program_revision!==roomProgram.revision)return;
        contributor?.receive(program,data,roomProgram.revision);
    }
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
        contributor?.reset();
        peers.clear(); localReport = null; lastReport = 0; renderPeers(Date.now());
        status.textContent = '房间正在重连…';
        delete status.dataset.connected;
        clearMembers();
        send.disabled = true;
        call.handleSocketDisconnect();
    });
    socket.on('connect_error', () => { status.textContent = '连接失败，正在重试…'; delete status.dataset.connected; clearMembers(); });
    socket.on('presence', data => {
        clearMembers();
        const ids = new Set((Array.isArray(data?.members) ? data.members : []).map(m => m.id));
        for (const id of peers.keys()) if (!ids.has(id)) peers.delete(id);
        renderPeers(Date.now());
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
    socket.on('peer_player', data => {
        if (!data || data.id === socket.id || data.program_revision !== (roomProgram?.revision || appliedProgramRevision)) return;
        peers.set(data.id, {...data, at:Date.now()});
        renderPeers(Date.now());
    });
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
        if (!sync.sample || !companion?.connected || sync.durationMismatch) return false;
        sync.receive(sync.sample,[{type:'seek',time,speed:sync.sample.speed}]);
        const id=++sync.commandId;sync.awaitingCommand=id;
        queueCommand({type:'state',session:nativeSession,id,time,speed:sync.sample.speed,
            playing:sync.sample.playing,seek:true,issuedAt:Date.now()});
        return true;
    }});
    function stopNative() {
        offline = [];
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
        context(data) {
            if(typeof data?.owner==='boolean')guest=!data.owner;
            experience.context(data);
        },
        program() { return roomProgram; },
        applyProgram(revision) {
            if (!Number.isSafeInteger(revision) || revision < 1) return false;
            stopNative();
            appliedProgramRevision = revision;
            return true;
        },
        receive(data) {
            receivedAt = Date.now();
            if(!data?.active && data?.program_revision===roomProgram?.revision && roomProgram){
                measure((guest && data.local_program)||roomProgram.program,data);
            }
            if(!data?.active && data?.playback_phase==='source_failed' && roomProgram &&
                data.program_revision===roomProgram.revision){
                quality?.observe((guest && data.local_program)||roomProgram.program,data);
            }
            if (roomProgram && roomProgram.revision !== appliedProgramRevision) {
                report(data, data?.playback_phase === 'source_failed' ? 'failed' : 'loading');
                if(!data?.active && data?.program_revision===roomProgram.revision)playerStatus.textContent=phaseText(data.playback_phase);
                return;
            }
            if(data?.program_revision && data.program_revision!==appliedProgramRevision)return;
            if (!data?.active) {
                report(data, data?.playback_phase === 'source_failed' ? 'failed' : 'loading');
                experience.receive(data,false);
                if (companion) stopNative();
                playerStatus.textContent = phaseText(data?.playback_phase);
                return;
            }
            const actual=data.history_context?.program;
            // The native picker authorizes one local equivalent, scoped to
            // this revision. A website changing episode on its own still fails.
            const override=guest && roomProgram && data.program_revision===roomProgram.revision && data.local_program;
            const expected=override || roomProgram?.program;
            if(actual && expected && ['source','item','episode'].some(k=>actual[k]!==expected[k])) {
                report(data, 'mismatch');
                // Preserve local history for the actual episode, but never
                // publish its timing under the previous room episode.
                experience.receive(data,true);
                if(companion)stopNative();
                playerStatus.textContent='原站已切换集数，观看历史按当前集保存；请用软件「选集」让朋友同步换集。';
                return;
            }
            quality?.observe(actual||expected,data);
            measure(actual||expected,data);
            if (nativeSession !== data.session) startNative(data.session);
            const events = Array.isArray(data.events) ? data.events : [];
            if (!companion?.connected) {
                // Polling drains native actions. Keep only the latest intent of
                // each kind, scoped to this session, never a stale snapshot.
                for (const e of events.slice(-16)) {
                    if (!['play','pause','seek','speed'].includes(e?.type)) continue;
                    const kind = ['play','pause'].includes(e.type) ? 'transport' : e.type;
                    offline = offline.filter(item => item.kind !== kind);
                    offline.push({kind, event:e, at:receivedAt});
                }
                report(data, data.error ? 'failed' : 'loading');
                offline = offline.filter(item => receivedAt-item.at < 30000);
                playerStatus.textContent = data.error || (offline.length ? '正在重连，操作待同步…' : !data.ready?phaseText('awaiting_frame'):'播放器已打开，正在连接房间同步…');
                return;
            }
            if (Date.now() - lastProbe > 10000) {
                lastProbe = Date.now();
                companion.emit('sync_ping', { room, client_time: Date.now() });
                companion.emit('request_room_state', { room });
            }
            const pending = offline.filter(item => receivedAt-item.at < 30000)
                .map(({event}) => ({...event,time:data.time,speed:data.speed}));
            offline = [];
            sync.receive(data, pending.concat(events));
            report(data, sync.durationMismatch ? 'mismatch' : data.playback_phase === 'source_failed' ? 'failed'
                : !data.ready || data.seeking ? 'buffering' : !sync.initialized ? 'loading' : 'ready');
            experience.receive(data,sync.initialized && !sync.awaitingCommand,!!override && !!actual && !sync.durationMismatch);
            const mode=data.playback_phase==='web'?'网页播放':data.playback_phase==='inline'?'房间播放':data.playback_phase==='builtin'?'内置播放':'播放';
            playerStatus.textContent = data.error || (!data.ready ? phaseText('awaiting_frame')
                : !sync.initialized ? '正在获取房间进度…' : mode+' · 同步已连接');
            if (sync.durationMismatch && !data.error) {
                playerStatus.textContent = '片长相差超过 10 秒，已暂停进度同步。请核对集数和线路，匹配后会自动恢复。';
            }
        },
        suspend() {
            contributor?.reset();
            report(null, 'away');
            experience.save?.();
            window.TogetherWatchAccount?.flush({keepalive:true});
            stopNative();
            document.getElementById('leaveCallBtn').click();
            playerStatus.textContent = '已暂停，返回 APP 后重新同步';
        },
        drain() { const result = { version: 1, commands, overlay:experience.overlay(nativeSession) }; commands = []; return result; },
    };
    const watchdog = setInterval(() => {
        renderPeers(Date.now());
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
