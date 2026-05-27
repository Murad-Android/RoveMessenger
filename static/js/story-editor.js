/* ═══ Story Editor — unified interaction system ═══ */
let seImg = null, seCanvas = null, seCtx = null, seLayers = [], seCropping = false, seOriginalData = null;
let _seActiveLayer = null, _seDragging = false, _seDragOff = { x: 0, y: 0 };
let _seLastClick = 0; // for double-click detection

function storyEditorReset() {
    seImg = null; seLayers = []; seCropping = false; seOriginalData = null; _seActiveLayer = null;
    $('seStep1').style.display = ''; $('seStep2').style.display = 'none';
    $('seTextControls').style.display = 'none'; $('seCropControls').style.display = 'none';
    $('seCropOverlay').style.display = 'none'; $('seFileInput').value = '';
}

$('seFileInput').onchange = function () {
    const f = this.files[0]; if (!f) return;
    if (f.type.startsWith('video/')) {
        const v = document.createElement('video'); v.src = URL.createObjectURL(f);
        v.onloadeddata = () => { v.currentTime = .1; };
        v.onseeked = () => { const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); seLoadImage(c.toDataURL()); URL.revokeObjectURL(v.src); };
    } else { const r = new FileReader(); r.onload = e => seLoadImage(e.target.result); r.readAsDataURL(f); }
};

function seLoadImage(src) {
    const img = new Image();
    img.onload = () => {
        seImg = img; seLayers = []; _seActiveLayer = null;
        seCanvas = $('seCanvas'); seCtx = seCanvas.getContext('2d');
        const maxW = 480, sc = img.width > maxW ? maxW / img.width : 1;
        seCanvas.width = Math.round(img.width * sc); seCanvas.height = Math.round(img.height * sc);
        seOriginalData = null; seRedraw();
        $('seStep1').style.display = 'none'; $('seStep2').style.display = '';
        initCanvasEvents();
    };
    img.src = src;
}

// ─── Canvas coordinate helper ───
function seMousePos(e) {
    const rect = seCanvas.getBoundingClientRect();
    const sx = seCanvas.width / rect.width, sy = seCanvas.height / rect.height;
    const cx = e.clientX || (e.touches && e.touches[0] && e.touches[0].clientX) || 0;
    const cy = e.clientY || (e.touches && e.touches[0] && e.touches[0].clientY) || 0;
    return { x: (cx - rect.left) * sx, y: (cy - rect.top) * sy };
}

// ─── Layer bounds ───
function layerBounds(l) {
    if (l.type === 'text') {
        seCtx.font = `bold ${l.size}px 'Segoe UI',sans-serif`;
        const tw = seCtx.measureText(l.text).width;
        return { x: l.x - 8, y: l.y - l.size - 4, w: tw + 16, h: l.size + 12 };
    }
    return { x: l.x, y: l.y, w: l.w || 80, h: l.h || 80 };
}

function hitLayer(mx, my) {
    // Check layers in reverse (top first)
    for (let i = seLayers.length - 1; i >= 0; i--) {
        const b = layerBounds(seLayers[i]);
        if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) return seLayers[i];
    }
    return null;
}

// ─── Draw ───
function seRedraw() {
    if (!seCtx || !seImg) return;
    seCtx.clearRect(0, 0, seCanvas.width, seCanvas.height);
    seCtx.drawImage(seImg, 0, 0, seCanvas.width, seCanvas.height);
    seLayers.forEach(l => {
        if (l.type === 'text') {
            seCtx.font = `bold ${l.size}px 'Segoe UI',sans-serif`;
            const tw = seCtx.measureText(l.text).width;
            if (l.bg) {
                const h = l.bgColor || '#000000';
                const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
                seCtx.fillStyle = `rgba(${r},${g},${b},${(l.bgAlpha || 60) / 100})`;
                seCtx.beginPath(); seCtx.roundRect(l.x - 8, l.y - l.size - 4, tw + 16, l.size + 12, 6); seCtx.fill();
            }
            seCtx.fillStyle = l.color || '#fff'; seCtx.fillText(l.text, l.x, l.y);
        } else if (l.type === 'sticker' && l.img) {
            seCtx.drawImage(l.img, l.x, l.y, l.w || 80, l.h || 80);
        }
        // Draw selection border on active layer
        if (l === _seActiveLayer) {
            const b = layerBounds(l);
            seCtx.strokeStyle = '#5eb5f7'; seCtx.lineWidth = 2; seCtx.setLineDash([4, 3]);
            seCtx.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4); seCtx.setLineDash([]);
        }
    });
}

