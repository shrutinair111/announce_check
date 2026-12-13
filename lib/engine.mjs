// lib/engine.mjs
// Opens a page, does what a user would do (steps), and records what gets
// announced. Two ways to listen:
//
//   engine: "rules"       Runs anywhere, headless. Uses lib/rules.js, which
//                         encodes what we learned from real VoiceOver testing.
//   engine: "voiceover"   Mac only. Drives the real VoiceOver with Guidepup and
//                         records what it actually said. Slower and sometimes
//                         flaky to automate; treat its silence with suspicion.

import { webkit, chromium } from "playwright";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const RULES_JS = fs.readFileSync(path.join(here, "rules.js"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Steps ----------
// { do: "click", target: "#apply" }
// { do: "fill", target: "#code", value: "SAVE20" }
// { do: "press", target: "#code", value: "Enter" }   (target optional)
// { do: "type", target: "#q", value: "hello" }       (types key by key)
// { do: "wait", ms: 1000 }
// { do: "waitFor", target: ".msg.bot" }
// If a step can't run (the element never appears, a click finds nothing), the check
// didn't reach the state it was meant to test. That's reported as "Not reached",
// never as "Not heard": a check that never got there can't say anything about the page.
class NotReached extends Error {
  constructor(index, step, reason) {
    super(reason);
    this.index = index;
    this.step = step;
  }
}

async function runSteps(page, steps = []) {
  for (const [i, s] of steps.entries()) {
    const timeout = s.ms ?? 10000;
    try {
      switch (s.do) {
        case "click": await page.click(s.target, { timeout }); break;
        case "fill": await page.fill(s.target, s.value ?? "", { timeout }); break;
        case "type": await page.locator(s.target).pressSequentially(s.value ?? "", { delay: 30, timeout }); break;
        case "press":
          if (s.target) await page.press(s.target, s.value, { timeout });
          else await page.keyboard.press(s.value);
          break;
        case "wait": await sleep(s.ms ?? 1000); break;
        case "waitFor": await page.waitForSelector(s.target, { timeout: s.ms ?? 15000 }); break;
        default: throw new Error(`Unknown step "${s.do}". Use click, fill, type, press, wait or waitFor.`);
      }
    } catch (err) {
      if (String(err.message).startsWith("Unknown step")) throw err;
      throw new NotReached(i, s, `Step ${i + 1} (${s.do}${s.target ? ` ${s.target}` : ""}) couldn't run: ${String(err.message).split("\n")[0]}`);
    }
  }
}

// One line per step, so a person can reproduce the exact state the check reached
export function describeSteps(steps = []) {
  return steps.map((s, i) => {
    const what = s.do === "wait" ? `wait ${s.ms ?? 1000} ms` : `${s.do} ${s.target ?? ""}${s.value != null ? ` "${s.value}"` : ""}`.trim();
    return `${i + 1}. ${what}`;
  });
}

function notReached(err, { url, setup, steps, engine, browser }) {
  return {
    engine,
    browser,
    url,
    verdict: "Not reached",
    reached: false,
    reason: err.message,
    failedStep: { phase: err.phase, index: err.index, ...err.step },
    stepsRun: describeSteps([...setup, ...steps]),
    expectedText: "",
    coverage: 0,
    coverageIfAtRiskMessagesAreHeard: 0,
    fragments: 0,
    heardInstead: [],
    rulesHit: [],
    likelyCause: null,
    announcements: [],
    note: "The check never reached the state it was meant to test, so it says nothing about what a screen reader hears. Fix the steps (or check the page loads the same way for you), then run it again.",
  };
}

// Wait until the page stops changing for `quietMs` (or `maxMs` passes)
async function settle(page, quietMs = 4500, maxMs = 30000) {
  const t0 = Date.now();
  let last = "", since = Date.now();
  while (Date.now() - t0 < maxMs) {
    const snap = await page.evaluate(() => document.body.innerText.length + ":" + (window.__announce?.events.length ?? 0));
    if (snap !== last) { last = snap; since = Date.now(); }
    else if (Date.now() - since > quietMs) return;
    await sleep(200);
  }
}

// ---------- Scoring ----------
const STOP = new Set(["the", "and", "for", "you", "your", "are", "this", "that", "with", "was", "but", "not", "can", "has", "have", "its", "into", "from", "like"]);
export function words(s) {
  return (s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
}

export function score(events, expectedText) {
  const expected = new Set(words(expectedText));
  const said = events.filter((e) => e.status === "announced");
  const risky = events.filter((e) => e.status === "at risk");
  const cover = (list) => {
    if (!expected.size) return 0;
    const heard = new Set(list.flatMap((e) => words(e.text)));
    return [...expected].filter((w) => heard.has(w)).length / expected.size;
  };
  const coverage = cover(said);
  const coverageIfRiskyHeard = cover([...said, ...risky]);

  const onTopic = said.filter((e) => words(e.text).some((w) => expected.has(w)));
  const avgWords = onTopic.length ? onTopic.reduce((n, e) => n + words(e.text).length, 0) / onTopic.length : 0;
  const fragmented = onTopic.length >= 8 && avgWords < 4;
  const heardInstead = said
    .filter((e) => !words(e.text).some((w) => expected.has(w)))
    .map((e) => e.text)
    .slice(0, 6);

  let verdict;
  if (!expected.size) verdict = "No expected text given";
  else if (fragmented && coverage >= 0.2) verdict = "Heard in fragments";
  else if (coverage >= 0.6) verdict = "Heard";
  else if (coverageIfRiskyHeard >= 0.6) verdict = "At risk";
  else if (coverage >= 0.2) verdict = "Partly heard";
  else verdict = "Not heard";

  // R1: nothing about the expected message was announced at all, so it most
  // likely appeared on screen outside any live region
  const rulesHit = [...new Set(events.filter((e) => e.rule).map((e) => e.rule))];
  let likelyCause = null;
  // (R6 to R8 "issue" events quote the message, so they don't count as hearing it)
  const messages = events.filter((e) => e.status !== "issue");
  if (expected.size && coverageIfRiskyHeard < 0.2 && !messages.some((e) => words(e.text).some((w) => expected.has(w)))) {
    rulesHit.unshift("R1");
    likelyCause = "R1: the message never reached a live region. It most likely appeared on screen in an element screen readers don't watch.";
  }

  const round = (n) => Math.round(n * 100) / 100;
  return {
    verdict,
    coverage: round(coverage),
    coverageIfAtRiskMessagesAreHeard: round(coverageIfRiskyHeard),
    fragments: onTopic.length,
    heardInstead,
    rulesHit,
    likelyCause,
  };
}

// ---------- Browser ----------
async function openBrowser({ browser = "auto", headless = true } = {}) {
  const exe = process.env.ANNOUNCE_CHECK_CHROMIUM; // optional custom Chromium path
  const tryWebkit = browser === "webkit" || (browser === "auto" && !exe);
  if (tryWebkit) {
    try { return { b: await webkit.launch({ headless }), name: "webkit" }; }
    catch (e) { if (browser === "webkit") throw e; }
  }
  return {
    b: await chromium.launch({ headless, ...(exe ? { executablePath: exe } : {}) }),
    name: "chromium",
  };
}

async function getExpectedText(page, expect = {}) {
  if (expect.text) return expect.text;
  if (expect.selector) {
    return page.evaluate((sel) => {
      const els = document.querySelectorAll(sel);
      return els.length ? els[els.length - 1].innerText.trim() : "";
    }, expect.selector);
  }
  return "";
}

// Marks whether a NotReached came from the setup steps or the scored steps
const tag = (phase) => (err) => { if (err instanceof NotReached) err.phase = phase; throw err; };

// ---------- Main check ----------
export async function checkAnnouncements({ url, steps = [], expect = {}, engine = "rules", browser = "auto", setup = [] }) {
  if (engine === "voiceover") return checkWithVoiceOver({ url, steps, expect, setup });

  const { b, name } = await openBrowser({ browser, headless: true });
  try {
    const page = await b.newPage();
    await page.addInitScript(RULES_JS);
    await page.goto(url, { waitUntil: "load" });
    await sleep(300);
    // Setup steps (like a warm-up question) run first; their announcements aren't scored
    try {
      if (setup.length) { await runSteps(page, setup).catch(tag("setup")); await settle(page); }
      await page.evaluate(() => window.__announceReset());
      await runSteps(page, steps).catch(tag("steps"));
    } catch (err) {
      if (err instanceof NotReached) return notReached(err, { url, setup, steps, engine: "rules", browser: name });
      throw err;
    }
    await settle(page);
    await page.evaluate(() => window.__announceFinish()); // R7 and R8 are judged now
    const events = await page.evaluate(() => window.__announce.events);
    const expectedText = await getExpectedText(page, expect);
    // The element the check is about never appeared, so there was nothing to hear
    if (expect.selector && !expectedText) {
      const err = new NotReached(steps.length - 1, steps.at(-1) ?? {}, `The expected element (${expect.selector}) wasn't on the page after the steps ran`);
      err.phase = "expect";
      return notReached(err, { url, setup, steps, engine: "rules", browser: name });
    }
    return {
      engine: "rules",
      browser: name,
      url,
      reached: true,
      stepsRun: describeSteps([...setup, ...steps]),
      expectedText,
      ...score(events, expectedText),
      announcements: events,
      note: "Rules engine: a model of real VoiceOver behavior. Confirm fixes with a real screen reader (engine: \"voiceover\" on a Mac, or by hand).",
    };
  } finally {
    await b.close();
  }
}

async function checkWithVoiceOver({ url, steps, expect, setup }) {
  if (process.platform !== "darwin") {
    throw new Error('engine "voiceover" needs a Mac. Use engine "rules" here.');
  }
  const gp = await import("@guidepup/guidepup");
  const { focusWebContent } = await import("./focusWebContent.mjs");
  const vo = gp.voiceOver;
  await vo.start();
  await sleep(1500);
  const b = await webkit.launch({ headless: false });
  try {
    const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(url, { waitUntil: "load" });
    await page.bringToFront();
    try { await focusWebContent(vo, page, gp); } catch { /* keep going; reported below if silent */ }
    try {
      if (setup.length) { await runSteps(page, setup).catch(tag("setup")); await settle(page); await sleep(1500); }
    } catch (err) {
      if (err instanceof NotReached) return notReached(err, { url, setup, steps, engine: "voiceover", browser: "webkit" });
      throw err;
    }

    // Ask VoiceOver "what did you just say?" every 200 ms
    const events = [];
    const t0 = Date.now();
    let last = "", running = true, errors = 0;
    const loop = (async () => {
      while (running) {
        try {
          const phrase = (await vo.lastSpokenPhrase()) || "";
          if (phrase && phrase !== last) { events.push({ t: Date.now() - t0, text: phrase, status: "announced", rule: null }); last = phrase; }
        } catch { errors++; }
        await sleep(200);
      }
    })();
    try {
      await runSteps(page, steps).catch(tag("steps"));
    } catch (err) {
      running = false; await loop;
      if (err instanceof NotReached) return notReached(err, { url, setup, steps, engine: "voiceover", browser: "webkit" });
      throw err;
    }
    await settle(page, 4000);
    await sleep(2500); // let VoiceOver finish talking
    running = false; await loop;

    const expectedText = await getExpectedText(page, expect);
    return {
      engine: "voiceover",
      browser: "webkit",
      url,
      expectedText,
      ...score(events, expectedText),
      announcements: events,
      note: events.length
        ? "Recorded from real VoiceOver."
        : "VoiceOver recorded nothing at all. Automation may not have reached it; check by hand before trusting this.",
      readErrors: errors,
    };
  } finally {
    await b.close();
    await vo.stop();
  }
}

// ---------- Find what might need announcing ----------
export async function findRegions({ url, browser = "auto" }) {
  const { b } = await openBrowser({ browser, headless: true });
  try {
    const page = await b.newPage();
    await page.goto(url, { waitUntil: "load" });
    await sleep(500);
    return await page.evaluate(() => {
      const LIVE = '[aria-live], [role="status"], [role="log"], [role="alert"]';
      const sel = (el) => {
        if (el.id) return "#" + el.id;
        const cls = [...el.classList].slice(0, 2).join(".");
        return el.tagName.toLowerCase() + (cls ? "." + cls : "");
      };
      const liveRegions = [...document.querySelectorAll(LIVE)].map((el) => ({
        selector: sel(el),
        role: el.getAttribute("role"),
        ariaLive: el.getAttribute("aria-live"),
        atomic: el.getAttribute("aria-atomic"),
        currentText: el.innerText.trim().slice(0, 120),
      }));
      // Places where text usually appears after an action, but that aren't live
      const hint = /(error|alert|toast|notice|message|status|feedback|chat|assistant|answer|cart-count|snackbar)/i;
      const candidates = [...document.querySelectorAll("body *")]
        .filter((el) => !el.closest(LIVE))
        .filter((el) => hint.test(el.id + " " + el.className) || el.hasAttribute("aria-invalid"))
        .slice(0, 30)
        .map((el) => ({ selector: sel(el), reason: el.hasAttribute("aria-invalid") ? "form field with aria-invalid" : "name suggests text appears here after an action" }));
      const forms = [...document.querySelectorAll("form")].map((f) => ({
        selector: sel(f),
        submit: f.querySelector('[type="submit"], button:not([type])') ? sel(f.querySelector('[type="submit"], button:not([type])')) : null,
        fields: [...f.querySelectorAll("input, textarea, select")].map(sel),
      }));
      return { liveRegions, notLiveButLikelyChanges: candidates, forms };
    });
  } finally {
    await b.close();
  }
}
