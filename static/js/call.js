/**
 * WebRTC Call Manager для мессенджера
 * Сигналинг через Socket.IO (сервер просто relay)
 */

const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
];

class CallManager {
    constructor(socket) {
        this.socket = socket;
        this.peer = null;   // имя пользователя собеседника
        this.callType = 'audio';
        this.state = 'idle'; // idle | calling | ringing | active
        this.pc = null;   // RTCPeerConnection
        this.localStream = null;
        this.screenStream = null;
        this.callStartTs = null;
        this._timerInt = null;
        this._ringInt = null;
        this._ringCtx = null;
        this.isMuted = false;
        this.isCamOff = false;
        this.callId = null;   // DB call_id

        this._bindSocketEvents();
        this._buildUI();
    }

    // ─── Socket events ────────────────────────────────────────────────────────
    _bindSocketEvents() {
        this.socket.on('call_offer', data => this._onOffer(data));
        this.socket.on('call_answer', data => this._onAnswer(data));
        this.socket.on('call_ice', data => this._onIce(data));
        this.socket.on('call_reject', data => this._onReject(data));
        this.socket.on('call_end', data => this._onEnd(data));
        this.socket.on('call_busy', data => this._onBusy(data));
        this.socket.on('call_started', data => { this.callId = data.call_id; });
    }

    // ─── Public API ───────────────────────────────────────────────────────────
    async startCall(peer, type = 'audio') {
        if (this.state !== 'idle') return;

        if (!navigator.mediaDevices?.getUserMedia) {
            alert(
                'Браузер заблокировал доступ к камере/микрофону.\n\n' +
                'Причина: страница открыта по HTTP, а не HTTPS.\n\n' +
                'Откройте приложение через https:// (адрес тот же, только замените http на https). ' +
                'При первом открытии браузер предупредит о самоподписанном сертификате — ' +
                'нажмите «Дополнительно» → «Перейти на сайт».'
            );
            return;
        }

        this.peer = peer;
        this.callType = type;
        this._setState('calling');

        try {
            this.localStream = await navigator.mediaDevices.getUserMedia({
                audio: true,
                video: type === 'video',
            });
            this._setLocalVideo(this.localStream);
            this._createPC();
            this.localStream.getTracks().forEach(t => this.pc.addTrack(t, this.localStream));

            const offer = await this.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: type === 'video' });
            await this.pc.setLocalDescription(offer);

