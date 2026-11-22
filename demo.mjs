// demo.mjs: checks the demo checkout page and prints what a screen reader hears.
// Run it before and after the agent fixes demo/checkout.html.
//   npm run demo           check it
//   npm run demo:reset     put the broken page back
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import { checkAnnouncements } from "./lib/engine.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const url = pathToFileURL(path.join(here, "demo", "checkout.html")).href;
const engine = process.argv.includes("--voiceover") ? "voiceover" : "rules";
const cases = [
  ["Wrong code", "SAVE20", "The code SAVE20 isn't valid. Check the spelling or try another code."],
  ["Right code", "WELCOME10", "WELCOME10 applied. You saved $5.80."],
];
console.log(`Checking demo/checkout.html with the ${engine} engine...\n`);
for (const [label, value, expected] of cases) {
  const r = await checkAnnouncements({
    url, engine,
    steps: [{ do: "fill", target: "#code", value }, { do: "click", target: "#apply" }],
    expect: { text: expected },
  });
  const heard = r.announcements.filter((e) => e.status !== "missed").map((e) => `"${e.text}"`).join(", ") || "(nothing)";
  console.log(`${label.padEnd(11)} ${r.verdict.toUpperCase()}`);
  console.log(`  should hear: "${expected}"`);
  console.log(`  heard:       ${heard}\n`);
}