// ─── Unified canvas events (drag + double-click edit) ───
let _seEventsInit = false;
function initCanvasEvents() {
    if (_seEventsInit) return; _seEventsInit = true;

    function onDown(e) {
        if (seCropping) return cropDown(e);
        const p = seMousePos(e);
        const layer = hitLayer(p.x, p.y);
        _seActiveLayer = layer; seRedraw();
        if (layer) {
            _seDragging = true; _seDragOff = { x: p.x - layer.x, y: p.y - layer.y };
            // Double-click detection
            const now = Date.now();
            if (now - _seLastClick < 400 && layer.type === 'text') {
                _seDragging = false;
                seEditExistingText(layer);
            }
            _seLastClick = now;
            e.preventDefault();
        }
    }
    function onMove(e) {
        if (seCropping) return cropMove(e);
        if (!_seDragging || !_seActiveLayer) return;
        const p = seMousePos(e);
        _seActiveLayer.x = p.x - _seDragOff.x;
        _seActiveLayer.y = p.y - _seDragOff.y;
        seRedraw(); e.preventDefault();
    }
    function onUp(e) {
        if (seCropping) return cropUp(e);
        _seDragging = false;
    }

    seCanvas.addEventListener('mousedown', onDown);
    seCanvas.addEventListener('mousemove', onMove);
    seCanvas.addEventListener('mouseup', onUp);
    seCanvas.addEventListener('touchstart', onDown, { passive: false });
    seCanvas.addEventListener('touchmove', onMove, { passive: false });
    seCanvas.addEventListener('touchend', onUp);
}

// ─── Edit existing text layer (double-click) ───
function seEditExistingText(layer) {
    restoreTextControls();
    $('seTextControls').style.display = '';
    $('seTextInput').value = layer.text;
    $('seTextSize').value = layer.size;
    $('seTextColor').value = layer.color || '#ffffff';
    $('seTextBg').checked = !!layer.bg;
    $('seTextBgColor').value = layer.bgColor || '#000000';
    $('seTextBgAlpha').value = layer.bgAlpha || 60;
    $('seTextBgAlphaVal').textContent = (layer.bgAlpha || 60) + '%';
    // Replace confirm button to update instead of add
    const confirmBtn = $('seTextControls').querySelector('.btn-p');
    if (confirmBtn) {
        confirmBtn.textContent = 'Обновить текст';
        confirmBtn.onclick = function () {
            const t = $('seTextInput').value.trim(); if (!t) { toast('Введите текст'); return; }
            layer.text = t;
            layer.size = parseInt($('seTextSize').value);
            layer.color = $('seTextColor').value;
            layer.bg = $('seTextBg').checked;
            layer.bgColor = $('seTextBgColor').value;
            layer.bgAlpha = parseInt($('seTextBgAlpha').value);
            seRedraw(); $('seTextControls').style.display = 'none';
            toast('Текст обновлён');
        };
    }
}

