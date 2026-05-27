/* Rove Мессенджер — chat.js */
const socket = io();
let curRecip = null, curGroup = null, loading = false, _stories = [];
let _contactsCache = null, _contactsCacheTime = 0;

const $ = id => document.getElementById(id);
function openM(id) { $(id).classList.add('show'); }
function closeM(id) { $(id).classList.remove('show'); }
function toast(msg) { const t = $('toast'); t.textContent = msg; t.style.display = 'block'; setTimeout(() => t.style.display = 'none', 3000); }
function av(path, sz = 42) {
    if (path) return `<img src="${path}" style="width:${sz}px;height:${sz}px;border-radius:50%;object-fit:cover">`;
    return `<div style="width:${sz}px;height:${sz}px;border-radius:50%;background:var(--bg3);display:flex;align-items:center;justify-content:center"><i class="fas fa-user" style="color:var(--text3);font-size:${Math.round(sz * .4)}px"></i></div>`;
}
function ts(t) { if (!t) return ''; return new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }
function debounce(fn, ms) { let t; return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); }; }
const refreshChats = debounce(() => socket.emit('get_chats'), 400);

// ─── Theme ───
function setTheme(dark) {
    document.body.classList.toggle('dark', dark);
    document.body.classList.toggle('light', !dark);
    localStorage.setItem('theme', dark ? 'dark' : 'light');
    const icon = $('themeBtn').querySelector('i');
    icon.className = dark ? 'fas fa-sun' : 'fas fa-moon';
}
(function () { setTheme(localStorage.getItem('theme') !== 'light'); })();
$('themeBtn').onclick = () => setTheme(!document.body.classList.contains('dark'));

// ─── Burger menu ───
$('burgerBtn').onclick = e => { e.stopPropagation(); $('burgerMenu').classList.toggle('show'); };
document.addEventListener('click', () => $('burgerMenu').classList.remove('show'));
document.querySelectorAll('.bm-item').forEach(el => {
    el.onclick = () => { $('burgerMenu').classList.remove('show'); handleMenu(el.dataset.m); };
});
document.querySelectorAll('.sb-btn[data-m]').forEach(el => {
    el.onclick = () => {
        document.querySelectorAll('.sb-btn').forEach(b => b.classList.remove('active'));
        el.classList.add('active');
        handleMenu(el.dataset.m);
    };
});

function handleMenu(m) {
    if (m === 'profile') loadMyProfile();
    else if (m === 'contacts') loadContacts();
    else if (m === 'newgroup' || m === 'newchannel') openM('moGroup');
    else if (m === 'theme') setTheme(!document.body.classList.contains('dark'));
    else if (m === 'logout') { fetch('/logout', { method: 'POST' }).then(() => location.href = '/'); }
    else if (m === 'settings') openSettings();
    else if (m === 'calls') loadCallHistory();
    else if (m === 'favorites') toast('Избранное скоро будет доступно');
    else if (m === 'chats') { refreshChats(); }
    else if (m === 'globalsearch') openGlobalSearch();
}

// ─── Settings ───
function openSettings() {
    ['settingsPrivacy', 'settingsChatSettings', 'settingsInterface', 'settingsBlocked'].forEach(id => $(id).style.display = 'none');
    $('settingsMenu').style.display = '';
    // Load saved values
    const priv = JSON.parse(localStorage.getItem('privacy') || '{}');
    if ($('privPhone')) $('privPhone').value = priv.phone || 'all';
    if ($('privLastSeen')) $('privLastSeen').value = priv.lastSeen || 'all';
    if ($('privPhoto')) $('privPhoto').value = priv.photo || 'all';
    if ($('privBirthday')) $('privBirthday').value = priv.birthday || 'all';
    const cs = JSON.parse(localStorage.getItem('chatSettings') || '{}');
    if ($('chatFontSize')) $('chatFontSize').value = cs.fontSize || '14';
    openM('moSettings');
}
function openSettingsTab(tab) {
    // Hide all tabs and menu
    ['settingsPrivacy', 'settingsChatSettings', 'settingsInterface', 'settingsBlocked'].forEach(id => $(id).style.display = 'none');
    $('settingsMenu').style.display = 'none';
    const tabId = 'settings' + tab.charAt(0).toUpperCase() + tab.slice(1);
    $(tabId).style.display = '';
    if (tab === 'blocked') loadBlockedUsers();
    if (tab === 'interface') loadInterfaceSettings();
}
function closeSettingsTab(tabId) {
    $(tabId).style.display = 'none';
    $('settingsMenu').style.display = '';
}
function savePrivacy() {
    localStorage.setItem('privacy', JSON.stringify({
        phone: $('privPhone').value, lastSeen: $('privLastSeen').value,
        photo: $('privPhoto').value, birthday: $('privBirthday').value
    }));
    toast('Настройки конфиденциальности сохранены');
}
function saveChatSettings() {
    const fontSize = $('chatFontSize').value;
    localStorage.setItem('chatSettings', JSON.stringify({ fontSize }));
    applyChatSettings();
    toast('Настройки чатов сохранены');
}
function applyChatSettings() {
    const cs = JSON.parse(localStorage.getItem('chatSettings') || '{}');
    document.documentElement.style.setProperty('--msg-font-size', (cs.fontSize || '14') + 'px');
}
applyChatSettings();

// ─── Interface settings ───
function loadInterfaceSettings() {
    const ui = JSON.parse(localStorage.getItem('uiSettings') || '{}');
    if ($('uiScale')) $('uiScale').value = ui.scale || '100';
    if ($('uiFontSize')) $('uiFontSize').value = ui.fontSize || '13';
    if ($('scaleValue')) $('scaleValue').textContent = (ui.scale || '100') + '%';
}
function saveInterfaceSettings() {
    const scale = $('uiScale').value;
    const fontSize = $('uiFontSize').value;
    localStorage.setItem('uiSettings', JSON.stringify({ scale, fontSize }));
    applyInterfaceSettings();
    toast('Настройки интерфейса применены');
}
function applyInterfaceSettings() {
    const ui = JSON.parse(localStorage.getItem('uiSettings') || '{}');
    const scale = parseInt(ui.scale || '100') / 100;
    const fontSize = ui.fontSize || '13';
    document.documentElement.style.setProperty('--ui-scale', scale);
    document.documentElement.style.setProperty('--ui-font-size', fontSize + 'px');
    document.querySelector('.app').style.transform = `scale(${scale})`;
    document.querySelector('.app').style.transformOrigin = 'top left';
    document.querySelector('.app').style.width = (100 / scale) + 'vw';
    document.querySelector('.app').style.height = (100 / scale) + 'vh';
    document.body.style.fontSize = fontSize + 'px';
}
applyInterfaceSettings();

