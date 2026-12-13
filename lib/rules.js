// lib/rules.js
// The "rules" screen reader. Runs inside the page (injected before the page's
// own scripts) and writes down what a screen reader would announce, and what
// it would likely miss.
//
// The rules come from testing real VoiceOver in Safari by hand, on six versions
// of the same AI chat (see CALIBRATION.md). Each rule is something we saw happen:
//
//   R1  Only changes inside a live region are announced (aria-live, role=status,
//       role=log, role=alert). Text that appears anywhere else is silent.
//   R2  A live region has to exist BEFORE its content changes. A region that is
//       added to the page together with its text is usually not announced.
//       (role=alert is the exception that sometimes works, so it's "at risk".)
//   R3  If a region's text is replaced again very quickly (under 150 ms), the
//       earlier message is dropped. (We lost the last sentence this way.)
//   R4  Messages that arrive while VoiceOver is still reading back what you
//       typed (about the first second after you press Enter in a text field)
//       are at risk of being skipped. (We lost the first sentence this way.)
//   R5  Text added a few words at a time is read in fragments.
//
// Three more came from auditing two large retailers' checkouts with VoiceOver.
// They aren't about a single message being missed; they explain WHY:
//
//   R6  Focus lost. The focused element is removed (like a cart item's Remove
//       button) and focus falls to the page itself. VoiceOver reads only the
//       page title, and the user loses their place.
//   R7  Unused announcer. The page has an empty live region ready from the
//       start, but the message appears somewhere else and nothing is sent to it.
//       The message and the announcer both exist; they just aren't connected.
//   R8  Error not tied to its field. An error appears, but the field it's about
//       doesn't point to it (aria-describedby or aria-errormessage). Going back
//       to the field to fix it gives no reason.
//
// R6 to R8 are reported as "issue" events. They don't change the verdict for a
// message; they explain it and say what to fix.
//
// Real screen readers do more than this (batching, reordering, settings), so
// results from here are labeled "rules" and should be confirmed with a real
// screen reader before anyone calls a page fixed.

