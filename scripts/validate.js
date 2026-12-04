#!/usr/bin/env node
// Checks the extension structure. Run: node scripts/validate.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
let ok = true;
const check = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) ok = false; };
const json = p => { try { return JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')); } catch { return null; } };

const ext = json('gemini-extension.json');
check(ext, 'gemini-extension.json is valid JSON');
check(ext && /^[a-z0-9-]+$/.test(ext.name), 'extension name is kebab-case');
check(ext && /^\d+\.\d+\.\d+$/.test(ext.version), 'extension version is semver');
check(ext && ext.contextFileName && fs.existsSync(path.join(root, ext.contextFileName)), 'context file exists');
const hooks = json('hooks/hooks.json');
check(hooks && hooks.hooks, 'hooks/hooks.json is valid');
const events = ['SessionStart', 'BeforeAgent', 'BeforeTool', 'AfterTool', 'PreCompress'];
check(hooks && events.every(e => Array.isArray(hooks.hooks[e])), 'all GEMFLOW hook events are defined');
check(hooks && Object.values(hooks.hooks).flat().every(g => g.hooks.every(h => h.name && h.type === 'command' && h.command.includes('${extensionPath}'))), 'every hook has a name and uses ${extensionPath}');
check(fs.existsSync(path.join(root, 'hooks/gemflow-hook.js')), 'hook script exists');

for (const d of fs.readdirSync(path.join(root, 'skills'))) {
  const f = path.join(root, 'skills', d, 'SKILL.md');
  const text = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n') : '';
  check(/^---\n[\s\S]*?name:\s*\S+[\s\S]*?description:\s*\S+[\s\S]*?\n---/.test(text), `skills/${d}/SKILL.md has name + description`);
}
for (const c of fs.readdirSync(path.join(root, 'commands/gemflow'))) {
  const t = fs.readFileSync(path.join(root, 'commands/gemflow', c), 'utf8');
  check(/^description\s*=/m.test(t) && /^prompt\s*=/m.test(t), `commands/gemflow/${c} has description + prompt`);
}
for (const a of fs.readdirSync(path.join(root, 'agents'))) {
  const t = fs.readFileSync(path.join(root, 'agents', a), 'utf8').replace(/\r\n/g, '\n');
  check(/^---\n[\s\S]*?name:\s*\S+[\s\S]*?description:\s*\S+[\s\S]*?\n---/.test(t), `agents/${a} has name + description`);
}
for (const s of ['setup.js', 'bench.js']) check(fs.existsSync(path.join(root, 'scripts', s)), `scripts/${s} exists`);
process.exit(ok ? 0 : 1);
