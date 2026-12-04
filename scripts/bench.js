#!/usr/bin/env node
// Before/after benchmark from real Gemini CLI session files.
// Usage: node scripts/bench.js [--dir ~/.gemini/tmp] [--since 2026-12-01] [--json]
// Sessions whose id is in ~/.gemflow/sessions.log (written by the GEMFLOW hook) count as "GEMFLOW on"; the rest as "off".
// All numbers are measured token counts from the session files, not estimates.
const fs = require('fs'), path = require('path'), os = require('os');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const root = (opt('--dir') || path.join(os.homedir(), '.gemini', 'tmp')).replace(/^~/, os.homedir());
const since = opt('--since') ? new Date(opt('--since')).getTime() : 0;
const home = process.env.GEMFLOW_HOME || path.join(os.homedir(), '.gemflow');

const onIds = new Set();
try { for (const l of fs.readFileSync(path.join(home, 'sessions.log'), 'utf8').split('\n')) if (l.split('\t')[0]) onIds.add(l.split('\t')[0]); } catch { }

function* sessionFiles(dir, depth = 0) {
  let entries = []; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 4) yield* sessionFiles(p, depth + 1);
    else if (e.isFile() && e.name.endsWith('.json') && /chats/.test(dir)) yield p;
  }
}

function analyse(file) {
  let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  const msgs = Array.isArray(j.messages) ? j.messages : [];
  const start = Date.parse(j.startTime || '') || fs.statSync(file).mtimeMs;
  if (start < since) return null;
  const user = msgs.filter(m => m.type === 'user').length;
  const calls = msgs.filter(m => m.tokens && typeof m.tokens.input === 'number');
  if (!user || !calls.length) return null;
  const inputs = calls.map(m => m.tokens.input);
  const output = calls.reduce((n, m) => n + (m.tokens.output || 0) + (m.tokens.thoughts || 0), 0);
  const total = inputs.reduce((a, b) => a + b, 0) + output;
  return { id: j.sessionId, on: onIds.has(j.sessionId), user, calls: calls.length, inputs, output, total };
}

const groups = { off: [], on: [] };
for (const f of sessionFiles(root)) { const r = analyse(f); if (r) groups[r.on ? 'on' : 'off'].push(r); }

function summary(list) {
  if (!list.length) return null;
  const user = list.reduce((n, r) => n + r.user, 0), calls = list.reduce((n, r) => n + r.calls, 0);
  const inputs = list.flatMap(r => r.inputs).sort((a, b) => a - b);
  const total = list.reduce((n, r) => n + r.total, 0), output = list.reduce((n, r) => n + r.output, 0);
  return {
    sessions: list.length, messages: user, modelCalls: calls,
    callsPerMessage: calls / user,
    avgContext: inputs.reduce((a, b) => a + b, 0) / inputs.length,
    medianContext: inputs[Math.floor(inputs.length / 2)],
    peakContext: inputs[inputs.length - 1],
    tokensPerMessage: total / user,
    outputPerMessage: output / user,
    totalTokens: total
  };
}
const res = { off: summary(groups.off), on: summary(groups.on) };
if (args.includes('--json')) { console.log(JSON.stringify(res, null, 2)); process.exit(0); }

const fmt = (v, key) => v === undefined ? '—' : key === 'callsPerMessage' ? v.toFixed(1)
  : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : String(Math.round(v));
const rows = [['sessions', 'Sessions'], ['messages', 'Your messages'], ['callsPerMessage', 'Model calls per message'],
  ['avgContext', 'Avg context per call'], ['medianContext', 'Median context'], ['peakContext', 'Peak context'],
  ['tokensPerMessage', 'Tokens per message'], ['outputPerMessage', 'Output tokens per message'], ['totalTokens', 'Total tokens']];
console.log(`GEMFLOW bench — ${root}${since ? ' since ' + opt('--since') : ''}\n`);
console.log('| Metric | GEMFLOW off | GEMFLOW on | Change |\n|---|---|---|---|');
for (const [key, label] of rows) {
  const a = res.off && res.off[key], b = res.on && res.on[key];
  const ch = a && b && !['sessions', 'messages', 'totalTokens'].includes(key) ? ((b / a - 1) * 100).toFixed(0) + '%' : '';
  console.log(`| ${label} | ${fmt(a, key)} | ${fmt(b, key)} | ${ch} |`);
}
if (!res.off || !res.on) console.log('\nNeed sessions in both groups. For a fair test, run the same 3-5 tasks from the same starting code with GEMFLOW disabled (gemini extensions disable gemflow) and enabled.');
