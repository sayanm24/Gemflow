---
name: gemflow-brief
description: Creates or updates a project's PROJECT_BRIEF.md. Use when the user says "set up GEMFLOW brief", "create brief", "update brief", or starts work in a project that has no brief.
---

# GEMFLOW brief
1. If `PROJECT_BRIEF.md` exists in the project root, read it and update only what changed.
2. If it doesn't exist, scan the project once: the manifest files (package.json, Cargo.toml, etc.), top-level folders and the README. Don't read every source file.
3. Write the brief in this format. Keep it to about 60 lines and condense instead of growing it:

```
# <Project> — Brief
## What it is      (1-3 lines, stack)
## How to run      (commands)
## Key files       (path — purpose)
## Status          (current milestone + checklist: - [ ] piece)
## Next steps
## Gotchas         (decisions, traps found)
```
4. Reply in one line: the brief was created or updated, and what changed.
