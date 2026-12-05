# GEMFLOW Web

Chrome/Edge extension that brings GEMFLOW's automatic token saving to **gemini.google.com** (the Gemini app on the web).

## Install (2 minutes)
1. Download `gemflow-web-1.0.0.zip` from the GEMFLOW releases (or this `web/` folder) and unzip it.
2. Open `chrome://extensions` (Edge: `edge://extensions`), turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped folder (the one with `manifest.json`).
4. Open gemini.google.com. A **GEMFLOW** pill appears bottom-right.

For best results also add the GEMFLOW skill (`../gemini-app/SKILL.md`) under Skills in the Gemini app; the extension types `/gemflow` for you in every new chat.

## What it does
| Feature | Behaviour |
|---|---|
| Size meter | Pill shows ~tokens in this chat and message count; green → yellow (120k) → orange (150k) → red (200k). Every message re-sends the whole chat, so this is your real cost per message. |
| Auto skill | Adds `/gemflow ` to the first message of every new chat (setting: prefix text, on/off). |
| Checkpoint | At ~120k: "Save brief" sends `brief` so the project state is captured while details are fresh. |
| Send block | At ~200k sending is blocked (button and Enter). **Handoff → new chat** or **Send anyway** (asks again after +50k). |
| One-click handoff | Sends `handoff`, waits for the reply, takes the last code block as the brief, saves it, copies it, opens a new chat and pastes it in for you to send. |
| Saved briefs | Last 20 briefs, insertable from the panel or copyable from the toolbar popup. |
| Stats | Estimated tokens saved (each message in a handed-off chat saves the size difference), handoffs, blocks, checkpoints. |

## Privacy
Runs only on gemini.google.com. Reads the chat text on the page only to count its size and to read the handoff reply. Stores settings, stats and briefs in Chrome's extension storage on your computer. Sends nothing anywhere.

## Limits
- Desktop Chrome/Edge only; the Gemini phone app can't run extensions (use the skill there).
- Token counts are estimates (~4 characters per token, page text only; uploaded files and images aren't counted).
- If Google changes the page, selectors in `content.js` (`SEL`) may need an update; the extension then stops showing rather than breaking Gemini.

## Develop
```bash
npm install && npm test   # 17 tests: core logic + content script on a fake Gemini page (jsdom)
```
