// Runs every test page through the rules engine and checks the verdicts,
// plus which of the R6 to R8 issues each page should (and shouldn't) raise.
//   npm test
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import { checkAnnouncements } from "../lib/engine.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = (f, m) => pathToFileURL(path.join(root, "pages", f)).href + "?mode=" + m;
const ask = (q) => [{ do: "fill", target: "#q", value: q }, { do: "press", target: "#q", value: "Enter" }];
const code = (c) => [{ do: "fill", target: "#code", value: c }, { do: "click", target: "#apply" }];
// Keyboard, like a screen reader user: focus the first Remove button and press Enter
const removeFirst = [{ do: "press", target: ".remove", value: "Enter" }];
const ERR = "The code SAVE20 isn't valid. Check the spelling or try another code.";
const REMOVED = "Removed Lift Tank. 1 item left in your cart.";

// [name, check arguments, expected verdict, issues it must raise, issues it must not raise]
const cases = [
  ["chat silent", { url: page("chat.html", "silent"), setup: ask("running shorts?"), steps: ask("lifting tops"), expect: { selector: ".msg.bot" } }, "Not heard"],
  ["chat flood", { url: page("chat.html", "flood"), steps: ask("lifting tops"), expect: { selector: ".msg.bot" } }, "Heard in fragments"],
  ["chat products", { url: page("chat.html", "products"), setup: ask("running shorts?"), steps: ask("lifting tops"), expect: { selector: ".msg.bot" } }, "Not heard"],
  ["chat clearly", { url: page("chat.html", "clearly"), steps: ask("lifting tops"), expect: { selector: ".msg.bot" } }, "Heard"],
  ["discount broken", { url: page("discount.html", "broken"), steps: code("SAVE20"), expect: { text: ERR } }, "Not heard", ["R7"], ["R8"]],
  ["discount naive alert", { url: page("discount.html", "naive-alert"), steps: code("SAVE20"), expect: { text: ERR } }, "At risk", ["R8"], ["R7"]],
  ["discount fixed", { url: page("discount.html", "fixed"), steps: code("SAVE20"), expect: { text: ERR } }, "Heard", [], ["R7", "R8"]],
  ["cart broken", { url: page("cart.html", "broken"), steps: removeFirst, expect: { text: REMOVED } }, "Not heard", ["R6"]],
  ["cart fixed", { url: page("cart.html", "fixed"), steps: removeFirst, expect: { text: REMOVED } }, "Heard", [], ["R6"]],
  // Focus is on the page for a moment during an animation, then lands on the heading: not R6
  ["cart late focus", { url: page("cart.html", "late-focus"), steps: removeFirst, expect: { text: REMOVED } }, "Heard", [], ["R6"]],
  // A step that can't run, or an expected element that never appears: the check didn't get there
  ["missing step target", { url: page("discount.html", "fixed"), steps: [{ do: "click", target: "#does-not-exist", ms: 1500 }], expect: { text: ERR } }, "Not reached"],
  ["missing expected element", { url: page("discount.html", "fixed"), steps: code("SAVE20"), expect: { selector: "#does-not-exist" } }, "Not reached"],
];

let failed = 0;
for (const [name, args, want, mustRaise = [], mustNotRaise = []] of cases) {
  const r = await checkAnnouncements(args);
  const raised = r.announcements.filter((e) => e.status === "issue").map((e) => e.rule);
  const problems = [];
  if (r.verdict !== want) problems.push(`wanted ${want}`);
  for (const rule of mustRaise) if (!raised.includes(rule)) problems.push(`should raise ${rule}`);
  for (const rule of mustNotRaise) if (raised.includes(rule)) problems.push(`shouldn't raise ${rule}`);
  if (problems.length) failed++;
  const issues = raised.length ? `  [${raised.join(", ")}]` : "";
  console.log(`${problems.length ? "FAIL" : "ok  "} ${name.padEnd(22)} ${r.verdict}${issues}${problems.length ? `  (${problems.join("; ")})` : ""}`);
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