(() => {
  if (window.__announce) return;

  const LIVE = '[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="log"], [role="alert"]';
  const REPLACE_DROP_MS = 150;   // R3
  const ECHO_MS = 1000;          // R4

  const t0 = Date.now();
  const state = {
    t0,
    lastInputAt: -Infinity,  // when the user last pressed Enter or submitted
    events: [],              // everything we decided about, in order
    knownRegions: new WeakSet(),
    lastByRegion: new WeakMap(), // region -> last event from it
    startRegions: [],        // R7: live regions on the page when the check began
    usedRegions: new Set(),  // R7: regions that received text since then
    silentText: [],          // R7: text that appeared outside any live region
    changed: new Set(),      // R8: elements whose text changed since then
    lastFocused: null,       // R6: the element that had focus most recently
    flagged: new WeakSet(),  // R7/R8: things already reported, so we report once
  };
  window.__announce = state;
  window.__announceReset = () => {
    state.events.length = 0;
    state.t0 = Date.now();
    state.startRegions = [...document.querySelectorAll(LIVE)];
    state.usedRegions.clear();
    state.silentText.length = 0;
    state.changed.clear();
  };

  const now = () => Date.now() - state.t0;
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const describe = (el) => {
    if (!el || !el.tagName) return "";
    let d = el.tagName.toLowerCase();
    if (el.id) d += "#" + el.id;
    const role = el.getAttribute("role");
    const live = el.getAttribute("aria-live");
    if (role) d += `[role=${role}]`;
    if (live) d += `[aria-live=${live}]`;
    return d;
  };

  function rememberRegions() {
    document.querySelectorAll(LIVE).forEach((el) => state.knownRegions.add(el));
  }

  // R4: note when the user presses Enter in a text field (VoiceOver then reads
  // back what they typed). Clicking a button doesn't cause the same echo.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches && e.target.matches("input, textarea, [contenteditable]")) state.lastInputAt = now();
  }, true);

  function record(region, text, kind) {
    text = clean(text);
    if (!text) return;
    const t = now();
    const ev = { t, text, region: describe(region), status: "announced", rule: null };

    // R2: region appeared in this same batch of changes
    if (!state.knownRegions.has(region)) {
      ev.rule = "R2";
      if (region.getAttribute("role") === "alert") {
        // Alerts get special handling: some screen reader and browser pairs read a
        // new alert, others don't. Unreliable, so flag it rather than call it missed.
        ev.status = "at risk";
        ev.why = "A new role=alert was added with its text already inside. Some screen readers read this, others don't. Put the region in the page first, then change its text.";
      } else {
        ev.status = "missed";
        ev.why = "The live region was added to the page together with its text, so it probably wasn't announced. Put the region in the page first, then change its text.";
      }
    }

    // R3: this replacement came right after the previous one, so the previous is dropped
    const prev = state.lastByRegion.get(region);
    if (kind === "replace" && prev && prev.status !== "missed" && t - prev.t < REPLACE_DROP_MS) {
      prev.status = "missed";
      prev.rule = "R3";
      prev.why = `Replaced ${t - prev.t} ms later by "${text.slice(0, 60)}", before it could be read.`;
    }

    // R4: arrived while VoiceOver is likely still echoing the user's input
    if (ev.status === "announced" && t - state.lastInputAt < ECHO_MS && !ev.rule) {
      ev.status = "at risk";
      ev.rule = "R4";
      ev.why = `Arrived ${t - state.lastInputAt} ms after the user pressed Enter, while the screen reader may still be reading back their input.`;
    }

    state.lastByRegion.set(region, ev);
    state.events.push(ev);
    state.usedRegions.add(region);
    state.changed.add(region);
  }

  // R6 to R8 aren't about one message, so they're logged as "issue" events
  function issue(rule, text, why) {
    state.events.push({ t: now(), text, region: "", status: "issue", rule, why });
  }

  // R7: remember text that showed up where screen readers don't listen
  function noteSilent(el, text) {
    text = clean(text);
    if (!el || !text) return;
    state.silentText.push({ text: text.slice(0, 80), where: describe(el) });
    state.changed.add(el);
  }

  // R6: track what has focus, so we notice when it's removed from the page
  document.addEventListener("focusin", (e) => { state.lastFocused = e.target; }, true);

  const onPage = () => {
    const active = document.activeElement;
    return !active || active === document.body || active === document.documentElement;
  };

  // R6 waits before deciding. Focus often sits on the page body for a moment while a
  // drawer or dialog animates out, then lands somewhere real. Checking too early caused
  // a false positive in a real audit, so: wait 300 ms, then for any running animations
  // to finish (at most 1.5 s more), and only report if focus is still on the page.
  function checkFocusLost() {
    const gone = state.lastFocused;
    if (!gone || gone.isConnected || !onPage()) return;
    state.lastFocused = null;
    const name = clean(gone.getAttribute && gone.getAttribute("aria-label")) || clean(gone.textContent).slice(0, 40);
    const started = Date.now();
    const confirm = () => {
      const animating = (document.getAnimations ? document.getAnimations() : []).some((a) => a.playState === "running");
      if (animating && Date.now() - started < 1800) { setTimeout(confirm, 100); return; }
      if (!onPage()) return; // focus landed somewhere: no issue
      issue(
        "R6",
        `Focus fell to the page after ${describe(gone)}${name ? ` "${name}"` : ""} was removed`,
        "The element that had focus was removed, so focus fell back to the page itself. VoiceOver reads only the page title and the user loses their place. Before removing it, move focus to something nearby, like the next item or the list's heading, and announce what changed."
      );
    };
    setTimeout(confirm, 300);
  }

  // R7 and R8 can only be judged once the page settles, so the engine calls this
  // after the steps finish. Safe to call more than once.
  window.__announceFinish = () => {
    // R7: an empty live region was ready the whole time, but the text went elsewhere
    const unused = state.startRegions.find(
      (r) => r.isConnected && !state.usedRegions.has(r) && !clean(r.textContent) && !state.flagged.has(r)
    );
    if (unused && state.silentText.length) {
      const first = state.silentText[0];
      state.flagged.add(unused);
      issue(
        "R7",
        `${describe(unused)} stayed empty while "${first.text}" appeared in ${first.where}`,
        "The page already has a live region ready to announce, but nothing was sent to it. The message and the announcer both exist; they just aren't connected. Send the message to that region at the moment it appears."
      );
    }

    // R8: an error appeared, but no field in its form points to it
    for (const el of state.changed) {
      if (!el.isConnected || state.flagged.has(el)) continue;
      const text = clean(el.textContent);
      const looksLikeError =
        el.getAttribute("role") === "alert" || /error|invalid/i.test(`${el.id} ${el.getAttribute("class") || ""}`);
      if (!text || !looksLikeError) continue;
      const form = el.closest("form");
      const fields = form ? [...form.querySelectorAll("input, select, textarea")] : [];
      if (!fields.length) continue;
      const linked = fields.some((f) =>
        `${f.getAttribute("aria-describedby") || ""} ${f.getAttribute("aria-errormessage") || ""}`
          .split(/\s+/)
          .filter(Boolean)
          .some((id) => {
            const target = document.getElementById(id);
            return target && (target === el || target.contains(el) || el.contains(target));
          })
      );
      if (linked) continue;
      state.flagged.add(el);
      issue(
        "R8",
        `Error "${text.slice(0, 80)}" isn't tied to its field`,
        "No field in this form points to the error with aria-describedby or aria-errormessage. When the user goes back to the field to fix it, the screen reader reads the field but not the reason. Add the error's id to the field's aria-describedby."
      );
    }
  };

  let ready = false;
  document.addEventListener("DOMContentLoaded", () => {
    rememberRegions();
    state.startRegions = [...document.querySelectorAll(LIVE)];
    ready = true;
    state.t0 = Date.now();
  });

  function start() {
    rememberRegions();
    new MutationObserver((mutations) => {
      if (!ready) { rememberRegions(); return; } // ignore the page being built
      for (const m of mutations) {
        const node = m.type === "characterData" ? m.target.parentElement : m.target;
        if (!node || !node.closest) continue;
        const region = node.closest(LIVE);

        if (!region) {
          // R1: not inside a live region, so silent... unless the added content
          // IS a live region (or contains one), like a brand-new role=alert.
          if (m.type === "characterData") { noteSilent(node, m.target.textContent); continue; }
          if (m.type !== "childList") continue;
          for (const n of m.addedNodes) {
            if (n.nodeType === 3) { noteSilent(node, n.textContent); continue; } // plain text added
            if (n.nodeType !== 1) continue;
            const inner = n.matches(LIVE) ? [n] : [...n.querySelectorAll(LIVE)];
            if (!inner.length) noteSilent(n, n.textContent);
            for (const r of inner) record(r, r.textContent, "add");
          }
          continue;
        }

        const atomic = region.getAttribute("aria-atomic") === "true" || region.getAttribute("role") === "alert";
        if (m.type === "childList") {
          const added = [...m.addedNodes].map((n) => n.textContent).join(" ");
          if (!clean(added)) continue; // only removals (like clearing the region)
          const kind = m.removedNodes.length ? "replace" : "add";
          record(region, atomic ? region.textContent : added, kind);
        } else if (m.type === "characterData") {
          record(region, atomic ? region.textContent : m.target.textContent, "replace");
        }
      }
      rememberRegions(); // regions present now count as "existing" for the next change
      checkFocusLost();  // R6
    }).observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ["aria-live", "role"],
    });
  }

  if (document.documentElement) start();
  else document.addEventListener("readystatechange", start, { once: true });
})();
