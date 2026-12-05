# GEMFLOW

**Same quality, less time and fewer tokens in Gemini CLI — automatically.**
GEMFLOW is the Gemini CLI edition of [LEANFLOW](https://github.com/sayanm24/Leanflow). It keeps sessions small without relying on you to remember: big outputs go to files, repeat reads are blocked, the brief is checkpointed before compression, and oversized sessions are stopped until you `/compress`.

## Install
```bash
gemini extensions install https://github.com/sayanm24/Gemflow
node ~/.gemini/extensions/gemflow/scripts/setup.js   # once: compress at ~120k instead of ~500k
```
Restart Gemini CLI, then run `/gemflow:doctor` to check everything works. Needs Node.js 18+ and a Gemini CLI version with hooks and subagents.

## Gemini app (web and mobile)
**Website, automatic:** the [GEMFLOW Web](web/) Chrome/Edge extension adds a size meter, auto `/gemflow`, brief checkpoint, send block and one-click handoff to gemini.google.com.

**Phone and web, instructions only:** use the Gemini app skill: download [`gemini-app/SKILL.md`](gemini-app/SKILL.md), then in gemini.google.com open **Skills → upload a skill** and add it. It gives short replies, a project brief and automatic handoff blocks, but nothing is enforced (no hooks in the app).

## Why
Every message re-sends the whole session. In LEANFLOW's own Claude Code logs, about 98% of tokens were the chat being re-read, and fresh small sessions used ~72% fewer tokens per message (early, single-user data). So the main job is keeping sessions small — and people ignore "please compact" messages, so GEMFLOW enforces it.

## What it does
| Feature | How |
|---|---|
| **Output offload** | Shell, `web_fetch` and MCP output over 5,000 chars is saved to `.gemflow/out/` (git-ignored, newest 50 kept). The chat gets a summary: error lines, first and last lines, and the file path. |
| **Repeat-read guard** | Re-reading an unchanged file (via `read_file` or `cat`/`head`/`sed -n`) is blocked once; repeating the call is allowed. |
| **Brief checkpoint** | At ~120k tokens the model updates `PROJECT_BRIEF.md` (or creates it) before compression can blur the details. |
| **Size block** | At ~200k tokens the prompt is blocked until `/compress`; sending it again continues anyway. Blocks again every +50k. |
| **Resume guard** | Resuming a session over 150k blocks the first prompt until `/compress` (resend to skip). |
| **Earlier compression** | `scripts/setup.js` sets `model.compressionThreshold` to 0.12 (Gemini's default 0.5 waits until ~500k on 1M-token models). |
| **Cheap subagents** | `gf-scout` (explore), `gf-runner` (tests/builds), `gf-worker` (clear multi-file changes) on a Flash model, returning short answers. |
| **Handoff** | At 30 messages (then every 10), after the current task: update the brief and give a paste-ready summary. |
| **Stats** | `/gemflow:stats` — repeat reads blocked, output kept out of the chat, compressions, this session and all time. |
| **Doctor** | `/gemflow:doctor` — Node version, hooks firing, transcript token reading, brief size, compression setting. |
| **Benchmark** | `node scripts/bench.js` — real token counts from your Gemini session files, GEMFLOW off vs on. |
| **Rules & skills** | `GEMINI.md` no-waste rules; skills `gemflow`, `gemflow-brief`, `gemflow-handoff`; `/gemflow:brief`, `/gemflow:handoff`. |

## What the hooks touch
All hooks run locally in `hooks/gemflow-hook.js`, send nothing anywhere, and never break a session: on any internal error they allow the action.
- **Read:** your prompt text (only to spot the stats/doctor commands), tool names and inputs, tool output size, the session transcript's latest token count, `PROJECT_BRIEF.md`, `git log` dates, Gemini settings files (doctor only).
- **Write:** `.gemflow/out/` in the project (saved outputs), session state in the OS temp folder, `~/.gemflow/` (totals and a session-id log for the benchmark).

## Settings
Environment variables: `GEMFLOW_CTX_CHECKPOINT` (120000), `GEMFLOW_CTX_SOFT` (150000), `GEMFLOW_CTX_HARD` (200000), `GEMFLOW_STRICT` (1; 0 = never block), `GEMFLOW_OUT_MAX` (5000), `GEMFLOW_OFFLOAD` (1; 0 = never save outputs), `GEMFLOW_MSG_LIMIT` (30), `GEMFLOW_HOME` (~/.gemflow).

## Benchmark it yourself
1. Pick 3–5 real tasks (a bug fix, a feature, a refactor, a question, exploring the repo) and a fixed starting commit.
2. Run them with `gemini extensions disable gemflow`, reset the code, then again with it enabled.
3. `node ~/.gemini/extensions/gemflow/scripts/bench.js --since <date>` and share the table.

## Develop
```bash
node scripts/validate.js && node --test test/hook.test.js   # 37 tests
gemini extensions link .
```

MIT © Sayan Mahata