            this.socket.emit('call_offer', { to: peer, call_type: type, sdp: offer.sdp });
        } catch (err) {
            console.error('startCall error:', err);
            this._cleanup(false);
            if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                alert('Доступ к камере/микрофону отклонён. Разрешите доступ в настройках браузера.');
            } else if (err.name === 'NotFoundError') {
                alert('Камера или микрофон не найдены.');
            } else {
                alert('Ошибка звонка: ' + err.message);
            }
        }
    }

    async acceptCall() {
        if (this.state !== 'ringing') return;
        this._stopRingtone();

        if (!navigator.mediaDevices?.getUserMedia) {
            this._cleanup(true);
            alert('Невозможно принять звонок: откройте страницу через https://');
            return;
        }

        try {
            this.localStream = await navigator.mediaDevices.getUserMedia({
                audio: true,
                video: this.callType === 'video',
            });
            this._setLocalVideo(this.localStream);
            this.localStream.getTracks().forEach(t => this.pc.addTrack(t, this.localStream));

            const answer = await this.pc.createAnswer();
            await this.pc.setLocalDescription(answer);

            this.socket.emit('call_answer', { to: this.peer, sdp: answer.sdp, call_id: this.callId });
            this._setState('active');
            this._startTimer();
        } catch (err) {
            console.error('acceptCall error:', err);
            this._cleanup(true);
            if (err.name === 'NotAllowedError') {
                alert('Доступ к камере/микрофону отклонён.');
            } else {
                alert('Ошибка при принятии звонка: ' + err.message);
            }
        }
    }

    rejectCall() {
        this._stopRingtone();
        if (this.peer) this.socket.emit('call_reject', { to: this.peer, call_id: this.callId });
        this._sendCallMessage('rejected');
        this._cleanup(false);
    }

    endCall() {
        if (this.peer) this.socket.emit('call_end', { to: this.peer, call_id: this.callId });
        this._sendCallMessage('completed');
        this._cleanup(false);
    }

    toggleMute() {
        const track = this.localStream?.getAudioTracks()[0];
        if (track) { track.enabled = !track.enabled; this.isMuted = !track.enabled; }
        const btn = document.getElementById('callBtnMic');
        if (btn) {
            btn.classList.toggle('active', !this.isMuted);
            btn.innerHTML = this.isMuted
                ? '<i class="fas fa-microphone-slash"></i>'
                : '<i class="fas fa-microphone"></i>';
        }
        return this.isMuted;
    }

    toggleCamera() {
        const track = this.localStream?.getVideoTracks()[0];
        if (track) { track.enabled = !track.enabled; this.isCamOff = !track.enabled; }
        const btn = document.getElementById('callBtnCam');
        if (btn) {
            btn.classList.toggle('active', !this.isCamOff);
            btn.innerHTML = this.isCamOff
                ? '<i class="fas fa-video-slash"></i>'
                : '<i class="fas fa-video"></i>';
        }
        return this.isCamOff;
    }

    async toggleScreen() {
        if (!this.pc) return false;

        if (this.screenStream) {
            // Выключаем — возвращаем камеру
            const camTrack = this.localStream?.getVideoTracks()[0];
            if (camTrack) this._replaceVideoSender(camTrack);
            this.screenStream.getTracks().forEach(t => t.stop());
            this.screenStream = null;
            const btn = document.getElementById('callBtnScreen');
            if (btn) btn.classList.remove('active');
            return false;
        }

        try {
            this.screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
            const screenTrack = this.screenStream.getVideoTracks()[0];
            this._replaceVideoSender(screenTrack);
            screenTrack.onended = () => {
                const camTrack = this.localStream?.getVideoTracks()[0];
                if (camTrack) this._replaceVideoSender(camTrack);
                this.screenStream = null;
                const btn = document.getElementById('callBtnScreen');
                if (btn) btn.classList.remove('active');
            };
            const btn = document.getElementById('callBtnScreen');
            if (btn) btn.classList.add('active');
            return true;
        } catch (err) {
            console.warn('Screen share error:', err);
            return false;
        }
    }

    // ─── Socket event handlers ────────────────────────────────────────────────
    _onOffer(data) {
        if (this.state !== 'idle') {
            // Already in a call — send busy
            this.socket.emit('call_busy', { to: data.from, call_id: data.call_id });
            return;
        }
        this.peer = data.from;
        this.callType = data.call_type || 'audio';
        this.callId = data.call_id || null;
        this._createPC();
        this.pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: data.sdp }));
        this._setState('ringing');
        this._playRingtone();
    }

    _onAnswer(data) {
        if (!this.pc) return;
        if (data.call_id) this.callId = data.call_id;
        this.pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: data.sdp }));
        this._setState('active');
        this._startTimer();
    }

    _onIce(data) {
        if (this.pc && data.candidate) {
            this.pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => { });
        }
    }

    _onReject(data) {
        this._showToast('Звонок отклонён');
        if (data && data.call_id) this.callId = data.call_id;
        this._cleanup(false);
    }

    _onEnd(data) {
        this._showToast('Звонок завершён');
        if (data && data.call_id) this.callId = data.call_id;
        this._cleanup(false);
    }

    _onBusy(data) {
        this._showToast('Абонент занят');
        if (data && data.call_id) this.callId = data.call_id;
        this._cleanup(false);
    }

    // ─── RTCPeerConnection ────────────────────────────────────────────────────
    _createPC() {
        this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

        this.pc.onicecandidate = ev => {
            if (ev.candidate && this.peer) {
                this.socket.emit('call_ice', { to: this.peer, candidate: ev.candidate.toJSON() });
            }
        };

        this.pc.ontrack = ev => {
            const remoteVideo = document.getElementById('callRemoteVideo');
            if (remoteVideo && ev.streams[0]) remoteVideo.srcObject = ev.streams[0];
        };

        this.pc.oniceconnectionstatechange = () => {
            const s = this.pc?.iceConnectionState;
            if (s === 'failed' || s === 'disconnected' || s === 'closed') {
                if (this.state === 'active') { this._showToast('Соединение потеряно'); this.endCall(); }
            }
        };
    }

    _replaceVideoSender(newTrack) {
        if (!this.pc || !newTrack) return;
        const sender = this.pc.getSenders().find(s => s.track?.kind === 'video');
        if (sender) sender.replaceTrack(newTrack);
    }

    // ─── State ────────────────────────────────────────────────────────────────
    _setState(state) {
        this.state = state;
        this._updateUI();
    }

    _cleanup(sendEnd) {
        if (sendEnd && this.peer) this.socket.emit('call_end', { to: this.peer, call_id: this.callId });
        this._stopRingtone();
        this._stopTimer();
        if (this.pc) { this.pc.close(); this.pc = null; }
        this.localStream?.getTracks().forEach(t => t.stop()); this.localStream = null;
        this.screenStream?.getTracks().forEach(t => t.stop()); this.screenStream = null;
        this.peer = null;
        this.callId = null;
        this.isMuted = false;
        this.isCamOff = false;

        // Clear video elements
        const rv = document.getElementById('callRemoteVideo');
        const lv = document.getElementById('callLocalVideo');
        if (rv) rv.srcObject = null;
        if (lv) lv.srcObject = null;

        this._setState('idle');
    }

    _setLocalVideo(stream) {
        const lv = document.getElementById('callLocalVideo');
        if (lv) { lv.srcObject = stream; lv.muted = true; }
    }

    // ─── Timer ────────────────────────────────────────────────────────────────
    _startTimer() {
        this.callStartTs = Date.now();
        this._timerInt = setInterval(() => {
            const elapsed = Math.floor((Date.now() - this.callStartTs) / 1000);
            const el = document.getElementById('callTimer');
            if (el) {
                const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
                const s = String(elapsed % 60).padStart(2, '0');
                el.textContent = `${m}:${s}`;
                el.style.display = '';
            }
        }, 1000);
    }

    _stopTimer() {
        if (this._timerInt) { clearInterval(this._timerInt); this._timerInt = null; }
        const el = document.getElementById('callTimer');
        if (el) { el.textContent = '00:00'; el.style.display = 'none'; }
        this.callStartTs = null;
    }

    // ─── Ringtone ─────────────────────────────────────────────────────────────
    _playRingtone() {
        this._stopRingtone();
        try {
            this._ringCtx = new (window.AudioContext || window.webkitAudioContext)();
            const beep = () => {
                if (!this._ringCtx) return;
                const o = this._ringCtx.createOscillator();
                const g = this._ringCtx.createGain();
                o.connect(g); g.connect(this._ringCtx.destination);
                o.frequency.value = 440; g.gain.value = 0.3;
                o.start();
                setTimeout(() => { try { o.stop(); } catch { } }, 400);
            };
            beep();
            this._ringInt = setInterval(beep, 2000);
        } catch { }
    }

    _stopRingtone() {
        if (this._ringInt) { clearInterval(this._ringInt); this._ringInt = null; }
        if (this._ringCtx) { this._ringCtx.close().catch(() => { }); this._ringCtx = null; }
    }

    // ─── UI ───────────────────────────────────────────────────────────────────
    _buildUI() {
        // Inject CSS
        const style = document.createElement('style');
        style.textContent = `
/* ═══ CALL OVERLAY ═══ */
#callOverlay {
    display: none;
    position: fixed; inset: 0; z-index: 9000;
    background: rgba(10, 10, 20, .97);
    flex-direction: column;
    align-items: center; justify-content: center;
    font-family: inherit;
    color: #fff;
}
#callOverlay.show { display: flex; }
#callOverlay.has-video { background: #000; }

.call-ov-inner {
    display: flex; flex-direction: column;
    align-items: center; width: 100%; height: 100%;
    position: relative;
}

/* Avatar area (audio call) */
.call-ov-info {
    display: flex; flex-direction: column; align-items: center;
    padding-top: 72px; z-index: 2; flex-shrink: 0;
}
#callOverlay.has-video .call-ov-info { display: none; }
.call-ov-avatar {
    width: 96px; height: 96px; border-radius: 50%;
    background: #2d3748; display: flex; align-items: center; justify-content: center;
    font-size: 40px; margin-bottom: 16px;
    box-shadow: 0 0 0 6px rgba(255,255,255,.08);
}
.call-ov-name { font-size: 24px; font-weight: 700; margin-bottom: 6px; }
.call-ov-status { font-size: 14px; color: rgba(255,255,255,.55); }
#callTimer { font-size: 16px; color: rgba(255,255,255,.7); margin-top: 8px; display: none; font-variant-numeric: tabular-nums; }

/* Video area */
.call-ov-videos {
    flex: 1; width: 100%; position: relative;
    display: flex; align-items: center; justify-content: center;
}
#callOverlay:not(.has-video) .call-ov-videos { display: none; }
#callRemoteVideo {
    position: absolute; inset: 0;
    width: 100%; height: 100%; object-fit: contain; background: #000;
}
#callLocalVideo {
    position: absolute; bottom: 16px; right: 16px;
    width: 160px; height: 120px; object-fit: cover;
    border-radius: 10px; border: 2px solid rgba(255,255,255,.2);
    background: #111; z-index: 3;
}

/* Controls */
.call-ov-controls {
    display: flex; gap: 20px; padding: 28px; z-index: 5; flex-shrink: 0;
}
.call-ctrl-btn {
    width: 58px; height: 58px; border-radius: 50%; border: none;
    background: rgba(255,255,255,.12); color: #fff;
    font-size: 22px; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: background .2s, transform .15s;
}
.call-ctrl-btn:hover { transform: scale(1.1); }
.call-ctrl-btn.active { background: rgba(255,255,255,.25); }
.call-ctrl-btn.danger { background: #e53935; }
.call-ctrl-btn.danger:hover { background: #ef5350; }
.call-ctrl-btn.accept { background: #43a047; }
.call-ctrl-btn.accept:hover { background: #66bb6a; }

/* ═══ INCOMING CALL ═══ */
#incomingCallPanel {
    display: none;
    position: fixed; bottom: 24px; right: 24px; z-index: 9001;
    background: #1e293b; border-radius: 16px;
    padding: 18px 20px; min-width: 280px;
    box-shadow: 0 8px 40px rgba(0,0,0,.6);
    border: 1px solid rgba(255,255,255,.08);
    animation: slideInCall .3s ease;
}
#incomingCallPanel.show { display: block; }
@keyframes slideInCall {
    from { transform: translateX(100%); opacity: 0; }
    to   { transform: translateX(0);   opacity: 1; }
}
.icall-header { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
.icall-avatar { width: 48px; height: 48px; border-radius: 50%; background: #334155; display: flex; align-items: center; justify-content: center; font-size: 20px; flex-shrink: 0; }
.icall-name { font-size: 15px; font-weight: 600; color: #fff; }
.icall-type { font-size: 12px; color: rgba(255,255,255,.5); margin-top: 2px; }
.icall-actions { display: flex; gap: 12px; justify-content: flex-end; }
.icall-actions .call-ctrl-btn { width: 48px; height: 48px; font-size: 18px; }

/* ─── Chat header call buttons ─── */
.ch-header .actions .call-hdr-btn,
.call-hdr-btn {
    width: 34px; height: 34px; border-radius: 50%;
    border: none !important;
    background: rgba(100, 116, 239, .12) !important;
    color: var(--accent, #6366f1) !important;
    font-size: 15px !important; cursor: pointer;
    display: inline-flex !important;
    align-items: center; justify-content: center;
    transition: background .15s;
    flex-shrink: 0; padding: 0 !important;
}
.ch-header .actions .call-hdr-btn:hover,
.call-hdr-btn:hover { background: rgba(100, 116, 239, .25) !important; }
`;
        document.head.appendChild(style);

        // Incoming call panel (bottom-right notification)
        const incoming = document.createElement('div');
        incoming.id = 'incomingCallPanel';
        incoming.innerHTML = `
            <div class="icall-header">
                <div class="icall-avatar" id="icallAvatar"><i class="fas fa-user"></i></div>
                <div>
                    <div class="icall-name" id="icallName">Входящий звонок</div>
                    <div class="icall-type" id="icallType">Аудиозвонок</div>
                </div>
            </div>
            <div class="icall-actions">
                <button class="call-ctrl-btn danger" onclick="callMgr.rejectCall()" title="Отклонить"><i class="fas fa-phone-slash"></i></button>
                <button class="call-ctrl-btn accept" onclick="callMgr.acceptCall()" title="Принять"><i class="fas fa-phone"></i></button>
            </div>`;
        document.body.appendChild(incoming);

        // Call overlay (full screen during active call)
        const overlay = document.createElement('div');
        overlay.id = 'callOverlay';
        overlay.innerHTML = `
            <div class="call-ov-inner">
                <div class="call-ov-info">
                    <div class="call-ov-avatar" id="callOvAvatar"><i class="fas fa-user"></i></div>
                    <div class="call-ov-name" id="callOvName"></div>
                    <div class="call-ov-status" id="callOvStatus">Вызов...</div>
                    <div id="callTimer">00:00</div>
                </div>
                <div class="call-ov-videos">
                    <video id="callRemoteVideo" autoplay playsinline></video>
                    <video id="callLocalVideo" autoplay playsinline muted></video>
                </div>
                <div class="call-ov-controls">
                    <button id="callBtnMic" class="call-ctrl-btn active" onclick="callMgr.toggleMute()" title="Микрофон">
                        <i class="fas fa-microphone"></i>
                    </button>
                    <button id="callBtnCam" class="call-ctrl-btn" onclick="callMgr.toggleCamera()" title="Камера" style="display:none">
                        <i class="fas fa-video"></i>
                    </button>
                    <button id="callBtnScreen" class="call-ctrl-btn" onclick="callMgr.toggleScreen()" title="Демонстрация экрана">
                        <i class="fas fa-desktop"></i>
                    </button>
                    <button class="call-ctrl-btn danger" onclick="callMgr.endCall()" title="Завершить">
                        <i class="fas fa-phone-slash"></i>
                    </button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
    }

    _updateUI() {
        const overlay = document.getElementById('callOverlay');
        const incoming = document.getElementById('incomingCallPanel');
        const camBtn = document.getElementById('callBtnCam');

        switch (this.state) {
            case 'idle':
                overlay?.classList.remove('show', 'has-video');
                incoming?.classList.remove('show');
                break;

            case 'calling':
                incoming?.classList.remove('show');
                this._setOvInfo(this.peer, 'Вызов...');
                overlay?.classList.add('show');
                overlay?.classList.toggle('has-video', this.callType === 'video');
                if (camBtn) camBtn.style.display = this.callType === 'video' ? '' : 'none';
                break;

            case 'ringing':
                overlay?.classList.remove('show');
                document.getElementById('icallName').textContent = this.peer || 'Входящий звонок';
                document.getElementById('icallType').textContent = this.callType === 'video' ? 'Видеозвонок' : 'Аудиозвонок';
                incoming?.classList.add('show');
                break;

            case 'active':
                incoming?.classList.remove('show');
                this._setOvInfo(this.peer, 'Соединено');
                overlay?.classList.add('show');
                overlay?.classList.toggle('has-video', this.callType === 'video');
                if (camBtn) camBtn.style.display = this.callType === 'video' ? '' : 'none';
                break;
        }
    }

    _setOvInfo(name, status) {
        const n = document.getElementById('callOvName');
        const s = document.getElementById('callOvStatus');
        if (n) n.textContent = name || '';
        if (s) s.textContent = status || '';
    }

    // ─── Send call event as chat message ──────────────────────────────────────
    _sendCallMessage(status) {
        if (!this.peer) return;
        const icon = this.callType === 'video' ? '📹' : '📞';
        let text = '';
        const dur = this.callStartTs ? Math.floor((Date.now() - this.callStartTs) / 1000) : 0;
        const durStr = dur > 0 ? ` (${Math.floor(dur / 60)}:${String(dur % 60).padStart(2, '0')})` : '';
        if (status === 'completed') text = `${icon} Звонок завершён${durStr}`;
        else if (status === 'rejected') text = `${icon} Звонок отклонён`;
        else if (status === 'missed') text = `${icon} Пропущенный звонок`;
        else return;
        this.socket.emit('send_message', {
            recipient: this.peer,
            group_id: null,
            message: text,
            sticker: false
        });
    }

    _showToast(msg) {
        if (typeof toast === 'function') toast(msg);
    }
}

// Глобальный синглтон — инициализируется после загрузки страницы
let callMgr = null;

function initCallManager(socket) {
    callMgr = new CallManager(socket);
    window.callMgr = callMgr;
}

// Хелпер-функции для вызова из chat.js
function startAudioCall(peer) { callMgr?.startCall(peer, 'audio'); }
function startVideoCall(peer) { callMgr?.startCall(peer, 'video'); }
