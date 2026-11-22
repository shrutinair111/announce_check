// announcer.js: the Clearly announcer, as a drop-in file.
// From Clearly (github.com/shrutinair111/clearly), tested with real VoiceOver.
//
// Use:
//   <script src="announcer.js"></script>   (adds window.announce)
//   announce("The code SAVE20 isn't valid.");
//
// The rules it follows (each one came from a real VoiceOver failure):
//   1. One status region, in the page from the start. Never create it at the
//      moment you need it, or the first message is often lost.
//   2. To announce: empty the region, then set the message 100 ms later, so
//      even a repeated message counts as a change.
//   3. Announce moments, not streams: "Generating answer.", then one complete
//      "Answer ready. ..." message. Don't set it word by word or sentence by
//      sentence; quick replacements cut earlier messages off.
//   4. Wait about a second after the user presses Enter before announcing
//      anything important; VoiceOver may still be reading back what they typed.

(function (root) {
  let region = null;
  let timer = null;

  function ensureRegion() {
    if (region && document.contains(region)) return region;
    region = document.getElementById("clearly-announcer");
    if (!region) {
      region = document.createElement("div");
      region.id = "clearly-announcer";
      region.setAttribute("role", "status");
      region.setAttribute("aria-live", "polite");
      Object.assign(region.style, {
        position: "absolute", width: "1px", height: "1px", margin: "-1px", padding: "0",
        overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: "0",
      });
      document.body.appendChild(region);
    }
    return region;
  }

  function announce(message) {
    const r = ensureRegion();
    clearTimeout(timer);
    r.textContent = "";
    timer = setTimeout(() => { r.textContent = message; }, 100);
  }

  // Rule 1: create the region as soon as the page is ready, not on first use
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ensureRegion);
  else ensureRegion();

  root.announce = announce;
  if (typeof module !== "undefined") module.exports = { announce };
})(typeof window !== "undefined" ? window : globalThis);
