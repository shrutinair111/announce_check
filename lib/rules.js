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
  };
  window.__announce = state;
  window.__announceReset = () => { state.events.length = 0; state.t0 = Date.now(); };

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
  }

  let ready = false;
  document.addEventListener("DOMContentLoaded", () => { rememberRegions(); ready = true; state.t0 = Date.now(); });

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
          if (m.type !== "childList") continue;
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            const inner = n.matches(LIVE) ? [n] : [...n.querySelectorAll(LIVE)];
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
    }).observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ["aria-live", "role"],
    });
  }

  if (document.documentElement) start();
  else document.addEventListener("readystatechange", start, { once: true });
})();
