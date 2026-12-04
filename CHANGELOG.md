# Changelog

## 1.0.0 — 2026-12-05
First release: LEANFLOW for Gemini CLI, with the full 9/10 roadmap built in.
- Output offload: shell, web_fetch and MCP output over 5k chars saved to `.gemflow/out/`, summary in the chat
- Automatic size control: brief checkpoint at ~120k, prompt block at ~200k (resend to continue, re-arms every +50k), resume guard over 150k
- `scripts/setup.js`: sets `model.compressionThreshold` to 0.12 with a backup
- Subagents `gf-scout`, `gf-runner`, `gf-worker` on a Flash model
- `/gemflow:stats`, `/gemflow:doctor`, `/gemflow:brief`, `/gemflow:handoff`
- `scripts/bench.js`: GEMFLOW off vs on from real session token counts
- Repeat-read guard for `read_file` and shell reads, brief loading with length/cut/stale warnings, handoff nudges
- 37 tests, CI on Windows/macOS/Linux
