#!/usr/bin/env node
// GEMFLOW hook for Gemini CLI.
// Usage: node gemflow-hook.js <mode>
// Modes: session-start | prompt (BeforeAgent) | pre-read (read_file) | pre-shell (run_shell_command)
//        post-tool (AfterTool) | reset (PreCompress)
// Never blocks Gemini on its own errors: any failure exits 0 (allow).
const fs = require('fs'), path = require('path'), os = require('os');
const { execSync } = require('child_process');
const mode = process.argv[2];
const env = (k, d) => process.env['GEMFLOW_' + k] !== undefined ? process.env['GEMFLOW_' + k] : d;
const num = (k, d) => parseInt(env(k, String(d)), 10);

const MSG_LIMIT = num('MSG_LIMIT', 30);
const CTX_CHECKPOINT = num('CTX_CHECKPOINT', 120000); // tokens: save the brief now, then compress after the task
const CTX_SOFT = num('CTX_SOFT', 150000);             // tokens: keep nudging (and resume threshold)
const CTX_HARD = num('CTX_HARD', 200000);             // tokens: block the prompt until /compress
const STRICT = env('STRICT', '1') !== '0';            // blocking on by default; GEMFLOW_STRICT=0 turns it off
const OUT_MAX = num('OUT_MAX', 5000);                 // chars: bigger tool output is saved to a file
const OFFLOAD = env('OFFLOAD', '1') !== '0';
const BRIEF_MAX = 6000, BRIEF_LINE_BUDGET = 60, STALE_COMMITS = 5, READS_PER_TURN = 3, KEEP_OUT_FILES = 50;
const HOME = env('HOME', path.join(os.homedir(), '.gemflow'));
const STATS_TAG = '[gemflow:stats]', DOCTOR_TAG = '[gemflow:doctor]';

let raw = '';
process.stdin.on('data', d => (raw += d)).on('end', () => {
  let input = {};
  try { input = JSON.parse(raw || '{}'); } catch { }
  try { run(input); } catch { process.exit(0); }
});

// ---------- state ----------
const mkdir = d => { fs.mkdirSync(d, { recursive: true }); return d; };
const stateFile = id => path.join(mkdir(path.join(os.tmpdir(), 'gemflow-state')), String(id || 'default').replace(/[^\w-]/g, '_') + '.json');
const fresh = () => ({ reads: {}, denied: {}, messages: 0, saved: { reads: 0, readChars: 0, offloads: 0, offloadChars: 0 }, peak: 0, compressions: 0, fired: {} });
const load = f => { try { return { ...fresh(), ...JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch { return fresh(); } };
const save = (f, s) => fs.writeFileSync(f, JSON.stringify(s));
const out = o => { process.stdout.write(JSON.stringify(o)); process.exit(0); };
const deny = reason => out({ decision: 'deny', reason });
const context = (event, text) => out({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
const k = n => Math.round(n / 1000) + 'k';

function addTotals(delta) {
  try {
    const f = path.join(mkdir(HOME), 'totals.json');
    let t = {}; try { t = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { }
    for (const [key, v] of Object.entries(delta)) t[key] = (t[key] || 0) + v;
    fs.writeFileSync(f, JSON.stringify(t));
  } catch { }
}
const totals = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, 'totals.json'), 'utf8')); } catch { return {}; } };

// Current context size = input tokens of the latest model reply in the session transcript (0 if unknown).
// Gemini's transcript is one JSON file whose model messages carry "tokens": { "input": N, ... }; only the tail is scanned.
function contextTokens(transcript) {
  try {
    if (!transcript) return 0;
    const st = fs.statSync(transcript);
    const len = Math.min(st.size, 512 * 1024);
    const buf = Buffer.alloc(len), fd = fs.openSync(transcript, 'r');
    fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd);
    const re = /"tokens"\s*:\s*\{[^{}]*?"input"\s*:\s*(\d+)/g;
    let m, last = 0;
    while ((m = re.exec(buf.toString('utf8')))) last = parseInt(m[1], 10);
    return last;
  } catch { return 0; }
}

