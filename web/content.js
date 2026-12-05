// GEMFLOW Web — runs on gemini.google.com. Keeps chats small: size meter, auto /gemflow prefix,
// brief checkpoint, send block when a chat is too big, one-click handoff into a fresh chat.
// Every DOM lookup goes through SEL so a Gemini page change needs only one fix. Fails silently, never breaks the page.
(() => {
  const C = self.GEMFLOW_CORE;
  if (!C || window.__gemflowWeb) return;
  window.__gemflowWeb = true;

  const SEL = {
    input: ['rich-textarea [contenteditable="true"]', '.ql-editor[contenteditable="true"]', 'div[contenteditable="true"][role="textbox"]', 'textarea'],
    send: ['button[aria-label*="Send" i]', 'button.send-button', 'button[data-test-id="send-button"]'],
    stop: ['button[aria-label*="Stop" i]'],
    user: ['user-query', '[data-test-id="user-query"]', '.user-query'],
    model: ['model-response', '[data-test-id="model-response"]', '.model-response'],
    code: ['pre', 'code-block']
  };
  const q = (list, root = document) => { for (const s of list) { const e = root.querySelector(s); if (e) return e; } return null; };
  const qa = (list, root = document) => { for (const s of list) { const e = root.querySelectorAll(s); if (e.length) return [...e]; } return []; };
  const visible = e => e && e.offsetParent !== null;

  // ---------- storage ----------
  const local = chrome.storage.local, sync = chrome.storage.sync;
  let cfg = { ...C.DEFAULTS };
  let db = { chats: {}, stats: { handoffs: 0, blocks: 0, checkpoints: 0, prefixes: 0, saved: 0, messages: 0 }, briefs: [], pending: null, lineage: null };
  const save = () => {
    const ids = Object.keys(db.chats);                     // keep the newest 200 chats only
    if (ids.length > 200) for (const id of ids.slice(0, ids.length - 200)) delete db.chats[id];
    return local.set({ gemflow: db }).catch(() => { });
  };
  Promise.all([sync.get('gemflowCfg'), local.get('gemflow')]).then(([a, b]) => {
    cfg = { ...C.DEFAULTS, ...(a.gemflowCfg || {}) };
    if (b.gemflow) db = { ...db, ...b.gemflow, stats: { ...db.stats, ...(b.gemflow.stats || {}) } };
    tick();
  }).catch(() => { });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'sync' && ch.gemflowCfg) { cfg = { ...C.DEFAULTS, ...ch.gemflowCfg.newValue }; tick(); }
    if (area === 'local' && ch.gemflow && ch.gemflow.newValue && ch.gemflow.newValue._reset) { db = { ...ch.gemflow.newValue }; delete db._reset; tick(); }
  });

  // ---------- page reading ----------
  function measure() {
    const users = qa(SEL.user), models = qa(SEL.model);
    const chars = [...users, ...models].reduce((n, e) => n + (e.innerText || '').length, 0);
    return { tokens: C.estimateTokens(chars), messages: users.length, models };
  }
  const inputEl = () => q(SEL.input);
  const inputText = el => el ? (el.value !== undefined ? el.value : el.innerText || '').trim() : '';
  const sendBtn = () => qa(SEL.send).find(visible) || q(SEL.send);
  const chatKey = () => C.chatIdFromUrl(location.href);
  const chatState = () => { const id = chatKey(); return id ? (db.chats[id] = db.chats[id] || {}) : {}; };

  function setInput(el, text, atStart) {
    el.focus();
    if (el.value !== undefined) {
      el.value = atStart ? text + el.value : text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const sel = getSelection(), r = document.createRange();
    r.selectNodeContents(el);
    if (atStart) r.collapse(true);
    sel.removeAllRanges(); sel.addRange(r);
    if (!document.execCommand('insertText', false, text)) {   // fallback for editors that ignore execCommand
      el.textContent = atStart ? text + el.textContent : text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
    }
  }
  const sendText = text => new Promise(res => {
    const el = inputEl(); if (!el) return res(false);
    setInput(el, text, false);
    setTimeout(() => { const b = sendBtn(); if (b && !b.disabled) { bypass = true; b.click(); bypass = false; res(true); } else res(false); }, 300);
  });

  // Wait for a new reply to finish: a reply was added, no Stop button, text stable for 2.5s.
  function waitForReply(before, timeout = 180000) {
    return new Promise(res => {
      const t0 = Date.now(); let last = '', stableSince = Date.now();
      const iv = setInterval(() => {
        const models = qa(SEL.model), cur = models[models.length - 1];
        const txt = cur ? cur.innerText : '';
        if (txt !== last) { last = txt; stableSince = Date.now(); }
        const done = models.length > before && !qa(SEL.stop).some(visible) && Date.now() - stableSince > 2500 && txt.length > 0;
        if (done || Date.now() - t0 > timeout) { clearInterval(iv); res(done ? cur : null); }
      }, 500);
    });
  }

  // ---------- actions ----------
  async function handoff() {
    const m = measure();
    toast('Asking Gemini for the handoff block…');
    if (!(await sendText('handoff'))) return toast('Could not send. Type "handoff" yourself, then press Handoff again.');
    const reply = await waitForReply(m.models.length);
    if (!reply) return toast('No reply yet. When it finishes, press Handoff again.');
    const blocks = qa(SEL.code, reply).map(e => e.innerText);
    const brief = C.pickHandoff(blocks, reply.innerText);
    db.briefs = [{ at: Date.now(), title: (brief.split('\n').find(l => l.trim()) || 'brief').slice(0, 60), text: brief }, ...(db.briefs || [])].slice(0, 20);
    db.pending = { brief, fromTokens: m.tokens };
    db.stats.handoffs++;
    await save();
    try { await navigator.clipboard.writeText(brief); } catch { }
    location.href = 'https://gemini.google.com/app';
  }

  function checkpoint() {
    const s = chatState(); s.checkpointDone = true; db.stats.checkpoints++; save();
    sendText('brief'); tick();
  }
  function sendAnyway() {
    const s = chatState(); s.overrideAt = measure().tokens; save(); tick();
    toast('Sending allowed. GEMFLOW will ask again if the chat grows another ' + C.fmt(cfg.rearmEvery) + '.');
  }

  // ---------- send interception (capture phase, before Gemini sees it) ----------
  let bypass = false, lastSend = 0;
  function onSendAttempt(ev) {
    if (bypass || !cfg.enabled) return;
    const m = measure(), s = chatState(), r = C.evaluate(m.tokens, s, cfg);
    if (r.blocked) {
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (!s.blockCounted) { s.blockCounted = true; db.stats.blocks++; save(); }
      ui.flash(); return;
    }
    if (Date.now() - lastSend < 800) return;              // Enter + click for the same message
    lastSend = Date.now();
    const el = inputEl();
    if (cfg.autoPrefix && m.messages === 0 && el && cfg.prefix.trim() && !inputText(el).startsWith(cfg.prefix.trim())) {
      setInput(el, cfg.prefix, true); db.stats.prefixes++;
    }
    db.stats.messages++;
    if (s.from) db.stats.saved += C.savedPerMessage(s.from, m.tokens);
    save();
  }
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Enter' || ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || ev.isComposing) return;
    const el = inputEl(); if (el && (ev.target === el || el.contains(ev.target))) onSendAttempt(ev);
  }, true);
  document.addEventListener('click', ev => {
    const b = sendBtn(); if (b && (ev.target === b || b.contains(ev.target))) onSendAttempt(ev);
  }, true);

  // ---------- UI (shadow DOM, so Gemini's styles can't break it and ours can't break Gemini) ----------
  const ui = (() => {
    const host = document.createElement('div');
    host.id = 'gemflow-web';
    const sh = host.attachShadow({ mode: 'open' });
    sh.innerHTML = `<style>
      :host{all:initial} *{box-sizing:border-box;font:13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
      .wrap{position:fixed;right:16px;bottom:96px;z-index:2147483646;display:flex;flex-direction:column;align-items:flex-end;gap:8px}
      .pill{cursor:pointer;border:0;border-radius:999px;padding:6px 12px;color:#fff;background:#1f6f4a;box-shadow:0 2px 8px #0005;font-weight:600}
      .pill.checkpoint{background:#7a6a12}.pill.soft{background:#b3541e}.pill.block{background:#b3261e}
      .panel{width:300px;background:#1e1f20;color:#e3e3e3;border:1px solid #444;border-radius:12px;padding:12px;box-shadow:0 6px 24px #0007;display:none}
      .panel.open{display:block} .row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
      button.b{cursor:pointer;border:1px solid #555;background:#2b2c2e;color:#e3e3e3;border-radius:8px;padding:6px 10px}
      button.b:hover{background:#38393b} button.p{background:#0b57d0;border-color:#0b57d0;color:#fff}
      .bar{height:6px;background:#333;border-radius:3px;overflow:hidden;margin-top:6px}.bar i{display:block;height:100%;background:#1f9d63}
      .muted{color:#9aa0a6;font-size:12px} .alert{width:300px;border-radius:12px;padding:10px 12px;color:#fff;box-shadow:0 4px 16px #0006}
      .alert.cp{background:#5c4f0d}.alert.bl{background:#8c1d18} .alert b{display:block;margin-bottom:4px}
      .shake{animation:s .35s} @keyframes s{25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
      .toast{background:#333;color:#fff;border-radius:8px;padding:8px 10px;max-width:300px}
      select{max-width:100%;background:#2b2c2e;color:#e3e3e3;border:1px solid #555;border-radius:6px;padding:4px}
    </style>
    <div class="wrap">
      <div class="toastbox"></div>
      <div class="alert bl" hidden><b>This chat is too big.</b><span class="bltxt"></span>
        <div class="row"><button class="b p" data-a="handoff">Handoff → new chat</button><button class="b" data-a="anyway">Send anyway</button></div></div>
      <div class="alert cp" hidden><b>Checkpoint</b><span class="cptxt"></span>
        <div class="row"><button class="b p" data-a="checkpoint">Save brief</button><button class="b" data-a="dismiss">Later</button></div></div>
      <div class="panel">
        <div><b>GEMFLOW Web</b> <span class="muted ver"></span></div>
        <div class="size"></div><div class="bar"><i></i></div>
        <div class="muted stat"></div>
        <div class="row"><button class="b p" data-a="handoff">Handoff → new chat</button><button class="b" data-a="brief">Brief</button></div>
        <div class="row"><select class="briefs"><option value="">Insert a saved brief…</option></select></div>
      </div>
      <button class="pill">GEMFLOW</button>
    </div>`;
    const $ = s => sh.querySelector(s);
    $('.ver').textContent = 'v' + chrome.runtime.getManifest().version;
    $('.pill').onclick = () => $('.panel').classList.toggle('open');
    sh.addEventListener('click', e => {
      const a = e.target.dataset && e.target.dataset.a; if (!a) return;
      if (a === 'handoff') handoff();
      if (a === 'anyway') sendAnyway();
      if (a === 'checkpoint') checkpoint();
      if (a === 'dismiss') { chatState().checkpointDone = true; save(); tick(); }
      if (a === 'brief') sendText('brief');
    });
    $('.briefs').onchange = e => {
      const b = (db.briefs || [])[+e.target.value]; e.target.value = '';
      const el = inputEl(); if (b && el) setInput(el, C.newChatMessage(b.text, { ...cfg, autoPrefix: false }), false);
    };
    const mount = () => { if (!document.getElementById('gemflow-web') && document.body) document.body.appendChild(host); };
    return {
      mount,
      render(m, r, s) {
        mount();
        const pill = $('.pill');
        pill.className = 'pill ' + r.level;
        pill.textContent = `GEMFLOW ~${C.fmt(m.tokens)} · ${m.messages} msg`;
        $('.size').textContent = `~${C.fmt(m.tokens)} tokens in this chat (re-sent with every message)`;
        const bar = $('.bar i');
        bar.style.width = Math.min(100, m.tokens / cfg.blockAt * 100) + '%';
        bar.style.background = r.level === 'ok' ? '#1f9d63' : r.level === 'checkpoint' ? '#c9a227' : r.level === 'soft' ? '#e0782a' : '#d93025';
        const st = db.stats;
        $('.stat').textContent = `Saved ~${C.fmt(st.saved)} tokens · ${st.handoffs} handoffs · ${st.blocks} blocks` + (s.from ? ` · started from a ${C.fmt(s.from)} chat` : '');
        $('.alert.bl').hidden = !r.blocked;
        $('.bltxt').textContent = ` ~${C.fmt(m.tokens)} tokens, and every message re-sends all of it. Hand off to a fresh chat (the brief keeps the context).`;
        $('.alert.cp').hidden = !r.offerCheckpoint;
        $('.cptxt').textContent = ` Chat is ~${C.fmt(m.tokens)} tokens. Save the project brief now, while every detail is still here.`;
        const sel = $('.briefs'), n = (db.briefs || []).length;
        if (sel.dataset.n !== String(n)) {
          sel.dataset.n = n;
          sel.innerHTML = '<option value="">Insert a saved brief…</option>' + (db.briefs || []).map((b, i) =>
            `<option value="${i}">${new Date(b.at).toLocaleDateString()} · ${b.title.replace(/[<&]/g, '')}</option>`).join('');
        }
      },
      flash() { const a = $('.alert.bl'); a.hidden = false; a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake'); },
      toast(t) { const box = $('.toastbox'), d = document.createElement('div'); d.className = 'toast'; d.textContent = t; box.appendChild(d); setTimeout(() => d.remove(), 5000); }
    };
  })();
  const toast = t => { ui.mount(); ui.toast('GEMFLOW: ' + t); };

  // ---------- main loop ----------
  let lastUrl = '';
  function tick() {
    try {
      if (!cfg.enabled) { const h = document.getElementById('gemflow-web'); if (h) h.style.display = 'none'; return; }
      const h = document.getElementById('gemflow-web'); if (h) h.style.display = '';
      const id = chatKey(), m = measure();
      // A handoff is waiting: paste the brief into the fresh chat.
      if (db.pending && !id && m.messages === 0) {
        const el = inputEl();
        if (el && !inputText(el)) {
          setInput(el, C.newChatMessage(db.pending.brief, cfg), false);
          db.lineage = { fromTokens: db.pending.fromTokens, at: Date.now() };
          db.pending = null; save();
          toast(cfg.autoSendHandoff ? 'Brief pasted, sending…' : 'Brief pasted (also on your clipboard). Check it and press Send.');
          if (cfg.autoSendHandoff) setTimeout(() => { const b = sendBtn(); if (b) { bypass = true; b.click(); bypass = false; } }, 500);
        }
      }
      // The fresh chat got its id: remember which big chat it replaced, for the savings count.
      if (id && db.lineage && !db.chats[id] && Date.now() - db.lineage.at < 600000) {
        db.chats[id] = { from: db.lineage.fromTokens }; db.lineage = null; save();
      }
      const s = chatState();
      s.peak = Math.max(s.peak || 0, m.tokens);
      if (location.href !== lastUrl) { lastUrl = location.href; save(); }
      ui.render(m, C.evaluate(m.tokens, s, cfg), s);
    } catch (e) { /* never break the page */ }
  }
  let pendingTick = null;
  new MutationObserver(() => { if (!pendingTick) pendingTick = setTimeout(() => { pendingTick = null; tick(); }, 800); })
    .observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  setInterval(tick, 3000);
  tick();
})();