// ─── Add new text ───
function seAddText() {
    _seActiveLayer = null;
    restoreTextControls(); $('seTextControls').style.display = ''; $('seTextInput').value = ''; $('seTextInput').focus();
}
function seCancelText() { $('seTextControls').style.display = 'none'; }
function seConfirmText() {
    const t = $('seTextInput').value.trim(); if (!t) { toast('Введите текст'); return; }
    const layer = {
        type: 'text', text: t, x: seCanvas.width / 2 - 50, y: Math.round(seCanvas.height / 2),
        size: parseInt($('seTextSize').value), color: $('seTextColor').value,
        bg: $('seTextBg').checked, bgColor: $('seTextBgColor').value, bgAlpha: parseInt($('seTextBgAlpha').value)
    };
    seLayers.push(layer); _seActiveLayer = layer; seRedraw(); $('seTextControls').style.display = 'none';
    toast('Текст добавлен — перетащите или дважды кликните для редактирования');
}
function restoreTextControls() {
    $('seTextControls').innerHTML = `<input id="seTextInput" placeholder="Введите текст..." style="width:100%;background:var(--input-bg);border:1px solid var(--border);color:var(--text);padding:8px;border-radius:8px;font-size:14px;margin-bottom:6px">
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
    <label style="color:var(--text2);font-size:11px">Размер</label><input type="range" id="seTextSize" min="14" max="72" value="28" style="width:80px">
    <label style="color:var(--text2);font-size:11px">Цвет</label><input type="color" id="seTextColor" value="#ffffff" style="width:28px;height:28px;border:none;cursor:pointer">
    <label style="display:flex;align-items:center;gap:4px;color:var(--text2);font-size:11px;cursor:pointer"><input type="checkbox" id="seTextBg" checked> Подложка</label>
    <label style="color:var(--text2);font-size:11px">Цвет</label><input type="color" id="seTextBgColor" value="#000000" style="width:28px;height:28px;border:none;cursor:pointer">
    <label style="color:var(--text2);font-size:11px">Прозрачность</label><input type="range" id="seTextBgAlpha" min="0" max="100" value="60" style="width:70px"><span id="seTextBgAlphaVal" style="color:var(--text3);font-size:11px">60%</span>
    </div><div style="display:flex;gap:6px;margin-top:6px"><button class="btn btn-p" onclick="seConfirmText()" style="flex:1">Добавить текст</button><button class="btn btn-g" onclick="seCancelText()">Отмена</button></div>`;
    const a = $('seTextBgAlpha'); if (a) a.oninput = function () { $('seTextBgAlphaVal').textContent = this.value + '%'; };
}

