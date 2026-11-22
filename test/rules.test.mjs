// Runs every test page through the rules engine and checks the verdicts.
//   npm test
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import { checkAnnouncements } from "../lib/engine.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = (f, m) => pathToFileURL(path.join(root, "pages", f)).href + "?mode=" + m;
const ask = (q) => [{ do: "fill", target: "#q", value: q }, { do: "press", target: "#q", value: "Enter" }];
const code = (c) => [{ do: "fill", target: "#code", value: c }, { do: "click", target: "#apply" }];
const ERR = "The code SAVE20 isn't valid. Check the spelling or try another code.";

const cases = [
  ["chat silent", { url: page("chat.html", "silent"), setup: ask("running shorts?"), steps: ask("lifting tops"), expect: { selector: ".msg.bot" } }, "Not heard"],
  ["chat flood", { url: page("chat.html", "flood"), steps: ask("lifting tops"), expect: { selector: ".msg.bot" } }, "Heard in fragments"],
  ["chat products", { url: page("chat.html", "products"), setup: ask("running shorts?"), steps: ask("lifting tops"), expect: { selector: ".msg.bot" } }, "Not heard"],
  ["chat clearly", { url: page("chat.html", "clearly"), steps: ask("lifting tops"), expect: { selector: ".msg.bot" } }, "Heard"],
  ["discount broken", { url: page("discount.html", "broken"), steps: code("SAVE20"), expect: { text: ERR } }, "Not heard"],
  ["discount naive alert", { url: page("discount.html", "naive-alert"), steps: code("SAVE20"), expect: { text: ERR } }, "At risk"],
  ["discount fixed", { url: page("discount.html", "fixed"), steps: code("SAVE20"), expect: { text: ERR } }, "Heard"],
];

let failed = 0;
for (const [name, args, want] of cases) {
  const r = await checkAnnouncements(args);
  const ok = r.verdict === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(22)} ${r.verdict}${ok ? "" : `  (wanted ${want})`}`);
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