// ─── Blocked users ───
async function loadBlockedUsers() {
    try {
        const blocked = await (await fetch('/blocked')).json();
        $('blockedList').innerHTML = blocked.length ? blocked.map(b => `
            <div class="ct-item">
                <div class="c-av">${av(b.avatar_path, 36)}</div>
                <div class="ct-info">
                    <div class="ct-name">${b.full_name || b.username}</div>
                    <div class="ct-sub">@${b.username}</div>
                </div>
                <button class="btn btn-p" style="padding:4px 12px;font-size:12px" onclick="unblockUser('${b.username}')">Разблокировать</button>
            </div>`).join('') : '<div style="color:var(--text3);font-size:13px;text-align:center;padding:24px">Нет заблокированных пользователей</div>';
    } catch (e) {
        $('blockedList').innerHTML = '<div style="color:var(--text3);font-size:13px;text-align:center;padding:24px">Ошибка загрузки</div>';
    }
}
async function blockUserFromProfile(username) {
    await fetch('/block', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username }) });
    toast('Пользователь заблокирован');
    closeM('moUser');
}
async function unblockUser(username) {
    await fetch('/unblock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username }) });
    toast('Пользователь разблокирован');
    loadBlockedUsers();
}

// ─── Mute toggle ───
function toggleMute(key) {
    const k = 'mute_' + key;
    if (localStorage.getItem(k)) {
        localStorage.removeItem(k);
        toast('Звук включён');
    } else {
        localStorage.setItem(k, '1');
        toast('Звук выключен');
    }
    const btn = $('muteToggleBtn');
    if (btn) {
        const muted = !!localStorage.getItem(k);
        btn.innerHTML = `<i class="fas ${muted ? 'fa-bell-slash' : 'fa-bell'}"></i>${muted ? 'Звук выкл' : 'Звук'}`;
    }
    refreshChats();
}

// ─── Search ───
$('searchInput').addEventListener('input', debounce(async function () {
    const q = this.value.trim();
    if (!q) { refreshChats(); return; }
    try {
        const users = await (await fetch(`/search?query=${encodeURIComponent(q)}`)).json();
        const cl = $('chatList'); cl.innerHTML = '';
        for (const u of users) {
            const p = await (await fetch(`/profile/${u}`)).json();
            const a = p.success ? p.profile.avatar_path : null;
            const n = p.success && p.profile.full_name ? p.profile.full_name : u;
            cl.innerHTML += `<div class="chat-item" onclick="selectChat('${u}')"><div class="c-av">${av(a)}</div><div class="c-info"><div class="top"><span class="name">${n}</span></div><div class="bottom"><span class="preview">@${u}</span></div></div></div>`;
        }
    } catch (e) { }
}, 300));

// ─── Stories ───
function getSeenStories() { try { return JSON.parse(localStorage.getItem('seenStories') || '{}'); } catch (e) { return {}; } }
function markStorySeen(storyId) {
    const seen = getSeenStories();
    seen[storyId] = true;
    localStorage.setItem('seenStories', JSON.stringify(seen));
}
function isUserStoriesSeen(user) {
    const seen = getSeenStories();
    return user.stories.every(s => seen[s.id]);
}

async function loadStories() {
    try {
        const data = await (await fetch('/stories')).json();
        _stories = data;
        const bar = $('storiesBar');
        bar.innerHTML = `<div class="story-item" onclick="openM('moStory')"><div class="story-ring add"><div class="inner"><i class="fas fa-plus"></i></div></div><span class="story-name">Добавить</span></div>`;
        data.forEach((u, i) => {
            const a = u.avatar_path ? `<img src="${u.avatar_path}">` : `<i class="fas fa-user"></i>`;
            const seen = isUserStoriesSeen(u);
            bar.innerHTML += `<div class="story-item" onclick="viewStory(${i})"><div class="story-ring ${seen ? 'seen' : ''}"><div class="inner">${a}</div></div><span class="story-name">${u.full_name || u.username}</span></div>`;
        });
    } catch (e) { }
}

let _si = 0, _ssi = 0, _st = null;
function viewStory(i) { _si = i; _ssi = 0; showStory(); $('storyViewer').classList.add('show'); }
function showStory() {
    if (!_stories[_si]) { $('storyViewer').classList.remove('show'); clearTimeout(_st); loadStories(); return; }
    const u = _stories[_si], s = u.stories[_ssi];
    if (!s) { _si++; _ssi = 0; showStory(); return; }
    // Mark as seen
    markStorySeen(s.id);
    $('svImg').src = s.image_path;
    $('svAv').innerHTML = u.avatar_path ? `<img src="${u.avatar_path}" style="width:36px;height:36px;border-radius:50%;object-fit:cover">` : '';
    $('svName').textContent = u.full_name || u.username;
    $('svTime').textContent = ts(s.created_at);
    $('svCaption').style.display = s.caption ? '' : 'none'; $('svCaption').textContent = s.caption || '';
    $('svProgress').innerHTML = u.stories.map((_, j) => `<div class="bar ${j < _ssi ? 'done' : ''}"><div class="fill"></div></div>`).join('');
    setTimeout(() => { const c = $('svProgress').children[_ssi]; if (c) c.querySelector('.fill').style.width = '100%'; }, 50);
    clearTimeout(_st); _st = setTimeout(() => { _ssi++; if (_ssi >= u.stories.length) { _si++; _ssi = 0; } showStory(); }, 5000);
    // Show delete button only for own stories
    const delBtn = $('svDelete');
    if (u.username === currentUser) {
        delBtn.style.display = '';
        delBtn.onclick = async () => {
            clearTimeout(_st);
            try {
                await fetch(`/stories/${s.id}/delete`, { method: 'POST' });
                toast('История удалена');
                // Remove from local data
                u.stories.splice(_ssi, 1);
                if (u.stories.length === 0) { _stories.splice(_si, 1); }
                if (_stories.length === 0) { $('storyViewer').classList.remove('show'); loadStories(); return; }
                if (_ssi >= (u.stories ? u.stories.length : 0)) { _si++; _ssi = 0; }
                showStory();
                loadStories();
            } catch (e) { toast('Ошибка удаления'); }
        };
    } else {
        delBtn.style.display = 'none';
    }
}
$('svClose').onclick = () => { $('storyViewer').classList.remove('show'); clearTimeout(_st); loadStories(); };
$('svNext').onclick = () => { clearTimeout(_st); _ssi++; if (_stories[_si] && _ssi >= _stories[_si].stories.length) { _si++; _ssi = 0; } showStory(); };
$('svPrev').onclick = () => { clearTimeout(_st); _ssi--; if (_ssi < 0) { _si--; _ssi = 0; } showStory(); };

// ─── Chat list ───
socket.on('connect', () => refreshChats());
socket.on('chats_loaded', async chats => {
    const cl = $('chatList'); cl.innerHTML = '';
    for (const c of chats) {
        let a = null, name = '';
        if (c.is_group) { name = c.group_name; a = c.avatar_path || null; }
        else { try { const p = await (await fetch(`/profile/${c.username}`)).json(); if (p.success) { a = p.profile.avatar_path; name = c.contact_name || p.profile.full_name || c.username; _mentionProfiles[c.username] = p.profile; } } catch (e) { name = c.contact_name || c.username; } }
        const active = (!c.is_group && c.username === curRecip) || (c.is_group && c.group_id === curGroup);
        const muted = localStorage.getItem('mute_' + (c.is_group ? 'g' + c.group_id : c.username));
        const lastTime = c.last_time ? ts(c.last_time) : '';
        let preview = '';
        // Check for draft
        const draftKey = c.is_group ? 'draft_g' + c.group_id : 'draft_' + c.username;
        const draft = localStorage.getItem(draftKey);
        if (draft) {
            preview = `<span style="color:#e53935;font-weight:600">Черновик:</span> ${draft.substring(0, 40).replace(/</g, '&lt;')}`;
        } else if (c.last_message) {
            const prefix = c.is_group && c.last_sender ? `${c.last_sender}: ` : (c.last_sender === currentUser ? 'Вы: ' : '');
            preview = prefix + c.last_message;
        }
        const avHtml = c.is_group
            ? (a ? `<img src="${a}" style="width:42px;height:42px;border-radius:50%;object-fit:cover">` : '<i class="fas fa-users" style="color:var(--accent);font-size:18px"></i>')
            : av(a);
        cl.innerHTML += `<div class="chat-item ${active ? 'active' : ''}" onclick="${c.is_group ? `selectChat(null,${c.group_id},'${(c.group_name || '').replace(/'/g, "\\'")}')` : `selectChat('${c.username}')`}">
            <div class="c-av">${avHtml}</div>
            <div class="c-info"><div class="top"><span class="name">${name}${muted ? ' <i class="fas fa-bell-slash" style="font-size:10px;color:var(--text3)"></i>' : ''}</span><span class="time">${lastTime}</span></div>
            <div class="bottom"><span class="preview">${preview}</span>${c.unread_count > 0 ? `<span class="badge ${muted ? 'muted' : 'unread'}">${c.unread_count}</span>` : ''}</div></div></div>`;
    }
});
socket.on('update_chats', () => refreshChats());
socket.on('group_created', d => { refreshChats(); selectChat(null, d.group_id, d.group_name); });

// ─── Select chat ───
async function selectChat(username, groupId, groupName) {
    if (loading) return;
    // Save draft for current chat
    saveDraft();
    if (_selectMode) exitSelectMode();
    curRecip = username || null; curGroup = groupId || null;
    $('emptyState').style.display = 'none'; $('chatHeader').style.display = ''; $('msgsArea').style.display = ''; $('chatInput').style.display = '';
    $('pollBtn').style.display = curGroup ? '' : 'none';
    let a = null, name = username || groupName, sub = '', groupAvatar = null;
    if (username) {
        try {
            // Cache contacts for 30s
            if (!_contactsCache || Date.now() - _contactsCacheTime > 30000) {
                _contactsCache = await (await fetch('/contacts')).json();
                _contactsCacheTime = Date.now();
            }
            const ct = _contactsCache.find(c => c.username === username);
            const [pr, sr] = await Promise.all([fetch(`/profile/${username}`), fetch(`/user_status?username=${username}`)]);
            const p = await pr.json(), s = await sr.json();
            if (p.success) { a = p.profile.avatar_path; name = (ct && ct.nickname) || p.profile.full_name || username; _mentionProfiles[username] = p.profile; }
            sub = s.online ? 'в сети' : 'нет в сети';
        } catch (e) { }
    } else if (groupId) {
        name = groupName; sub = 'группа';
        try { const gi = await (await fetch(`/group_info/${groupId}`)).json(); if (gi.avatar_path) groupAvatar = gi.avatar_path; if (gi.group_name) name = gi.group_name; sub = `${gi.member_count || ''} участн.`; } catch (e) { }
    }
    const callBtns = username
        ? `<button class="call-hdr-btn" onclick="startAudioCall('${username}')" title="Аудиозвонок"><i class="fas fa-phone"></i></button>
           <button class="call-hdr-btn" onclick="startVideoCall('${username}')" title="Видеозвонок"><i class="fas fa-video"></i></button>`
        : '';
    const headerAv = groupId
        ? (groupAvatar ? `<img src="${groupAvatar}" style="width:38px;height:38px;border-radius:50%;object-fit:cover">` : '<i class="fas fa-users" style="color:var(--accent);font-size:18px"></i>')
        : av(a, 38);
    $('chatHeader').innerHTML = `<div class="c-av" style="cursor:pointer" onclick="${username ? `showUserProfile('${username}')` : `showMembers(${groupId})`}">${headerAv}</div>
        <div class="info" onclick="${username ? `showUserProfile('${username}')` : `showMembers(${groupId})`}"><h3>${name}</h3><p>${sub}</p></div>
        <div class="actions">${callBtns}<button onclick="toggleChatSearch()"><i class="fas fa-search"></i></button></div>`;
    // Pinned bar placeholder
    $('pinnedBar').style.display = 'none';
    $('pinnedBar').innerHTML = '';
    $('msgsArea').innerHTML = ''; loading = true;
    socket.emit('load_messages', { recipient: username, group_id: groupId });
    socket.emit('mark_as_read', { recipient: username, group_id: groupId });
    socket.emit('get_pinned', { recipient: username, group_id: groupId });
    if (groupId) {
        socket.emit('get_group_members', { group_id: groupId });
    }
    refreshChats();
    // Restore draft
    restoreDraft();
}

// ─── Messages ───
socket.on('messages_loaded', msgs => {
    $('msgsArea').innerHTML = ''; msgs.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    msgs.forEach(m => renderMsg(m)); loading = false; $('msgsArea').scrollTop = $('msgsArea').scrollHeight;
});
socket.on('receive_message', m => {
    if ((m.recipient === curRecip && !m.group_id) || m.group_id === curGroup) { renderMsg(m); $('msgsArea').scrollTop = $('msgsArea').scrollHeight; socket.emit('mark_as_read', { recipient: m.sender, group_id: m.group_id }); }
    refreshChats();
});
socket.on('update_read_status', () => { document.querySelectorAll('.msg.own .read').forEach(el => el.innerHTML = '<i class="fas fa-check-double"></i>'); });
socket.on('message_deleted', d => { const el = document.querySelector(`[data-mid="${d.message_id}"]`); if (el) el.remove(); });
socket.on('message_edited', d => {
    const el = document.querySelector(`[data-mid="${d.message_id}"]`);
    if (!el) return;
    const bubble = el.querySelector('.bubble > div:not(.meta):not(.msg-reactions):not([style*="font-size:11px"])');
    if (bubble) bubble.innerHTML = formatMsgText(d.new_text);
    el.dataset.message = d.new_text;
    // Add/update edited label
    let edited = el.querySelector('.edited-label');
    if (!edited) {
        const meta = el.querySelector('.meta');
        if (meta) {
            edited = document.createElement('span');
            edited.className = 'edited-label';
            edited.textContent = 'ред.';
            meta.insertBefore(edited, meta.firstChild);
        }
    }
});

function renderMsg(m) {
    if (document.querySelector(`[data-mid="${m.id}"]`)) return;
    const own = m.sender === currentUser, div = document.createElement('div');
    div.className = `msg ${own ? 'own' : ''}${_selectMode ? ' selectable' : ''}`; div.dataset.mid = m.id;
    div.dataset.sender = m.sender;
    div.dataset.message = m.message || '';
    div.dataset.file = m.file || '';
    div.dataset.sticker = m.sticker ? '1' : '0';
    let content = '';
    if (m.poll) {
        content = renderPollHTML(m.poll);
    } else if (m.file && m.file.startsWith('poll:')) {
        // Poll reference without loaded data — show as text
        content = formatMsgText(m.message || '');
    } else if (m.sticker && m.file) {
        content = `<img src="${m.file}" style="width:120px;height:120px;object-fit:contain">`;
    } else if (m.file) {
        const ext = m.file.split('.').pop().toLowerCase();
        const isVoice = ext === 'webm' && (m.message || '').includes('🎤');
        if (isVoice) {
            const durMatch = (m.message || '').match(/\((\d+:\d+)\)/);
            const dur = durMatch ? durMatch[1] : '';
            content = `<div class="voice-msg"><button onclick="playVoice(this,'${m.file}')"><i class="fas fa-play"></i></button>
                <audio src="${m.file}" preload="none" style="display:none"></audio>
                <div class="voice-wave" id="vw${m.id}"></div>
                <span class="voice-dur">${dur}</span></div>`;
        } else if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) content = `<a href="${m.file}" target="_blank"><img src="${m.file}" style="max-width:240px;border-radius:8px"></a>`;
        else if (['mp4', 'mov'].includes(ext)) content = `<video src="${m.file}" controls style="max-width:280px;border-radius:8px"></video>`;
        else content = `<a href="${m.file}" target="_blank" style="color:var(--accent)"><i class="fas fa-file"></i> ${m.message || 'Файл'}</a>`;
    } else {
        content = formatMsgText(m.message || '');
    }
    const fwd = m.forwarded_from ? `<div style="font-size:11px;color:var(--accent);font-style:italic;margin-bottom:2px">↪ ${m.forwarded_from}</div>` : '';
    const sLabel = !own && m.group_id ? `<div style="font-size:11px;color:var(--accent);font-weight:600;margin-bottom:2px;cursor:pointer" onclick="showUserProfile('${m.sender}')">${m.sender}</div>` : '';
    // Reactions
    const editedLabel = m.edited_at ? '<span class="edited-label">ред.</span>' : '';
    const reactionsHtml = renderReactionsHTML(m.id, m.reactions || []);
    const senderProfile = _mentionProfiles[m.sender];
    const senderAv = senderProfile && senderProfile.avatar_path ? av(senderProfile.avatar_path, 28) : av(null, 28);
    div.innerHTML = `${!own ? `<div class="av-sm" onclick="showUserProfile('${m.sender}')">${senderAv}</div>` : ''}
        <div class="bubble">${sLabel}${fwd}<div>${content}</div><div class="meta">${editedLabel}<span class="time">${ts(m.timestamp)}</span>${own ? `<span class="read">${m.is_read ? '<i class="fas fa-check-double"></i>' : '<i class="fas fa-check"></i>'}</span>` : ''}</div>${reactionsHtml}</div>`;
    const bubble = div.querySelector('.bubble');
    bubble.addEventListener('contextmenu', e => { if (_selectMode) return; e.preventDefault(); e.stopPropagation(); showMsgCtx(m, own, e); });
    if (_selectMode) div.addEventListener('click', _onSelectClick);
    $('msgsArea').appendChild(div);
}

function formatMsgText(text) {
    let escaped = text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // @mentions — highlight @username and @all
    escaped = escaped.replace(/@(all|everyone)/gi, '<span class="mention mention-all">@$1</span>');
    escaped = escaped.replace(/@(\w+)/g, '<span class="mention" onclick="showUserProfile(\'$1\')">@$1</span>');
    return escaped;
}

function renderReactionsHTML(msgId, reactions) {
    if (!reactions || !reactions.length) return '';
    return `<div class="msg-reactions">${reactions.map(r =>
        `<span class="reaction-badge ${r.users.includes(currentUser) ? 'own' : ''}" onclick="toggleReaction(${msgId},'${r.emoji}')" title="${r.users.join(', ')}">${r.emoji} ${r.count}</span>`
    ).join('')}</div>`;
}

function toggleReaction(msgId, emoji) {
    socket.emit('toggle_reaction', {
        message_id: msgId, emoji,
        group_id: curGroup, recipient: curRecip
    });
}

socket.on('reactions_updated', data => {
    const el = document.querySelector(`[data-mid="${data.message_id}"]`);
    if (!el) return;
    const bubble = el.querySelector('.bubble');
    const existing = bubble.querySelector('.msg-reactions');
    const newHtml = renderReactionsHTML(data.message_id, data.reactions);
    if (existing) existing.outerHTML = newHtml;
    else bubble.insertAdjacentHTML('beforeend', newHtml);
});

// ─── Positioned context menu (Telegram-style) ───
function esc(s) { return (s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, ' '); }

function showMsgCtx(m, own, e) {
    const ctx = $('msgCtx'), inner = $('msgCtxInner');
    let items = '';
    // Quick reactions bar
    const quickEmojis = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👎'];
    items += `<div style="display:flex;gap:4px;padding:8px 12px;border-bottom:1px solid var(--border)">${quickEmojis.map(em =>
        `<span style="font-size:20px;cursor:pointer;padding:2px 4px;border-radius:6px;transition:.1s" onmouseover="this.style.background='var(--bg3)'" onmouseout="this.style.background=''" onclick="toggleReaction(${m.id},'${em}');hideMsgCtx()">${em}</span>`
    ).join('')}</div>`;
    items += `<div class="ctx-item" onclick="replyToMsg(${m.id},'${esc(m.sender)}','${esc((m.message || '').substring(0, 40))}')"><i class="fas fa-reply"></i>Ответить</div>`;
    if (own) items += `<div class="ctx-item" onclick="editMsg(${m.id},'${esc(m.message || '')}')"><i class="fas fa-pen"></i>Изменить</div>`;
    items += `<div class="ctx-item" onclick="pinMsg(${m.id});hideMsgCtx()"><i class="fas fa-thumbtack"></i>Закрепить</div>`;
    items += `<div class="ctx-item" onclick="copyMsgText('${esc(m.message || '')}')"><i class="far fa-copy"></i>Копировать текст</div>`;
    items += `<div class="ctx-item" onclick="forwardMsg(${m.id},'${esc(m.message || '')}','${esc(m.file || '')}','${esc(m.sender || '')}',${m.sticker ? 'true' : 'false'})"><i class="fas fa-share"></i>Переслать</div>`;
    if (own) items += `<div class="ctx-item danger" onclick="confirmDeleteMsg(${m.id})"><i class="fas fa-trash"></i>Удалить</div>`;
    if (!own) items += `<div class="ctx-item danger" onclick="reportMsg('${esc(m.sender)}')"><i class="fas fa-flag"></i>Пожаловаться</div>`;
    items += `<div class="ctx-item" onclick="enterSelectMode(${m.id});hideMsgCtx()"><i class="far fa-check-circle"></i>Выделить</div>`;
    inner.innerHTML = items;
    ctx.style.display = 'block';
    const mw = inner.offsetWidth, mh = inner.offsetHeight;
    let x = e.clientX, y = e.clientY;
    if (x + mw > window.innerWidth - 8) x = window.innerWidth - mw - 8;
    if (y + mh > window.innerHeight - 8) y = window.innerHeight - mh - 8;
    if (x < 4) x = 4; if (y < 4) y = 4;
    ctx.style.left = x + 'px'; ctx.style.top = y + 'px';
}
function hideMsgCtx() { $('msgCtx').style.display = 'none'; }

// Close on click outside
document.addEventListener('mousedown', e => { if ($('msgCtx').style.display !== 'none' && !$('msgCtx').contains(e.target)) hideMsgCtx(); });
$('msgsArea').addEventListener('scroll', hideMsgCtx);
// Block default context menu on empty space in messages area (but not on bubbles — those are handled above)
$('msgsArea').addEventListener('contextmenu', e => { if (!e.target.closest('.bubble')) e.preventDefault(); });

function replyToMsg(id, sender, text) {
    hideMsgCtx();
    $('msgInput').value = '';
    $('msgInput').placeholder = `↩ ${sender}: ${text}...`;
    $('msgInput').focus();
    $('msgInput').addEventListener('input', function clr() { this.placeholder = 'Написать сообщение...'; this.removeEventListener('input', clr); });
}
function editMsg(id, text) {
    hideMsgCtx();
    _editingMsgId = id;
    $('msgInput').value = text;
    $('msgInput').focus();
    // Show edit indicator
    let bar = $('editBar');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'editBar';
        bar.className = 'edit-bar';
        $('chatInput').insertBefore(bar, $('chatInput').firstChild);
    }
    bar.innerHTML = `<i class="fas fa-pen" style="color:var(--accent);font-size:12px"></i>
        <div style="flex:1;min-width:0"><div style="font-size:11px;color:var(--accent);font-weight:600">Редактирование</div>
        <div style="font-size:12px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${text.substring(0, 50)}</div></div>
        <button onclick="cancelEdit()" style="background:none;border:none;color:var(--text3);cursor:pointer;font-size:14px;padding:4px"><i class="fas fa-times"></i></button>`;
    bar.style.display = 'flex';
}
let _editingMsgId = null;
function cancelEdit() {
    _editingMsgId = null;
    $('msgInput').value = '';
    $('msgInput').placeholder = 'Написать сообщение...';
    const bar = $('editBar');
    if (bar) bar.style.display = 'none';
}
function copyMsgText(text) { hideMsgCtx(); navigator.clipboard.writeText(text).then(() => toast('Скопировано')).catch(() => toast('Ошибка')); }
function reportMsg(sender) { hideMsgCtx(); openReport(sender); }

function confirmDeleteMsg(msgId) {
    hideMsgCtx();
    $('deleteForAll').checked = true;
    const name = curRecip || '';
    $('deleteForName').textContent = name;
    $('confirmDeleteBtn').onclick = () => {
        socket.emit('delete_message', { message_id: msgId });
        closeM('moDeleteConfirm');
        toast('Сообщение удалено');
    };
    openM('moDeleteConfirm');
}

// ─── Forward ───
let _fwdData = null, _fwdSelected = new Set();
function forwardMsg(id, message, file, sender, sticker) {
    hideMsgCtx();
    _fwdData = { message, file, sender, sticker };
    _fwdSelected.clear();
    $('fwdSearch').value = '';
    $('fwdList').innerHTML = '<div style="color:var(--text3);text-align:center;padding:16px">Введите имя для поиска</div>';
    $('fwdSelectedBar').innerHTML = '';
    $('fwdSendBtn').style.display = 'none';
    openM('moForward');
}
$('fwdSearch').addEventListener('input', debounce(async function () {
    const q = this.value.trim();
    if (!q) { $('fwdList').innerHTML = ''; return; }
    try {
        const results = await (await fetch(`/search_global?query=${encodeURIComponent(q)}`)).json();
        $('fwdList').innerHTML = results.map(r => {
            if (r.type === 'user') {
                const checked = _fwdSelected.has(r.username);
                return `<div class="ct-item" style="cursor:pointer;gap:8px" onclick="toggleFwdRecip('${r.username}',null,this)">
                    <input type="checkbox" ${checked ? 'checked' : ''} style="accent-color:var(--accent);pointer-events:none;width:18px;height:18px;flex-shrink:0">
                    <div class="c-av">${av(r.avatar_path, 32)}</div>
                    <div class="ct-info"><div class="ct-name">${r.full_name || r.username}</div></div></div>`;
            } else {
                const key = 'g' + r.group_id;
                const checked = _fwdSelected.has(key);
                return `<div class="ct-item" style="cursor:pointer;gap:8px" onclick="toggleFwdRecip('${key}',${r.group_id},this)">
                    <input type="checkbox" ${checked ? 'checked' : ''} style="accent-color:var(--accent);pointer-events:none;width:18px;height:18px;flex-shrink:0">
                    <div class="c-av"><i class="fas fa-users" style="color:var(--accent);font-size:14px"></i></div>
                    <div class="ct-info"><div class="ct-name">${r.group_name}</div></div></div>`;
            }
        }).join('') || '<div style="color:var(--text3);text-align:center;padding:8px">Не найдено</div>';
    } catch (e) { }
}, 300));

function toggleFwdRecip(key, groupId, el) {
    if (_fwdSelected.has(key)) _fwdSelected.delete(key);
    else _fwdSelected.add(key);
    const cb = el.querySelector('input[type="checkbox"]');
    if (cb) cb.checked = _fwdSelected.has(key);
    renderFwdSelected();
}

function renderFwdSelected() {
    $('fwdSelectedBar').innerHTML = [..._fwdSelected].map(k =>
        `<span style="background:var(--accent);color:#fff;padding:2px 8px;border-radius:12px;font-size:11px;display:inline-flex;align-items:center;gap:4px">${k.startsWith('g') ? 'Группа' : '@'}${k.startsWith('g') ? k.slice(1) : k}<i class="fas fa-times" style="cursor:pointer;font-size:9px" onclick="event.stopPropagation();_fwdSelected.delete('${k}');renderFwdSelected()"></i></span>`
    ).join(' ');
    $('fwdSendBtn').style.display = _fwdSelected.size > 0 ? '' : 'none';
}

function doForwardMulti() {
    if (!_fwdData || !_fwdSelected.size) return;
    const recipients = [];
    for (const k of _fwdSelected) {
        if (k.startsWith('g')) recipients.push('group_' + k.slice(1));
        else recipients.push(k);
    }
    socket.emit('forward_message', {
        new_recipients: recipients,
        message: _fwdData.message,
        file: _fwdData.file,
        forwarded_from: _fwdData.sender,
        sticker: _fwdData.sticker
    });
    closeM('moForward');
    toast(`Переслано в ${_fwdSelected.size} чат${_fwdSelected.size > 1 ? 'ов' : ''}`);
    _fwdData = null;
    _fwdSelected.clear();
}

// ─── File preview before send ───
let _fpFile = null;
$('attachBtn').onclick = () => $('fileInput').click();
$('fileInput').onchange = function () {
    const file = this.files[0];
    if (!file) return;
    _fpFile = file;
    showFilePreview(file);
};
function showFilePreview(file) {
    const area = $('fpPreviewArea');
    area.innerHTML = '';
    $('fpCaption').value = '';
    if (file.type.startsWith('image/')) {
        const img = document.createElement('img');
        img.style.cssText = 'max-width:100%;max-height:300px;border-radius:8px';
        const reader = new FileReader();
        reader.onload = e => { img.src = e.target.result; };
        reader.readAsDataURL(file);
        area.appendChild(img);
    } else if (file.type.startsWith('video/')) {
        const video = document.createElement('video');
        video.src = URL.createObjectURL(file);
        video.controls = true;
        video.style.cssText = 'max-width:100%;max-height:300px;border-radius:8px';
        area.appendChild(video);
    } else {
        area.innerHTML = `<div style="padding:24px;color:var(--text2)"><i class="fas fa-file" style="font-size:40px;margin-bottom:8px;display:block"></i>${file.name}<br><span style="font-size:11px;color:var(--text3)">${(file.size / 1024).toFixed(1)} KB</span></div>`;
    }
    openM('moFilePreview');
}
$('fpReplaceInput').onchange = function () {
    if (this.files[0]) { _fpFile = this.files[0]; showFilePreview(_fpFile); }
};
function cancelFilePreview() {
    closeM('moFilePreview');
    _fpFile = null;
    $('fileInput').value = '';
}
async function confirmFileSend() {
    if (!_fpFile) return;
    if (!curRecip && !curGroup) { toast('Сначала выберите чат'); return; }
    const fd = new FormData(); fd.append('file', _fpFile);
    try {
        const d = await (await fetch('/upload', { method: 'POST', body: fd })).json();
        if (d.success) {
            const caption = $('fpCaption').value.trim();
            socket.emit('send_message', {
                recipient: curRecip, group_id: curGroup,
                message: caption || _fpFile.name,
                file: d.filePath, sticker: false
            });
        }
    } catch (e) { toast('Ошибка загрузки'); }
    closeM('moFilePreview');
    _fpFile = null;
    $('fileInput').value = '';
}

// ─── Send text ───
$('sendBtn').onclick = sendMsg;
$('msgInput').onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !_mentionActive) { e.preventDefault(); sendMsg(); }
    if (e.key === 'Enter' && (e.shiftKey || e.ctrlKey)) {
        // allow default newline in textarea
    }
    if (e.key === 'Escape' && _editingMsgId) cancelEdit();
};
// Auto-resize textarea
$('msgInput').addEventListener('input', function () {
    this.style.height = 'auto';
    this.style.height = Math.min(this.scrollHeight, 120) + 'px';
});
async function sendMsg() {
    const text = $('msgInput').value.trim();
    if (!text) return; if (!curRecip && !curGroup) return;
    if (_editingMsgId) {
        socket.emit('edit_message', { message_id: _editingMsgId, new_text: text, group_id: curGroup, recipient: curRecip });
        cancelEdit();
        return;
    }
    socket.emit('send_message', { recipient: curRecip, group_id: curGroup, message: text, sticker: false });
    $('msgInput').value = '';
    $('msgInput').style.height = 'auto';
    $('msgInput').placeholder = 'Написать сообщение...';
    const dk = getDraftKey(); if (dk) localStorage.removeItem(dk);
}

// ─── Emoji ───
const emojis = ['😊', '😂', '😍', '🥰', '😘', '😎', '🤔', '😢', '😭', '😡', '👍', '👎', '👏', '🙌', '🤝', '💪', '✌️', '🤞', '👀', '🙈', '❤️', '💔', '💕', '🔥', '⭐', '✨', '🎉', '🎊', '🎁', '💯', '🥳', '😴', '🤓', '🌟'];
$('emojiBtn').onclick = () => { $('emojiGrid').innerHTML = emojis.map(e => `<span style="font-size:22px;cursor:pointer;padding:4px" onclick="$('msgInput').value+='${e}';closeM('moEmoji')">${e}</span>`).join(''); openM('moEmoji'); };

// ─── My Profile (Telegram-style) ───
async function loadMyProfile() {
    try {
        const p = (await (await fetch(`/profile/${currentUser}`)).json()).profile;
        const avatars = await (await fetch('/avatars')).json();
        let html = `<div class="pv-header"><button class="pv-close" onclick="closeM('moProfile')"><i class="fas fa-times"></i></button>
        <div class="pv-av">${p.avatar_path ? `<img src="${p.avatar_path}">` : '<i class="fas fa-user"></i>'}</div>
        <div class="pv-name">${p.full_name || currentUser}</div><div class="pv-status">в сети</div></div>`;
        html += `<div class="pv-btns">
        <button onclick="toggleProfileEdit()"><i class="fas fa-pen"></i>Изменить</button>
        <button onclick="showAvatarGallery()"><i class="fas fa-images"></i>Фото</button>
        <button onclick="toast('QR-код скоро будет доступен')"><i class="fas fa-qrcode"></i>QR</button>
        <button onclick="closeM('moProfile')"><i class="fas fa-sign-out-alt"></i>Закрыть</button></div>`;
        // Info
        if (p.phone) html += `<div class="pv-row"><i class="fas fa-phone"></i><div><div class="val">${p.phone}</div><div class="lbl">Телефон</div></div></div>`;
        if (p.bio) html += `<div class="pv-row"><i class="fas fa-info-circle"></i><div><div class="val">${p.bio}</div><div class="lbl">О себе</div></div></div>`;
        html += `<div class="pv-row"><i class="fas fa-at"></i><div><div class="val">@${currentUser}</div><div class="lbl">Имя пользователя</div></div></div>`;
        if (p.birthday) html += `<div class="pv-row"><i class="fas fa-birthday-cake"></i><div><div class="val">${p.birthday}</div><div class="lbl">День рождения</div></div></div>`;
        if (p.position) html += `<div class="pv-row"><i class="fas fa-briefcase"></i><div><div class="val">${p.position}</div><div class="lbl">Должность</div></div></div>`;
        if (p.email) html += `<div class="pv-row"><i class="fas fa-envelope"></i><div><div class="val">${p.email}</div><div class="lbl">Почта</div></div></div>`;
        // Edit form (hidden)
        html += `<div id="profileEditForm" style="display:none;padding:16px">
        <label style="color:var(--text3);font-size:11px">Имя пользователя</label><input id="edUser" value="${currentUser}" style="width:100%;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:13px;outline:none;margin-bottom:8px">
        <label style="color:var(--text3);font-size:11px">Полное имя</label><input id="edName" value="${p.full_name || ''}" style="width:100%;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:13px;outline:none;margin-bottom:8px">
        <label style="color:var(--text3);font-size:11px">О себе</label><input id="edBio" value="${p.bio || ''}" style="width:100%;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:13px;outline:none;margin-bottom:8px">
        <label style="color:var(--text3);font-size:11px">День рождения</label><input id="edBday" type="date" value="${p.birthday || ''}" style="width:100%;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:13px;outline:none;margin-bottom:8px">
        <label style="color:var(--text3);font-size:11px">Должность</label><input id="edPos" value="${p.position || ''}" style="width:100%;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:13px;outline:none;margin-bottom:8px">
        <label style="color:var(--text3);font-size:11px">Отдел</label><input id="edDept" value="${p.department || ''}" style="width:100%;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:13px;outline:none;margin-bottom:8px">
        <label style="color:var(--text3);font-size:11px">Почта</label><input id="edEmail" value="${p.email || ''}" style="width:100%;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:13px;outline:none;margin-bottom:8px">
        <div style="display:flex;gap:8px"><button class="btn btn-p" style="flex:1" onclick="saveProfile()">Сохранить</button><button class="btn btn-g" onclick="toggleProfileEdit()">Отмена</button></div></div>`;
        // Avatar gallery (hidden)
        html += `<div id="avatarGalleryPanel" style="display:none;padding:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><span style="font-weight:600;font-size:13px">Фотографии</span>
        <label style="color:var(--accent);font-size:12px;cursor:pointer"><i class="fas fa-plus"></i> Добавить<input type="file" id="addAvInput" accept="image/*" style="display:none" onchange="uploadAvatar(this)"></label></div>
        <div class="av-grid" id="avGrid">${avatars.map(a => `<div class="av-item ${a.is_active ? 'active' : ''}" onclick="setAvActive(${a.id})"><img src="${a.avatar_path}"><div class="del" onclick="event.stopPropagation();delAv(${a.id})"><i class="fas fa-times"></i></div></div>`).join('') || '<div style="color:var(--text3);font-size:12px;grid-column:1/-1;text-align:center;padding:20px">Нет фотографий</div>'}</div>
        <button class="btn btn-g" style="width:100%;margin-top:8px" onclick="$('avatarGalleryPanel').style.display='none'">Назад</button></div>`;
        // Logout
        html += `<div class="pv-action danger" onclick="fetch('/logout',{method:'POST'}).then(()=>location.href='/')"><i class="fas fa-sign-out-alt"></i>Выйти из аккаунта</div>`;
        $('profileContent').innerHTML = html;
        openM('moProfile');
    } catch (e) { console.error(e); }
}
function toggleProfileEdit() { const f = $('profileEditForm'); f.style.display = f.style.display === 'none' ? '' : 'none'; }
function showAvatarGallery() { $('avatarGalleryPanel').style.display = ''; }
async function saveProfile() {
    const newU = $('edUser').value.trim();
    if (newU && newU !== currentUser) {
        const r = await (await fetch('/change_username', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ new_username: newU }) })).json();
        if (!r.success) { toast(r.message); return; } location.reload(); return;
    }
    const fd = new FormData(); fd.append('full_name', $('edName').value); fd.append('bio', $('edBio').value); fd.append('birthday', $('edBday').value); fd.append('position', $('edPos').value); fd.append('department', $('edDept').value); fd.append('email', $('edEmail').value); fd.append('avatar_path', '');
    const r = await (await fetch('/profile', { method: 'POST', body: fd })).json();
    if (r.success) { toast('Профиль обновлён'); loadMyProfile(); } else toast(r.message || 'Ошибка');
}
async function uploadAvatar(input) {
    if (!input.files[0]) return; const fd = new FormData(); fd.append('avatar', input.files[0]); fd.append('set_active', 'true');
    const r = await (await fetch('/avatars/add', { method: 'POST', body: fd })).json();
    if (r.success) { toast('Фото добавлено'); loadMyProfile(); } input.value = '';
}
async function delAv(id) { const r = await (await fetch(`/avatars/${id}/delete`, { method: 'POST' })).json(); if (r.success) { toast('Фото удалено'); loadMyProfile(); } }
async function setAvActive(id) { await fetch(`/avatars/${id}/set_active`, { method: 'POST' }); toast('Аватар обновлён'); loadMyProfile(); }

// ─── User Profile View (Telegram-style like screenshot) ───
async function showUserProfile(username) {
    try {
        const d = (await (await fetch(`/profile/${username}`)).json()); if (!d.success) return;
        const p = d.profile, s = p.stats || {};
        const st = await (await fetch(`/user_status?username=${username}`)).json();
        const isOwn = username === currentUser;
        // Load shared stats for non-own profiles
        let shared = { total_photos: 0, total_files: 0, total_groups: 0 };
        if (!isOwn) {
            try { shared = await (await fetch(`/shared_stats/${username}`)).json(); } catch (e) { }
        }
        let html = `<div class="pv-header"><button class="pv-close" onclick="closeM('moUser')"><i class="fas fa-times"></i></button>
        <div class="pv-av">${p.avatar_path ? `<img src="${p.avatar_path}">` : '<i class="fas fa-user"></i>'}</div>
        <div class="pv-name">${p.full_name || username}</div><div class="pv-status">${st.online ? 'в сети' : 'был(а) недавно'}</div></div>`;
        if (!isOwn) {
            html += `<div class="pv-btns">
            <button onclick="selectChat('${username}');closeM('moUser')"><i class="fas fa-comment"></i>Чат</button>
            <button id="muteToggleBtn" onclick="toggleMute('${username}')"><i class="fas ${localStorage.getItem('mute_' + username) ? 'fa-bell-slash' : 'fa-bell'}"></i>${localStorage.getItem('mute_' + username) ? 'Звук выкл' : 'Звук'}</button>
            <button onclick="startAudioCall('${username}');closeM('moUser')"><i class="fas fa-phone"></i>Звонок</button>
            <button onclick="startVideoCall('${username}');closeM('moUser')"><i class="fas fa-video"></i>Видео</button></div>`;
        }
        // Info rows
        if (p.phone_number || p.phone) html += `<div class="pv-row"><i class="fas fa-phone"></i><div><div class="val">${p.phone_number || p.phone}</div><div class="lbl">Телефон</div></div></div>`;
        if (p.bio) html += `<div class="pv-row"><i class="fas fa-info-circle"></i><div><div class="val">${p.bio}</div><div class="lbl">О себе</div></div></div>`;
        html += `<div class="pv-row"><i class="fas fa-at"></i><div><div class="val">@${username}</div><div class="lbl">Имя пользователя</div></div></div>`;
        if (p.birthday) html += `<div class="pv-row"><i class="fas fa-birthday-cake"></i><div><div class="val">${p.birthday}</div><div class="lbl">День рождения</div></div></div>`;
        if (p.position) html += `<div class="pv-row"><i class="fas fa-briefcase"></i><div><div class="val">${p.position}</div><div class="lbl">Должность</div></div></div>`;
        // Shared media stats (clickable)
        if (!isOwn) {
            html += `<div style="border-top:1px solid var(--border);padding-top:8px">
            <div class="pv-action" onclick="openSharedMedia('${username}','photos')"><i class="fas fa-image" style="color:var(--text3)"></i>${shared.total_photos} фотографий</div>
            <div class="pv-action" onclick="openSharedMedia('${username}','files')"><i class="fas fa-file" style="color:var(--text3)"></i>${shared.total_files} файлов</div>
            <div class="pv-action" onclick="openSharedGroups('${username}')"><i class="fas fa-users" style="color:var(--text3)"></i>${shared.total_groups} общих групп</div></div>`;
        } else {
            html += `<div style="border-top:1px solid var(--border);padding-top:8px">
            <div class="pv-stat"><i class="fas fa-comment-dots"></i>${s.total_messages || 0} сообщений</div>
            <div class="pv-stat"><i class="fas fa-file"></i>${s.total_files || 0} файлов</div>
            <div class="pv-stat"><i class="fas fa-sticky-note"></i>${s.total_stickers || 0} стикеров</div>
            <div class="pv-stat"><i class="fas fa-users"></i>${s.total_groups || 0} групп</div></div>`;
        }
        // Actions
        if (!isOwn) {
            html += `<div style="border-top:1px solid var(--border);padding-top:4px">`;
            if (p.is_contact) html += `<div class="pv-action" onclick="rmContact('${username}')"><i class="fas fa-user-minus" style="color:var(--text3)"></i>Удалить контакт</div>`;
            else html += `<div class="pv-action" onclick="addCt('${username}')"><i class="fas fa-user-plus" style="color:var(--accent)"></i>Добавить контакт</div>`;
            html += `<div class="pv-action danger" onclick="openReport('${username}')"><i class="fas fa-flag"></i>Пожаловаться</div>`;
            html += `<div class="pv-action danger" onclick="blockUserFromProfile('${username}')"><i class="fas fa-ban"></i>Заблокировать</div>`;
            html += `</div>`;
        }
        $('userProfileContent').innerHTML = html; openM('moUser');
    } catch (e) { console.error(e); }
}

// ─── Shared media viewers ───
async function openSharedMedia(username, type) {
    try {
        const items = await (await fetch(`/shared_media/${username}?type=${type}`)).json();
        const title = type === 'photos' ? 'Фотографии' : 'Файлы';
        let html = `<div class="md-h"><div style="display:flex;align-items:center;gap:10px">
            <i class="fas fa-arrow-left" style="cursor:pointer;color:var(--text2)" onclick="closeM('moSharedMedia')"></i>
            <h3>${title}</h3></div>
            <button onclick="closeM('moSharedMedia')"><i class="fas fa-times"></i></button></div>`;
        if (!items.length) {
            html += `<div style="color:var(--text3);text-align:center;padding:32px">Нет данных</div>`;
        } else if (type === 'photos') {
            // Group by month
            const grouped = {};
            items.forEach(it => {
                const d = new Date(it.timestamp);
                const key = d.toLocaleString('ru-RU', { month: 'long', year: 'numeric' });
                if (!grouped[key]) grouped[key] = [];
                grouped[key].push(it);
            });
            html += `<div style="padding:12px">`;
            for (const [month, photos] of Object.entries(grouped)) {
                html += `<div style="font-weight:600;font-size:13px;margin:8px 0 6px;text-transform:capitalize">${month}</div>`;
                html += `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px">`;
                for (const ph of photos) {
                    const ext = ph.file.split('.').pop().toLowerCase();
                    const isVideo = ['mp4', 'webm', 'mov'].includes(ext);
                    html += `<a href="${ph.file}" target="_blank" style="aspect-ratio:1;overflow:hidden;border-radius:4px;display:block;position:relative">
                        ${isVideo ? `<video src="${ph.file}" style="width:100%;height:100%;object-fit:cover"></video><i class="fas fa-play" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#fff;font-size:20px;text-shadow:0 0 6px rgba(0,0,0,.5)"></i>` : `<img src="${ph.file}" style="width:100%;height:100%;object-fit:cover">`}
                    </a>`;
                }
                html += `</div>`;
            }
            html += `</div>`;
        } else {
            // Files grouped by month
            const grouped = {};
            items.forEach(it => {
                const d = new Date(it.timestamp);
                const key = d.toLocaleString('ru-RU', { month: 'long', year: 'numeric' });
                if (!grouped[key]) grouped[key] = [];
                grouped[key].push(it);
            });
            html += `<div style="padding:12px">`;
            for (const [month, files] of Object.entries(grouped)) {
                html += `<div style="font-weight:600;font-size:13px;margin:8px 0 6px;text-transform:capitalize">${month}</div>`;
                for (const f of files) {
                    const fname = f.file.split('/').pop().split('_').slice(1).join('_') || f.message || 'Файл';
                    const ext = f.file.split('.').pop().toLowerCase();
                    const colors = { doc: '#5b9bd5', docx: '#5b9bd5', pdf: '#e53935', xls: '#43a047', xlsx: '#43a047', exe: '#43a047', zip: '#ff9800', rar: '#ff9800', txt: '#78909c' };
                    const bgColor = colors[ext] || '#78909c';
                    const d = new Date(f.timestamp);
                    const dateStr = d.toLocaleString('ru-RU', { day: 'numeric', month: 'short' }) + ' в ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
                    html += `<a href="${f.file}" target="_blank" style="display:flex;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid var(--border);text-decoration:none;color:var(--text)">
                        <div style="width:48px;height:48px;border-radius:8px;background:${bgColor};display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:700;flex-shrink:0">${ext}</div>
                        <div style="flex:1;min-width:0"><div style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${fname}</div>
                        <div style="font-size:11px;color:var(--text3)">${dateStr}</div></div></a>`;
                }
            }
            html += `</div>`;
        }
        $('sharedMediaContent').innerHTML = html;
        openM('moSharedMedia');
    } catch (e) { console.error(e); toast('Ошибка загрузки'); }
}

async function openSharedGroups(username) {
    try {
        const groups = await (await fetch(`/shared_groups/${username}`)).json();
        let html = `<div class="md-h"><div style="display:flex;align-items:center;gap:10px">
            <i class="fas fa-arrow-left" style="cursor:pointer;color:var(--text2)" onclick="closeM('moSharedMedia')"></i>
            <h3>Общие группы</h3></div>
            <button onclick="closeM('moSharedMedia')"><i class="fas fa-times"></i></button></div>`;
        if (!groups.length) {
            html += `<div style="color:var(--text3);text-align:center;padding:32px">Нет общих групп</div>`;
        } else {
            html += `<div style="padding:12px">`;
            for (const g of groups) {
                const initials = g.group_name.substring(0, 2).toUpperCase();
                const hue = (g.group_id * 137) % 360;
                html += `<div class="ct-item" style="cursor:pointer" onclick="selectChat(null,${g.group_id},'${g.group_name.replace(/'/g, "\\'")}');closeM('moSharedMedia');closeM('moUser')">
                    <div style="width:42px;height:42px;border-radius:50%;background:hsl(${hue},60%,55%);display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;font-weight:600;flex-shrink:0">${initials}</div>
                    <div class="ct-info"><div class="ct-name">${g.group_name}</div></div></div>`;
            }
            html += `</div>`;
        }
        $('sharedMediaContent').innerHTML = html;
        openM('moSharedMedia');
    } catch (e) { console.error(e); toast('Ошибка загрузки'); }
}

// ─── Contacts ───
async function loadContacts() {
    try {
        const contacts = await (await fetch('/contacts')).json();
        $('ctList').innerHTML = contacts.map(c => {
            const displayName = c.nickname || c.full_name || c.username;
            const sub = c.nickname ? (c.full_name || '@' + c.username) : (c.phone || '@' + c.username);
            return `<div class="ct-item"><div class="c-av">${av(c.avatar_path, 36)}</div>
        <div class="ct-info"><div class="ct-name">${displayName}</div><div class="ct-sub">${sub}</div></div>
        <button onclick="selectChat('${c.username}');closeM('moContacts')" title="Написать"><i class="fas fa-comment" style="color:var(--accent)"></i></button>
        <button onclick="rmContact('${c.username}')" title="Удалить"><i class="fas fa-trash" style="color:#e53935"></i></button></div>`;
        }).join('') || '<div style="color:var(--text3);font-size:12px;text-align:center;padding:16px">Нет контактов</div>';
        $('ctResults').innerHTML = ''; openM('moContacts');
    } catch (e) { }
}
$('ctSearchBtn').onclick = async () => {
    const q = $('ctSearch').value.trim(); if (!q) return;
    try {
        const users = await (await fetch(`/search?query=${encodeURIComponent(q)}`)).json();
        $('ctResults').innerHTML = '';
        for (const u of users) {
            const p = await (await fetch(`/profile/${u}`)).json(); const a = p.success ? p.profile.avatar_path : null; const n = p.success && p.profile.full_name ? p.profile.full_name : u; const ic = p.success && p.profile.is_contact;
            $('ctResults').innerHTML += `<div class="ct-item"><div class="c-av">${av(a, 36)}</div><div class="ct-info"><div class="ct-name">${n}</div><div class="ct-sub">@${u}</div></div>
            ${ic ? `<button onclick="rmContact('${u}')" style="color:#e53935"><i class="fas fa-user-minus"></i></button>` : `<button onclick="addCt('${u}')" style="color:var(--accent)"><i class="fas fa-user-plus"></i></button>`}</div>`;
        }
    } catch (e) { }
};
function addCt(u) {
    $('acUser').textContent = u;
    $('acUser').dataset.u = u;
    $('acName').value = u;
    openM('moAddContact');
}
$('acSubmit').addEventListener('click', async () => {
    const u = $('acUser').dataset.u;
    const nickname = $('acName').value.trim() || u;
    await fetch('/contacts/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, nickname }) });
    _contactsCache = null;
    toast('Контакт добавлен');
    closeM('moAddContact');
    loadContacts();
});
async function rmContact(u) { await fetch('/contacts/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u }) }); _contactsCache = null; toast('Контакт удалён'); loadContacts(); }

// ─── Report ───
function openReport(u) { $('rptTarget').textContent = u; $('rptTarget').dataset.u = u; openM('moReport'); }
$('rptSubmit').onclick = async () => {
    const reason = $('rptReason').value, det = $('rptDetails').value.trim();
    if (!reason) { toast('Выберите причину'); return; }
    const r = await (await fetch('/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('rptTarget').dataset.u, reason: det ? `${reason}: ${det}` : reason }) })).json();
    if (r.success) { toast('Жалоба отправлена'); closeM('moReport'); } else toast(r.message || 'Ошибка');
};

// ─── Create Group ───
let _gm = [];
$('grpSearch').addEventListener('input', debounce(async function () {
    const q = this.value.trim(); if (!q) { $('grpResults').innerHTML = ''; return; }
    try {
        const users = await (await fetch(`/search?query=${encodeURIComponent(q)}`)).json();
        $('grpResults').innerHTML = users.filter(u => !_gm.includes(u)).map(u => `<div class="ct-item" style="cursor:pointer" onclick="addGM('${u}')"><div class="c-av">${av(null, 32)}</div><div class="ct-info"><div class="ct-name">${u}</div></div></div>`).join('');
    } catch (e) { }
}, 300));
function addGM(u) { if (_gm.includes(u)) return; _gm.push(u); renderGM(); }
function rmGM(u) { _gm = _gm.filter(m => m !== u); renderGM(); }
function renderGM() { $('grpSelected').innerHTML = _gm.map(m => `<span style="background:var(--accent);color:#fff;padding:2px 8px;border-radius:12px;font-size:11px;display:flex;align-items:center;gap:4px">${m}<i class="fas fa-times" style="cursor:pointer;font-size:9px" onclick="rmGM('${m}')"></i></span>`).join(''); }
$('grpCreate').onclick = () => {
    const name = $('grpName').value.trim(); if (!name || !_gm.length) { toast('Введите название и добавьте участников'); return; }
    socket.emit('create_group', { group_name: name, members: _gm });
    closeM('moGroup'); $('grpName').value = ''; _gm = []; $('grpSelected').innerHTML = ''; $('grpResults').innerHTML = ''; $('grpSearch').value = '';
};

// ─── Group members ───
let _curGroupInfo = null;
let _showMembersModal = false;
function showMembers(gid) { _showMembersModal = true; socket.emit('get_group_members', { group_id: gid }); }
socket.on('members_loaded', async data => {
    _curGroupInfo = data;
    // Load profiles for mention autocomplete
    loadGroupProfiles();
    if (!_showMembersModal) return;
    _showMembersModal = false;
    const isCreator = data.creator === currentUser;
    const meAdmin = data.members.find(m => m.username === currentUser);
    const canManage = isCreator || (meAdmin && meAdmin.is_admin);

    // Load group info for header
    let gInfo = null;
    if (curGroup) { try { gInfo = await (await fetch(`/group_info/${curGroup}`)).json(); } catch (e) { } }

    let html = '';
    if (gInfo) {
        const gAv = gInfo.avatar_path
            ? `<img src="${gInfo.avatar_path}" style="width:60px;height:60px;border-radius:50%;object-fit:cover">`
            : `<div style="width:60px;height:60px;border-radius:50%;background:var(--bg3);display:flex;align-items:center;justify-content:center"><i class="fas fa-users" style="color:var(--accent);font-size:24px"></i></div>`;
        html += `<div style="text-align:center;padding:16px 16px 8px">
            <div style="display:inline-block;position:relative">${gAv}
                ${canManage ? `<label style="position:absolute;bottom:0;right:0;width:22px;height:22px;border-radius:50%;background:var(--accent);display:flex;align-items:center;justify-content:center;cursor:pointer"><i class="fas fa-camera" style="color:#fff;font-size:10px"></i><input type="file" accept="image/*" style="display:none" onchange="uploadGroupAvatar(this)"></label>` : ''}
            </div>
            <div style="font-size:16px;font-weight:600;margin-top:8px">${gInfo.group_name}</div>
            <div style="font-size:12px;color:var(--text3)">${gInfo.member_count} участн.</div>
            ${gInfo.description ? `<div style="font-size:13px;color:var(--text2);margin-top:4px">${gInfo.description}</div>` : ''}
        </div>`;
        html += `<div style="display:flex;gap:6px;padding:0 16px 8px;flex-wrap:wrap">`;
        if (canManage) html += `<button class="btn btn-g" style="flex:1;font-size:12px" onclick="openGroupSettings()"><i class="fas fa-cog"></i> Настройки</button>`;
        html += `<button class="btn btn-g" style="flex:1;font-size:12px" onclick="showInviteLink()"><i class="fas fa-link"></i> Ссылка</button>`;
        if (canManage) html += `<button class="btn btn-p" style="flex:1;font-size:12px" onclick="openAddMember()"><i class="fas fa-user-plus"></i> Добавить</button>`;
        html += `</div><div style="border-bottom:1px solid var(--border);margin:0 16px"></div>`;
        html += `<div style="padding:8px 16px 4px;font-size:12px;color:var(--text3);font-weight:600">Участники (${data.members.length})</div>`;
    }

    for (const m of data.members) {
        try {
            const p = await (await fetch(`/profile/${m.username}`)).json();
            const a = p.success ? p.profile.avatar_path : null;
            const role = m.username === data.creator ? 'владелец' : m.is_admin ? 'админ' : '';
            const nickTag = m.nickname ? `<span style="color:var(--accent);font-size:10px;margin-left:4px">#${m.nickname}</span>` : '';
            html += `<div class="ct-item" oncontextmenu="event.preventDefault();showMemberCtx(event,'${m.username}',${m.is_admin},'${(m.permissions || '').replace(/'/g, "\\'")}','${(m.nickname || '').replace(/'/g, "\\'")}')">
                <div class="c-av">${av(a, 36)}</div>
                <div class="ct-info"><div class="ct-name">${m.username} ${role ? `<span style="color:var(--accent);font-size:10px">(${role})</span>` : ''}${nickTag}</div></div>
                <button onclick="selectChat('${m.username}');closeM('moMembers')"><i class="fas fa-comment" style="color:var(--accent)"></i></button>
            </div>`;
        } catch (e) { }
    }
    $('membersBody').innerHTML = html;
    openM('moMembers');
});
socket.on('members_updated', d => {
    if (d.group_id == curGroup) {
        // If members modal is open, refresh it
        const moMembers = $('moMembers');
        if (moMembers && moMembers.classList.contains('show')) {
            showMembers(d.group_id);
        } else {
            socket.emit('get_group_members', { group_id: d.group_id });
        }
    }
    refreshChats();
});
socket.on('error', d => { if (d.message === 'Unauthorized') location.href = '/'; else toast(d.message); });
setInterval(() => socket.emit('heartbeat'), 30000);

