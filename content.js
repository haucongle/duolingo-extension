let overlay = null;
let autoBusy = false; // an auto-click/type run is in progress; ignore new answers meanwhile

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "showAnswer") {
    showOverlay(message.answer);
  }

  if (message.action === "tagTiles") {
    chrome.storage.local.get("autoClick", async ({ autoClick }) => {
      console.log("[Duo AI] Answer received:", message.answer, "| auto-click:", !!autoClick);
      // A second answer arriving mid-run would cancel the first run and click again.
      if (autoBusy) {
        console.log("[Duo AI] Still clicking the previous answer, ignoring this one");
        sendResponse({ ignored: true });
        return;
      }
      let tagged = 0;
      try {
        tagged = await applyAnswer(message.answer, !!autoClick);
      } finally {
        // Replying only now keeps the side panel "busy" until the clicking is done,
        // so nothing can start a second solve on the same question.
        sendResponse({ tagged });
      }
    });
    return true; // sendResponse is called asynchronously
  }

  if (message.action === "getTiles") {
    sendResponse({ tiles: getBankTileTexts(), choices: getChoiceTexts() });
    return;
  }

  if (message.action === "clearTags") {
    clearTags();
  }

  if (message.action === "clickAudioButtons") {
    clickAudioButtonsSequentially().then(sendResponse);
    return true;
  }
});

// A key that identifies the current question but does NOT change when the
// user taps tiles, types, or when the feedback banner appears.
function getQuestionKey() {
  if (!document.querySelector('[data-test*="challenge"]')) return "";
  const text = (sel) => [...document.querySelectorAll(sel)].map((e) => e.textContent.trim());
  const tokens = [...new Set(text('[data-test="challenge-tap-token-text"]'))].sort();
  const parts = [
    text('h1, [data-test="challenge-header"]').join("|"),
    text('[data-test="hint-token"]').join(" "),
    tokens.join("|"),
    text('[data-test="challenge-choice"]').join("|")
  ];
  const key = parts.join(":::");
  return key.replace(/[:|\s]/g, "") ? key : "";
}

// Reads the "correct answer" line out of Duolingo's red feedback banner.
// Layout is: title ("Đáp án đúng:") -> answer -> action buttons.
function extractCorrectAnswer(banner) {
  const direct = banner.querySelector('[data-test*="correct-answer"], [data-test*="blame-correct"]');
  const directText = direct?.textContent.replace(/\s+/g, " ").trim();
  if (directText) return directText;

  // Fallback: group visible text (outside buttons/links) into lines by block ancestor.
  const lines = [];
  const walker = document.createTreeWalker(banner, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const t = node.textContent.replace(/\s+/g, " ").trim();
    if (!t) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest('button, a, [role="button"]')) continue;
    const block = parent.closest("h1, h2, h3, h4, p, div, li") || parent;
    const last = lines[lines.length - 1];
    if (last && last.block === block) last.text += " " + t;
    else lines.push({ block, text: t });
  }
  console.log("[Duo AI] Feedback lines:", lines.map((l) => l.text));
  // lines[0] is the title; the next line is the correct answer.
  return lines.length > 1 ? lines[1].text.replace(/\s+([.,!?;:])/g, "$1").trim() : "";
}

// Shows badges and/or performs the answer on the page. Returns how many tiles were tagged.
async function applyAnswer(answer, autoClick) {
  let tagged = 0;
  try {
    // Badges are for clicking by hand; with auto-click they only add clutter.
    tagged = tagTiles(answer, !autoClick);
    if (autoClick) {
      autoBusy = true;
      if (tagged) await autoClickTiles();
      else if (getChoiceElements().length >= 2) await selectChoice(answer);
      else if (findAnswerInput()) await typeAnswer(answer);
      else await selectChoice(answer);
    }
  } finally {
    autoBusy = false;
  }
  return tagged;
}

// --- Correct answers Duolingo revealed for questions we got wrong (reused on retry) ---

const corrections = new Map(); // question key -> correct answer text

