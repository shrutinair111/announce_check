# Announce Check

**Find the messages screen reader users never hear, fix them, and prove the fix.**

When you type a wrong discount code and press Apply, an error appears. If you use a
screen reader, you often hear nothing. The same thing happens with "Added to cart",
search results updating, and AI chat replies. This is WCAG 4.1.3 (Status Messages).
Automated scanners mostly leave it for manual review, because the markup can look
fine while the announcement still fails.

Announce Check is an MCP server and an agent skill. A coding agent that runs local
MCP servers (tested in Claude Code) can:

1. **Find** where a page changes after an action, and whether anything announces it.
2. **Check** what a screen reader says when a user does that action.
3. **Fix** it with the Clearly announcer, a tiny pattern proven with real VoiceOver.
4. **Check again** and report before and after.

## Why it exists

I built [Clearly](https://github.com/shrutinair111/clearly), an AI answer interface
for screen reader users. Then I tested a real store's checkout and AI shopping
assistant with VoiceOver. The discount error was silent after pressing Apply. The
assistant read product buttons instead of its answer.

So I built one AI chat six different ways and tested each with real VoiceOver in
Safari. Three common patterns failed in three different ways. Two of my own "fixes"
failed too, one of them completely. Only the announcer from Clearly read the whole
answer. Those failures became the rules this tool checks.

## Calibration

The default engine is a model of VoiceOver, not VoiceOver itself, so it's measured
against real results. **It matches real VoiceOver on 5 of 6 cases.** The one miss is
documented in [CALIBRATION.md](CALIBRATION.md): a queue that real VoiceOver
ignored completely, which the model still thinks works. That's the case for
confirming fixes with a real screen reader, and every disagreement becomes a new rule.

| Rule | What happens | Seen when |
| --- | --- | --- |
| R1 | Text outside a live region isn't announced | Discount error, silent chat |
| R2 | A live region created together with its text usually isn't announced (a new `role="alert"` sometimes is, so it's "at risk") | Product cards in a new answer |
| R3 | Text replaced again within 150 ms drops the earlier message | Last sentence lost |
| R4 | Messages in the first second after pressing Enter in a field are at risk (VoiceOver is reading back what you typed) | First sentence lost |
| R5 | Text added a few words at a time is read in fragments | Streaming chat as a live log |
| R6 | Focus lost: the focused element is removed and focus falls to the page, so VoiceOver reads only the page title. Waits for animations to finish first, since focus can pass through the page on its way somewhere real | Removing a cart item |
| R7 | Unused announcer: an empty live region was ready the whole time, but the message appeared somewhere else | Discount error on a store that already had a status region |
| R8 | Error not tied to its field: no field points to the error with `aria-describedby` or `aria-errormessage`, so going back to the field gives no reason | A new `role="alert"` added under a form |

R1 to R5 come from the six-chat calibration above. R6 to R8 come from auditing two
large retailers' checkouts with VoiceOver, and aren't part of that calibration yet.
They're reported as "issue" lines: they don't change a message's verdict, they
explain it and say what to fix.

## Try it

```bash
npm install
npm run setup          # downloads the browsers Playwright uses
npm test               # 12 checks on 3 test pages: verdicts, R6 to R8 issues, and Not reached
npm run calibrate      # rules engine vs. the real VoiceOver results
npm run demo           # what a screen reader hears on the demo checkout
```

### The demo: let an agent fix a checkout

`demo/checkout.html` is a store checkout with the same bug as the real store.

```bash
npm run demo           # Wrong code: NOT HEARD. Right code: NOT HEARD.
claude                 # Claude Code picks up the MCP server (.mcp.json) and the skill
> Use the fix-announcements skill on demo/checkout.html
npm run demo           # Wrong code: HEARD. Right code: HEARD.
npm run demo:reset     # put the broken page back
```

On a Mac, add real VoiceOver: `npm run setup:voiceover`, then `npm run demo:voiceover`.

### Add it to a journey you already run

No expected messages needed. After each step, it compares the text that newly
appeared on screen with what a screen reader would announce:

```js
const watch = await watchAnnouncements(page);   // before page.goto
await page.goto(url);
await watch.step("Apply a wrong code", async () => {
  await page.fill("#code", "SAVE20");
  await page.click("#apply");
});
console.log(watch.report());
```

```bash
npm run journey            # broken checkout: 3 of 3 steps show silent text
npm run journey -- --fixed # fixed checkout: 0 of 3
```

This is the shape it could take inside a testing platform: the same rules running
inside journeys that already exist, rather than a separate tool.

### Add it to any project

```bash
claude mcp add announce-check -- node /path/to/announce-check/server.mjs
```

Copy `skill/SKILL.md` into your project's `.claude/skills/fix-announcements/`.

## Screen readers vs. AI agents

AI agents read the accessibility tree too, so do silent messages break them?
Mostly not, and that's the point. `npm run compare` runs the same pages
through three readers ([READERS.md](READERS.md)):

| Page | Screen reader user | Agent, full snapshot | Agent, controls only |
| --- | --- | --- | --- |
| Checkout error, linked to field (like the real store) | misses it | gets it | gets it |
| Checkout error, not linked | misses it | gets it | misses it |
| Red border only | misses it | misses it | misses it |
| AI chat, only product cards live (like the real store) | misses it | gets it | misses it |
| Clearly announcer (checkout) | gets it | gets it | gets it |

Agents reread the page after every step, so they see text a screen reader
user never hears. A check built for agents, or for the accessibility tree, can
pass a page that is silent for blind users. Different readers fail in
different places and need different checks.

## Tools

| Tool | What it does |
| --- | --- |
| `find_regions` | Lists live regions, places where text appears after an action but isn't live, and forms |
| `check_announcements` | Runs a user's steps, returns "Heard", "Heard in fragments", "At risk", "Partly heard" or "Not heard", with every announcement, the rule behind it, and the steps that reached that state. If a step can't run, it returns "Not reached" instead, because a check that never got there says nothing about the page |
| `get_announcer_fix` | The Clearly announcer (plain JS or React) and how to apply it |

## The fix

```js
announce("The code SAVE20 isn't valid. Check the spelling or try another code.");
```

One status region that exists from page load. Empty it, then set the message
100 ms later. Announce moments ("Generating answer.", then one complete
"Answer ready. ..."), never streams. See `fix/announcer.js` and `fix/Announcer.tsx`.

## Limits

- It runs locally (stdio). Tools that add MCP servers by URL, like Spur AI's
  Custom MCP, would need it hosted with an HTTP transport. Not built or tested yet.
- The rules engine models VoiceOver on macOS. NVDA, JAWS and TalkBack behave
  differently and aren't calibrated yet.
- Real VoiceOver automation (`engine: "voiceover"`) needs a Mac and can be flaky.
  If it records nothing at all, check by hand before trusting it.
- Running real screen readers for many customers would need Mac and Windows
  machines in the cloud.
- It checks announcements only. It isn't a full accessibility audit.

## Project layout

```
server.mjs            MCP server (3 tools)
lib/rules.js          the rules engine (runs inside the page)
lib/engine.mjs        opens pages, runs steps, scores results; real VoiceOver mode
lib/journey.mjs       add announcement checks to an existing Playwright journey
examples/journey.mjs  a checkout journey using it
fix/                  the Clearly announcer (JS and React)
skill/SKILL.md        the fix-announcements skill
pages/                test pages: a chat built 6 ways, a checkout built 3 ways, a cart built 2 ways
demo/                 the checkout an agent fixes
calibrate.mjs         compares the rules engine with real VoiceOver results
```

The products, stores and codes on the test pages are invented.
