// Run: node --test test/hook.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');

const HOOK = path.join(__dirname, '..', 'hooks', 'gemflow-hook.js');
const run = (mode, input, env = {}) => {
  const r = spawnSync(process.execPath, [HOOK, mode], { input: typeof input === 'string' ? input : JSON.stringify(input), env: { ...process.env, ...env } });
  assert.strictEqual(r.status, 0, 'hook must always exit 0');
  const out = r.stdout.toString();
  return out ? JSON.parse(out) : null;
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gf-'));
const sid = () => 'test-' + Math.random().toString(36).slice(2);
const ctxOf = o => o && o.hookSpecificOutput && o.hookSpecificOutput.additionalContext;
// Gemini-style transcript: one JSON file, model messages carry tokens.input.
const transcript = input => {
  const f = path.join(tmp(), 'session.json');
  fs.writeFileSync(f, JSON.stringify({ sessionId: 'x', messages: [
    { type: 'user', content: 'hi' },
    { type: 'gemini', content: 'a', tokens: { input: 1000, output: 10, cached: 0, total: 1010 } },
    { type: 'gemini', content: 'b', tokens: { input, output: 10, cached: 0, total: input + 10 } }] }, null, 2));
  return f;
};
const touch = f => fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));

test('session start injects the project brief', () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'PROJECT_BRIEF.md'), '# Demo — Brief\n');
  const o = run('session-start', { session_id: sid(), cwd: dir, source: 'startup' });
  assert.strictEqual(o.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(ctxOf(o), /Demo — Brief/);
});

test('session start suggests a brief when missing', () => {
  assert.match(ctxOf(run('session-start', { session_id: sid(), cwd: tmp(), source: 'startup' })), /No PROJECT_BRIEF\.md/);
});

test('long brief is flagged', () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'PROJECT_BRIEF.md'), 'x\n'.repeat(80));
  assert.match(ctxOf(run('session-start', { session_id: sid(), cwd: dir })), /budget 60/);
});

test('brief over 6000 chars is cut with a warning', () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'PROJECT_BRIEF.md'), 'y'.repeat(8000));
  const c = ctxOf(run('session-start', { session_id: sid(), cwd: dir }));
  assert.match(c, /cut here by GEMFLOW/); assert.match(c, /25% is cut off/);
});

test('big resumed session warns to /compress', () => {
  const c = ctxOf(run('session-start', { session_id: sid(), cwd: tmp(), source: 'resume', transcript_path: transcript(200000) }));
  assert.match(c, /~200k tokens/); assert.match(c, /\/compress/);
});

test('small resumed session has no warning', () => {
  assert.doesNotMatch(ctxOf(run('session-start', { session_id: sid(), cwd: tmp(), source: 'resume', transcript_path: transcript(20000) })), /resumed/);
});

test('read_file guard: allow, deny, escape hatch, allow after change', () => {
  const dir = tmp(), f = path.join(dir, 'a.txt'), s = sid(); fs.writeFileSync(f, 'one');
  const input = { session_id: s, cwd: dir, tool_name: 'read_file', tool_input: { file_path: f } };
  assert.strictEqual(run('pre-read', input), null);
  const d = run('pre-read', input);
  assert.strictEqual(d.decision, 'deny'); assert.match(d.reason, /a\.txt/);
  assert.strictEqual(run('pre-read', input), null);            // second identical try allowed
  fs.writeFileSync(f, 'two'); touch(f);
  assert.strictEqual(run('pre-read', input), null);            // changed file allowed
});

test('read_file guard: relative path and absolute_path param', () => {
  const dir = tmp(), f = path.join(dir, 'b.txt'), s = sid(); fs.writeFileSync(f, 'x');
  assert.strictEqual(run('pre-read', { session_id: s, cwd: dir, tool_input: { absolute_path: f } }), null);
  assert.strictEqual(run('pre-read', { session_id: s, cwd: dir, tool_input: { file_path: 'b.txt' } }).decision, 'deny');
});

test('read_file guard: different range is a different read', () => {
  const dir = tmp(), f = path.join(dir, 'c.txt'), s = sid(); fs.writeFileSync(f, 'x');
  assert.strictEqual(run('pre-read', { session_id: s, tool_input: { file_path: f, offset: 0, limit: 10 } }), null);
  assert.strictEqual(run('pre-read', { session_id: s, tool_input: { file_path: f, offset: 10, limit: 10 } }), null);
});

test('shell read guard: cat twice is denied, then allowed', () => {
  const dir = tmp(), s = sid(); fs.writeFileSync(path.join(dir, 'd.txt'), 'x');
  const input = { session_id: s, cwd: dir, tool_name: 'run_shell_command', tool_input: { command: 'cat d.txt' } };
  assert.strictEqual(run('pre-shell', input), null);
  assert.strictEqual(run('pre-shell', input).decision, 'deny');
  assert.strictEqual(run('pre-shell', input), null);
});

