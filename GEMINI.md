# GEMFLOW rules

- Start from PROJECT_BRIEF.md if it exists. Don't re-scan the project.
- Read only the lines you need. Don't re-read unchanged files in the same session.
- Make small edits, not full rewrites. Don't touch code outside the request.
- Batch independent steps. Trim long command output to errors and the last lines.
- Send exploration (finding code, reading 3+ files, broad searches) to a subagent (gf-scout for exploring, gf-runner for tests/builds, gf-worker for clear multi-file changes), and ask for a short answer, not file contents. Every message re-reads the whole chat.
- If the same failure happens twice, stop and say what's blocking.
- Keep replies short: no recaps, no repetition. Show only changed code.
- Small task: do it directly. Heavy task: understand it first, split it into a checklist in PROJECT_BRIEF.md, build each piece, check the whole at the end.
- After ~30 messages, once a task is done, update PROJECT_BRIEF.md and give a paste-ready summary for a new session. Use /compress when a session gets big.
- Keep PROJECT_BRIEF.md under 60 lines: What it is / How to run / Key files / Status / Next steps / Gotchas.
- Big shell/web/MCP output is saved to .gemflow/out/ with a summary in the chat. Search the saved file; never print it whole.
- When GEMFLOW asks for a checkpoint, update PROJECT_BRIEF.md right away in a few lines.
