# GEMFLOW — Project Brief

## What it is
Gemini CLI extension port of LEANFLOW v4.3.2 (github.com/sayanm24/Leanflow): no-waste rules, adaptive depth, PROJECT_BRIEF.md, auto handoff, plus enforcing hooks. Node hook script, no dependencies. MIT.

## How to run
- Tests: `node scripts/validate.js && node --test test/hook.test.js` (24 tests, CI Win/macOS/Linux)
- Install: `gemini extensions install https://github.com/sayanm24/Gemflow`; local dev `gemini extensions link .`

## Key files
- `gemini-extension.json` — manifest (contextFileName GEMINI.md)
- `hooks/hooks.json` — SessionStart, BeforeAgent, BeforeTool (read_file, run_shell_command), AfterTool, PreCompress
- `hooks/gemflow-hook.js` — modes session-start | prompt | pre-read | pre-shell | post-tool | reset; env GEMFLOW_MSG_LIMIT, _CTX_SOFT, _CTX_HARD, _STRICT, _OUT_MAX
- `GEMINI.md`, `skills/`, `commands/gemflow/`

## Status
- [x] v1.0.0 port of LEANFLOW v4.3.2 (no Phase 1 features)
- [ ] Test in a real Gemini CLI session (hooks fire, transcript token parsing, deny messages)
- [ ] Measure Gemini sessions (port scripts/measure.js to Gemini transcripts)

## Next steps
1. Real-session test; confirm transcript `tokens.input` format and read_file param name
2. Gemini measurement script
3. Follow LEANFLOW roadmap (auto chat-size control, output-to-file) once built there

## Gotchas
- Context size comes from the transcript's latest `"tokens": {"input": N}`; if Gemini changes that format, size checks go silent (never break)
- Gemini compress command is `/compress`, not `/compact`
- Commits authored as Sayan, no Claude co-author trailer
