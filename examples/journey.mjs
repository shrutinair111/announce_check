// examples/journey.mjs
// An ordinary checkout journey, written like any Playwright test, with
// announcement checks added in two lines. No expected messages are given:
// it flags any text that appears on screen without being announced.
//
//   npm run journey                 the broken checkout
//   npm run journey -- --fixed      the same journey on the fixed version

import { chromium, webkit } from "playwright";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import { watchAnnouncements } from "../lib/journey.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv.includes("--fixed") ? "fixed" : "broken";
const url = pathToFileURL(path.join(root, "pages", "discount.html")).href + "?mode=" + mode;

const exe = process.env.ANNOUNCE_CHECK_CHROMIUM;
const browser = exe ? await chromium.launch({ executablePath: exe }) : await webkit.launch();
const page = await browser.newPage();

const watch = await watchAnnouncements(page);   // 1. add the watcher
await page.goto(url);

// 2. the journey, as you'd already write it
await watch.step("Apply with the code field empty", async () => {
  await page.click("#apply");
});
await watch.step("Apply a wrong code (SAVE20)", async () => {
  await page.fill("#code", "SAVE20");
  await page.click("#apply");
});
await watch.step("Apply the right code (WELCOME10)", async () => {
  await page.fill("#code", "WELCOME10");
  await page.click("#apply");
});

console.log(`Checkout journey (${mode} version), rules engine\n`);
console.log(watch.report());
await browser.close();