// ─── Member context menu ───
function showMemberCtx(e, username, isAdmin, permissions, nickname) {
    if (!_curGroupInfo) return;
    const isCreator = _curGroupInfo.creator === currentUser;
    const meAdmin = _curGroupInfo.members.find(m => m.username === currentUser);
    const canManage = isCreator || (meAdmin && meAdmin.is_admin);
    const isMe = username === currentUser;
    const isOwner = username === _curGroupInfo.creator;

    const ctx = $('memberCtx'), inner = $('memberCtxInner');
    let items = '';
    items += `<div class="ctx-item" onclick="showUserProfile('${username}');hideMemberCtx();closeM('moMembers')"><i class="fas fa-user"></i>Показать профиль</div>`;
    if (canManage && !isMe) {
        items += `<div class="ctx-item" onclick="promptMemberNickname('${username}','${(nickname || '').replace(/'/g, "\\'")}');hideMemberCtx()"><i class="fas fa-tag"></i>Добавить тег участника</div>`;
    }
    if (canManage && !isMe && !isOwner) {
        if (isAdmin) {
            items += `<div class="ctx-item" onclick="openAdminPerms('${username}','${(permissions || '').replace(/'/g, "\\'")}');hideMemberCtx()"><i class="fas fa-shield-alt"></i>Изменить права</div>`;
            items += `<div class="ctx-item danger" onclick="doRevokeAdmin('${username}');hideMemberCtx()"><i class="fas fa-user-shield"></i>Снять администратора</div>`;
        } else {
            items += `<div class="ctx-item" onclick="openAdminPerms('${username}','');hideMemberCtx()"><i class="fas fa-shield-alt"></i>Назначить администратором</div>`;
        }
        items += `<div class="ctx-item danger" onclick="doRemoveMember('${username}');hideMemberCtx()"><i class="fas fa-minus-circle"></i>Удалить</div>`;
    }
    inner.innerHTML = items;
    ctx.style.display = 'block';
    const mw = inner.offsetWidth, mh = inner.offsetHeight;
    let x = e.clientX, y = e.clientY;
    if (x + mw > window.innerWidth - 8) x = window.innerWidth - mw - 8;
    if (y + mh > window.innerHeight - 8) y = window.innerHeight - mh - 8;
    if (x < 4) x = 4; if (y < 4) y = 4;
    ctx.style.left = x + 'px'; ctx.style.top = y + 'px';
}
function hideMemberCtx() { $('memberCtx').style.display = 'none'; }
document.addEventListener('mousedown', e => { if ($('memberCtx').style.display !== 'none' && !$('memberCtx').contains(e.target)) hideMemberCtx(); });

