# Duolingo AI Solver

A Chrome extension that captures Duolingo exercises and uses AI vision (OpenAI or Anthropic) to provide instant answers — with auto-solve for hands-free learning.

## Features

- **Side Panel UI** — Opens in Chrome's sidebar, stays visible while you learn
- **AI-Powered Solving** — Choose OpenAI (GPT-6 Luna) or Anthropic (Claude Haiku 5.5) in settings
- **Auto-Solve** — Toggle on to automatically solve each new exercise after you click Continue
- **Clean Answer Display** — Shows only the correct answer; exercise type, explanation, and details collapsed under "More"
- **Numbered Tile Tags** — For word-bank exercises, numbered badges (1, 2, 3…) appear on the tiles so you know exactly what to click, in order. Duplicate words get separate numbers
- **Auto-Click Answer** — Optional toggle that taps the word-bank tiles in order, selects the right multiple-choice option, or types the translation into the text box, presses **Check**, and moves on with **Continue**
- **Wrong-Answer Correction** — If you get one wrong, the side panel updates to Duolingo's own correct answer, and when that same question comes back for a retry the extension reuses it (no AI call, so it can't repeat the mistake)
- **Multiple Exercise Types** — Translation, matching, fill-in-the-blank, listening, word bank, select meaning, stories, and more
- **Keyboard Shortcut** — Press `Alt+S` to open the side panel and solve instantly
- **In-Page Overlay** — Answers also appear directly on the Duolingo page via `Alt+S`
- **Light Theme** — Clean UI that matches Duolingo's aesthetic

## Setup

### 1. Install the Extension

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable **Developer mode** (toggle in the top right)
3. Click **Load unpacked**
4. Select the `duolingo-extension` folder

### 2. Configure API Key

1. Click the extension icon in Chrome toolbar to open the side panel
2. Click the settings gear icon
3. Choose your **AI Provider** (OpenAI or Anthropic)
4. Enter the matching API key:
   - [OpenAI API key](https://platform.openai.com/api-keys) — needs access to the selected model (default `gpt-6-luna`)
   - [Anthropic API key](https://console.anthropic.com/settings/keys)
5. Click **Save** (leave the key box empty to keep your saved key when you only change other settings)

> Keys for each provider are stored separately, so you can switch providers without re-entering them.

## Usage

### Manual Mode

1. Navigate to a Duolingo lesson
2. Click the extension icon to open the side panel
3. Press **Capture & Solve**
4. Or press `Alt+S` anywhere on Duolingo

### Auto-Solve Mode

1. Open the side panel and toggle on **Auto-solve next exercise**
2. Click **Capture & Solve** once for the current exercise
3. Answer and click **Continue** — the next exercise solves automatically
4. Repeat: answer, continue, auto-solve, answer, continue...

### Numbered Tags & Auto-Click

- After solving a word-bank exercise, green numbered badges appear on the tiles. Click them in order; a badge disappears once its tile is tapped
- Toggle on **Auto-click & submit answer** to have the extension tap the tiles (or pick the multiple-choice option / type into the text box), press **Check** automatically, then press **Continue**. After a wrong answer it waits a bit longer so the correction shows in the side panel. The pause between steps is 3 seconds. Turn it off if you want to review the answer before submitting
- Screens without a question are skipped automatically by pressing **Continue**; on the lesson-summary screen it presses **Practice again** instead, when that button is offered
- Speaking exercises are skipped by pressing **Can't speak now**, then **Continue** on the yellow banner (no AI call is made for them)
- Select-all and matching exercises are not auto-clicked

### Wrong Answers

When Duolingo shows the red "correct answer" banner, the side panel replaces the AI answer with Duolingo's own answer, marked "Updated".

## How It Works

1. Attaches Chrome Debugger (CDP) to capture a screenshot of the active tab
2. Sends the screenshot to your selected AI vision API (OpenAI or Anthropic)
3. AI identifies the exercise type and determines the correct answer
4. Displays only the answer in the side panel (details available under "More")
5. Content script tags (and optionally taps) the matching word-bank tiles
6. Content script detects when a new exercise loads by fingerprinting the question, triggering auto-solve
7. On a wrong answer, it reads the correct answer from Duolingo's feedback banner

## Tech Stack

- Chrome Extension Manifest V3
- Chrome DevTools Protocol (CDP) for screenshot capture
- OpenAI GPT-5.4 Vision API / Anthropic Claude Vision API
- Vanilla HTML/CSS/JS (no build step required)

## Privacy

- Your API key is stored locally in Chrome's extension storage
- Screenshots are sent directly to your selected provider's API (OpenAI or Anthropic) and are not stored by the extension
- No data is collected or sent to any third-party servers

## License

MIT
