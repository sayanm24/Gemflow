#!/usr/bin/env node
// GEMFLOW hook for Gemini CLI.
// Usage: node gemflow-hook.js <mode>
// Modes: session-start | prompt (BeforeAgent) | pre-read (read_file) | pre-shell (run_shell_command) | post-tool (AfterTool) | reset (PreCompress)
// Never blocks Gemini on its own errors: any failure exits 0 (allow).
const fs = require('fs'), path = require('path'), os = require('os');
const { execSync } = require('child_process');
const mode = process.argv[2];
const MSG_LIMIT = parseInt(process.env.GEMFLOW_MSG_LIMIT || '30', 10);
const BRIEF_MAX = 6000;      // chars of PROJECT_BRIEF.md injected at session start
const BRIEF_LINE_BUDGET = 60; // brief should stay under this many lines
const STALE_COMMITS = 5;      // commits since the brief changed before it is flagged stale
const CTX_SOFT = parseInt(process.env.GEMFLOW_CTX_SOFT || '150000', 10); // tokens: nudge to compress
const CTX_HARD = parseInt(process.env.GEMFLOW_CTX_HARD || '250000', 10); // tokens: strict mode blocks
const STRICT = process.env.GEMFLOW_STRICT === '1';
const OUT_MAX = parseInt(process.env.GEMFLOW_OUT_MAX || '5000', 10);   // chars: one tool output this big gets flagged
const READS_PER_TURN = 3;     // file reads in one user turn before nudging a subagent

// Current context size = input tokens of the latest model reply recorded in the session transcript. 0 if unknown.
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
  } catch { }
  return 0;
}

let raw = '';
process.stdin.on('data', d => (raw += d)).on('end', () => {
  let input = {};
  try { input = JSON.parse(raw || '{}'); } catch { }
  try { run(input); } catch { process.exit(0); }
});

function stateFile(id) {
  const dir = path.join(os.tmpdir(), 'gemflow-state');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, String(id || 'default').replace(/[^\w-]/g, '_') + '.json');
}
const fresh = () => ({ reads: {}, denied: {}, messages: 0 });
const load = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fresh(); } };
const save = (f, s) => fs.writeFileSync(f, JSON.stringify(s));
const out = o => { process.stdout.write(JSON.stringify(o)); process.exit(0); };
const deny = reason => out({ decision: 'deny', reason });
const context = (event, text) => out({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });

