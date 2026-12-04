# Changelog

## 1.0.0 — 2026-12-05
First release. Port of LEANFLOW v4.3.2 to Gemini CLI:
- `GEMINI.md` rules, skills (gemflow, gemflow-brief, gemflow-handoff), commands `/gemflow:brief` and `/gemflow:handoff`
- Hooks: brief loading with length/cut/stale warnings, big-resume warning, message and context-size checks, strict mode, re-read guard for `read_file` and shell reads, big-output and subagent nudges, reset on PreCompress
- 24 tests, CI on Windows/macOS/Linux
