# GEMFLOW

**Same quality, less time and fewer tokens in Gemini CLI.**
GEMFLOW is the Gemini CLI edition of [LEANFLOW](https://github.com/sayanm24/Leanflow): no-waste rules, adaptive depth (plan deep, build lean), a short `PROJECT_BRIEF.md` per project, automatic handoff, and hooks that enforce them.

## Install
```bash
gemini extensions install https://github.com/sayanm24/Gemflow
```
Restart Gemini CLI. Update later with `gemini extensions update gemflow`. Needs Node.js 18+ and a Gemini CLI version with hooks.

## What you get
| Part | What it does |
|---|---|
| `GEMINI.md` | No-waste rules loaded into every session |
| Skills | `gemflow` (workflow), `gemflow-brief`, `gemflow-handoff` |
| Commands | `/gemflow:brief`, `/gemflow:handoff` |
| Hooks | Enforce the rules (below) |

## What the hooks do
All hooks run locally (`hooks/gemflow-hook.js`), send nothing anywhere, and never break a session: on any error they allow the action.

| Event | Action |
|---|---|
| SessionStart | Loads `PROJECT_BRIEF.md` (first 6,000 chars). Warns if the brief is too long, cut off, or stale (5+ commits since it changed). On resume, warns if the session is already over 150k tokens and suggests `/compress`. |
| BeforeAgent | Counts messages and suggests a handoff at 30 (then every 10). Reads the session transcript's latest token count; above 150k asks for short replies and `/compress` after the task. Strict mode blocks above 250k. |
| BeforeTool `read_file` | Blocks re-reading a file (same range) that hasn't changed in this session. Repeating the same call once more is allowed. |
| BeforeTool `run_shell_command` | Same guard for simple reads (`cat`, `head`, `tail`, `sed -n`, …). Pipes, chains and writes are never touched. |
| AfterTool | Flags tool output over 5,000 chars, and after 3 file reads in one turn nudges a subagent (e.g. `codebase_investigator`). |
| PreCompress | Forgets read tracking, since compressed context no longer holds those files. |

Settings (environment variables): `GEMFLOW_MSG_LIMIT` (30), `GEMFLOW_CTX_SOFT` (150000), `GEMFLOW_CTX_HARD` (250000), `GEMFLOW_STRICT` (0/1), `GEMFLOW_OUT_MAX` (5000).

## Why
Every message re-sends the whole session, so session size is the biggest cost. In LEANFLOW's measurements on Claude Code, fresh sessions used about 72% fewer tokens per message (early, single-user data). GEMFLOW applies the same approach to Gemini CLI; Gemini-specific numbers are not measured yet.

## Develop
```bash
node scripts/validate.js && node --test test/hook.test.js
gemini extensions link .   # use your local copy
```

MIT © Sayan Mahata