// Splits a known sentence into the ordered word-bank tiles that spell it. Tiles may hold
// several words ("chúng tôi"), so this backtracks. Returns tile texts, or null if no fit.
function sentenceToTiles(sentence, tileTexts) {
  const clean = (t) =>
    normalizeTile(t)
      .replace(/[.,!?;:¿¡"“”…]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const words = clean(sentence).split(" ").filter(Boolean);
  const tiles = tileTexts.map((t, idx) => ({ t, idx, w: clean(t).split(" ").filter(Boolean) }));
  const used = new Set();
  const out = [];

  function dfs(i) {
    if (i === words.length) return true;
    for (const tile of tiles) {
      if (used.has(tile.idx) || !tile.w.length) continue;
      if (!tile.w.every((w, k) => words[i + k] === w)) continue;
      used.add(tile.idx);
      out.push(tile.t);
      if (dfs(i + tile.w.length)) return true;
      out.pop();
      used.delete(tile.idx);
    }
    return false;
  }

  return dfs(0) ? out : null;
}

// Turns a remembered correct answer into something applyAnswer can perform on this page.
function planKnownAnswer(known) {
  const tiles = getBankTileTexts();
  if (tiles.length >= 2) {
    const seq = sentenceToTiles(known, tiles);
    return seq && seq.length >= 2 ? seq.join(", ") : null;
  }
  if (getChoiceElements().length >= 2 || findAnswerInput()) return known;
  return null;
}

function showStaleNotice() {
  if (document.getElementById("duo-ai-stale")) return;
  const el = document.createElement("div");
  el.id = "duo-ai-stale";
  el.textContent = "Duo AI Solver was updated — press F5 to reload this page.";
  el.style.cssText =
    "position:fixed;left:16px;bottom:16px;z-index:2147483647;padding:10px 14px;" +
    "background:#fff8e5;color:#c58600;border:1px solid #f0d28a;border-radius:10px;" +
    "font:600 13px -apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.15);";
  document.body.appendChild(el);
}

// Speaking exercises: the bottom-left button reads "Can't speak now" instead of "Skip".
const CANT_SPEAK = ["tạm thời không nói được", "can't speak now", "cannot speak now"];

function cantSpeakButton() {
  const els = document.querySelectorAll('[data-test="player-skip"], button, [role="button"]');
  for (const el of els) {
    const t = normalizeTile(el.textContent);
    if (!CANT_SPEAK.some((p) => t === p || t.startsWith(p))) continue;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
    return el;
  }
  return null;
}

function watchForExerciseChanges() {
  let currentKey = getQuestionKey();
  let pendingKey = "";
  let pendingCount = 0;
  let reportedWrong = false;
  let continued = false;
  let emptyPolls = 0;
  let idlePolls = 0;
  let idleScheduled = false;

  const nextButton = () => {
    const b = document.querySelector('[data-test="player-next"]');
    return b && !b.disabled && b.getAttribute("aria-disabled") !== "true" ? b : null;
  };
  const onQuestion = () => !!document.querySelector('[data-test*="challenge"]');
  const PRACTICE_AGAIN = ["luyện tập lại", "practice again", "practise again"];
  // Lesson-summary screens offer "practice again" next to "continue"; prefer practicing.
  const practiceAgainButton = () => {
    const bySelector = document.querySelector('[data-test*="practice-again"], [data-test*="practice_again"]');
    if (bySelector) return bySelector;
    return (
      [...document.querySelectorAll('button, a, [role="button"]')].find((el) => {
        const t = el.textContent.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
        return PRACTICE_AGAIN.some((p) => t === p || t.startsWith(p));
      }) || null
    );
  };
  const idleTarget = () => practiceAgainButton() || nextButton();

  let lastSpeakSkip = 0;
  let awaitingSkip = false; // we skipped a speaking exercise and expect the yellow banner
  let skipContinueScheduled = false;

  const pollTimer = setInterval(() => {
    // After the extension is reloaded/updated, this old copy of the script is orphaned:
    // it can no longer talk to the extension. Say so instead of failing silently.
    if (!chrome.runtime?.id) {
      clearInterval(pollTimer);
      showStaleNotice();
      return;
    }

    // Speaking exercise: we can't talk to the mic, so press "Can't speak now" to skip it.
    if (autoClickOn && Date.now() - lastSpeakSkip > 4000 && cantSpeakButton()) {
      lastSpeakSkip = Date.now();
      setTimeout(() => {
        const b = cantSpeakButton();
        if (b) {
          console.log("[Duo AI] Speaking exercise, skipping:", b.textContent.trim());
          awaitingSkip = true;
          b.click();
        }
      }, 800);
    }

    // After the skip, a yellow banner appears with Continue (TIẾP TỤC): press it.
    if (awaitingSkip) {
      if (Date.now() - lastSpeakSkip > 20000) {
        awaitingSkip = false;
      } else if (!skipContinueScheduled && Date.now() - lastSpeakSkip > 1200 && !cantSpeakButton() && nextButton()) {
        skipContinueScheduled = true;
        setTimeout(() => {
          const b = nextButton();
          if (b) {
            console.log("[Duo AI] Speaking skipped, continuing");
            b.click();
          }
          awaitingSkip = false;
          skipContinueScheduled = false;
        }, stepDelay);
      }
    }

    // Non-question screens (e.g. "let's review the ones you missed"): just press Continue.
    if (autoClickOn && !onQuestion() && !document.querySelector('[data-test*="blame"]') && idleTarget()) {
      if (++idlePolls >= 2 && !idleScheduled) {
        idleScheduled = true;
        setTimeout(() => {
          const b = idleTarget();
          if (b && !onQuestion()) {
            console.log("[Duo AI] Non-question screen, pressing:", b.textContent.trim());
            b.click();
          }
          idleScheduled = false;
          idlePolls = 0;
        }, stepDelay);
      }
    } else {
      idlePolls = 0;
    }

    // After our own auto-submit, press Continue (TIẾP TỤC) on both outcomes.
    // On a wrong answer wait a bit longer so the correction can reach the side panel.
    if (autoSubmitted && !continued) {
      const isWrong = !!document.querySelector('[data-test*="blame-incorrect"]');
      const isRight = !isWrong && !!document.querySelector('[data-test*="blame-correct"]');
      if (isWrong || isRight) {
        continued = true;
        setTimeout(() => {
          const next = document.querySelector('[data-test="player-next"]');
          if (next && !next.disabled && next.getAttribute("aria-disabled") !== "true") {
            console.log(isWrong ? "[Duo AI] Wrong, continuing" : "[Duo AI] Correct! Continuing");
            next.click();
          }
        }, isWrong ? stepDelay + 1000 : stepDelay);
      }
    }

    // Wrong answer: surface Duolingo's own correct answer in the side panel.
    const wrongBanner = document.querySelector('[data-test*="blame-incorrect"]');
    if (wrongBanner && !reportedWrong && !awaitingSkip) {
      const answer = extractCorrectAnswer(wrongBanner);
      if (answer) {
        reportedWrong = true;
        console.log("[Duo AI] Wrong answer, correct is:", answer);
        if (currentKey) corrections.set(currentKey, answer);
        clearTags();
        chrome.storage.local.set({ correctedAnswer: { text: answer, ts: Date.now() } });
      }
    }

    const key = getQuestionKey();
    if (!key || key === currentKey) {
      pendingKey = "";
      pendingCount = 0;
      // A non-question screen (e.g. "review your mistakes") lasting 2+ polls means the
      // next question is new even if it is identical to the previous one (retry of a miss).
      if (!key) {
        if (++emptyPolls >= 2) currentKey = "";
      } else {
        emptyPolls = 0;
      }
      return;
    }
    emptyPolls = 0;
    if (key !== pendingKey) {
      pendingKey = key;
      pendingCount = 1;
      return;
    }
    // Same new key on 2 consecutive polls => the new question has settled.
    if (++pendingCount >= 2) {
      currentKey = key;
      pendingKey = "";
      pendingCount = 0;
      reportedWrong = false;
      continued = false;
      autoSubmitted = false;
      console.log("[Duo AI] New exercise detected");
      removeOverlay();
      clearTags();
      const known = corrections.get(key);
      const planned = known ? planKnownAnswer(known) : null;
      if (planned) {
        // We saw Duolingo's own correct answer for this exact question: reuse it, no AI call.
        console.log("[Duo AI] Known answer from an earlier attempt:", known);
        chrome.storage.local.set({ knownAnswer: { text: known, ts: Date.now() } });
        setTimeout(async () => {
          if (autoBusy || getQuestionKey() !== key) return;
          await applyAnswer(planned, autoClickOn);
        }, stepDelay);
      } else if (autoClickOn && cantSpeakButton()) {
        // Don't spend an AI call on a speaking exercise: it gets skipped, not solved.
        console.log("[Duo AI] Speaking exercise: not auto-solving");
      } else {
        chrome.storage.local.set({ exerciseChanged: Date.now() });
      }
    }
  }, 400);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", watchForExerciseChanges);
} else {
  watchForExerciseChanges();
}

async function clickAudioButtonsSequentially() {
  const buttons = findAudioButtons();
  const clicked = [];

  for (let i = 0; i < buttons.length; i++) {
    buttons[i].click();
    clicked.push(i + 1);
    await sleep(800);
  }

  return { clickedCount: clicked.length, buttonIndices: clicked };
}

function findAudioButtons() {
  const found = [];

  // Strategy 1: Duolingo's data-test="challenge-tap-token" with audio inside
  document.querySelectorAll('[data-test="challenge-tap-token"]').forEach(token => {
    const hasSpeaker = token.querySelector('[data-test="speaker-button"]') ||
                       token.querySelector('svg');
    const hasNoText = !token.querySelector('[data-test="challenge-tap-token-text"]')?.textContent?.trim();
    if (hasSpeaker && hasNoText) {
      const btn = token.querySelector('button') || token;
      found.push(btn);
    }
  });

  if (found.length > 0) return found;

  // Strategy 2: Look for speaker-button test attributes
  const speakerBtns = document.querySelectorAll('[data-test="speaker-button"]');
  if (speakerBtns.length > 0) return [...speakerBtns];

  // Strategy 3: Find buttons in the challenge area that have audio waveform SVGs but no readable text
  const challengeArea = document.querySelector('[data-test*="challenge"]') ||
                        document.querySelector('[class*="challenge"]') ||
                        document.querySelector('main');

  if (challengeArea) {
    challengeArea.querySelectorAll('button').forEach(btn => {
      const rect = btn.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;

      const hasSvg = btn.querySelector('svg');
      const textContent = btn.textContent?.replace(/\d+/g, '').trim();
      const looksLikeAudio = hasSvg && textContent.length === 0;

      if (looksLikeAudio) {
        found.push(btn);
      }
    });
  }

  if (found.length > 0) return found;

  // Strategy 4: Broadest - any visible button with an SVG speaker icon and no text
  document.querySelectorAll('button').forEach(btn => {
    const rect = btn.getBoundingClientRect();
    if (rect.width < 30 || rect.height < 30) return;
    if (rect.top < 0 || rect.top > window.innerHeight) return;

    const svgs = btn.querySelectorAll('svg');
    if (svgs.length === 0) return;

    const visibleText = btn.textContent?.replace(/\s+/g, '').replace(/\d+/g, '');
    if (visibleText.length === 0) {
      found.push(btn);
    }
  });

  return found;
}

// --- Numbered tags on word-bank tiles ---

let tagTimer = null;

function normalizeTile(s) {
  return (s || "")
    .normalize("NFC")
    // Models often return curly quotes/apostrophes (it’s) while the page uses straight ones (it's).
    .replace(/[‘’‛ʼ`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/^\s*\d+\s*[.)]\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isUsableTile(el) {
  const r = el.getBoundingClientRect();
  if (r.width < 10 || r.height < 10) return false;
  if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
  if (el.closest('[aria-disabled="true"]')) return false;
  return true;
}

// Different candidate sets, from most to least specific.
function candidateTileSets() {
  const q = (sel) => [...document.querySelectorAll(sel)];
  return [
    q('[data-test="word-bank"] [data-test*="challenge-tap-token"]'),
    q('[data-test*="challenge-tap-token"]'),
    q('[data-test*="word-bank"] button, [data-test*="word-bank"] [role="button"]'),
    q('[data-test*="token"]'),
    q('[role="button"], button')
  ];
}

function tileText(tile) {
  const el = tile.querySelector('[data-test="challenge-tap-token-text"]');
  const clone = tile.cloneNode(true);
  clone.querySelectorAll(".duo-ai-tag").forEach((n) => n.remove());
  return normalizeTile(el ? el.textContent : clone.textContent);
}

// Exact text of every word-bank tile on screen, as written (case/diacritics kept).
// Only token-specific selectors are used so we never return buttons like "Check".
function getBankTileTexts() {
  for (const set of candidateTileSets().slice(0, 2)) {
    const tiles = outermostOnly(set.filter(isUsableTile));
    const texts = tiles
      .map((t) => {
        const el = t.querySelector('[data-test="challenge-tap-token-text"]');
        const clone = (el || t).cloneNode(true);
        clone.querySelectorAll(".duo-ai-tag").forEach((n) => n.remove());
        return clone.textContent.replace(/\s+/g, " ").trim();
      })
      .filter(Boolean);
    if (texts.length >= 2) return texts;
  }
  return [];
}

// Visible text of every multiple-choice option, minus the 1/2/3 hotkey badge.
// Multiple-choice cards. Different exercise types tag them differently, so try several.
function getChoiceElements() {
  const selectors = [
    '[data-test="challenge-choice"]',
    '[data-test*="challenge-choice"]',
    '[data-test*="challenge-judge"]',
    '[role="radio"], [role="option"]'
  ];
  for (const sel of selectors) {
    const els = outermostOnly([...document.querySelectorAll(sel)]).filter(isUsableTile);
    if (els.length >= 2) return els;
  }
  return [];
}

function getChoiceTexts() {
  const els = getChoiceElements();
  return els
    .map((el, i) => {
      const t = el.textContent.replace(/\s+/g, " ").trim();
      const badge = String(i + 1);
      return t.startsWith(badge) && t.length > badge.length ? t.slice(badge.length).trim() : t;
    })
    .filter(Boolean);
}

// Selectors like [data-test*="token"] also match children of a tile (its text
// span, etc.). Keep only the outermost element so one tile = one candidate.
function outermostOnly(els) {
  const set = new Set(els);
  return els.filter((el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (set.has(p)) return false;
    }
    return true;
  });
}

function matchTiles(wanted, tiles) {
  const used = new Set();
  const plan = [];
  for (const word of wanted) {
    // Prefer the lowest on screen (the bank sits below the answer line).
    const matches = tiles
      .filter((t) => !used.has(t) && tileText(t) === word)
      .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
    const tile = matches[0];
    if (!tile) return null;
    used.add(tile);
    plan.push(tile);
  }
  return plan;
}

function clearTags() {
  clickRun++; // cancels any auto-click sequence in progress
  clearInterval(tagTimer);
  tagTimer = null;
  document.querySelectorAll(".duo-ai-tag").forEach((el) => el.remove());
  document.querySelectorAll(".duo-ai-tagged").forEach((el) => el.classList.remove("duo-ai-tagged"));
}

function tagTiles(answer, showBadges = true) {
  clearTags();
  if (!answer) return 0;

  const wanted = answer.split(",").map(normalizeTile).filter(Boolean);
  if (wanted.length < 2) return 0;

  let plan = null;
  for (const set of candidateTileSets()) {
    const tiles = outermostOnly(set.filter(isUsableTile));
    plan = matchTiles(wanted, tiles);
    if (plan) break;
  }

  if (!plan) {
    console.log("[Duo AI] Could not match answer to tiles:", wanted);
    return 0;
  }
  console.log("[Duo AI] Tagged tiles:", wanted);
  lastPlan = { wanted, tiles: plan };
  if (!showBadges) return plan.length;

  plan.forEach((tile, i) => {
    tile.classList.add("duo-ai-tagged");
    const badge = document.createElement("span");
    badge.className = "duo-ai-tag";
    badge.textContent = String(i + 1);
    tile.appendChild(badge);
  });

  // Hide a badge once its tile has been tapped; stop when nothing is left.
  tagTimer = setInterval(() => {
    let remaining = 0;
    plan.forEach((tile) => {
      const badge = tile.querySelector(".duo-ai-tag");
      if (!badge) return;
      const gone = !tile.isConnected || tile.getAttribute("aria-disabled") === "true" || tile.disabled;
      badge.style.display = gone ? "none" : "";
      if (!gone) remaining++;
    });
    // Only stop the badge timer here. clearTags() would also cancel an auto-click run.
    if (!plan.some((t) => t.isConnected)) {
      clearInterval(tagTimer);
      tagTimer = null;
    }
  }, 250);

  return plan.length;
}

// --- Auto-click ---

let clickRun = 0;
let lastPlan = null;
const stepDelay = 3000; // ms pause before moving on to the next screen
let autoClickOn = false;
chrome.storage.local.get("autoClick", ({ autoClick }) => { autoClickOn = !!autoClick; });
chrome.storage.onChanged.addListener((c) => { if (c.autoClick) autoClickOn = !!c.autoClick.newValue; });
let autoSubmitted = false; // we pressed Check ourselves for the current question

function pressElement(el) {
  const target = el.querySelector('button, [role="button"]') || el;
  target.click();
}

// Taps the tagged word-bank tiles in order. Stops if the exercise changes.
async function autoClickTiles() {
  if (!lastPlan) return;
  const run = ++clickRun;
  const { wanted, tiles } = lastPlan;

  for (let i = 0; i < wanted.length; i++) {
    if (run !== clickRun) return;
    const ok = await clickTileVerified(tiles[i], wanted[i], run);
    if (run !== clickRun) return;
    if (!ok) {
      console.log("[Duo AI] Gave up on tile, stopping so you can finish by hand:", wanted[i]);
      return;
    }
    await sleep(250); // let Duolingo finish its move animation before the next tap
  }
  if (run === clickRun) await submitAnswer(run);
}

// Number of word tiles in the page (bank + answer line). Grows by one when a tile is placed.
function tokenCount() {
  for (const set of candidateTileSets().slice(0, 2)) {
    if (set.length) return outermostOnly(set).length;
  }
  return 0;
}

// Finds an enabled tile by text, preferring the lowest one on screen (the bank, not the answer line).
function findTileByText(word) {
  for (const set of candidateTileSets()) {
    const tile = outermostOnly(set.filter(isUsableTile))
      .filter((t) => tileText(t) === word)
      .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0];
    if (tile) return tile;
  }
  return null;
}

// Taps a tile and confirms Duolingo registered it (tile disabled/moved or token count grew);
// retries a missed tap a couple of times instead of racing ahead.
async function clickTileVerified(tileRef, word, run) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (run !== clickRun) return false;
    const tile = tileRef && tileRef.isConnected && isUsableTile(tileRef) ? tileRef : findTileByText(word);
    if (!tile) return attempt > 0; // vanished after a tap => it was placed
    const before = tokenCount();
    const top0 = tile.getBoundingClientRect().top;
    pressElement(tile);
    for (let t = 0; t < 18; t++) {
      await sleep(50);
      if (run !== clickRun) return false;
      const placed =
        !tile.isConnected ||
        tile.disabled ||
        tile.getAttribute("aria-disabled") === "true" ||
        !!tile.closest('[aria-disabled="true"]') ||
        tokenCount() > before ||
        Math.abs(tile.getBoundingClientRect().top - top0) > 10;
      if (placed) return true;
    }
    console.log("[Duo AI] Tap not registered, retrying:", word);
  }
  return false;
}

// Presses "Check" (KIỂM TRA) once it becomes enabled; falls back to the Enter key.
async function submitAnswer(run) {
  await sleep(250);
  for (let i = 0; i < 20; i++) {
    if (run !== clickRun) return;
    if (document.querySelector('[data-test*="blame"]')) return; // already on feedback
    const btn = document.querySelector('button[data-test="player-next"], [data-test="player-next"]');
    if (btn && !btn.disabled && btn.getAttribute("aria-disabled") !== "true") {
      console.log("[Duo AI] Submitting answer");
      autoSubmitted = true;
      btn.click();
      return;
    }
    await sleep(100);
  }
  if (run !== clickRun) return;
  console.log("[Duo AI] Check button not found/enabled, sending Enter");
  autoSubmitted = true;
  for (const type of ["keydown", "keyup"]) {
    document.dispatchEvent(
      new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true })
    );
  }
}

function cleanAnswerText(raw) {
  return (raw || "")
    .split("\n")[0]
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*["“”]|["“”]\s*$/g, "")
    .trim();
}

// The answer box differs by exercise: <textarea> (translate) or a one-line <input> / contenteditable.
function findAnswerInput() {
  const selectors = [
    '[data-test="challenge-translate-input"]',
    '[data-test*="challenge-text-input"]',
    "textarea",
    'input[type="text"]',
    "input:not([type])",
    '[contenteditable="true"]'
  ];
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      if (el.disabled || el.readOnly) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 20 && r.height > 10) return el;
    }
  }
  return null;
}

// Types the answer into the box (React-controlled, so use real input events).
async function typeAnswer(answer) {
  const run = ++clickRun;
  const text = cleanAnswerText(answer);
  const input = findAnswerInput();
  if (!text || !input) return;

  const editable = input.isContentEditable && !("value" in input);
  const current = () => (editable ? input.textContent : input.value);

  input.focus();
  if (editable) document.execCommand("selectAll");
  else input.select?.();

  let ok = false;
  try {
    ok = document.execCommand("insertText", false, text);
  } catch (_) {}

  if ((!ok || current() !== text) && !editable) {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  console.log("[Duo AI] Typed answer:", text, "| box now contains:", current());
  await sleep(300);
  if (run === clickRun) await submitAnswer(run);
}

// Picks a multiple-choice option from answers like "2. some text" or "some text".
async function selectChoice(answer) {
  const run = ++clickRun;
  const raw = (answer || "").trim();
  if (!raw || raw.includes(",")) return; // lists / select-all are left to the user
  const choices = getChoiceElements();
  console.log("[Duo AI] selectChoice:", raw, "| options found:", choices.length);

  const wanted = normalizeTile(raw);
  let pick = choices
    .filter((c) => {
      const t = normalizeTile(c.textContent);
      return t === wanted || t.endsWith(wanted) || (wanted.length > 3 && t.includes(wanted));
    })
    .sort((a, b) => a.textContent.length - b.textContent.length)[0];

  const num = /^\s*(\d+)\s*[.)]/.exec(raw);
  if (!pick && num) pick = choices[parseInt(num[1], 10) - 1];

  if (pick) {
    console.log("[Duo AI] Selecting choice:", raw);
    pressElement(pick);
    await submitAnswer(run);
  } else if (num && parseInt(num[1], 10) <= 9) {
    // Couldn't find the cards: Duolingo also accepts the 1-9 hotkeys for options.
    console.log("[Duo AI] No option elements found, sending hotkey:", num[1]);
    for (const type of ["keydown", "keyup"]) {
      document.dispatchEvent(
        new KeyboardEvent(type, { key: num[1], code: "Digit" + num[1], bubbles: true })
      );
    }
    await sleep(300);
    if (run === clickRun) await submitAnswer(run);
  } else {
    console.log("[Duo AI] Could not match a choice for:", raw);
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function showOverlay(answer) {
  removeOverlay();

  overlay = document.createElement("div");
  overlay.id = "duo-ai-overlay";

  const header = document.createElement("div");
  header.className = "duo-ai-header";

  const title = document.createElement("span");
  title.className = "duo-ai-title";
  title.textContent = "AI Answer";

  const closeBtn = document.createElement("button");
  closeBtn.className = "duo-ai-close";
  closeBtn.textContent = "\u00D7";
  closeBtn.addEventListener("click", removeOverlay);

  header.appendChild(title);
  header.appendChild(closeBtn);

  const body = document.createElement("div");
  body.className = "duo-ai-body";
  body.textContent = answer;

  const actions = document.createElement("div");
  actions.className = "duo-ai-actions";

  const copyBtn = document.createElement("button");
  copyBtn.className = "duo-ai-btn";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", () => {
    navigator.clipboard.writeText(answer);
    copyBtn.textContent = "Copied!";
    setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
  });

  const dismissBtn = document.createElement("button");
  dismissBtn.className = "duo-ai-btn duo-ai-btn-ghost";
  dismissBtn.textContent = "Dismiss";
  dismissBtn.addEventListener("click", removeOverlay);

  actions.appendChild(copyBtn);
  actions.appendChild(dismissBtn);

  overlay.appendChild(header);
  overlay.appendChild(body);
  overlay.appendChild(actions);

  document.body.appendChild(overlay);

  requestAnimationFrame(() => {
    overlay.classList.add("duo-ai-visible");
  });
}

function removeOverlay() {
  if (overlay) {
    overlay.classList.remove("duo-ai-visible");
    setTimeout(() => {
      overlay?.remove();
      overlay = null;
    }, 200);
  }
}
