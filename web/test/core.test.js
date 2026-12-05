const { test } = require('node:test');
const assert = require('node:assert');
const C = require('../core.js');

test('estimateTokens: ~4 chars per token', () => {
  assert.strictEqual(C.estimateTokens(4000), 1000);
  assert.strictEqual(C.estimateTokens(0), 0);
  assert.strictEqual(C.estimateTokens(-5), 0);
});

test('chatIdFromUrl: app, gem, and new chat', () => {
  assert.strictEqual(C.chatIdFromUrl('https://gemini.google.com/app/f900d8e79725b56a?utm_source=x'), 'f900d8e79725b56a');
  assert.strictEqual(C.chatIdFromUrl('https://gemini.google.com/gem/coding/abc123def'), 'abc123def');
  assert.strictEqual(C.chatIdFromUrl('https://gemini.google.com/app'), null);
  assert.strictEqual(C.chatIdFromUrl('not a url'), null);
});

test('evaluate: levels by size', () => {
  assert.strictEqual(C.evaluate(10000, {}).level, 'ok');
  assert.strictEqual(C.evaluate(125000, {}).level, 'checkpoint');
  assert.strictEqual(C.evaluate(160000, {}).level, 'soft');
  assert.strictEqual(C.evaluate(210000, {}).level, 'block');
});

test('evaluate: checkpoint offered once, not while blocked', () => {
  assert.strictEqual(C.evaluate(125000, {}).offerCheckpoint, true);
  assert.strictEqual(C.evaluate(125000, { checkpointDone: true }).offerCheckpoint, false);
  assert.strictEqual(C.evaluate(210000, {}).offerCheckpoint, false);
});

test('evaluate: block, send-anyway override, re-arm after +50k', () => {
  assert.strictEqual(C.evaluate(210000, {}).blocked, true);
  assert.strictEqual(C.evaluate(220000, { overrideAt: 210000 }).blocked, false);
  assert.strictEqual(C.evaluate(260000, { overrideAt: 210000 }).blocked, true);
});

test('evaluate: settings turn blocking off', () => {
  assert.strictEqual(C.evaluate(300000, {}, { blockEnabled: false }).blocked, false);
  assert.strictEqual(C.evaluate(300000, {}, { enabled: false }).blocked, false);
  assert.strictEqual(C.evaluate(90000, {}, { blockAt: 80000 }).blocked, true);
});

test('pickHandoff: last code block, else text after the marker', () => {
  assert.strictEqual(C.pickHandoff(['a', '', ' brief text '], 'x'), 'brief text');
  assert.strictEqual(C.pickHandoff([], 'blah\nGEMFLOW handoff — start a new chat with this:\nGoal: X'), 'GEMFLOW handoff — start a new chat with this:\nGoal: X');
  assert.strictEqual(C.pickHandoff([], 'just text'), 'just text');
});

test('newChatMessage: prefix + brief', () => {
  const m = C.newChatMessage('BRIEF');
  assert.ok(m.startsWith('/gemflow Continuing from a previous chat'));
  assert.ok(m.endsWith('BRIEF'));
  assert.ok(!C.newChatMessage('B', { autoPrefix: false }).startsWith('/gemflow'));
});

test('savedPerMessage and fmt', () => {
  assert.strictEqual(C.savedPerMessage(200000, 5000), 195000);
  assert.strictEqual(C.savedPerMessage(1000, 5000), 0);
  assert.strictEqual(C.fmt(1500), '2k'); assert.strictEqual(C.fmt(2500000), '2.5M'); assert.strictEqual(C.fmt(12), '12');
});
