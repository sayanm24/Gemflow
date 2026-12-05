// Runs content.js on a fake Gemini page (jsdom) with a fake chrome.* API.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const { JSDOM } = require('jsdom');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function page({ url = 'https://gemini.google.com/app/abc123def456', userChars = 0, modelChars = 0, cfg = {}, db = null } = {}) {
  const dom = new JSDOM(`<!doctype html><body><main>
    <div id="history"></div>
    <rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"></div></rich-textarea>
    <button aria-label="Send message" class="send-button">Send</button></main></body>`,
    { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, d = w.document;
  const add = (tag, chars) => { if (!chars) return; const e = d.createElement(tag); e.textContent = 'x'.repeat(chars); d.getElementById('history').appendChild(e); };
  add('user-query', userChars); add('model-response', modelChars);
  // jsdom has no layout: make innerText = textContent and everything "visible".
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, set(v) { this.textContent = v; } });
  Object.defineProperty(w.HTMLElement.prototype, 'offsetParent', { get() { return d.body; } });
  d.execCommand = () => false;                               // force the textContent fallback path
  const store = { local: { gemflow: db }, sync: { gemflowCfg: cfg } }, listeners = [];
  const area = name => ({
    get: async k => ({ [k]: store[name][k] }),
    set: async o => { Object.assign(store[name], JSON.parse(JSON.stringify(o))); listeners.forEach(l => l(Object.fromEntries(Object.keys(o).map(k => [k, { newValue: o[k] }])), name)); }
  });
  w.chrome = { storage: { local: area('local'), sync: area('sync'), onChanged: { addListener: l => listeners.push(l) } }, runtime: { getManifest: () => ({ version: '1.0.0' }) } };
  w.navigator.clipboard = { writeText: async () => { } };
  let sent = 0;
  d.querySelector('.send-button').addEventListener('click', () => sent++);
  w.eval(read('core.js')); w.eval(read('content.js'));
  const shadow = () => d.getElementById('gemflow-web').shadowRoot;
  const input = d.querySelector('.ql-editor');
  return { w, d, store, shadow, input, sent: () => sent, add };
}

test('mounts the meter with the chat size', async () => {
  const p = page({ userChars: 4000, modelChars: 36000 });           // 40k chars = 10k tokens
  await sleep(50);
  assert.match(p.shadow().querySelector('.pill').textContent, /~10k · 1 msg/);
  assert.match(p.shadow().querySelector('.pill').className, /\bok\b/);
});

test('blocks sending in a big chat; "send anyway" unblocks', async () => {
  const p = page({ modelChars: 820000 });                             // ~205k tokens
  await sleep(50);
  assert.strictEqual(p.shadow().querySelector('.alert.bl').hidden, false);
  p.d.querySelector('.send-button').click();
  assert.strictEqual(p.sent(), 0, 'send was blocked');
  assert.strictEqual(p.store.local.gemflow.stats.blocks, 1);
  p.shadow().querySelector('[data-a="anyway"]').click();
  await sleep(20);
  p.d.querySelector('.send-button').click();
  assert.strictEqual(p.sent(), 1, 'send allowed after override');
});

test('Enter key is blocked too', async () => {
  const p = page({ modelChars: 820000 });
  await sleep(50);
  const ev = new p.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  p.input.dispatchEvent(ev);
  assert.strictEqual(ev.defaultPrevented, true);
  const shift = new p.w.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
  p.input.dispatchEvent(shift);
  assert.strictEqual(shift.defaultPrevented, false, 'Shift+Enter (new line) untouched');
});

test('checkpoint offered at ~120k; "Later" hides it for this chat', async () => {
  const p = page({ modelChars: 500000 });                             // 125k tokens
  await sleep(50);
  const cp = () => p.shadow().querySelector('.alert.cp');
  assert.strictEqual(cp().hidden, false);
  p.shadow().querySelector('[data-a="dismiss"]').click();
  await sleep(20);
  assert.strictEqual(cp().hidden, true);
  assert.strictEqual(p.store.local.gemflow.chats.abc123def456.checkpointDone, true);
});

test('adds /gemflow to the first message of a new chat only', async () => {
  const p = page({ url: 'https://gemini.google.com/app' });
  await sleep(50);
  p.input.textContent = 'fix my bug';
  p.d.querySelector('.send-button').click();
  assert.strictEqual(p.input.textContent, '/gemflow fix my bug');
  assert.strictEqual(p.store.local.gemflow.stats.prefixes, 1);
  const q = page({ userChars: 10, modelChars: 10 });                  // existing chat: no prefix
  await sleep(50);
  q.input.textContent = 'next';
  q.d.querySelector('.send-button').click();
  assert.strictEqual(q.input.textContent, 'next');
});

test('pending handoff brief is pasted into the new chat, then linked for savings', async () => {
  const db = { chats: {}, stats: {}, briefs: [], pending: { brief: 'Goal: ship v2', fromTokens: 200000 }, lineage: null };
  const p = page({ url: 'https://gemini.google.com/app', db });
  await sleep(50);
  assert.match(p.input.textContent, /^\/gemflow Continuing from a previous chat[\s\S]*Goal: ship v2$/);
  assert.strictEqual(p.store.local.gemflow.pending, null);
  assert.strictEqual(p.store.local.gemflow.lineage.fromTokens, 200000);
  assert.strictEqual(p.sent(), 0, 'not auto-sent by default');
});

test('savings counted per message in a chat started from a handoff', async () => {
  const db = { chats: { abc123def456: { from: 200000 } }, stats: { saved: 0 }, briefs: [], pending: null, lineage: null };
  const p = page({ userChars: 400, modelChars: 3600, db });          // ~1k tokens now
  await sleep(50);
  p.input.textContent = 'next step';
  p.d.querySelector('.send-button').click();
  assert.strictEqual(p.store.local.gemflow.stats.saved, 199000);
});

test('disabled in settings: no blocking, panel hidden', async () => {
  const p = page({ modelChars: 820000, cfg: { enabled: false } });
  await sleep(50);
  p.d.querySelector('.send-button').click();
  assert.strictEqual(p.sent(), 1);
});
