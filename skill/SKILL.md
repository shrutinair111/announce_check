---
name: fix-announcements
description: Find messages that screen reader users never hear (form errors, cart updates, AI chat replies), fix them with the Clearly announcer, and prove the fix with the announce-check tools. Use when asked to check or fix status messages, live regions, WCAG 4.1.3, or what a screen reader announces after an action.
---

# Fix announcements

Sighted users see an error appear after pressing Apply. Screen reader users often
hear nothing. This skill finds those moments, fixes them, and shows before and
after evidence. It needs the `announce-check` MCP tools.

## 1. Find the moments that matter

- Call `find_regions` on the page.
- List every action that makes new text appear: submitting a form, applying a
  code, adding to cart, a chat reply, a filter updating results.
- Anything in `notLiveButLikelyChanges` is a strong lead.
- If the Spur MCP is connected and has accessibility tools, also call
  `list_a11y_findings` and include findings marked "Needs review" or seen
  "after an error" or "mid-change".

## 2. Check each moment (before)

For each action, call `check_announcements` with:
- `steps`: exactly what a user does (fill the field, click the button). Prefer
  stable selectors (ids, labels).
- `expect.text`: the message the user should hear, word for word as it appears
  on screen. For a chat reply, use `expect.selector` for the reply bubble.
- `setup`: anything needed first that shouldn't be scored.

Write down the verdict. Only "Heard" passes.

## 3. Fix what failed

- Call `get_announcer_fix` (framework "react" for React apps).
- Add the announcer once per page, so its region exists before anything changes.
- At the moment of each failed message, call `announce(message)` with the same
  words that appear on screen.
- Keep the visible text where it is.
- Don't create a new `role="alert"` with text already inside it. Don't announce
  streamed text word by word or sentence by sentence.
- "Not reached" means a step couldn't run, so nothing is known about that message. Fix the steps (a wrong selector, a missing wait, a state that needs signing in) and check again. Never report it as a failure or as fixed.
- Fix any "issue" lines too:
  - R6 (focus lost): before removing the focused element, move focus to
    something nearby (the next item, or the list's heading with
    `tabindex="-1"`), then announce what changed.
  - R7 (unused announcer): the page already has an empty live region. Send the
    message there instead of adding a second announcer.
  - R8 (error not tied to its field): add the error's id to the field's
    `aria-describedby` and set `aria-invalid="true"` on the field.
- Make the smallest change that works. Don't restyle or restructure the page.

## 4. Check again (after)

Run the same `check_announcements` calls. Every fixed moment must now be
"Heard". If one isn't, read the `why` lines, fix, and check again.

## 5. Report

A short table: action, expected message, verdict before, verdict after, and the
rule that explained each failure (R1 to R8). Then one line:

> Checked with the rules engine, which matched real VoiceOver on 5 of 6
> calibration cases. Confirm with a real screen reader before release
> (engine "voiceover" on a Mac, or by hand).

Never claim a page is accessible. Say which messages are now announced.