test('shell read guard ignores pipes, writes and sed -i', () => {
  const dir = tmp(), s = sid(); fs.writeFileSync(path.join(dir, 'e.txt'), 'x');
  for (const command of ['cat e.txt | grep x', 'sed -i s/x/y/ e.txt', 'echo hi > e.txt', 'npm test']) {
    run('pre-shell', { session_id: s, cwd: dir, tool_input: { command } });
    assert.strictEqual(run('pre-shell', { session_id: s, cwd: dir, tool_input: { command } }), null, command);
  }
});

test('shell read guard respects dir_path', () => {
  const dir = tmp(), sub = path.join(dir, 'sub'), s = sid(); fs.mkdirSync(sub); fs.writeFileSync(path.join(sub, 'f.txt'), 'x');
  const input = { session_id: s, cwd: dir, tool_input: { command: 'head f.txt', dir_path: 'sub' } };
  assert.strictEqual(run('pre-shell', input), null);
  assert.strictEqual(run('pre-shell', input).decision, 'deny');
});

test('prompt: no output on a small session', () => {
  assert.strictEqual(run('prompt', { session_id: sid(), prompt: 'hi', transcript_path: transcript(10000) }), null);
});

test('prompt: big context nudges /compress', () => {
  const o = run('prompt', { session_id: sid(), prompt: 'hi', transcript_path: transcript(180000) });
  assert.strictEqual(o.hookSpecificOutput.hookEventName, 'BeforeAgent');
  assert.match(ctxOf(o), /~180k tokens/);
});

test('prompt: strict mode blocks above the hard limit', () => {
  const o = run('prompt', { session_id: sid(), transcript_path: transcript(300000) }, { GEMFLOW_STRICT: '1' });
  assert.strictEqual(o.decision, 'deny'); assert.match(o.reason, /strict mode/);
});

test('prompt: strict mode off does not block', () => {
  assert.notStrictEqual(run('prompt', { session_id: sid(), transcript_path: transcript(300000) }).decision, 'deny');
});

test('prompt: handoff nudge at the message limit', () => {
  const s = sid(); let o;
  for (let i = 0; i < 3; i++) o = run('prompt', { session_id: s }, { GEMFLOW_MSG_LIMIT: '3' });
  assert.match(ctxOf(o), /reached 3 messages/);
});

test('missing or broken transcript is treated as small', () => {
  assert.strictEqual(run('prompt', { session_id: sid(), transcript_path: '/no/such/file.json' }), null);
  const f = path.join(tmp(), 'bad.json'); fs.writeFileSync(f, '{not json');
  assert.strictEqual(run('prompt', { session_id: sid(), transcript_path: f }), null);
});

test('post-tool: big shell output is flagged (string llmContent)', () => {
  const o = run('post-tool', { session_id: sid(), tool_name: 'run_shell_command', tool_input: { command: 'npm install' }, tool_response: { llmContent: 'z'.repeat(9000), returnDisplay: '' } });
  assert.strictEqual(o.hookSpecificOutput.hookEventName, 'AfterTool');
  assert.match(ctxOf(o), /~9k characters/);
});

test('post-tool: big output in Part array is flagged', () => {
  const o = run('post-tool', { session_id: sid(), tool_name: 'read_file', tool_input: {}, tool_response: { llmContent: [{ text: 'a'.repeat(4000) }, { text: 'b'.repeat(4000) }] } });
  assert.match(ctxOf(o), /~8k characters/);
});

test('post-tool: small output is silent', () => {
  assert.strictEqual(run('post-tool', { session_id: sid(), tool_name: 'run_shell_command', tool_input: { command: 'ls' }, tool_response: { llmContent: 'ok' } }), null);
});

test('post-tool: 3rd read in a turn nudges a subagent once', () => {
  const s = sid(); run('prompt', { session_id: s });
  const r = () => run('post-tool', { session_id: s, tool_name: 'read_file', tool_input: {}, tool_response: { llmContent: 'x' } });
  assert.strictEqual(r(), null); assert.strictEqual(r(), null);
  assert.match(ctxOf(r()), /subagent/);
  assert.strictEqual(r(), null);                                // only once per turn
});

test('reset (PreCompress) forgets reads but keeps the message count', () => {
  const dir = tmp(), f = path.join(dir, 'g.txt'), s = sid(); fs.writeFileSync(f, 'x');
  const input = { session_id: s, tool_input: { file_path: f } };
  run('prompt', { session_id: s }, { GEMFLOW_MSG_LIMIT: '2' });
  run('pre-read', input);
  run('reset', { session_id: s, trigger: 'auto' });
  assert.strictEqual(run('pre-read', input), null);             // read allowed again after compression
  assert.match(ctxOf(run('prompt', { session_id: s }, { GEMFLOW_MSG_LIMIT: '2' })), /reached 2 messages/);
});

test('garbage input never breaks the session', () => {
  for (const m of ['session-start', 'prompt', 'pre-read', 'pre-shell', 'post-tool', 'reset', 'unknown']) run(m, 'not json');
});