function promptMemberNickname(username, current) {
    $('nickTarget').textContent = username;
    $('nickTarget').dataset.u = username;
    $('nickInput').value = current || '';
    openM('moNickname');
}
$('nickSave').onclick = () => {
    const u = $('nickTarget').dataset.u;
    const nick = $('nickInput').value.trim();
    socket.emit('set_member_nickname', { group_id: curGroup, username: u, nickname: nick });
    closeM('moNickname');
    toast('Тег обновлён');
};

function doRevokeAdmin(username) {
    socket.emit('revoke_admin', { group_id: curGroup, username });
    toast('Администратор снят');
}

function doRemoveMember(username) {
    socket.emit('remove_group_member', { group_id: curGroup, username });
    closeM('moMembers');
    toast('Участник удалён');
}

// ─── Admin permissions modal ───
const ALL_PERMS = [
    { key: 'change_info', label: 'Изменение профиля канала', group: null },
    { key: 'post_messages', label: 'Публикация сообщений', group: 'messages' },
    { key: 'edit_messages', label: 'Редактирование чужих публикаций', group: 'messages' },
    { key: 'delete_messages', label: 'Удаление чужих публикаций', group: 'messages' },
    { key: 'post_stories', label: 'Публикация историй', group: 'stories' },
    { key: 'edit_stories', label: 'Изменение чужих историй', group: 'stories' },
    { key: 'delete_stories', label: 'Удаление чужих историй', group: 'stories' },
    { key: 'add_members', label: 'Добавление участников', group: null },
    { key: 'manage_broadcast', label: 'Управление трансляциями', group: null },
    { key: 'manage_messages', label: 'Управление сообщениями канала', group: null },
    { key: 'add_admins', label: 'Добавление администраторов', group: null },
    { key: 'ban_users', label: 'Блокировка пользователей', group: null },
];

