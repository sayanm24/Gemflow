#!/usr/bin/env node
// One-time setup: make Gemini CLI compress earlier, so sessions stay small automatically.
// Usage: node scripts/setup.js [--threshold 0.12] [--project] [--dry-run]
//   --threshold  fraction of the context window that triggers compression (default 0.12 = ~120k on 1M models)
//   --project    write .gemini/settings.json in the current folder instead of ~/.gemini/settings.json
// Makes a .bak copy before changing anything. Gemini needs a restart afterwards.
const fs = require('fs'), path = require('path'), os = require('os');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const threshold = parseFloat(opt('--threshold') || '0.12');
if (!(threshold > 0 && threshold < 1)) { console.error('threshold must be between 0 and 1'); process.exit(1); }
const file = args.includes('--project') ? path.join(process.cwd(), '.gemini', 'settings.json') : path.join(os.homedir(), '.gemini', 'settings.json');

let settings = {};
if (fs.existsSync(file)) {
  try { settings = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { console.error(`${file} is not plain JSON (comments?). Add "model": { "compressionThreshold": ${threshold} } by hand.`); process.exit(1); }
}
const before = settings.model && settings.model.compressionThreshold;
settings.model = { ...(settings.model || {}), compressionThreshold: threshold };
if (args.includes('--dry-run')) { console.log(`Would set model.compressionThreshold ${before ?? '(unset)'} -> ${threshold} in ${file}`); process.exit(0); }
fs.mkdirSync(path.dirname(file), { recursive: true });
if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
console.log(`GEMFLOW: model.compressionThreshold ${before ?? '(unset)'} -> ${threshold} in ${file}` + (fs.existsSync(file + '.bak') ? ` (backup: ${file}.bak)` : ''));
console.log('Restart Gemini CLI to apply.');