// ─── Stickers ───
const seStickers = ['😊', '😂', '😍', '🔥', '❤️', '⭐', '✨', '🎉', '💯', '👍', '🥳', '💪', '🎁', '🏆', '👀', '🤔', '😎', '🥰', '😘', '🤝', '💕', '💔', '🌟', '🎊'];
function seAddSticker() {
    let h = '<div style="display:grid;grid-template-columns:repeat(6,1fr);gap:4px;padding:4px">';
    seStickers.forEach(s => { h += `<div style="font-size:28px;text-align:center;cursor:pointer;padding:6px;border-radius:8px" onmouseover="this.style.background='var(--bg3)'" onmouseout="this.style.background=''" onclick="sePlaceSticker('${s}')">${s}</div>`; });
    h += '</div><button class="btn btn-g" style="width:100%;margin-top:4px" onclick="seCancelStickerPick()">Отмена</button>';
    $('seTextControls').innerHTML = h; $('seTextControls').style.display = '';
}
function seCancelStickerPick() { $('seTextControls').style.display = 'none'; restoreTextControls(); }
function sePlaceSticker(emoji) {
    const sz = 64, c = document.createElement('canvas'); c.width = sz; c.height = sz;
    const ctx = c.getContext('2d'); ctx.font = `${sz - 8}px serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(emoji, sz / 2, sz / 2);
    const img = new Image();
    img.onload = () => {
        const layer = { type: 'sticker', img, x: seCanvas.width / 2 - 40, y: seCanvas.height / 2 - 40, w: 80, h: 80 };
        seLayers.push(layer); _seActiveLayer = layer; seRedraw();
        $('seTextControls').style.display = 'none'; restoreTextControls();
        toast('Стикер добавлен — перетащите мышкой');
    };
    img.src = c.toDataURL();
}

// ─── CROP ───
let _crop = { x: 0, y: 0, w: 0, h: 0, action: null, startMx: 0, startMy: 0, startCrop: null };
const HANDLE_SZ = 10;

function seCropToggle() {
    if (seCropping) { seCancelCrop(); return; }
    seCropping = true; _seActiveLayer = null;
    $('seCropControls').style.display = 'flex';
    _crop.w = Math.round(seCanvas.width * .7); _crop.h = Math.round(seCanvas.height * .7);
    _crop.x = Math.round((seCanvas.width - _crop.w) / 2); _crop.y = Math.round((seCanvas.height - _crop.h) / 2);
    seDrawCrop(); seCanvas.style.cursor = 'crosshair';
}
function seCancelCrop() {
    seCropping = false; $('seCropControls').style.display = 'none'; seCanvas.style.cursor = 'default'; seRedraw();
}
function seDrawCrop() {
    seRedraw(); const c = _crop, ctx = seCtx;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, 0, seCanvas.width, c.y);
    ctx.fillRect(0, c.y, c.x, c.h);
    ctx.fillRect(c.x + c.w, c.y, seCanvas.width - c.x - c.w, c.h);
    ctx.fillRect(0, c.y + c.h, seCanvas.width, seCanvas.height - c.y - c.h);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    ctx.strokeRect(c.x, c.y, c.w, c.h); ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1;
    for (let i = 1; i < 3; i++) {
        ctx.beginPath(); ctx.moveTo(c.x + c.w * i / 3, c.y); ctx.lineTo(c.x + c.w * i / 3, c.y + c.h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(c.x, c.y + c.h * i / 3); ctx.lineTo(c.x + c.w, c.y + c.h * i / 3); ctx.stroke();
    }
    ctx.fillStyle = '#fff'; const hs = HANDLE_SZ;
    [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h],
    [c.x + c.w / 2, c.y], [c.x + c.w / 2, c.y + c.h], [c.x, c.y + c.h / 2], [c.x + c.w, c.y + c.h / 2]].forEach(([hx, hy]) => {
        ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
    });
}
function cropHitTest(mx, my) {
    const c = _crop, hs = HANDLE_SZ * 1.5;
    if (Math.abs(mx - c.x) < hs && Math.abs(my - c.y) < hs) return 'tl';
    if (Math.abs(mx - c.x - c.w) < hs && Math.abs(my - c.y) < hs) return 'tr';
    if (Math.abs(mx - c.x) < hs && Math.abs(my - c.y - c.h) < hs) return 'bl';
    if (Math.abs(mx - c.x - c.w) < hs && Math.abs(my - c.y - c.h) < hs) return 'br';
    if (Math.abs(mx - c.x - c.w / 2) < hs && Math.abs(my - c.y) < hs) return 't';
    if (Math.abs(mx - c.x - c.w / 2) < hs && Math.abs(my - c.y - c.h) < hs) return 'b';
    if (Math.abs(mx - c.x) < hs && Math.abs(my - c.y - c.h / 2) < hs) return 'l';
    if (Math.abs(mx - c.x - c.w) < hs && Math.abs(my - c.y - c.h / 2) < hs) return 'r';
    if (mx > c.x && mx < c.x + c.w && my > c.y && my < c.y + c.h) return 'move';
    return null;
}
function cropDown(e) {
    if (!seCropping) return;
    const p = seMousePos(e), action = cropHitTest(p.x, p.y); if (!action) return;
    _crop.action = action; _crop.startMx = p.x; _crop.startMy = p.y;
    _crop.startCrop = { x: _crop.x, y: _crop.y, w: _crop.w, h: _crop.h }; e.preventDefault();
}
function cropMove(e) {
    if (!seCropping) return; const p = seMousePos(e);
    if (!_crop.action) {
        const hit = cropHitTest(p.x, p.y);
        const cur = { tl: 'nwse-resize', br: 'nwse-resize', tr: 'nesw-resize', bl: 'nesw-resize', t: 'ns-resize', b: 'ns-resize', l: 'ew-resize', r: 'ew-resize', move: 'move' };
        seCanvas.style.cursor = cur[hit] || 'crosshair'; return;
    }
    e.preventDefault();
    const dx = p.x - _crop.startMx, dy = p.y - _crop.startMy, s = _crop.startCrop, cw = seCanvas.width, ch = seCanvas.height, MIN = 30;
    if (_crop.action === 'move') {
        _crop.x = Math.max(0, Math.min(cw - _crop.w, s.x + dx)); _crop.y = Math.max(0, Math.min(ch - _crop.h, s.y + dy));
    } else {
        let nx = s.x, ny = s.y, nw = s.w, nh = s.h;
        if (_crop.action.includes('l')) { nx = s.x + dx; nw = s.w - dx; }
        if (_crop.action.includes('r')) nw = s.w + dx;
        if (_crop.action.includes('t')) { ny = s.y + dy; nh = s.h - dy; }
        if (_crop.action.includes('b')) nh = s.h + dy;
        if (nw < MIN) { if (_crop.action.includes('l')) nx = s.x + s.w - MIN; nw = MIN; }
        if (nh < MIN) { if (_crop.action.includes('t')) ny = s.y + s.h - MIN; nh = MIN; }
        if (nx < 0) { nw += nx; nx = 0; } if (ny < 0) { nh += ny; ny = 0; }
        if (nx + nw > cw) nw = cw - nx; if (ny + nh > ch) nh = ch - ny;
        _crop.x = nx; _crop.y = ny; _crop.w = nw; _crop.h = nh;
    }
    seDrawCrop();
}
function cropUp() { _crop.action = null; }
function seConfirmCrop() {
    const c = _crop; if (c.w < 30 || c.h < 30) { toast('Область слишком маленькая'); return; }
    seOriginalData = { width: seCanvas.width, height: seCanvas.height, data: seCtx.getImageData(0, 0, seCanvas.width, seCanvas.height) };
    seRedraw();
    const cropped = seCtx.getImageData(Math.round(c.x), Math.round(c.y), Math.round(c.w), Math.round(c.h));
    seCanvas.width = Math.round(c.w); seCanvas.height = Math.round(c.h); seCtx.putImageData(cropped, 0, 0);
    const tmp = new Image(); tmp.onload = () => { seImg = tmp; seLayers = []; seCancelCrop(); toast('Обрезано'); }; tmp.src = seCanvas.toDataURL();
}

// ─── Undo ───
function seUndo() {
    if (seLayers.length > 0) { seLayers.pop(); _seActiveLayer = null; seRedraw(); toast('Отменено'); }
    else if (seOriginalData) {
        seCanvas.width = seOriginalData.width; seCanvas.height = seOriginalData.height;
        seCtx.putImageData(seOriginalData.data, 0, 0);
        const tmp = new Image(); tmp.onload = () => { seImg = tmp; seOriginalData = null; toast('Обрезка отменена'); }; tmp.src = seCanvas.toDataURL();
    } else toast('Нечего отменять');
}

// ─── Publish ───
$('sePublish').onclick = async () => {
    if (!seCanvas) { toast('Сначала выберите изображение'); return; }
    if (seCropping) seCancelCrop();
    _seActiveLayer = null; seRedraw(); // clear selection border
    seCanvas.toBlob(async blob => {
        const fd = new FormData();
        fd.append('image', blob, 'story.png');
        fd.append('caption', $('seCaption').value);
        fd.append('duration_hours', $('seDuration').value);
        try {
            const d = await (await fetch('/stories/add', { method: 'POST', body: fd })).json();
            if (d.success) { closeM('moStory'); storyEditorReset(); loadStories(); toast('История опубликована'); }
            else toast(d.message || 'Ошибка');
        } catch (e) { toast('Ошибка публикации'); }
    }, 'image/png');
};