let _permTarget = null;
function openAdminPerms(username, currentPerms) {
    _permTarget = username;
    const perms = currentPerms ? currentPerms.split(',').filter(Boolean) : ALL_PERMS.map(p => p.key).filter(k => k !== 'add_admins');

    fetch(`/profile/${username}`).then(r => r.json()).then(d => {
        const p = d.success ? d.profile : {};
        let html = `<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">
            <div class="c-av">${av(p.avatar_path, 50)}</div>
            <div><div style="font-size:15px;font-weight:600">${p.full_name || username}</div>
            <div style="color:var(--text3);font-size:12px">был(а) недавно</div></div></div>`;
        html += `<div style="color:var(--accent);font-size:13px;font-weight:600;margin-bottom:12px">Возможности администратора:</div>`;

        function permRow(label, key, checked) {
            return `<div class="perm-row"><span class="perm-label">${label}</span>
                <label class="perm-toggle"><input type="checkbox" class="perm-cb" data-perm="${key}" ${checked ? 'checked' : ''}><span class="perm-slider"></span></label></div>`;
        }
        function permSubRow(label, key, group, checked) {
            return `<div class="perm-row perm-sub"><span class="perm-label">${label}</span>
                <input type="checkbox" class="perm-cb perm-sub-cb" data-perm="${key}" data-group="${group}" ${checked ? 'checked' : ''} onchange="updatePermGroupCount('${group}')"></div>`;
        }

        // Group: messages
        const msgPerms = ALL_PERMS.filter(p => p.group === 'messages');
        const msgCount = msgPerms.filter(p => perms.includes(p.key)).length;
        html += `<div class="perm-row"><span class="perm-label">Управление сообщениями <span id="permMsgCount" style="color:var(--text3);font-size:11px">${msgCount}/${msgPerms.length}</span></span>
            <label class="perm-toggle"><input type="checkbox" id="permGroupMessages" ${msgCount === msgPerms.length ? 'checked' : ''} onchange="togglePermGroupAll('messages',this.checked)"><span class="perm-slider"></span></label></div>`;
        for (const pm of msgPerms) {
            html += permSubRow(pm.label, pm.key, 'messages', perms.includes(pm.key));
        }

        // Group: stories
        const stPerms = ALL_PERMS.filter(p => p.group === 'stories');
        const stCount = stPerms.filter(p => perms.includes(p.key)).length;
        html += `<div class="perm-row"><span class="perm-label">Управление историями <span id="permStCount" style="color:var(--text3);font-size:11px">${stCount}/${stPerms.length}</span></span>
            <label class="perm-toggle"><input type="checkbox" id="permGroupStories" ${stCount === stPerms.length ? 'checked' : ''} onchange="togglePermGroupAll('stories',this.checked)"><span class="perm-slider"></span></label></div>`;
        for (const pm of stPerms) {
            html += permSubRow(pm.label, pm.key, 'stories', perms.includes(pm.key));
        }

        // Standalone perms
        for (const pm of ALL_PERMS.filter(p => !p.group)) {
            html += permRow(pm.label, pm.key, perms.includes(pm.key));
        }

        html += `<div id="permAdminWarning" style="color:var(--text3);font-size:11px;padding:8px 0;border-top:1px solid var(--border);margin-top:8px;display:${perms.includes('add_admins') ? 'none' : 'block'}">Этот администратор не сможет добавлять новых администраторов.</div>`;
        html += `<div style="display:flex;justify-content:flex-end;gap:16px;margin-top:12px;padding-top:8px;border-top:1px solid var(--border)">
            <button class="btn btn-g" onclick="closeM('moAdminPerms')">Отмена</button>
            <button class="btn btn-p" onclick="saveAdminPerms()">Сохранить</button></div>`;

        $('adminPermsBody').innerHTML = html;
        openM('moAdminPerms');

        setTimeout(() => {
            document.querySelectorAll('.perm-cb[data-perm="add_admins"]').forEach(cb => {
                cb.addEventListener('change', () => {
                    $('permAdminWarning').style.display = cb.checked ? 'none' : 'block';
                });
            });
        }, 50);
    });
}

