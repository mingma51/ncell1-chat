/* ==========================================================
   Ncell1 Chat - app.js
   Firebase Realtime Database + plain JavaScript (no backend)
   ========================================================== */
(() => {
  'use strict';

  /* ---------- small helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isPlaceholder = (v) => !v || /PASTE|YOUR_/i.test(v);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
  };
  const hueOf = (str) => { let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const timeStr = (ts) => new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  /* ---------- firebase init ---------- */
  let db = null;
  const fbReady = (() => {
    try {
      if (typeof firebase === 'undefined' || typeof firebaseConfig === 'undefined') return false;
      if (isPlaceholder(firebaseConfig.apiKey) || isPlaceholder(firebaseConfig.databaseURL)) return false;
      firebase.initializeApp(firebaseConfig);
      db = firebase.database();
      return true;
    } catch (e) { console.error('Firebase init failed', e); return false; }
  })();
  const SV = () => firebase.database.ServerValue.TIMESTAMP;
  const AI = (typeof AI_CONFIG !== 'undefined') ? AI_CONFIG : {};

  /* ---------- identity ---------- */
  let uid = store.get('n1_uid', '');
  if (!uid) { uid = 'u' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); store.set('n1_uid', uid); }

  /* ---------- state ---------- */
  let room = null, roomRef = null, myName = '';
  let listeners = [];
  let users = {}, delivered = {}, seen = {};
  const msgs = new Map();
  let recent = [];
  let lastDay = '';
  let latestOtherTs = 0, deliveredSent = 0, seenSent = 0, deliverTimer = null;
  let serverOffset = 0;
  let typingTimer = null, lastTypingWrite = 0;

  /* ---------- element refs ---------- */
  const el = {
    home: $('#homeView'), roomView: $('#roomView'),
    messages: $('#messages'), typingBar: $('#typingBar'), input: $('#msgInput'),
    emojiPanel: $('#emojiPanel'), userList: $('#userList'), usersCount: $('#usersCount'),
    roomTitle: $('#roomTitle'), roomSub: $('#roomSub'), connBar: $('#connBar'),
    backdrop: $('#panelBackdrop'), toast: $('#toast'), lightbox: $('#lightbox'),
    botMessages: $('#botMessages'), botInput: $('#botInput'), botTyping: $('#botTyping')
  };

  /* ---------- toast, modal ---------- */
  let toastTimer;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2400);
  }
  const showModal = (id) => $('#' + id).classList.add('show');
  const hideModal = (id) => $('#' + id).classList.remove('show');

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; }
    catch {
      const ta = document.createElement('textarea');
      ta.value = t; ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { /* ignore */ }
      ta.remove();
      return ok;
    }
  }
  const joinLink = (code) => `${location.origin}${location.pathname}?room=${code}`;

  /* ---------- theme ---------- */
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    store.set('n1_theme', t);
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#242526' : '#1877f2');
    $$('.theme-btn').forEach((b) => (b.textContent = t === 'dark' ? '☀️' : '🌙'));
  }
  function toggleTheme() {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  }

  /* ---------- name dialog ---------- */
  function askName(subtitle) {
    return new Promise((resolve) => {
      const input = $('#nameInput');
      input.value = store.get('n1_name', '');
      $('#nameSub').textContent = subtitle || 'Chat ma yehi naam dekhinchha.';
      showModal('nameModal');
      setTimeout(() => input.focus(), 120);
      const finish = (val) => { hideModal('nameModal'); input.onkeydown = null; resolve(val); };
      const go = () => {
        const v = input.value.trim().slice(0, 24);
        if (!v) { input.classList.add('shake'); setTimeout(() => input.classList.remove('shake'), 400); return; }
        store.set('n1_name', v);
        finish(v);
      };
      $('#nameGo').onclick = go;
      $('#nameCancel').onclick = () => finish(null);
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
    });
  }

  /* ---------- room code helpers ---------- */
  const genCode = () => String(Math.floor(100000 + Math.random() * 900000));
  function parseCode(raw) {
    raw = (raw || '').trim();
    try {
      const u = new URL(raw);
      const r = u.searchParams.get('room');
      if (r && /^\d{6}$/.test(r)) return r;
    } catch { /* not a URL */ }
    const digits = raw.replace(/[\s-]/g, '');
    if (/^\d{6}$/.test(digits)) return digits;
    const m = raw.match(/\b\d{6}\b/);
    return m ? m[0] : null;
  }
  const requireConfig = () => {
    if (fbReady) return true;
    toast('Pahile firebase-config.js ma config paste garnus');
    return false;
  };
  const dbError = (e) => {
    console.error(e);
    const m = String(e && e.message || e);
    toast(/permission/i.test(m) ? 'Permission denied: Firebase Rules check garnus' : 'Firebase error: config/rules check garnus');
  };

  /* ---------- create / join ---------- */
  let createdCode = null;
  async function createRoom() {
    if (!requireConfig()) return;
    const btn = $('#createBtn');
    btn.disabled = true;
    try {
      let code, tries = 0;
      do {
        code = genCode();
        const s = await db.ref('rooms/' + code + '/meta').once('value');
        if (!s.exists()) break;
      } while (++tries < 10);
      await db.ref('rooms/' + code + '/meta').set({ createdAt: SV(), createdBy: uid });
      createdCode = code;
      $('#createdCode').textContent = code;
      $('#createdLink').textContent = joinLink(code);
      $('#shareBtn').classList.toggle('hidden', !navigator.share);
      showModal('createdModal');
    } catch (e) { dbError(e); }
    btn.disabled = false;
  }

  async function startCreated() {
    hideModal('createdModal');
    const name = await askName('Room: ' + createdCode);
    if (name) enterRoom(createdCode, name);
  }

  async function joinRoom(raw) {
    if (!requireConfig()) return;
    const code = parseCode(raw);
    if (!code) { toast('6-digit Room Code ya sahi link halnus'); return; }
    try {
      const s = await db.ref('rooms/' + code + '/meta').once('value');
      if (!s.exists()) { toast('Yo room bhetiyena: ' + code); return; }
    } catch (e) { dbError(e); return; }
    const name = await askName('Room ' + code + ' ma join garna naam lekhnus');
    if (name) enterRoom(code, name);
  }

  /* ---------- enter / leave room ---------- */
  function listen(ref, ev, fn) { ref.on(ev, fn); listeners.push(() => ref.off(ev, fn)); }

  function enterRoom(code, name) {
    leaveRoom(true);
    room = code; myName = name; roomRef = db.ref('rooms/' + code);
    users = {}; delivered = {}; seen = {}; recent = []; lastDay = '';
    latestOtherTs = 0; deliveredSent = 0; seenSent = 0;
    msgs.clear();
    el.messages.innerHTML = '';
    el.typingBar.innerHTML = '';

    el.home.classList.add('hidden');
    el.roomView.classList.remove('hidden');
    el.roomTitle.textContent = 'Room ' + code;
    $('#panelCode').textContent = code;
    history.replaceState(null, '', joinLink(code));

    listen(db.ref('.info/serverTimeOffset'), 'value', (s) => { serverOffset = s.val() || 0; });

    listen(db.ref('.info/connected'), 'value', (s) => {
      if (s.val() !== true) { el.connBar.classList.remove('hidden'); return; }
      el.connBar.classList.add('hidden');
      const u = roomRef.child('users/' + uid);
      u.onDisconnect().update({ online: false, lastSeen: SV() });
      u.update({ name: myName, online: true, lastSeen: SV() });
      roomRef.child('typing/' + uid).onDisconnect().remove();
    });

    listen(roomRef.child('users'), 'value', (s) => { users = s.val() || {}; renderUsers(); updateTicks(); });
    listen(roomRef.child('delivered'), 'value', (s) => { delivered = s.val() || {}; updateTicks(); });
    listen(roomRef.child('seen'), 'value', (s) => { seen = s.val() || {}; updateTicks(); });
    listen(roomRef.child('typing'), 'value', (s) => renderTyping(s.val() || {}));

    const q = roomRef.child('messages').limitToLast(200);
    listen(q, 'child_added', (s) => onMessage(s.key, s.val()));
    listen(q, 'child_changed', (s) => onMessageChanged(s.key, s.val()));

    // "joined" notice (skip if we just joined in the last 2 minutes)
    const k = 'n1_join_' + code;
    if (Date.now() - Number(store.get(k, '0')) > 120000) {
      roomRef.child('messages').push({ uid, name: myName, type: 'system', text: myName + ' joined the room', ts: SV() });
    }
    store.set(k, String(Date.now()));

    setTimeout(() => el.input.focus(), 150);
  }

  function leaveRoom(silent) {
    if (!roomRef) return;
    stopTyping();
    try { roomRef.child('users/' + uid).update({ online: false, lastSeen: SV() }); } catch { /* ignore */ }
    listeners.forEach((off) => off());
    listeners = [];
    roomRef = null; room = null;
    closePanels(); hideEmoji();
    if (!silent) {
      el.roomView.classList.add('hidden');
      el.home.classList.remove('hidden');
      history.replaceState(null, '', location.pathname);
    }
  }

  /* ---------- rendering messages ---------- */
  const isNearBottom = () => el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < 140;
  const scrollBottom = (box = el.messages) => { box.scrollTop = box.scrollHeight; };

  function fmt(text) {
    let s = esc(text);
    s = s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    return s.replace(/\n/g, '<br>');
  }

  function buildMessage(m, mine) {
    const row = document.createElement('div');
    if (m.type === 'system') {
      row.className = 'msg system';
      row.innerHTML = '<span>' + esc(m.text) + '</span>';
      return row;
    }
    const isBot = m.uid === 'bot' || m.type === 'bot';
    row.className = 'msg ' + (mine ? 'mine' : isBot ? 'bot' : 'other');
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.style.setProperty('--h', hueOf(m.uid || m.name));

    const sender = document.createElement('div');
    sender.className = 'sender';
    sender.textContent = (isBot ? '🤖 ' : '') + (m.name || 'User');
    bubble.appendChild(sender);

    if (m.type === 'image' && typeof m.image === 'string' && m.image.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.className = 'msg-img'; img.loading = 'lazy'; img.alt = 'Photo'; img.src = m.image;
      bubble.appendChild(img);
    } else {
      const t = document.createElement('div');
      t.className = 'text';
      t.innerHTML = fmt(m.text);
      bubble.appendChild(t);
    }

    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.innerHTML = '<span class="time">' + timeStr(m.ts) + '</span>' + (mine ? '<span class="tick">✓</span>' : '');
    bubble.appendChild(meta);
    row.appendChild(bubble);
    return row;
  }

  function onMessage(key, m) {
    if (!m || msgs.has(key)) return;
    const mine = m.uid === uid;
    const stick = isNearBottom() || mine;

    const day = new Date(m.ts || Date.now()).toDateString();
    if (day !== lastDay) {
      lastDay = day;
      const d = document.createElement('div');
      d.className = 'day';
      const today = new Date().toDateString();
      d.innerHTML = '<span>' + (day === today ? 'Today' : new Date(m.ts || Date.now()).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })) + '</span>';
      el.messages.appendChild(d);
    }

    const node = buildMessage(m, mine);
    el.messages.appendChild(node);
    msgs.set(key, { node, m, mine, tick: node.querySelector('.tick'), time: node.querySelector('.time') });

    if (m.type !== 'system') {
      recent.push({ name: m.name, text: m.type === 'image' ? '[photo]' : m.text });
      if (recent.length > 30) recent.shift();
      if (!mine) {
        latestOtherTs = Math.max(latestOtherTs, Number(m.ts) || 0);
        queueDelivered();
        markSeen();
      }
    }
    updateTicks();
    if (stick) scrollBottom();
  }

  function onMessageChanged(key, m) {
    const rec = msgs.get(key);
    if (!rec || !m) return;
    rec.m = m;
    if (rec.time) rec.time.textContent = timeStr(m.ts);
    updateTicks();
  }

  /* ---------- delivered / seen ticks ---------- */
  function queueDelivered() {
    clearTimeout(deliverTimer);
    deliverTimer = setTimeout(() => {
      if (roomRef && latestOtherTs > deliveredSent) {
        deliveredSent = latestOtherTs;
        roomRef.child('delivered/' + uid).set(latestOtherTs);
      }
    }, 250);
  }
  function markSeen() {
    if (!roomRef || document.visibilityState !== 'visible') return;
    if (latestOtherTs > seenSent) {
      seenSent = latestOtherTs;
      roomRef.child('seen/' + uid).set(latestOtherTs);
    }
  }
  function tickState(ts) {
    const others = Object.keys(users).filter((k) => k !== uid);
    if (!others.length) return 'sent';
    if (others.some((k) => (seen[k] || 0) >= ts)) return 'seen';
    if (others.some((k) => (delivered[k] || 0) >= ts)) return 'delivered';
    return 'sent';
  }
  function updateTicks() {
    msgs.forEach((rec) => {
      if (!rec.mine || !rec.tick) return;
      const st = tickState(Number(rec.m.ts) || 0);
      rec.tick.textContent = st === 'sent' ? '✓' : '✓✓';
      rec.tick.className = 'tick ' + st;
      rec.tick.title = st === 'seen' ? 'Seen' : st === 'delivered' ? 'Delivered' : 'Sent';
    });
  }

  /* ---------- users panel ---------- */
  function renderUsers() {
    const arr = Object.entries(users).map(([id, u]) => ({ id, ...u }));
    arr.sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0) || String(a.name).localeCompare(String(b.name)));
    const online = arr.filter((u) => u.online).length;
    el.usersCount.textContent = online;
    el.roomSub.textContent = online + ' online • ' + arr.length + ' joined';

    el.userList.innerHTML = '';
    const botLi = document.createElement('li');
    botLi.className = 'clickable';
    botLi.innerHTML = '<div class="avatar" style="background:var(--bot-bg);font-size:20px">🤖<span class="dot on"></span></div><div><div class="u-name">Ncell1 Bot</div><div class="u-sub">AI • tap garera private chat</div></div>';
    botLi.onclick = () => { closePanels(); openBot(); };
    el.userList.appendChild(botLi);

    arr.forEach((u) => {
      const li = document.createElement('li');
      if (!u.online) li.className = 'offline';
      const av = document.createElement('div');
      av.className = 'avatar';
      av.style.setProperty('--h', hueOf(u.id));
      av.textContent = (u.name || '?').trim().charAt(0).toUpperCase();
      const dot = document.createElement('span');
      dot.className = 'dot' + (u.online ? ' on' : '');
      av.appendChild(dot);
      const info = document.createElement('div');
      const n = document.createElement('div');
      n.className = 'u-name';
      n.textContent = (u.name || 'User') + (u.id === uid ? ' (You)' : '');
      const sub = document.createElement('div');
      sub.className = 'u-sub';
      sub.textContent = u.online ? 'Online' : 'Offline';
      info.append(n, sub);
      li.append(av, info);
      el.userList.appendChild(li);
    });
  }

  /* ---------- typing indicator ---------- */
  function onTyping() {
    if (!roomRef) return;
    const now = Date.now();
    if (now - lastTypingWrite > 2000) {
      lastTypingWrite = now;
      roomRef.child('typing/' + uid).set({ name: myName, ts: SV() });
    }
    clearTimeout(typingTimer);
    typingTimer = setTimeout(stopTyping, 3000);
  }
  function stopTyping() {
    clearTimeout(typingTimer);
    lastTypingWrite = 0;
    if (roomRef) roomRef.child('typing/' + uid).remove();
  }
  function renderTyping(data) {
    const now = Date.now() + serverOffset;
    const list = Object.entries(data)
      .filter(([id, v]) => id !== uid && v && (!v.ts || now - v.ts < 20000))
      .map(([id, v]) => ({ id, name: v.name || 'Someone' }));
    if (!list.length) { el.typingBar.innerHTML = ''; return; }
    const dots = '<span class="dots"><i></i><i></i><i></i></span>';
    let txt;
    if (list.some((x) => x.id === 'bot')) txt = '🤖 Ncell1 Bot is thinking';
    else if (list.length === 1) txt = esc(list[0].name) + ' is typing';
    else if (list.length === 2) txt = esc(list[0].name) + ' and ' + esc(list[1].name) + ' are typing';
    else txt = 'Several people are typing';
    el.typingBar.innerHTML = txt + dots;
    if (isNearBottom()) scrollBottom();
  }

  /* ---------- sending ---------- */
  function autoGrow(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 120) + 'px'; }

  function sendMessage() {
    const text = el.input.value.trim();
    if (!text || !roomRef) return;
    el.input.value = '';
    autoGrow(el.input);
    stopTyping();
    hideEmoji();
    roomRef.child('messages').push({ uid, name: myName, type: 'text', text: text.slice(0, 2000), ts: SV() }).catch(dbError);
    const m = text.match(/^\/ai(?:\s+([\s\S]+))?$/i);
    if (m) {
      if (m[1] && m[1].trim()) askRoomBot(m[1].trim());
      else toast('Use: /ai tapai ko prashna');
    }
    el.input.focus();
  }

  /* ---------- image sending ---------- */
  function compressImage(file, max = 900) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        let w = img.width, h = img.height;
        const s = Math.min(1, max / Math.max(w, h));
        w = Math.round(w * s); h = Math.round(h * s);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        let q = 0.72, out = c.toDataURL('image/jpeg', q);
        while (out.length > 700000 && q > 0.3) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
        resolve(out);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image padhna sakiyena')); };
      img.src = url;
    });
  }
  async function sendImage(file) {
    if (!file || !roomRef) return;
    if (!file.type.startsWith('image/')) { toast('Image file matra pathaunus'); return; }
    toast('Photo pathaudai…');
    try {
      const data = await compressImage(file);
      await roomRef.child('messages').push({ uid, name: myName, type: 'image', image: data, text: '', ts: SV() });
    } catch (e) { toast('Photo pathauna sakiyena'); console.error(e); }
  }

  /* ---------- emoji picker ---------- */
  const EMOJIS = ('😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😗 😋 😛 😜 🤪 🤗 🤔 🤨 😐 😑 😶 🙄 😏 😴 😪 😌 😎 🤓 🥳 😢 😭 😤 😡 🤬 😱 😨 😰 😓 🤯 😳 🥺 🤤 😷 🤒 🤕 🤮 🥶 🥵 👋 👍 👎 👏 🙌 🙏 💪 ✌️ 🤞 🤝 👌 🤟 🫶 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💖 💯 🔥 ✨ ⭐ 🌟 🎉 🎊 🎁 🎂 🍕 🍔 🍟 🍜 🍛 🍚 ☕ 🍵 🍺 🍎 🍌 🥭 ⚽ 🏏 🎮 🎵 🎶 📷 💻 📱 🚗 🏍️ ✈️ 🏔️ 🌸 🌼 🌞 🌙 ⛅ 🌧️ 🐶 🐱 🐼 🐯 🦁 🐮 🐒 🐘 🇳🇵 ✅ ❌ ❓ ❗ 👀 🤖 😈 👻 💩').split(' ');
  function buildEmoji() {
    el.emojiPanel.innerHTML = '';
    EMOJIS.forEach((e) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = e;
      b.onclick = () => insertAtCaret(el.input, e);
      el.emojiPanel.appendChild(b);
    });
  }
  function insertAtCaret(t, str) {
    const s = t.selectionStart ?? t.value.length, e = t.selectionEnd ?? t.value.length;
    t.value = t.value.slice(0, s) + str + t.value.slice(e);
    const pos = s + str.length;
    t.setSelectionRange(pos, pos);
    autoGrow(t); onTyping();
  }
  const hideEmoji = () => el.emojiPanel.classList.add('hidden');
  const toggleEmoji = () => el.emojiPanel.classList.toggle('hidden');

  /* ---------- AI (Gemini) ---------- */
  const BOT_SYSTEM = 'You are "Ncell1 Bot", a friendly AI assistant inside a chat app called Ncell1 Chat, made for people in Nepal. ' +
    'Always reply in a friendly mix of Nepali and English (natural Nepali + simple English words). ' +
    'If the user writes Roman Nepali (e.g. "k xa"), reply mostly in Roman Nepali mixed with English; if they write Devanagari, reply in Devanagari mixed with English; if they write English, reply in simple English with a little Nepali flavour. ' +
    'Keep answers short (2-6 sentences), clear and correct. Use a few emojis. If you are not sure about a fact, say so honestly. Do not use headings or long lists.';

  async function callGemini(contents) {
    if (isPlaceholder(AI.apiKey)) {
      return '⚠️ AI key set gareko chaina. firebase-config.js ma Gemini API key halnus, ani feri /ai try garnus 🙏';
    }
    const model = AI.model || 'gemini-2.5-flash';
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(AI.apiKey);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: BOT_SYSTEM }] },
        contents,
        generationConfig: { temperature: 0.8, maxOutputTokens: 2048 }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || ('HTTP ' + res.status));
    const parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    const text = (parts || []).map((p) => p.text || '').join('').trim();
    return text || 'Hajur, male yo bujhina 😅 feri sodhnus la!';
  }
  const friendlyErr = (e) => '😅 Sorry, AI ma problem aayo. Pachhi feri try garnus.\n(' + String(e.message || e).slice(0, 120) + ')';

  async function askRoomBot(question) {
    const r = roomRef;
    if (!r) return;
    const botTyping = r.child('typing/bot');
    botTyping.set({ name: 'Ncell1 Bot', ts: SV() });
    botTyping.onDisconnect().remove();

    const ctx = recent.slice(0, -1).slice(-8).map((x) => x.name + ': ' + x.text).join('\n');
    const prompt = (ctx ? 'Recent room chat (for context only):\n' + ctx + '\n\n' : '') + myName + ' asks: ' + question;
    let reply;
    try { reply = await callGemini([{ role: 'user', parts: [{ text: prompt }] }]); }
    catch (e) { reply = friendlyErr(e); }

    try {
      await r.child('messages').push({ uid: 'bot', name: 'Ncell1 Bot', type: 'bot', text: reply.slice(0, 3000), askedBy: uid, ts: SV() });
    } catch (e) { dbError(e); }
    botTyping.remove();
    botTyping.onDisconnect().cancel();
  }

  /* ---------- private chat with bot ---------- */
  let botHist = [];
  try { botHist = JSON.parse(store.get('n1_bothist', '[]')) || []; } catch { botHist = []; }
  let botBusy = false;

  function renderBot() {
    el.botMessages.innerHTML = '';
    if (!botHist.length) {
      el.botMessages.innerHTML = '<div class="bot-empty">🤖<br><b>Namaste!</b> Ma Ncell1 Bot.<br>Mero sanga private ma jun sukai kura sodhnus — arule dekhdainan.</div>';
      return;
    }
    botHist.forEach((h) => {
      const mine = h.role === 'user';
      const row = document.createElement('div');
      row.className = 'msg ' + (mine ? 'mine' : 'bot');
      const b = document.createElement('div');
      b.className = 'bubble';
      const t = document.createElement('div');
      t.className = 'text';
      t.innerHTML = fmt(h.text);
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = timeStr(h.ts);
      b.append(t, meta);
      row.appendChild(b);
      el.botMessages.appendChild(row);
    });
    scrollBottom(el.botMessages);
  }
  const saveBot = () => store.set('n1_bothist', JSON.stringify(botHist.slice(-40)));

  async function sendBotPrivate() {
    const text = el.botInput.value.trim();
    if (!text || botBusy) return;
    el.botInput.value = ''; autoGrow(el.botInput);
    botHist.push({ role: 'user', text, ts: Date.now() });
    renderBot();
    botBusy = true;
    el.botTyping.innerHTML = '🤖 Ncell1 Bot is thinking<span class="dots"><i></i><i></i><i></i></span>';
    const contents = botHist.slice(-12).map((h) => ({ role: h.role === 'user' ? 'user' : 'model', parts: [{ text: h.text }] }));
    try {
      const reply = await callGemini(contents);
      botHist.push({ role: 'model', text: reply, ts: Date.now() });
      saveBot();
    } catch (e) {
      botHist.push({ role: 'model', text: friendlyErr(e), ts: Date.now() });
      botHist.splice(-2, 2); // do not keep failed turn in history
      const row = document.createElement('div');
      row.className = 'msg bot';
      row.innerHTML = '<div class="bubble"><div class="text">' + fmt(friendlyErr(e)) + '</div></div>';
      renderBot();
      el.botMessages.appendChild(row);
      scrollBottom(el.botMessages);
    }
    botBusy = false;
    el.botTyping.innerHTML = '';
    if (botHist.length) renderBot();
  }

  /* ---------- panels ---------- */
  function openPanel(id) {
    closePanels();
    $('#' + id).classList.add('open');
    el.backdrop.classList.add('show');
  }
  function closePanels() {
    $$('.panel').forEach((p) => p.classList.remove('open'));
    el.backdrop.classList.remove('show');
  }
  function openBot() {
    openPanel('botPanel');
    renderBot();
    setTimeout(() => el.botInput.focus(), 280);
  }

  /* ---------- wire up events ---------- */
  function bind() {
    $$('.theme-btn').forEach((b) => b.addEventListener('click', toggleTheme));

    $('#createBtn').addEventListener('click', createRoom);
    $('#joinToggleBtn').addEventListener('click', () => {
      $('#joinPanel').classList.toggle('hidden');
      if (!$('#joinPanel').classList.contains('hidden')) $('#joinInput').focus();
    });
    $('#joinGo').addEventListener('click', () => joinRoom($('#joinInput').value));
    $('#joinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(e.target.value); });

    $('#startBtn').addEventListener('click', startCreated);
    $('#createdClose').addEventListener('click', () => hideModal('createdModal'));
    $('#copyCodeBtn').addEventListener('click', async () => toast((await copyText(createdCode)) ? 'Code copy bhayo ✅' : 'Copy hudaina'));
    $('#copyCreatedLink').addEventListener('click', async () => toast((await copyText(joinLink(createdCode))) ? 'Link copy bhayo ✅' : 'Copy hudaina'));
    $('#shareBtn').addEventListener('click', () => {
      navigator.share({ title: 'Ncell1 Chat', text: 'Ncell1 Chat ma join garnus! Room Code: ' + createdCode, url: joinLink(createdCode) }).catch(() => {});
    });

    $('#leaveBtn').addEventListener('click', () => leaveRoom(false));
    $('#leaveRoomBtn').addEventListener('click', () => leaveRoom(false));
    $('#copyLinkBtn').addEventListener('click', async () => toast((await copyText(joinLink(room))) ? 'Join link copy bhayo ✅' : 'Copy hudaina'));
    $('#copyLink2').addEventListener('click', async () => toast((await copyText(joinLink(room))) ? 'Join link copy bhayo ✅' : 'Copy hudaina'));
    $('#copyCode2').addEventListener('click', async () => toast((await copyText(room)) ? 'Room code copy bhayo ✅' : 'Copy hudaina'));
    $('#usersBtn').addEventListener('click', () => openPanel('usersPanel'));
    $('#botBtn').addEventListener('click', openBot);
    $$('[data-close-panel]').forEach((b) => b.addEventListener('click', closePanels));
    el.backdrop.addEventListener('click', closePanels);

    $('#botClear').addEventListener('click', () => { botHist = []; saveBot(); renderBot(); });
    $('#botSend').addEventListener('click', sendBotPrivate);
    el.botInput.addEventListener('input', () => autoGrow(el.botInput));
    el.botInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendBotPrivate(); }
    });

    $('#sendBtn').addEventListener('click', sendMessage);
    el.input.addEventListener('input', () => { autoGrow(el.input); if (el.input.value.trim()) onTyping(); else stopTyping(); });
    el.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
    });
    el.input.addEventListener('focus', hideEmoji);
    $('#emojiBtn').addEventListener('click', toggleEmoji);
    $('#imgBtn').addEventListener('click', () => $('#fileInput').click());
    $('#fileInput').addEventListener('change', (e) => { sendImage(e.target.files[0]); e.target.value = ''; });

    el.messages.addEventListener('click', (e) => {
      if (e.target.classList.contains('msg-img')) {
        $('img', el.lightbox).src = e.target.src;
        el.lightbox.classList.add('show');
      }
    });
    el.lightbox.addEventListener('click', () => el.lightbox.classList.remove('show'));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closePanels(); hideEmoji(); el.lightbox.classList.remove('show'); }
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') markSeen(); });
    window.addEventListener('focus', markSeen);
    window.addEventListener('pagehide', () => { try { stopTyping(); } catch { /* ignore */ } });
    // close emoji panel when tapping elsewhere
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#emojiPanel') && !e.target.closest('#emojiBtn')) hideEmoji();
    });
  }

  /* ---------- start ---------- */
  function init() {
    applyTheme(store.get('n1_theme', window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    buildEmoji();
    bind();
    if (!fbReady) $('#configWarn').classList.remove('hidden');

    // opened from a shared join link: ?room=123456
    const r = new URLSearchParams(location.search).get('room');
    if (r && /^\d{6}$/.test(r)) {
      $('#joinPanel').classList.remove('hidden');
      $('#joinInput').value = r;
      if (fbReady) joinRoom(r);
    }
  }
  init();
})();
