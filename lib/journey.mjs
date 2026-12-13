// lib/journey.mjs
// Add announcement checks to a journey you ALREADY run in Playwright.
// No expected messages needed: after each step it compares the text that
// newly appeared on screen with what a screen reader would announce, and
// flags anything that appeared silently.
//
//   import { watchAnnouncements } from "./lib/journey.mjs";
//   const watch = await watchAnnouncements(page);   // before page.goto
//   await page.goto(url);
//   await watch.step("Apply a wrong code", async () => {
//     await page.fill("#code", "SAVE20");
//     await page.click("#apply");
//   });
//   console.log(watch.report());
//
// This is the shape it could take inside a testing platform: the same
// rules.js running inside journeys that already exist, not a separate tool.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { words } from "./engine.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const RULES_JS = fs.readFileSync(path.join(here, "rules.js"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Visible text, one entry per line, so we can see what's new after a step
const visibleLines = (page) =>
  page.evaluate(() =>
    document.body.innerText.split("\n").map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s.length > 3)
  );

// Wait until the page and the announcement log stop changing
async function settle(page, quietMs = 1500, maxMs = 15000) {
  const t0 = Date.now();
  let last = "", since = Date.now();
  while (Date.now() - t0 < maxMs) {
    const snap = await page.evaluate(() => document.body.innerText + "|" + (window.__announce?.events.length ?? 0));
    if (snap !== last) { last = snap; since = Date.now(); }
    else if (Date.now() - since > quietMs) return;
    await sleep(150);
  }
}

export async function watchAnnouncements(page) {
  await page.addInitScript(RULES_JS);
  const steps = [];

  async function step(name, action) {
    const before = new Set(await visibleLines(page));
    const startCount = await page.evaluate(() => window.__announce?.events.length ?? 0);
    await action();
    await settle(page);
    await page.evaluate(() => window.__announceFinish?.()); // R7 and R8
    const after = await visibleLines(page);
    const events = await page.evaluate((n) => (window.__announce?.events ?? []).slice(n), startCount);

    // Missed messages and R6 to R8 issues don't count as heard
    const heardWords = new Set(
      events.filter((e) => e.status !== "missed" && e.status !== "issue").flatMap((e) => words(e.text))
    );
    const appeared = [...new Set(after.filter((line) => !before.has(line)))];
    // A new line counts as announced if most of its words were spoken
    const silent = appeared.filter((line) => {
      const w = words(line);
      if (!w.length) return false;
      return w.filter((x) => heardWords.has(x)).length / w.length < 0.5;
    });

    const result = { step: name, appeared, silent, announcements: events };
    steps.push(result);
    return result;
  }

  function report() {
    const lines = [];
    for (const s of steps) {
      const status = s.silent.length ? "SILENT TEXT" : s.appeared.length ? "ok" : "no new text";
      lines.push(`${status.padEnd(12)} ${s.step}`);
      for (const e of s.announcements) {
        lines.push(`               ${e.status === "announced" ? "heard  " : e.status.padEnd(7)} "${e.text}"${e.rule ? ` (${e.rule})` : ""}`);
      }
      for (const t of s.silent) lines.push(`               silent  "${t}"  appeared on screen, not announced`);
    }
    const flagged = steps.filter((s) => s.silent.length).length;
    lines.push("", `${flagged} of ${steps.length} steps showed new text that a screen reader would not announce.`);
    return lines.join("\n");
  }

  return { step, report, steps };
}