function togglePermGroupAll(group, checked) {
    document.querySelectorAll(`.perm-cb[data-group="${group}"]`).forEach(cb => cb.checked = checked);
    updatePermGroupCount(group);
}

function updatePermGroupCount(group) {
    const cbs = document.querySelectorAll(`.perm-cb[data-group="${group}"]`);
    const checked = [...cbs].filter(cb => cb.checked).length;
    const total = cbs.length;
    const countEl = group === 'messages' ? $('permMsgCount') : $('permStCount');
    if (countEl) countEl.textContent = `${checked}/${total}`;
    const groupCb = group === 'messages' ? $('permGroupMessages') : $('permGroupStories');
    if (groupCb) groupCb.checked = checked === total;
}

function saveAdminPerms() {
    if (!_permTarget || !curGroup) return;
    const perms = [];
    document.querySelectorAll('.perm-cb:checked').forEach(cb => {
        if (cb.dataset.perm) perms.push(cb.dataset.perm);
    });
    // Check if already admin — update permissions, otherwise appoint
    const member = _curGroupInfo?.members.find(m => m.username === _permTarget);
    if (member && member.is_admin) {
        socket.emit('update_permissions', { group_id: curGroup, username: _permTarget, permissions: perms });
    } else {
        socket.emit('appoint_admin', { group_id: curGroup, username: _permTarget, permissions: perms });
    }
    closeM('moAdminPerms');
    toast('Права сохранены');
}

// ─── Group settings ───
async function openGroupSettings() {
    if (!curGroup) return;
    try {
        const info = await (await fetch(`/group_info/${curGroup}`)).json();
        $('gsName').value = info.group_name || '';
        $('gsDesc').value = info.description || '';
        openM('moGroupSettings');
    } catch (e) { toast('Ошибка'); }
}

async function saveGroupSettings() {
    const name = $('gsName').value.trim();
    const desc = $('gsDesc').value.trim();
    if (!name) { toast('Введите название'); return; }
    await fetch(`/group_info/${curGroup}/update`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group_name: name, description: desc })
    });
    closeM('moGroupSettings');
    closeM('moMembers');
    toast('Настройки сохранены');
    // Update chat header with new name
    const hdr = document.querySelector('.ch-header .info h3');
    if (hdr) hdr.textContent = name;
    refreshChats();
    // Reopen members panel with updated info
    showMembers(curGroup);
}

async function uploadGroupAvatar(input) {
    if (!input.files[0] || !curGroup) return;
    const fd = new FormData();
    fd.append('avatar', input.files[0]);
    const r = await (await fetch(`/group_avatar/${curGroup}`, { method: 'POST', body: fd })).json();
    if (r.success) { toast('Аватар обновлён'); showMembers(curGroup); }
    input.value = '';
}

async function showInviteLink() {
    try {
        const d = await (await fetch(`/invite/${curGroup}`)).json();
        $('inviteLink').value = d.invite_link;
        openM('moInvite');
    } catch (e) { toast('Ошибка'); }
}

function copyInviteLink() {
    navigator.clipboard.writeText($('inviteLink').value).then(() => toast('Ссылка скопирована'));
}

async function revokeInvite() {
    const d = await (await fetch(`/invite/${curGroup}/revoke`, { method: 'POST' })).json();
    $('inviteLink').value = d.invite_link;
    toast('Ссылка обновлена');
}

// ─── Add member to group ───
function openAddMember() {
    $('addMemberSearch').value = '';
    $('addMemberResults').innerHTML = '';
    openM('moAddMember');
}

$('addMemberSearch')?.addEventListener?.('input', debounce(async function () {
    const q = this.value.trim();
    if (!q) { $('addMemberResults').innerHTML = ''; return; }
    try {
        const users = await (await fetch(`/search?query=${encodeURIComponent(q)}`)).json();
        const existing = _curGroupInfo ? _curGroupInfo.members.map(m => m.username) : [];
        $('addMemberResults').innerHTML = users.filter(u => !existing.includes(u)).map(u =>
            `<div class="ct-item" style="cursor:pointer" onclick="doAddMember('${u}')">
                <div class="c-av">${av(null, 32)}</div>
                <div class="ct-info"><div class="ct-name">${u}</div></div>
                <i class="fas fa-plus" style="color:var(--accent)"></i>
            </div>`).join('') || '<div style="color:var(--text3);text-align:center;padding:12px;font-size:13px">Не найдено</div>';
    } catch (e) { }
}, 300));

function doAddMember(username) {
    socket.emit('add_group_member', { group_id: curGroup, username });
    toast(`${username} добавлен`);
    closeM('moAddMember');
    // Refresh members panel
    setTimeout(() => showMembers(curGroup), 500);
}

// ─── Global search ───
function openGlobalSearch() {
    $('globalSearchInput').value = '';
    $('globalSearchResults').innerHTML = '';
    openM('moGlobalSearch');
    setTimeout(() => $('globalSearchInput').focus(), 100);
}

$('globalSearchInput')?.addEventListener?.('input', debounce(async function () {
    const q = this.value.trim();
    if (q.length < 2) { $('globalSearchResults').innerHTML = ''; return; }
    try {
        const results = await (await fetch(`/search_global?query=${encodeURIComponent(q)}`)).json();
        let html = '';
        for (const r of results) {
            if (r.type === 'user') {
                html += `<div class="ct-item" style="cursor:pointer" onclick="selectChat('${r.username}');closeM('moGlobalSearch')">
                    <div class="c-av">${av(r.avatar_path, 36)}</div>
                    <div class="ct-info"><div class="ct-name">${r.full_name || r.username}</div><div class="ct-sub">@${r.username}</div></div></div>`;
            } else {
                const initials = r.group_name.substring(0, 2).toUpperCase();
                const hue = (r.group_id * 137) % 360;
                html += `<div class="ct-item" style="cursor:pointer" onclick="selectChat(null,${r.group_id},'${r.group_name.replace(/'/g, "\\'")}');closeM('moGlobalSearch')">
                    <div style="width:36px;height:36px;border-radius:50%;background:${r.avatar_path ? '' : `hsl(${hue},60%,55%)`};display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;font-weight:600;flex-shrink:0;overflow:hidden">${r.avatar_path ? `<img src="${r.avatar_path}" style="width:100%;height:100%;object-fit:cover">` : initials}</div>
                    <div class="ct-info"><div class="ct-name">${r.group_name}</div><div class="ct-sub">${r.member_count} участн.${r.description ? ' · ' + r.description.substring(0, 30) : ''}</div></div></div>`;
            }
        }
        $('globalSearchResults').innerHTML = html || '<div style="color:var(--text3);text-align:center;padding:16px;font-size:13px">Ничего не найдено</div>';
    } catch (e) { }
}, 300));

// ─── Drafts ───
function getDraftKey() {
    if (curGroup) return 'draft_g' + curGroup;
    if (curRecip) return 'draft_' + curRecip;
    return null;
}

function saveDraft() {
    // Save draft for the PREVIOUS chat (before switching)
    const key = getDraftKey();
    if (!key) return;
    const text = $('msgInput').value.trim();
    if (text && !_editingMsgId) {
        localStorage.setItem(key, text);
    } else {
        localStorage.removeItem(key);
    }
}

function restoreDraft() {
    const key = getDraftKey();
    if (!key) return;
    const draft = localStorage.getItem(key);
    $('msgInput').value = draft || '';
    if (draft) $('msgInput').placeholder = 'Черновик...';
    else $('msgInput').placeholder = 'Написать сообщение...';
}

// Clear draft on send
const _origSendMsg = sendMsg;

// ─── Scheduled messages UI ───
function openScheduleMsg() {
    if (!curRecip && !curGroup) { toast('Сначала выберите чат'); return; }
    const now = new Date();
    now.setMinutes(now.getMinutes() + 5);
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    $('schedTime').value = local;
    $('schedText').value = $('msgInput').value || '';
    openM('moSchedule');
}

function submitSchedule() {
    const text = $('schedText').value.trim();
    const time = $('schedTime').value;
    if (!text || !time) { toast('Заполните все поля'); return; }
    const utc = new Date(time).toISOString();
    socket.emit('schedule_message', {
        recipient: curRecip, group_id: curGroup, message: text, scheduled_at: utc
    });
    closeM('moSchedule');
    $('msgInput').value = '';
    const key = getDraftKey();
    if (key) localStorage.removeItem(key);
    toast('Сообщение запланировано');
}

function openScheduledList() {
    socket.emit('get_scheduled', { recipient: curRecip, group_id: curGroup });
}

socket.on('scheduled_loaded', msgs => {
    if (!msgs.length) { toast('Нет запланированных сообщений'); return; }
    let html = `<div class="md-h"><h3>Запланированные</h3><button onclick="closeM('moScheduledList')"><i class="fas fa-times"></i></button></div><div class="md-b">`;
    for (const m of msgs) {
        const d = new Date(m.scheduled_at);
        const dateStr = d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        html += `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
            <div style="flex:1;min-width:0"><div style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${(m.message || '').replace(/</g, '&lt;')}</div>
            <div style="font-size:11px;color:var(--text3)"><i class="fas fa-clock"></i> ${dateStr}</div></div>
            <button style="background:none;border:none;color:#e53935;cursor:pointer;font-size:14px" onclick="deleteScheduled(${m.id})"><i class="fas fa-trash"></i></button></div>`;
    }
    html += `</div>`;
    $('scheduledListContent').innerHTML = html;
    openM('moScheduledList');
});

socket.on('scheduled_created', d => { /* already toasted */ });
socket.on('scheduled_deleted', d => { openScheduledList(); });

function deleteScheduled(id) {
    socket.emit('delete_scheduled', { id });
    toast('Удалено');
}

// ─── Chat search ───
let _searchOpen = false;
function toggleChatSearch() {
    const bar = $('searchBar');
    if (_searchOpen) {
        bar.style.display = 'none';
        _searchOpen = false;
        $('searchResultsList').innerHTML = '';
        return;
    }
    bar.style.display = 'flex';
    bar.innerHTML = `<input type="text" id="chatSearchInput" placeholder="Поиск по сообщениям..." style="flex:1;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:6px 12px;border-radius:20px;font-size:13px;outline:none">
        <button onclick="toggleChatSearch()" style="background:none;border:none;color:var(--text3);cursor:pointer;font-size:14px;padding:4px"><i class="fas fa-times"></i></button>`;
    _searchOpen = true;
    setTimeout(() => {
        const inp = $('chatSearchInput');
        if (inp) {
            inp.focus();
            inp.addEventListener('input', debounce(function () {
                const q = this.value.trim();
                if (q.length < 2) { $('searchResultsList').innerHTML = ''; return; }
                socket.emit('search_messages', { query: q, group_id: curGroup, recipient: curRecip });
            }, 300));
        }
    }, 50);
}

