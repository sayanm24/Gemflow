# GEMFLOW — Project Brief

## What it is
Gemini CLI extension port of LEANFLOW v4.3.2 (github.com/sayanm24/Leanflow): no-waste rules, adaptive depth, PROJECT_BRIEF.md, auto handoff, plus enforcing hooks. Node hook script, no dependencies. MIT.

## How to run
- Tests: `node scripts/validate.js && node --test test/hook.test.js` (24 tests, CI Win/macOS/Linux)
- Install: `gemini extensions install https://github.com/sayanm24/Gemflow`; local dev `gemini extensions link .`

## Key files
- `gemini-extension.json` — manifest (contextFileName GEMINI.md)
- `hooks/hooks.json` — SessionStart, BeforeAgent, BeforeTool (read_file, run_shell_command), AfterTool (read/shell/web_fetch/mcp_), PreCompress
- `hooks/gemflow-hook.js` — modes session-start | prompt | pre-read | pre-shell | post-tool | reset; stats/doctor answered in BeforeAgent via `[gemflow:stats]` / `[gemflow:doctor]` tags
- `agents/` gf-scout, gf-runner, gf-worker (model gemini-3-flash-preview)
- `scripts/setup.js` (compressionThreshold 0.12), `scripts/bench.js` (off vs on), `scripts/validate.js`
- `GEMINI.md`, `skills/`, `commands/gemflow/` (brief, handoff, stats, doctor)
- `gemini-app/SKILL.md` — instructions-only skill for the Gemini app
- `web/` — GEMFLOW Web, Chrome MV3 extension for gemini.google.com (core.js pure logic, content.js page + `SEL` selectors, popup); `npm test --prefix web` (17 tests, jsdom)

## Status
- [x] v1.0.0: port + 9/10 plan (offload, size control, checkpoint, resume guard, setup, subagents, stats, doctor, bench); 37 tests
- [x] Gemini app skill + GEMFLOW Web 1.0.0 (meter, auto /gemflow, checkpoint, send block, handoff, briefs, stats)
- [ ] Real gemini.google.com test of GEMFLOW Web (selectors, handoff flow)
- [ ] Real Gemini CLI session test (`/gemflow:doctor` all OK)
- [ ] Controlled benchmark (3–5 tasks, off vs on) → README table
- [ ] Gemini extensions gallery listing, demo GIF

## Next steps
1. Install, run setup.js, `/gemflow:doctor`; confirm transcript `tokens.input`, AfterTool deny replaces output, subagent model id works
2. Run the benchmark, publish the table
3. Port offload/size control/stats/bench back to LEANFLOW

## Gotchas
- Context size comes from the transcript's latest `"tokens": {"input": N}`; if that format changes, size checks go silent (doctor shows it)
- AfterTool `decision: deny` + `reason` replaces the tool result (used for offload)
- Subagent model `gemini-3-flash-preview` may need updating when Google renames models
- Gemini compress command is `/compress`
- Commits authored as Sayan, no Claude co-author trailer