// Commits made after the brief file was last modified (0 if not a git repo or on any error).
function commitsSince(file, cwd) {
  try {
    const since = new Date(fs.statSync(file).mtimeMs).toISOString();
    const outp = execSync(`git log --since="${since}" --oneline`, { cwd, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    return outp.toString().trim().split('\n').filter(Boolean).length;
  } catch { return 0; }
}

function run(input) {
  const f = stateFile(input.session_id);
  const cwd = input.cwd || process.cwd();

  // New session, resume or /clear: earlier reads may be gone, so reset read tracking.
  if (mode === 'session-start') {
    save(f, fresh());
    const brief = path.join(cwd, 'PROJECT_BRIEF.md');
    let ctx = 'GEMFLOW active.';
    if (fs.existsSync(brief)) {
      const text = fs.readFileSync(brief, 'utf8').replace(/\r\n/g, '\n');
      const lines = text.split('\n').length;
      const notes = [];
      if (lines > BRIEF_LINE_BUDGET) notes.push(`brief is ${lines} lines (budget ${BRIEF_LINE_BUDGET}): condense it at the next update`);
      const stale = commitsSince(brief, cwd);
      if (stale >= STALE_COMMITS) notes.push(`${stale} commits since the brief was updated: it may be stale, so verify key facts and refresh it`);
      if (text.length > BRIEF_MAX) {
        const cut = Math.round((1 - BRIEF_MAX / text.length) * 100);
        notes.push(`brief is ${text.length} characters but only the first ${BRIEF_MAX} are loaded, so ${cut}% is cut off: ` +
          `condense PROJECT_BRIEF.md below ${BRIEF_MAX} characters (about 60 lines) before other work, keeping status and next steps`);
      }
      ctx += ' Project brief below; work from it instead of re-scanning the project:\n\n' + text.slice(0, BRIEF_MAX) +
        (text.length > BRIEF_MAX ? '\n[... brief cut here by GEMFLOW]' : '');
      if (notes.length) ctx += '\n\nGEMFLOW notes: ' + notes.join('; ') + '.';
    } else {
      ctx += ' No PROJECT_BRIEF.md here yet; create one after the first meaningful work (gemflow-brief).';
    }
    // Resumed session that is already big: every message will re-send all of it, so compress first.
    if (input.source === 'resume') {
      const k = Math.round(contextTokens(input.transcript_path) / 1000);
      if (k * 1000 >= CTX_SOFT) ctx += `\n\nGEMFLOW: this resumed session already carries ~${k}k tokens, and every message re-sends all of it. ` +
        'Before doing anything else, tell the user to run /compress now (or start a new session; the brief carries the context).';
    }
    context('SessionStart', ctx);
  }

  const s = load(f);

  // Count user messages; nudge a handoff at the limit and every 10 messages after.
  if (mode === 'prompt') {
    s.messages = (s.messages || 0) + 1;
    s.turnReads = 0; s.nudged = false;
    save(f, s);
    // Context size: every prompt re-sends the whole chat, so act on size, not only message count.
    const ctx = contextTokens(input.transcript_path);
    const k = Math.round(ctx / 1000);
    if (STRICT && ctx >= CTX_HARD) {
      deny(`GEMFLOW strict mode: this session is ~${k}k tokens, and every message re-sends all of it. ` +
        'Run /compress (or /clear and paste your handoff block), then send your message again. ' +
        'Turn strict mode off with GEMFLOW_STRICT=0.');
    }
    if (ctx >= CTX_SOFT) {
      context('BeforeAgent',
        `GEMFLOW: context is ~${k}k tokens (limit ${Math.round(CTX_SOFT / 1000)}k). Every message re-sends all of it. ` +
        'Keep replies short, send any multi-file reading to a subagent, and once the current task is finished, ' +
        'update PROJECT_BRIEF.md and tell the user to run /compress (or /clear and paste the brief summary).');
    }
    if (s.messages >= MSG_LIMIT && (s.messages - MSG_LIMIT) % 10 === 0) {
      context('BeforeAgent',
        `GEMFLOW: this session has reached ${s.messages} messages. Once the current task is finished (never mid-task), ` +
        'hand off: update PROJECT_BRIEF.md and give the user the paste-ready brief summary plus a rough token estimate.');
    }
    process.exit(0);
  }

  // Block re-reading a file (same range) that is unchanged since it was last read in this session.
  if (mode === 'pre-read') {
    const ti = input.tool_input || {};
    const p0 = ti.file_path || ti.absolute_path || ti.path;
    if (!p0) process.exit(0);
    const p = path.resolve(cwd, p0);
    let mtime;
    try { mtime = fs.statSync(p).mtimeMs; } catch { process.exit(0); }
    const key = [p, ti.offset || 0, ti.limit || 0].join('|');
    guard(f, s, key, mtime, path.basename(p));
  }

  // Reads through run_shell_command (cat, sed -n, head...): guard those too.
  if (mode === 'pre-shell') {
    const read = parseRead(input.tool_input, cwd);
    if (!read) process.exit(0);
    guard(f, s, 'shell|' + read.command, read.files.map(mtimeOf).join(','), read.files.map(x => path.basename(x)).join(', '));
  }

  // After a tool runs: flag huge outputs and push multi-file reading to a subagent.
  if (mode === 'post-tool') {
    const tool = input.tool_name, ti = input.tool_input || {}, notes = [];
    const size = outputSize(input.tool_response);
    if (size > OUT_MAX) notes.push(`that ${tool === 'run_shell_command' ? 'command' : 'tool'} returned ~${Math.round(size / 1000)}k characters, which now stays in the chat and is re-sent every message. ` +
      'From now on trim output (| tail -40, grep, --quiet, write to a file and show a summary), or use a subagent');
    const isRead = /^read_(many_)?files?$/.test(tool) || (tool === 'run_shell_command' && parseRead(ti, cwd));
    if (isRead) {
      s.turnReads = (s.turnReads || 0) + 1;
      if (s.turnReads >= READS_PER_TURN && !s.nudged) {
        s.nudged = true;
        notes.push(`${s.turnReads} file reads in the main chat this turn. Send further exploration to a subagent ` +
          '(for example codebase_investigator; ask for paths, line ranges and a short summary), then read only the lines you will edit');
      }
      save(f, s);
    }
    if (notes.length) context('AfterTool', 'GEMFLOW: ' + notes.join('. ') + '.');
    process.exit(0);
  }

  // Context is about to be compressed: earlier reads will be gone, so forget them.
  if (mode === 'reset') { save(f, { ...fresh(), messages: s.messages || 0 }); process.exit(0); }
  process.exit(0);
}

// Characters a tool result adds to the chat. Gemini's tool_response is { llmContent, returnDisplay, error? };
// llmContent may be a string, a Part, or an array of Parts.
function outputSize(r) {
  if (!r) return 0;
  if (typeof r === 'string') return r.length;
  const c = r.llmContent !== undefined ? r.llmContent : r;
  const text = v => typeof v === 'string' ? v.length : Array.isArray(v) ? v.reduce((n, x) => n + text(x), 0)
    : v && typeof v === 'object' ? (typeof v.text === 'string' ? v.text.length : JSON.stringify(v).length) : 0;
  return text(c);
}

const mtimeOf = p => { try { return fs.statSync(p).mtimeMs; } catch { return 'x'; } };

// Shared deny-once logic: block an unchanged repeat, allow a second identical try.
function guard(f, s, key, stamp, label) {
  if (s.reads[key] === stamp) {
    if (s.denied[key]) { delete s.denied[key]; save(f, s); process.exit(0); }
    s.denied[key] = 1; save(f, s);
    deny(`GEMFLOW: ${label} was already read in this session and hasn't changed. Use the content you already have. ` +
      'If you truly need it again, repeat the same call and it will be allowed.');
  }
  s.reads[key] = stamp; delete s.denied[key]; save(f, s);
  process.exit(0);
}

// Recognise simple read-only shell commands and the files they read. Anything complex is left alone.
const READERS = new Set(['cat', 'head', 'tail', 'nl', 'bat', 'less', 'more', 'type', 'get-content', 'gc', 'sed']);
function parseRead(ti, cwd) {
  let cmd = ti && ti.command;
  if (typeof cmd !== 'string') return null;
  cmd = cmd.trim();
  if (!cmd || /[|;&><`$]/.test(cmd)) return null;              // pipes, chains, redirects, substitution: skip
  const tokens = (cmd.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(t => t.replace(/^["']|["']$/g, ''));
  const prog = (tokens[0] || '').toLowerCase();
  if (!READERS.has(prog)) return null;
  if (prog === 'sed' && !tokens.includes('-n')) return null;     // only sed -n is read-only
  if (tokens.includes('-i') || tokens.includes('-f') || tokens.includes('--follow')) return null;
  const dir = ti.dir_path || ti.directory ? path.resolve(cwd, ti.dir_path || ti.directory) : cwd;
  const files = tokens.slice(1).filter(t => !t.startsWith('-'))
    .map(t => path.resolve(dir, t)).filter(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  return files.length ? { command: tokens.join(' '), files } : null;
}
