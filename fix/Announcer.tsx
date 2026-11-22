// Announcer.tsx: the Clearly announcer for React (same pattern as Clearly's App.tsx).
//
//   const { announce, region } = useAnnouncer();
//   return <>{region}<form onSubmit={() => announce("Code applied.")}>...</form></>;
//
// Render {region} once, near the top of the page, on first render.
import { useRef, useState } from "react";

export function useAnnouncer() {
  const [message, setMessage] = useState("");
  const timer = useRef<number | null>(null);

  function announce(next: string) {
    if (timer.current) window.clearTimeout(timer.current);
    setMessage("");
    timer.current = window.setTimeout(() => setMessage(next), 100);
  }

  const region = (
    <div role="status" aria-live="polite" className="visually-hidden">
      {message}
    </div>
  );
  return { announce, region };
}