function commitsSince(file, cwd) {
  try {
    const since = new Date(fs.statSync(file).mtimeMs).toISOString();
    const o = execSync(`git log --since="${since}" --oneline`, { cwd, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    return o.toString().trim().split('\n').filter(Boolean).length;
  } catch { return 0; }
}

// ---------- main ----------
function run(input) {
  const f = stateFile(input.session_id);
  const cwd = input.cwd || process.cwd();

  if (mode === 'session-start') {
    const s = fresh();
    s.fired['session-start'] = Date.now();
    s.source = input.source || 'startup';
    try { fs.appendFileSync(path.join(mkdir(HOME), 'sessions.log'), `${input.session_id || ''}\t${new Date().toISOString()}\t${cwd}\n`); } catch { }
    let ctx = 'GEMFLOW active.';
    const brief = path.join(cwd, 'PROJECT_BRIEF.md');
    if (fs.existsSync(brief)) {
      const text = fs.readFileSync(brief, 'utf8').replace(/\r\n/g, '\n');
      const lines = text.split('\n').length, notes = [];
      if (lines > BRIEF_LINE_BUDGET) notes.push(`brief is ${lines} lines (budget ${BRIEF_LINE_BUDGET}): condense it at the next update`);
      const stale = commitsSince(brief, cwd);
      if (stale >= STALE_COMMITS) notes.push(`${stale} commits since the brief was updated: verify key facts and refresh it`);
      if (text.length > BRIEF_MAX) notes.push(`brief is ${text.length} characters but only the first ${BRIEF_MAX} are loaded ` +
        `(${Math.round((1 - BRIEF_MAX / text.length) * 100)}% cut off): condense it below ${BRIEF_MAX} characters before other work`);
      ctx += ' Project brief below; work from it instead of re-scanning the project:\n\n' + text.slice(0, BRIEF_MAX) +
        (text.length > BRIEF_MAX ? '\n[... brief cut here by GEMFLOW]' : '');
      if (notes.length) ctx += '\n\nGEMFLOW notes: ' + notes.join('; ') + '.';
    } else {
      ctx += ' No PROJECT_BRIEF.md here yet. After the first meaningful work, create one (gemflow-brief format, under 60 lines) without being asked.';
    }
    if (s.source === 'resume') {
      const t = contextTokens(input.transcript_path);
      s.peak = t;
      if (t >= CTX_SOFT) {
        s.resumeBig = t;
        ctx += `\n\nGEMFLOW: this resumed session already carries ~${k(t)} tokens and every message re-sends all of it. ` +
          'Tell the user to run /compress before anything else.';
      }
    }
    save(f, s);
    context('SessionStart', ctx);
  }

  const s = load(f);
  s.fired[mode] = Date.now();

  if (mode === 'prompt') return onPrompt(input, f, s, cwd);
  if (mode === 'pre-read') {
    const ti = input.tool_input || {};
    const p0 = ti.file_path || ti.absolute_path || ti.path;
    if (!p0) { save(f, s); process.exit(0); }
    const p = path.resolve(cwd, p0);
    let st; try { st = fs.statSync(p); } catch { save(f, s); process.exit(0); }
    guard(f, s, [p, ti.offset || 0, ti.limit || 0].join('|'), st.mtimeMs, path.basename(p), ti.limit ? 0 : st.size);
  }
  if (mode === 'pre-shell') {
    const read = parseRead(input.tool_input, cwd);
    if (!read) { save(f, s); process.exit(0); }
    guard(f, s, 'shell|' + read.command, read.files.map(mtimeOf).join(','), read.files.map(x => path.basename(x)).join(', '),
      read.files.reduce((n, p) => n + sizeOf(p), 0));
  }
  if (mode === 'post-tool') return onPostTool(input, f, s, cwd);
  if (mode === 'reset') {
    // Context is about to be compressed: earlier reads will be gone; size flags start over.
    save(f, { ...fresh(), messages: s.messages, saved: s.saved, peak: s.peak, compressions: (s.compressions || 0) + 1, fired: s.fired, source: s.source });
    addTotals({ compressions: 1 });
    process.exit(0);
  }
  process.exit(0);
}

// ---------- BeforeAgent ----------
function onPrompt(input, f, s, cwd) {
  const prompt = String(input.prompt || '');
  const ctx = contextTokens(input.transcript_path);
  s.peak = Math.max(s.peak || 0, ctx);

  // /gemflow:stats and /gemflow:doctor expand into a prompt carrying a tag; answer from local data.
  if (prompt.includes(STATS_TAG)) { save(f, s); context('BeforeAgent', statsReport(s, ctx)); }
  if (prompt.includes(DOCTOR_TAG)) { save(f, s); context('BeforeAgent', doctorReport(input, s, ctx, cwd)); }

  s.messages = (s.messages || 0) + 1;
  s.turnReads = 0; s.nudged = false;

  // Resumed big session: block the first prompt until /compress (sending it again is allowed).
  if (s.resumeBig && STRICT) {
    if (!s.resumeDenied) {
      s.resumeDenied = true; save(f, s);
      deny(`GEMFLOW: this resumed session is ~${k(s.resumeBig)} tokens and every message re-sends all of it. ` +
        'Run /compress first (the brief keeps the context), then send your message again. To continue anyway, just send it again.');
    }
    s.resumeBig = 0;
  }

  // Hard limit: block once per 50k of growth until /compress (sending the same prompt again is allowed).
  if (STRICT && ctx >= CTX_HARD && ctx >= (s.blockedAt || 0) + 50000) {
    s.blockedAt = ctx; save(f, s);
    addTotals({ blocks: 1 });
    deny(`GEMFLOW: this session is ~${k(ctx)} tokens and every message re-sends all of it. ` +
      'Run /compress now, then send your message again (the brief keeps the context). To continue anyway, just send it again. ' +
      'Turn blocking off with GEMFLOW_STRICT=0.');
  }

  const notes = [];
  // Checkpoint: save the brief while the context is still clear, before compression summarises it away.
  if (ctx >= CTX_CHECKPOINT && !s.checkpointed) {
    s.checkpointed = true;
    notes.push(`context is ~${k(ctx)} tokens. Checkpoint now: update PROJECT_BRIEF.md (status, checklist, next step; create it if missing) ` +
      'in a few lines, then continue. When the current task is finished, tell the user to run /compress');
  } else if (ctx >= CTX_SOFT) {
    notes.push(`context is ~${k(ctx)} tokens and every message re-sends all of it. Keep replies short, send exploration to gf-scout, ` +
      'and once the current task is finished tell the user to run /compress');
  }
  if (s.messages >= MSG_LIMIT && (s.messages - MSG_LIMIT) % 10 === 0) {
    notes.push(`this session has reached ${s.messages} messages. Once the current task is finished (never mid-task), hand off: ` +
      'update PROJECT_BRIEF.md and give the user a paste-ready summary plus a rough token estimate');
  }
  save(f, s);
  if (notes.length) context('BeforeAgent', 'GEMFLOW: ' + notes.join('. ') + '.');
  process.exit(0);
}

// ---------- AfterTool ----------
function onPostTool(input, f, s, cwd) {
  const tool = input.tool_name || '', ti = input.tool_input || {}, notes = [];
  const text = outputText(input.tool_response);
  const offloadable = tool === 'run_shell_command' || tool === 'web_fetch' || tool.startsWith('mcp_');
  if (text.length > OUT_MAX && offloadable && OFFLOAD) {
    const file = saveOutput(cwd, tool, ti, text);
    if (file) {
      const summary = summarize(text, tool, ti, path.relative(cwd, file) || file);
      s.saved.offloads++; s.saved.offloadChars += text.length - summary.length;
      save(f, s); addTotals({ offloads: 1, offloadChars: text.length - summary.length });
      deny(summary);                                       // AfterTool deny: the reason replaces the tool result
    }
  }
  if (text.length > OUT_MAX) notes.push(`that tool returned ~${k(text.length)} characters, which now stays in the chat and is re-sent every message. ` +
    'Read only the lines you need (offset/limit, grep) or send exploration to gf-scout');
  const isRead = /^read_(many_)?files?$/.test(tool) || (tool === 'run_shell_command' && parseRead(ti, cwd));
  if (isRead) {
    s.turnReads = (s.turnReads || 0) + 1;
    if (s.turnReads >= READS_PER_TURN && !s.nudged) {
      s.nudged = true;
      notes.push(`${s.turnReads} file reads in the main chat this turn. Send further exploration to the gf-scout subagent ` +
        '(it returns paths, line ranges and a short summary), then read only the lines you will edit');
    }
  }
  save(f, s);
  if (notes.length) context('AfterTool', 'GEMFLOW: ' + notes.join('. ') + '.');
  process.exit(0);
}

// Gemini's tool_response is { llmContent, returnDisplay, error? }; llmContent may be a string, a Part or Parts.
function outputText(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  const c = r.llmContent !== undefined ? r.llmContent : r;
  const t = v => typeof v === 'string' ? v : Array.isArray(v) ? v.map(t).join('\n')
    : v && typeof v === 'object' ? (typeof v.text === 'string' ? v.text : JSON.stringify(v)) : '';
  return t(c);
}

function saveOutput(cwd, tool, ti, text) {
  try {
    const dir = mkdir(path.join(cwd, '.gemflow', 'out'));
    const ign = path.join(cwd, '.gemflow', '.gitignore');
    if (!fs.existsSync(ign)) fs.writeFileSync(ign, '*\n');
    const label = String(ti.command || ti.url || tool).replace(/[^\w.-]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || 'output';
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${label}.txt`);
    fs.writeFileSync(file, text);
    const files = fs.readdirSync(dir).sort();                 // keep only the newest files
    for (const old of files.slice(0, Math.max(0, files.length - KEEP_OUT_FILES))) fs.unlinkSync(path.join(dir, old));
    return file;
  } catch { return null; }
}

function summarize(text, tool, ti, rel) {
  const lines = text.split(/\r?\n/);
  const cut = l => l.length > 200 ? l.slice(0, 200) + '…' : l;
  const errors = lines.filter(l => /\b(error|fail(ed|ure)?|exception|panic|fatal|warn(ing)?)\b/i.test(l)).slice(0, 10).map(cut);
  const head = lines.slice(0, 10).map(cut), tail = lines.length > 30 ? lines.slice(-20).map(cut) : lines.slice(10).map(cut);
  const what = ti.command ? `\`${String(ti.command).slice(0, 120)}\`` : tool;
  return [
    `GEMFLOW saved the full output of ${what} (${lines.length} lines, ~${k(text.length)} chars) to ${rel} instead of putting it in the chat.`,
    `For details, search that file (grep, tail, sed -n 'A,Bp') rather than printing it whole.`,
    errors.length ? '--- error/warning lines ---\n' + errors.join('\n') : '',
    '--- first lines ---\n' + head.join('\n'),
    lines.length > 10 ? `--- last lines ---\n` + tail.join('\n') : ''
  ].filter(Boolean).join('\n');
}

// ---------- read guard ----------
const mtimeOf = p => { try { return fs.statSync(p).mtimeMs; } catch { return 'x'; } };
const sizeOf = p => { try { return fs.statSync(p).size; } catch { return 0; } };

// Block an unchanged repeat once; allow a second identical try.
function guard(f, s, key, stamp, label, size) {
  if (s.reads[key] === stamp) {
    if (s.denied[key]) { delete s.denied[key]; save(f, s); process.exit(0); }
    s.denied[key] = 1;
    s.saved.reads++; s.saved.readChars += size || 0;
    save(f, s); addTotals({ reads: 1, readChars: size || 0 });
    deny(`GEMFLOW: ${label} was already read in this session and hasn't changed. Use the content you already have. ` +
      'If you truly need it again, repeat the same call and it will be allowed.');
  }
  s.reads[key] = stamp; delete s.denied[key]; save(f, s);
  process.exit(0);
}

// Simple read-only shell commands and the files they read. Anything complex is left alone.
const READERS = new Set(['cat', 'head', 'tail', 'nl', 'bat', 'less', 'more', 'type', 'get-content', 'gc', 'sed']);
function parseRead(ti, cwd) {
  let cmd = ti && ti.command;
  if (typeof cmd !== 'string') return null;
  cmd = cmd.trim();
  if (!cmd || /[|;&><`$]/.test(cmd)) return null;
  const tokens = (cmd.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(t => t.replace(/^["']|["']$/g, ''));
  const prog = (tokens[0] || '').toLowerCase();
  if (!READERS.has(prog)) return null;
  if (prog === 'sed' && !tokens.includes('-n')) return null;
  if (tokens.includes('-i') || tokens.includes('-f') || tokens.includes('--follow')) return null;
  const dir = ti.dir_path || ti.directory ? path.resolve(cwd, ti.dir_path || ti.directory) : cwd;
  const files = tokens.slice(1).filter(t => !t.startsWith('-'))
    .map(t => path.resolve(dir, t)).filter(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  return files.length ? { command: tokens.join(' '), files } : null;
}

// ---------- reports ----------
function statsReport(s, ctx) {
  const t = totals(), sv = s.saved || {};
  const tok = c => '~' + k(Math.round(c / 4)) + ' tokens';
  return [
    'GEMFLOW stats (local data; token figures are estimates at 4 chars per token). Show this to the user as a short table, then one tip.',
    `This session: ${s.messages || 0} messages, context now ~${k(ctx)} tokens (peak ~${k(s.peak || ctx)}), compressions ${s.compressions || 0}.`,
    `Saved this session: ${sv.reads || 0} repeat reads blocked (${tok(sv.readChars || 0)}), ${sv.offloads || 0} big outputs kept out of the chat (${tok(sv.offloadChars || 0)}).`,
    'Each saved token is saved again on every later message, because every message re-sends the chat.',
    `All sessions: ${t.reads || 0} repeat reads blocked (${tok(t.readChars || 0)}), ${t.offloads || 0} outputs offloaded (${tok(t.offloadChars || 0)}), ` +
    `${t.compressions || 0} compressions, ${t.blocks || 0} size blocks.`,
    'For before/after numbers from real sessions, run: node <gemflow extension folder>/scripts/bench.js'
  ].join('\n');
}

function doctorReport(input, s, ctx, cwd) {
  const checks = [];
  const add = (ok, msg) => checks.push(`${ok ? 'OK  ' : 'FIX '} ${msg}`);
  const major = parseInt(process.versions.node, 10);
  add(major >= 18, `Node.js ${process.versions.node} (needs 18+)`);
  add(!!s.fired['session-start'], 'SessionStart hook ran this session');
  add(true, 'BeforeAgent hook is running (this report)');
  add(!!s.fired['post-tool'], 'AfterTool hook has run this session' + (s.fired['post-tool'] ? '' : ' (run any shell command or file read, then check again)'));
  add(!!input.transcript_path && ctx > 0, ctx > 0 ? `context size readable from the transcript (~${k(ctx)} tokens)` :
    'context size not readable yet (normal before the first reply; if it stays 0, size checks are off)');
  const brief = path.join(cwd, 'PROJECT_BRIEF.md');
  if (fs.existsSync(brief)) {
    const txt = fs.readFileSync(brief, 'utf8');
    add(txt.length <= BRIEF_MAX && txt.split('\n').length <= BRIEF_LINE_BUDGET, `PROJECT_BRIEF.md: ${txt.split('\n').length} lines, ${txt.length} chars (budget 60 lines / ${BRIEF_MAX} chars)`);
  } else add(false, 'no PROJECT_BRIEF.md in this folder (run /gemflow:brief)');
  const thr = compressionThreshold(cwd);
  add(thr !== null && thr <= 0.2, thr === null ? 'model.compressionThreshold not set: Gemini compresses at 50% of the context window (~500k on 1M models). ' +
    'Run node <gemflow extension folder>/scripts/setup.js to set it to 0.12 (~120k)' : `model.compressionThreshold = ${thr}`);
  add(true, `blocking ${STRICT ? 'on' : 'off'}, offload ${OFFLOAD ? 'on' : 'off'}, limits ${k(CTX_CHECKPOINT)}/${k(CTX_SOFT)}/${k(CTX_HARD)}, output ${OUT_MAX} chars`);
  return 'GEMFLOW doctor results. Show these to the user as a checklist and explain any FIX line in one sentence:\n' + checks.join('\n');
}

function compressionThreshold(cwd) {
  for (const p of [path.join(cwd, '.gemini', 'settings.json'), path.join(os.homedir(), '.gemini', 'settings.json')]) {
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      const v = j.model && j.model.compressionThreshold;
      if (typeof v === 'number') return v;
    } catch { }
  }
  return null;
}
