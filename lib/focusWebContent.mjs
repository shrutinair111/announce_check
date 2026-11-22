// lib/focusWebContent.mjs
// Points VoiceOver at the test browser's web page.
//
// Why this is needed: VoiceOver follows whichever app is in front. Playwright
// opens its WebKit browser in the background, so without this, VoiceOver keeps
// listening to Terminal and hears nothing from the page.
//
// Steps:
//   1. Bring Playwright's WebKit app to the front (by its app ID).
//   2. Open VoiceOver's Item Chooser (a searchable list of everything on screen),
//      type "web content", press Enter, then "interact" so VoiceOver is inside the page.
//
// Adapted from @guidepup/playwright (MIT license), navigateVoiceOverToWebContent.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WEBKIT_APP_ID = "org.webkit.Playwright";
const MAX_ATTEMPTS = 10;

export async function focusWebContent(vo, page, gp) {
  const { macOSActivateId, voiceOverKeyCodeCommands, MacOSKeyCodes } = gp;
  const cancel = () => vo.perform({ keyCode: MacOSKeyCodes.Control }, { capture: false });
  const escape = () => vo.perform({ keyCode: MacOSKeyCodes.Escape }, { capture: false });

  // 1. Bring the browser to the front
  await macOSActivateId(WEBKIT_APP_ID);
  await page.bringToFront();
  await sleep(800);

  // 2a. Open the Item Chooser (retry until VoiceOver confirms it's open)
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await cancel(); await sleep(100);
    await escape(); await sleep(100);
    await vo.perform(voiceOverKeyCodeCommands.openItemChooser, { capture: true });
    if ((await vo.lastSpokenPhrase()).toLowerCase().includes("item chooser")) break;
    if (i === MAX_ATTEMPTS - 1) throw new Error("Couldn't open VoiceOver's Item Chooser");
  }

  // 2b. Type "web content" one letter at a time until VoiceOver says it found it
  let found = false;
  for (let attempt = 0; attempt < MAX_ATTEMPTS && !found; attempt++) {
    for (const ch of "web content") {
      await cancel(); await sleep(100);
      await vo.type(ch, { capture: "initial" });
      if ((await vo.lastSpokenPhrase()).toLowerCase().includes("web content")) { found = true; break; }
    }
    if (!found) { await vo.perform({ keyCode: MacOSKeyCodes.Backspace }, { capture: false }); await sleep(100); }
  }
  if (!found) throw new Error('Couldn\'t find "web content" in VoiceOver\'s Item Chooser');

  // 2c. Select it and step inside the page
  await vo.perform({ keyCode: MacOSKeyCodes.Enter }, { capture: false });
  await vo.interact({ capture: false });
  await sleep(300);
}
