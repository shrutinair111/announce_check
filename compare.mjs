// compare.mjs
// Same pages, three "readers". Who gets the message?
//
//   1. Screen reader user     hears announcements (rules engine, calibrated on VoiceOver)
//   2. Agent, full snapshot   reads the whole accessibility tree after each step
//                             (Playwright ariaSnapshot, like Playwright MCP)
//   3. Agent, interactive     sees only interactive elements: their names, states
//      only                   and linked descriptions (like trimmed "-i" snapshots)
//
// This measures what each reader COULD know after the step. It does not run an
// AI model, so it can't say what an agent would decide. Writes READERS.md.
//
//   npm run compare

import { chromium, webkit } from "playwright";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { checkAnnouncements, words } from "./lib/engine.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const page = (f, m) => pathToFileURL(path.join(here, "pages", f)).href + "?mode=" + m;
const ask = (q) => [{ do: "fill", target: "#q", value: q }, { do: "press", target: "#q", value: "Enter" }];
const code = [{ do: "fill", target: "#code", value: "SAVE20" }, { do: "click", target: "#apply" }];
const ERR = "The code SAVE20 isn't valid. Check the spelling or try another code.";

const CASES = [
  ["Checkout: error next to field, linked (like the real store)", page("discount.html", "broken"), code, { text: ERR }],
  ["Checkout: error not linked to field", page("discount.html", "unlinked"), code, { text: ERR }],
  ["Checkout: red border only, no text", page("discount.html", "color-only"), code, { text: ERR }],
  ["Checkout: new role=alert with text inside", page("discount.html", "naive-alert"), code, { text: ERR }],
  ["Checkout: Clearly announcer", page("discount.html", "fixed"), code, { text: ERR }],
  ["AI chat: answer not in a live region", page("chat.html", "silent"), ask("lifting tops"), { selector: ".msg.bot" }],
  ["AI chat: only product cards live (like the real store)", page("chat.html", "products"), ask("lifting tops"), { selector: ".msg.bot" }],
  ["AI chat: Clearly announcer", page("chat.html", "clearly"), ask("lifting tops"), { selector: ".msg.bot" }],
];

const exe = process.env.ANNOUNCE_CHECK_CHROMIUM;
const launch = () => (exe ? chromium.launch({ executablePath: exe }) : webkit.launch());

// Only count words of the message that weren't already readable before the
// last step (like the field's own label) and aren't product button names
function coverage(text, expected, ignore = new Set()) {
  const want = new Set(words(expected).filter((w) => !ignore.has(w)));
  if (!want.size) return 0;
  const have = new Set(words(text));
  return [...want].filter((w) => have.has(w)).length / want.size;
}

// What an agent that only looks at interactive elements could read
function interactiveView() {
  const SEL = 'a[href], button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="tab"], [role="menuitem"]';
  const textOf = (ids) => (ids || "").split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ");
  return [...document.querySelectorAll(SEL)].map((el) => {
    const label = el.labels?.[0]?.innerText || el.getAttribute("aria-label") || textOf(el.getAttribute("aria-labelledby")) || el.innerText || el.placeholder || "";
    const desc = textOf(el.getAttribute("aria-describedby"));
    const invalid = el.getAttribute("aria-invalid") === "true" ? " [invalid]" : "";
    return `${el.tagName.toLowerCase()} "${label.trim()}"${invalid}${desc.trim() ? ` description: ${desc.trim()}` : ""}`;
  }).join("\n");
}

async function snapshots(url, steps, expect) {
  const b = await launch();
  try {
    const p = await b.newPage();
    await p.goto(url);
    let before = "";
    for (const [i, s] of steps.entries()) {
      if (i === steps.length - 1) before = (await p.locator("body").ariaSnapshot()) + "\n" + (await p.evaluate(interactiveView));
      if (s.do === "fill") await p.fill(s.target, s.value);
      if (s.do === "click") await p.click(s.target);
      if (s.do === "press") await p.press(s.target, s.value);
    }
    await p.waitForTimeout(4000);
    const buttonNames = await p.evaluate(() => [...document.querySelectorAll("button")].map((b) => b.innerText).join(" "));
    const full = await p.locator("body").ariaSnapshot();
    const interactive = await p.evaluate(interactiveView);
    const expected = expect.text || (await p.evaluate((sel) => [...document.querySelectorAll(sel)].pop()?.innerText || "", expect.selector));
    return { full, interactive, expected, ignore: new Set([...words(before), ...words(buttonNames)]) };
  } finally {
    await b.close();
  }
}

const mark = (c) => (c >= 0.6 ? "gets it" : c >= 0.2 ? "partly" : "misses it");
const rows = [];
for (const [name, url, steps, expect] of CASES) {
  const sr = await checkAnnouncements({ url, steps, expect });
  const snap = await snapshots(url, steps, expect);
  const expected = expect.text || snap.expected;
  const srMark = sr.verdict === "Heard" ? "gets it" : sr.verdict === "At risk" ? "at risk" : sr.verdict === "Partly heard" ? "partly" : "misses it";
  const r = [name, srMark, mark(coverage(snap.full, expected, snap.ignore)), mark(coverage(snap.interactive, expected, snap.ignore))];
  rows.push(r);
  console.log(r.map((x, i) => (i ? x.padEnd(10) : x.padEnd(58))).join(" "));
}

const md = `# Who gets the message? Screen readers vs. AI agents

The same pages, three readers. "Gets it" means the reader could know what
happened after the step (60% or more of the message's words reached it).

| Page | Screen reader user (announcements) | Agent, full snapshot | Agent, interactive elements only |
| --- | --- | --- | --- |
${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}

## What it shows

- **Screen readers and agents fail in different places.** An agent that rereads
  the page after each step sees the error and the chat answer, even when a
  screen reader user hears nothing. A check built for agents (or for the
  accessibility tree) can pass a page that is silent for blind users.
- **Linking the error to its field matters for trimmed agents.** With
  aria-describedby, an agent that only looks at interactive elements still sees
  the error as the field's description. Without it, that agent misses it.
- **A red border with no text fails everyone.**
- **Agents that only look at controls miss chat answers in every version**,
  because an answer isn't a control. The Clearly announcer fixes the screen
  reader column, not that one. Different readers need different fixes.

## Limits

- The screen reader column is the rules engine (5 of 6 match with real VoiceOver).
- The agent columns measure what was available to read, not what an AI model
  would decide. Real agent tools differ in what they include in snapshots.
- No real store was tested here; these are test pages built to match patterns
  seen on one.

_Generated by \`npm run compare\` on ${new Date().toISOString().slice(0, 10)}._
`;
fs.writeFileSync(path.join(here, "READERS.md"), md);
console.log("\nWrote READERS.md");