socket.on('search_results', results => {
    const list = $('searchResultsList');
    if (!results.length) {
        list.innerHTML = '<div style="color:var(--text3);text-align:center;padding:16px;font-size:13px">Ничего не найдено</div>';
        return;
    }
    list.innerHTML = results.map(r => {
        const preview = (r.message || '').substring(0, 80);
        const time = r.timestamp ? new Date(r.timestamp).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
        return `<div class="search-result-item" onclick="scrollToMsg(${r.id});toggleChatSearch()">
            <div style="display:flex;justify-content:space-between;margin-bottom:2px">
                <span style="font-size:12px;font-weight:600;color:var(--accent)">${r.sender}</span>
                <span style="font-size:11px;color:var(--text3)">${time}</span>
            </div>
            <div style="font-size:13px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${preview.replace(/</g, '&lt;')}</div>
        </div>`;
    }).join('');
});

// ─── Pinned messages ───
function pinMsg(msgId) {
    socket.emit('pin_message', { message_id: msgId, group_id: curGroup, recipient: curRecip });
    toast('Сообщение закреплено');
}

function unpinMsg() {
    socket.emit('unpin_message', { group_id: curGroup, recipient: curRecip });
    toast('Сообщение откреплено');
}

function showPinnedBar(pinned) {
    const bar = $('pinnedBar');
    if (!pinned) {
        bar.style.display = 'none';
        bar.innerHTML = '';
        return;
    }
    let preview = pinned.message || '';
    if (pinned.file && pinned.file.startsWith('poll:')) preview = pinned.message || 'Опрос';
    else if (pinned.sticker) preview = 'Стикер';
    else if (pinned.file) preview = pinned.message || 'Файл';
    if (preview.length > 60) preview = preview.substring(0, 60) + '...';
    bar.style.display = 'flex';
    bar.innerHTML = `<div class="pinned-icon"><i class="fas fa-thumbtack"></i></div>
        <div class="pinned-content" onclick="scrollToMsg(${pinned.message_id})">
            <div class="pinned-label">Закреплённое сообщение</div>
            <div class="pinned-text">${preview.replace(/</g, '&lt;')}</div>
        </div>
        <button class="pinned-close" onclick="unpinMsg()" title="Открепить"><i class="fas fa-times"></i></button>`;
}

function scrollToMsg(msgId) {
    const el = document.querySelector(`[data-mid="${msgId}"]`);
    if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.style.transition = 'background .3s';
        el.style.background = 'rgba(94,181,247,.15)';
        setTimeout(() => { el.style.background = ''; }, 1500);
    }
}

socket.on('pinned_loaded', data => {
    const match = (data.group_id && data.group_id == curGroup) || (data.recipient && data.recipient === curRecip);
    if (match) showPinnedBar(data.pinned);
});

socket.on('message_pinned', data => {
    const match = (data.group_id && data.group_id == curGroup) || (data.recipient && data.recipient === curRecip);
    if (match) showPinnedBar(data.pinned);
});

// ─── Polls ───
function renderPollHTML(poll) {
    const isQuiz = poll.poll_type === 'quiz';
    const myVotes = poll.options.filter(o => o.voters.includes(currentUser)).map(o => o.id);
    const voted = myVotes.length > 0;
    const total = poll.total_voters || 0;
    let html = `<div class="poll-widget" data-poll-id="${poll.id}">`;
    html += `<div style="font-size:13px;font-weight:600;margin-bottom:8px">${isQuiz ? '❓' : '📊'} ${poll.question}</div>`;
    for (const opt of poll.options) {
        const pct = total > 0 ? Math.round(opt.votes / total * 100) : 0;
        const isMyVote = myVotes.includes(opt.id);
        const isCorrect = isQuiz && poll.correct_option === opt.index;
        const barColor = isQuiz && voted ? (isCorrect ? '#43a047' : (isMyVote && !isCorrect ? '#e53935' : 'var(--bg3)')) : (isMyVote ? 'var(--accent)' : 'var(--bg3)');
        html += `<div class="poll-option ${voted ? 'voted' : ''}" onclick="${voted ? '' : `votePoll(${poll.id},${opt.id})`}" style="cursor:${voted ? 'default' : 'pointer'}">
            <div class="poll-bar" style="width:${voted ? pct : 0}%;background:${barColor};opacity:0.2"></div>
            <span class="poll-opt-text">${opt.text}${isQuiz && voted && isCorrect ? ' ✓' : ''}</span>
            ${voted ? `<span class="poll-opt-pct">${pct}%</span>` : ''}
        </div>`;
    }
    html += `<div style="font-size:11px;color:var(--text3);margin-top:6px">${total} голос${total === 1 ? '' : total < 5 ? 'а' : 'ов'}${poll.is_anonymous ? ' · Анонимный' : ''}${poll.allows_multiple ? ' · Несколько ответов' : ''}</div>`;
    html += `</div>`;
    return html;
}

function votePoll(pollId, optionId) {
    socket.emit('vote_poll', { poll_id: pollId, option_id: optionId });
}

socket.on('poll_updated', poll => {
    document.querySelectorAll(`.poll-widget[data-poll-id="${poll.id}"]`).forEach(el => {
        el.outerHTML = renderPollHTML(poll);
    });
});

function openCreatePoll() {
    if (!curGroup) { toast('Опросы доступны только в группах'); return; }
    $('pollQuestion').value = '';
    $('pollOptions').innerHTML = '';
    addPollOption(); addPollOption();
    $('pollType').value = 'poll';
    $('pollAnon').checked = false;
    $('pollMulti').checked = false;
    openM('moPoll');
}

function onPollTypeChange() {
    const isQuiz = $('pollType').value === 'quiz';
    // Show/hide radio buttons for correct answer
    document.querySelectorAll('.poll-correct-radio').forEach(r => {
        r.style.display = isQuiz ? '' : 'none';
    });
}

function addPollOption() {
    const idx = $('pollOptions').children.length;
    const isQuiz = $('pollType').value === 'quiz';
    const div = document.createElement('div');
    div.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center';
    div.innerHTML = `<input type="radio" name="pollCorrect" value="${idx}" class="poll-correct-radio" style="display:${isQuiz ? '' : 'none'};accent-color:#43a047;width:18px;height:18px;flex-shrink:0" title="Правильный ответ">
        <input class="poll-opt-input" placeholder="Вариант ${idx + 1}" style="flex:1;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:13px;outline:none">
        ${idx >= 2 ? `<button style="background:none;border:none;color:var(--text3);cursor:pointer;font-size:14px" onclick="this.parentElement.remove()"><i class="fas fa-times"></i></button>` : ''}`;
    $('pollOptions').appendChild(div);
}

function submitPoll() {
    const question = $('pollQuestion').value.trim();
    const inputs = $('pollOptions').querySelectorAll('.poll-opt-input');
    const options = [...inputs].map(i => i.value.trim()).filter(Boolean);
    const pollType = $('pollType').value;
    const isAnon = $('pollAnon').checked;
    const isMulti = $('pollMulti').checked;
    let correctOption = null;
    if (pollType === 'quiz') {
        const checked = document.querySelector('input[name="pollCorrect"]:checked');
        if (!checked) { toast('Выберите правильный ответ'); return; }
        correctOption = parseInt(checked.value);
    }
    if (!question || options.length < 2) { toast('Нужен вопрос и минимум 2 варианта'); return; }
    socket.emit('create_poll', {
        group_id: curGroup, question, options, poll_type: pollType,
        is_anonymous: isAnon, allows_multiple: isMulti, correct_option: correctOption
    });
    closeM('moPoll');
    toast('Опрос создан');
}

// ─── @Mention autocomplete ───
let _mentionActive = false, _mentionStart = -1, _mentionProfiles = {};

async function loadGroupProfiles() {
    if (!_curGroupInfo) return;
    for (const m of _curGroupInfo.members) {
        if (!_mentionProfiles[m.username]) {
            try {
                const d = await (await fetch(`/profile/${m.username}`)).json();
                if (d.success) _mentionProfiles[m.username] = d.profile;
            } catch (e) { }
        }
    }
}

$('msgInput').addEventListener('input', function () {
    if (!curGroup) { _mentionActive = false; hideMentionSuggestions(); return; }
    const val = this.value;
    const pos = this.selectionStart;
    const before = val.substring(0, pos);
    const atIdx = before.lastIndexOf('@');
    if (atIdx >= 0 && (atIdx === 0 || before[atIdx - 1] === ' ')) {
        const query = before.substring(atIdx + 1);
        if (!query.includes(' ')) {
            _mentionActive = true;
            _mentionStart = atIdx;
            showMentionSuggestions(query);
            return;
        }
    }
    _mentionActive = false;
    hideMentionSuggestions();
});

$('msgInput').addEventListener('keydown', function (e) {
    if (!_mentionActive) return;
    const list = $('mentionList');
    if (!list || list.style.display === 'none') return;
    const items = list.querySelectorAll('.mention-item');
    if (!items.length) return;
    const active = list.querySelector('.mention-item.active');
    let idx = [...items].indexOf(active);
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        idx = Math.min(idx + 1, items.length - 1);
        items.forEach(i => i.classList.remove('active'));
        items[idx]?.classList.add('active');
        items[idx]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        idx = Math.max(idx - 1, 0);
        items.forEach(i => i.classList.remove('active'));
        items[idx]?.classList.add('active');
        items[idx]?.scrollIntoView({ block: 'nearest' });
    } else if ((e.key === 'Enter' || e.key === 'Tab') && active) {
        e.preventDefault();
        insertMention(active.dataset.username);
    } else if (e.key === 'Escape') {
        _mentionActive = false;
        hideMentionSuggestions();
    }
});

function showMentionSuggestions(query) {
    if (!_curGroupInfo) { hideMentionSuggestions(); return; }
    let list = $('mentionList');
    if (!list) {
        list = document.createElement('div');
        list.id = 'mentionList';
        $('chatInput').style.position = 'relative';
        $('chatInput').appendChild(list);
    }
    const q = query.toLowerCase();
    let members = _curGroupInfo.members.filter(m => m.username !== currentUser);
    if (q) members = members.filter(m => {
        const p = _mentionProfiles[m.username];
        const name = p ? (p.full_name || '').toLowerCase() : '';
        return m.username.toLowerCase().includes(q) || name.includes(q);
    });

    let html = '';
    // @all option
    if (!q || 'all'.includes(q)) {
        html += `<div class="mention-item active" data-username="all" onclick="insertMention('all')">
            <div class="mention-av"><i class="fas fa-users" style="color:var(--accent);font-size:14px"></i></div>
            <div class="mention-info"><div class="mention-name">Все участники</div><div class="mention-sub">@all</div></div></div>`;
    }
    for (const m of members) {
        const p = _mentionProfiles[m.username];
        const displayName = p && p.full_name ? p.full_name : m.username;
        const avatarHtml = p && p.avatar_path ? `<img src="${p.avatar_path}">` : `<i class="fas fa-user" style="color:var(--text3);font-size:12px"></i>`;
        const isFirst = !html;
        html += `<div class="mention-item${isFirst ? ' active' : ''}" data-username="${m.username}" onclick="insertMention('${m.username}')">
            <div class="mention-av">${avatarHtml}</div>
            <div class="mention-info"><div class="mention-name">${displayName}</div><div class="mention-sub">@${m.username}</div></div></div>`;
    }
    if (!html) { list.style.display = 'none'; return; }
    list.innerHTML = html;
    list.style.display = 'block';
}

function hideMentionSuggestions() {
    const list = $('mentionList');
    if (list) list.style.display = 'none';
}

function insertMention(username) {
    const input = $('msgInput');
    const val = input.value;
    const before = val.substring(0, _mentionStart);
    const after = val.substring(input.selectionStart);
    input.value = before + '@' + username + ' ' + after;
    input.focus();
    input.selectionStart = input.selectionEnd = _mentionStart + username.length + 2;
    _mentionActive = false;
    hideMentionSuggestions();
}

// ─── Typing indicator ───
let _typingTimeout = null, _isTyping = false;
const _typingUsers = {};

function emitTyping() {
    if (!curRecip && !curGroup) return;
    if (!_isTyping) {
        _isTyping = true;
        socket.emit('typing', { group_id: curGroup, recipient: curRecip });
    }
    clearTimeout(_typingTimeout);
    _typingTimeout = setTimeout(() => {
        _isTyping = false;
        socket.emit('stop_typing', { group_id: curGroup, recipient: curRecip });
    }, 2000);
}

// Hook into msgInput
$('msgInput').addEventListener('input', function () {
    if (this.value.trim()) emitTyping();
});

socket.on('user_typing', data => {
    const key = data.group_id ? `g${data.group_id}` : data.username;
    if (!_typingUsers[key]) _typingUsers[key] = new Set();
    _typingUsers[key].add(data.username);
    updateTypingUI();
    setTimeout(() => {
        if (_typingUsers[key]) { _typingUsers[key].delete(data.username); updateTypingUI(); }
    }, 3000);
});

socket.on('user_stop_typing', data => {
    const key = data.group_id ? `g${data.group_id}` : data.username;
    if (_typingUsers[key]) { _typingUsers[key].delete(data.username); updateTypingUI(); }
});

function updateTypingUI() {
    const key = curGroup ? `g${curGroup}` : curRecip;
    const users = _typingUsers[key];
    const sub = document.querySelector('.ch-header .info p');
    if (!sub) return;
    if (users && users.size > 0) {
        const names = [...users];
        let text = '';
        if (curGroup) {
            text = names.length === 1 ? `${names[0]} печатает...` : `${names.join(', ')} печатают...`;
        } else {
            text = 'печатает...';
        }
        sub.innerHTML = `<span class="typing-text">${text}</span>`;
    } else {
        updateStatusUI();
    }
}

function updateStatusUI() {
    const sub = document.querySelector('.ch-header .info p');
    if (!sub) return;
    // Don't overwrite typing indicator
    if (sub.querySelector('.typing-text')) return;
    if (curGroup) {
        fetch(`/group_info/${curGroup}`).then(r => r.json()).then(g => {
            if (sub && !sub.querySelector('.typing-text')) sub.textContent = `${g.member_count || ''} участн.`;
        }).catch(() => { });
    } else if (curRecip) {
        fetch(`/user_status?username=${curRecip}`).then(r => r.json()).then(s => {
            if (sub && !sub.querySelector('.typing-text')) sub.textContent = s.online ? 'в сети' : 'нет в сети';
        }).catch(() => { });
    }
}

