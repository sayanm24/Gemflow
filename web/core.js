// GEMFLOW Web — pure logic shared by the content script and the tests (no DOM, no chrome.*).
(function (root) {
  const DEFAULTS = {
    enabled: true,
    autoPrefix: true,          // add the prefix to the first message of every new chat
    prefix: '/gemflow ',       // the Gemini app skill; change to plain rules text if you don't use the skill
    checkpointAt: 120000,      // ~tokens: offer to save the brief
    softAt: 150000,            // ~tokens: meter turns orange
    blockAt: 200000,           // ~tokens: block sending until handoff (or "send anyway")
    blockEnabled: true,
    rearmEvery: 50000,         // after "send anyway", block again after this much growth
    autoSendHandoff: false     // false: brief is pasted into the new chat for you to review and send
  };

  // Rough token estimate: ~4 characters per token for English text and code.
  const estimateTokens = chars => Math.ceil(Math.max(0, chars || 0) / 4);

  // Chat id from a Gemini URL (/app/<id> or /gem/<gem>/<id>); null for a new, unsaved chat.
  function chatIdFromUrl(url) {
    try {
      const p = new URL(url).pathname.split('/').filter(Boolean);
      if (p[0] === 'app' && p[1] && /^[\w-]{6,}$/.test(p[1])) return p[1];
      if (p[0] === 'gem' && p[2] && /^[\w-]{6,}$/.test(p[2])) return p[2];
    } catch { }
    return null;
  }

  // Decide what to show for a chat of `tokens` size. `chat` holds per-chat flags:
  // { checkpointDone, overrideAt } — overrideAt is the size at which the user chose "send anyway".
  function evaluate(tokens, chat, cfg) {
    const c = { ...DEFAULTS, ...(cfg || {}) }, s = chat || {};
    const level = tokens >= c.blockAt ? 'block' : tokens >= c.softAt ? 'soft' : tokens >= c.checkpointAt ? 'checkpoint' : 'ok';
    const blocked = c.enabled && c.blockEnabled && tokens >= c.blockAt &&
      !(s.overrideAt && tokens < s.overrideAt + c.rearmEvery);
    const offerCheckpoint = c.enabled && tokens >= c.checkpointAt && !s.checkpointDone && !blocked;
    return { level, blocked, offerCheckpoint };
  }

  // Pick the handoff block from the code blocks of the latest reply: the last non-empty one.
  function pickHandoff(blocks, fallbackText) {
    const b = (blocks || []).map(t => String(t || '').trim()).filter(Boolean);
    if (b.length) return b[b.length - 1];
    const t = String(fallbackText || '');
    const i = t.search(/GEMFLOW handoff/i);
    return (i >= 0 ? t.slice(i) : t).trim();
  }

  // Message the new chat starts with: optional prefix + the carried-over brief.
  const newChatMessage = (brief, cfg) => {
    const c = { ...DEFAULTS, ...(cfg || {}) };
    return `${c.autoPrefix ? c.prefix : ''}Continuing from a previous chat. Work from this brief; don't ask me to re-explain:\n\n${brief}`;
  };

  // Tokens saved by one message in a chat that was started from a handoff:
  // the old chat would have re-sent `fromTokens`; the new one re-sends only `nowTokens`.
  const savedPerMessage = (fromTokens, nowTokens) => Math.max(0, (fromTokens || 0) - (nowTokens || 0));

  const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);

  const api = { DEFAULTS, estimateTokens, chatIdFromUrl, evaluate, pickHandoff, newChatMessage, savedPerMessage, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GEMFLOW_CORE = api;
})(typeof self !== 'undefined' ? self : this);
