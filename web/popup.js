const C = self.GEMFLOW_CORE;
const KEYS = ['enabled', 'autoPrefix', 'prefix', 'checkpointAt', 'softAt', 'blockAt', 'blockEnabled', 'autoSendHandoff'];
const $ = id => document.getElementById(id);

chrome.storage.sync.get('gemflowCfg').then(({ gemflowCfg }) => {
  const cfg = { ...C.DEFAULTS, ...(gemflowCfg || {}) };
  for (const k of KEYS) {
    const el = $(k);
    if (el.type === 'checkbox') el.checked = !!cfg[k]; else el.value = cfg[k];
    el.addEventListener('change', () => {
      cfg[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.max(1000, parseInt(el.value, 10) || C.DEFAULTS[k]) : el.value;
      chrome.storage.sync.set({ gemflowCfg: cfg }).then(() => { $('saved').textContent = 'Saved. Applies right away.'; });
    });
  }
});

function render(db) {
  const s = (db && db.stats) || {};
  const rows = [['Tokens saved (estimate)', '~' + C.fmt(s.saved || 0)], ['Handoffs to a fresh chat', s.handoffs || 0],
    ['Sends blocked in big chats', s.blocks || 0], ['Brief checkpoints', s.checkpoints || 0],
    ['New chats with the skill added', s.prefixes || 0], ['Messages tracked', s.messages || 0]];
  $('stats').innerHTML = rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  const briefs = (db && db.briefs) || [];
  if (briefs.length) {
    $('briefs').innerHTML = '';
    briefs.forEach(b => {
      const row = document.createElement('div'); row.className = 'brief';
      const t = document.createElement('span'); t.textContent = new Date(b.at).toLocaleDateString() + ' · ' + b.title;
      const btn = document.createElement('button'); btn.textContent = 'Copy';
      btn.onclick = () => navigator.clipboard.writeText(b.text).then(() => { btn.textContent = 'Copied'; });
      row.append(t, btn); $('briefs').appendChild(row);
    });
  }
}
chrome.storage.local.get('gemflow').then(({ gemflow }) => render(gemflow));
$('reset').onclick = () => chrome.storage.local.get('gemflow').then(({ gemflow }) => {
  const db = { ...(gemflow || {}), stats: { handoffs: 0, blocks: 0, checkpoints: 0, prefixes: 0, saved: 0, messages: 0 }, _reset: true };
  chrome.storage.local.set({ gemflow: db }).then(() => render(db));
});