// Auto-refresh online status every 10 seconds
setInterval(() => {
    if (curRecip || curGroup) updateStatusUI();
}, 10000);

// ─── Voice messages ───
let _voiceRecorder = null, _voiceStream = null, _voiceChunks = [], _voiceStartTime = null, _voiceTimerInt = null;
let _voiceWaveBars = [];

$('voiceBtn').onclick = function () {
    if (_voiceRecorder && _voiceRecorder.state === 'recording') {
        stopVoiceRecording(true);
    } else {
        startVoiceRecording();
    }
};

async function startVoiceRecording() {
    if (!navigator.mediaDevices?.getUserMedia) {
        toast('Микрофон недоступен. Откройте через HTTPS.');
        return;
    }
    try {
        _voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        _voiceChunks = [];
        _voiceRecorder = new MediaRecorder(_voiceStream, { mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm' });

        _voiceRecorder.ondataavailable = e => { if (e.data.size > 0) _voiceChunks.push(e.data); };
        _voiceRecorder.onstop = () => {
            _voiceStream.getTracks().forEach(t => t.stop());
            _voiceStream = null;
        };

        _voiceRecorder.start(100);
        _voiceStartTime = Date.now();
        $('voiceBtn').classList.add('recording');

        // Show recording bar
        showVoiceRecordingBar();

        // Timer
        _voiceTimerInt = setInterval(() => {
            const elapsed = Math.floor((Date.now() - _voiceStartTime) / 1000);
            const el = $('voiceRecTimer');
            if (el) el.textContent = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
        }, 500);

        // Waveform visualization
        try {
            const ctx = new AudioContext();
            const src = ctx.createMediaStreamSource(_voiceStream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            src.connect(analyser);
            const data = new Uint8Array(analyser.frequencyBinCount);
            const draw = () => {
                if (!_voiceRecorder || _voiceRecorder.state !== 'recording') return;
                analyser.getByteFrequencyData(data);
                const bars = document.querySelectorAll('#voiceRecWave .bar');
                bars.forEach((b, i) => {
                    const v = data[i % data.length] || 0;
                    b.style.height = Math.max(3, v / 8) + 'px';
                });
                requestAnimationFrame(draw);
            };
            draw();
        } catch (e) { }

    } catch (err) {
        if (err.name === 'NotAllowedError') toast('Доступ к микрофону отклонён');
        else toast('Ошибка записи: ' + err.message);
    }
}

function showVoiceRecordingBar() {
    let bar = $('voiceRecBar');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'voiceRecBar';
        bar.className = 'voice-recording-bar';
        $('chatInput').style.position = 'relative';
        $('chatInput').appendChild(bar);
    }
    let waveBars = '';
    for (let i = 0; i < 40; i++) waveBars += `<div class="bar" style="height:3px"></div>`;
    bar.innerHTML = `<div class="voice-rec-dot"></div>
        <div class="voice-rec-timer" id="voiceRecTimer">0:00</div>
        <div class="voice-rec-wave" id="voiceRecWave">${waveBars}</div>
        <button onclick="stopVoiceRecording(false)" style="background:none;border:none;color:#e53935;font-size:18px;cursor:pointer;padding:4px" title="Отмена"><i class="fas fa-trash"></i></button>
        <button onclick="stopVoiceRecording(true)" style="background:var(--accent);border:none;color:#fff;width:36px;height:36px;border-radius:50%;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center" title="Отправить"><i class="fas fa-paper-plane"></i></button>`;
    bar.classList.add('active');
}

async function stopVoiceRecording(send) {
    $('voiceBtn').classList.remove('recording');
    clearInterval(_voiceTimerInt);
    const bar = $('voiceRecBar');
    if (bar) bar.classList.remove('active');

    if (!_voiceRecorder || _voiceRecorder.state !== 'recording') return;

    return new Promise(resolve => {
        _voiceRecorder.onstop = async () => {
            _voiceStream?.getTracks().forEach(t => t.stop());
            _voiceStream = null;

            if (send && _voiceChunks.length > 0) {
                const blob = new Blob(_voiceChunks, { type: 'audio/webm' });
                const duration = Math.floor((Date.now() - _voiceStartTime) / 1000);
                if (duration < 1) { toast('Слишком короткое сообщение'); resolve(); return; }

                // Upload
                const fd = new FormData();
                fd.append('file', blob, `voice_${Date.now()}.webm`);
                try {
                    const d = await (await fetch('/upload', { method: 'POST', body: fd })).json();
                    if (d.success) {
                        const durStr = `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, '0')}`;
                        socket.emit('send_message', {
                            recipient: curRecip, group_id: curGroup,
                            message: `🎤 Голосовое сообщение (${durStr})`,
                            file: d.filePath, sticker: false
                        });
                    }
                } catch (e) { toast('Ошибка отправки'); }
            }
            _voiceRecorder = null;
            _voiceChunks = [];
            _voiceStartTime = null;
            resolve();
        };
        _voiceRecorder.stop();
    });
}

function playVoice(btn, src) {
    const audio = btn.parentElement.querySelector('audio');
    if (!audio) return;
    if (audio.paused) {
        // Stop any other playing voice
        document.querySelectorAll('.voice-msg audio').forEach(a => { if (a !== audio && !a.paused) { a.pause(); a.currentTime = 0; a.parentElement.querySelector('button i').className = 'fas fa-play'; } });
        audio.play();
        btn.querySelector('i').className = 'fas fa-pause';
        audio.onended = () => { btn.querySelector('i').className = 'fas fa-play'; };
    } else {
        audio.pause();
        btn.querySelector('i').className = 'fas fa-play';
    }
}

// ─── Call History ───
async function loadCallHistory() {
    try {
        const calls = await (await fetch('/call_history')).json();
        let html = '';
        if (!calls.length) {
            html = '<div style="color:var(--text3);font-size:13px;text-align:center;padding:32px">Нет звонков</div>';
        } else {
            for (const c of calls) {
                const peer = c.caller === currentUser ? c.callee : c.caller;
                const isOut = c.caller === currentUser;
                let p = null;
                try { p = (await (await fetch(`/profile/${peer}`)).json()).profile; } catch (e) { }
                const name = p && p.full_name ? p.full_name : peer;
                const avHtml = av(p ? p.avatar_path : null, 42);
                const icon = c.call_type === 'video' ? 'fa-video' : 'fa-phone';
                let statusText = '', statusColor = 'var(--text3)';
                if (c.status === 'completed') {
                    const dur = c.duration_sec || 0;
                    const m = Math.floor(dur / 60), s = dur % 60;
                    statusText = (isOut ? 'Исходящий' : 'Входящий') + ` · ${m}:${String(s).padStart(2, '0')}`;
                    statusColor = 'var(--accent)';
                } else if (c.status === 'rejected') {
                    statusText = isOut ? 'Отклонён' : 'Отклонён вами';
                    statusColor = '#e53935';
                } else if (c.status === 'missed' || c.status === 'calling') {
                    statusText = isOut ? 'Не отвечен' : 'Пропущенный';
                    statusColor = '#e53935';
                } else {
                    statusText = c.status;
                }
                const arrow = isOut
                    ? '<i class="fas fa-arrow-up" style="color:#43a047;font-size:10px;margin-right:4px"></i>'
                    : '<i class="fas fa-arrow-down" style="color:' + (c.status === 'completed' ? '#43a047' : '#e53935') + ';font-size:10px;margin-right:4px"></i>';
                const time = c.started_at ? new Date(c.started_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
                html += `<div class="chat-item" onclick="selectChat('${peer}')" style="gap:10px">
                    <div class="c-av">${avHtml}</div>
                    <div class="c-info" style="flex:1;min-width:0">
                        <div class="top"><span class="name">${name}</span><span class="time">${time}</span></div>
                        <div class="bottom"><span class="preview">${arrow}<i class="fas ${icon}" style="font-size:11px;margin-right:4px;color:${statusColor}"></i>${statusText}</span></div>
                    </div>
                    <button style="background:none;border:none;color:var(--accent);font-size:16px;cursor:pointer;padding:6px" onclick="event.stopPropagation();startAudioCall('${peer}')" title="Позвонить"><i class="fas fa-phone"></i></button>
                </div>`;
            }
        }
        $('chatList').innerHTML = html;
    } catch (e) { console.error(e); toast('Ошибка загрузки истории звонков'); }
}

// ─── Multi-select mode ───
let _selectMode = false;
const _selectedMsgs = new Set();

function enterSelectMode(initialMsgId) {
    _selectMode = true;
    _selectedMsgs.clear();
    document.querySelectorAll('.msg').forEach(el => {
        el.classList.add('selectable');
        el.addEventListener('click', _onSelectClick);
    });
    if (initialMsgId) toggleSelectMsg(initialMsgId);
    $('chatInput').style.display = 'none';
    $('selectToolbar').classList.add('active');
    updateSelCount();
}

function exitSelectMode() {
    _selectMode = false;
    _selectedMsgs.clear();
    document.querySelectorAll('.msg').forEach(el => {
        el.classList.remove('selectable', 'selected');
        el.removeEventListener('click', _onSelectClick);
    });
    $('selectToolbar').classList.remove('active');
    $('chatInput').style.display = '';
}

function _onSelectClick(e) {
    if (!_selectMode) return;
    e.stopPropagation();
    const el = e.currentTarget;
    const mid = parseInt(el.dataset.mid);
    if (mid) toggleSelectMsg(mid);
}

function toggleSelectMsg(mid) {
    if (_selectedMsgs.has(mid)) _selectedMsgs.delete(mid);
    else _selectedMsgs.add(mid);
    const el = document.querySelector(`[data-mid="${mid}"]`);
    if (el) el.classList.toggle('selected', _selectedMsgs.has(mid));
    updateSelCount();
}

function updateSelCount() {
    $('selCount').textContent = `${_selectedMsgs.size} выбрано`;
}

function deleteSelected() {
    if (!_selectedMsgs.size) return;
    for (const mid of _selectedMsgs) {
        socket.emit('delete_message', { message_id: mid });
    }
    toast(`Удалено: ${_selectedMsgs.size}`);
    exitSelectMode();
}

function forwardSelected() {
    if (!_selectedMsgs.size) return;
    // Collect messages data
    const msgs = [];
    for (const mid of _selectedMsgs) {
        const el = document.querySelector(`[data-mid="${mid}"]`);
        if (el) msgs.push({ message: el.dataset.message || '', file: el.dataset.file || '', sender: el.dataset.sender || '', sticker: el.dataset.sticker === '1' });
    }
    exitSelectMode();
    // Open forward modal with multi-message support
    _fwdData = msgs;
    _fwdSelected.clear();
    $('fwdSearch').value = '';
    $('fwdList').innerHTML = '<div style="color:var(--text3);text-align:center;padding:16px">Введите имя для поиска</div>';
    $('fwdSelectedBar').innerHTML = '';
    $('fwdSendBtn').style.display = 'none';
    $('fwdSendBtn').onclick = doForwardMultiSelected;
    openM('moForward');
}

function doForwardMultiSelected() {
    if (!_fwdData || !_fwdSelected.size) return;
    const recipients = [];
    for (const k of _fwdSelected) {
        if (k.startsWith('g')) recipients.push('group_' + k.slice(1));
        else recipients.push(k);
    }
    const msgs = Array.isArray(_fwdData) ? _fwdData : [_fwdData];
    for (const m of msgs) {
        socket.emit('forward_message', {
            new_recipients: recipients,
            message: m.message, file: m.file,
            forwarded_from: m.sender, sticker: m.sticker
        });
    }
    closeM('moForward');
    toast(`Переслано ${msgs.length} сообщ. в ${_fwdSelected.size} чат${_fwdSelected.size > 1 ? 'ов' : ''}`);
    // Restore default forward handler
    $('fwdSendBtn').onclick = doForwardMulti;
    _fwdData = null;
    _fwdSelected.clear();
}

function copySelected() {
    if (!_selectedMsgs.size) return;
    const texts = [];
    for (const mid of _selectedMsgs) {
        const el = document.querySelector(`[data-mid="${mid}"]`);
        if (el && el.dataset.message) texts.push(el.dataset.message);
    }
    navigator.clipboard.writeText(texts.join('\n')).then(() => toast('Скопировано')).catch(() => toast('Ошибка'));
    exitSelectMode();
}

// ─── Drag & drop files ───
(function initDragDrop() {
    const main = document.querySelector('.chat-main');
    const overlay = $('dropOverlay');
    let dragCounter = 0;

    main.addEventListener('dragenter', e => {
        e.preventDefault();
        if (!curRecip && !curGroup) return;
        dragCounter++;
        overlay.classList.add('active');
    });
    main.addEventListener('dragleave', e => {
        e.preventDefault();
        dragCounter--;
        if (dragCounter <= 0) { dragCounter = 0; overlay.classList.remove('active'); }
    });
    main.addEventListener('dragover', e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    });
    main.addEventListener('drop', e => {
        e.preventDefault();
        dragCounter = 0;
        overlay.classList.remove('active');
        if (!curRecip && !curGroup) { toast('Сначала выберите чат'); return; }
        const files = e.dataTransfer.files;
        if (!files || !files.length) return;
        if (files.length === 1) {
            _fpFile = files[0];
            showFilePreview(files[0]);
        } else {
            // Multiple files — upload all sequentially
            uploadMultipleFiles(files);
        }
    });
})();

async function uploadMultipleFiles(files) {
    let sent = 0;
    for (const file of files) {
        const fd = new FormData(); fd.append('file', file);
        try {
            const d = await (await fetch('/upload', { method: 'POST', body: fd })).json();
            if (d.success) {
                socket.emit('send_message', {
                    recipient: curRecip, group_id: curGroup,
                    message: file.name, file: d.filePath, sticker: false
                });
                sent++;
            }
        } catch (e) { }
    }
    if (sent) toast(`Отправлено файлов: ${sent}`);
}

// ─── Init ───
loadStories(); refreshChats();
initCallManager(socket);
