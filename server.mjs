#!/usr/bin/env node
// server.mjs: Announce Check as an MCP server.
//
// Gives any agent (Claude Code, Cursor, Spur AI with a custom MCP) three tools:
//   find_regions          what on this page should announce changes, and what's live
//   check_announcements   do the user's steps and report what a screen reader says
//   get_announcer_fix     the Clearly announcer code and the rules behind it
//
// Add to Claude Code:  claude mcp add announce-check -- node /path/to/announce-check/server.mjs

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkAnnouncements, findRegions } from "./lib/engine.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(here, f), "utf8");
const asText = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }] });

const server = new McpServer({ name: "announce-check", version: "0.1.0" });

const Step = z.object({
  do: z.enum(["click", "fill", "type", "press", "wait", "waitFor"]),
  target: z.string().optional().describe("CSS selector"),
  value: z.string().optional().describe("Text for fill/type, or a key like Enter for press"),
  ms: z.number().optional().describe("Milliseconds for wait/waitFor"),
});

server.registerTool(
  "find_regions",
  {
    title: "Find what should announce",
    description:
      "Lists a page's live regions (what a screen reader will announce when it changes), plus places where text probably appears after an action but that are NOT live (errors, toasts, chat replies), plus forms. Use this first to decide what to check.",
    inputSchema: { url: z.string().describe("Page URL (http(s):// or file://)") },
  },
  async ({ url }) => asText(await findRegions({ url }))
);

server.registerTool(
  "check_announcements",
  {
    title: "Check what a screen reader announces",
    description:
      'Opens the page, runs the steps a user would take (fill a field, click Apply, ask a chat a question), and records what a screen reader announces. Returns a verdict for the expected message: "Heard", "Heard in fragments", "At risk", "Partly heard" or "Not heard", or "Not reached" when a step could not run (then nothing about the page is known), plus every announcement with the rule that flagged it. engine "rules" runs anywhere and models real VoiceOver (5 of 6 match in calibration). engine "voiceover" drives real VoiceOver and needs a Mac.',
    inputSchema: {
      url: z.string(),
      steps: z.array(Step).describe("What the user does, in order"),
      expect: z
        .object({
          text: z.string().optional().describe("The message the user should hear"),
          selector: z.string().optional().describe("Or: read the expected message from this element at the end (last match)"),
        })
        .describe("What should be announced"),
      setup: z.array(Step).optional().describe("Steps to run first that aren't scored (like an earlier chat question)"),
      engine: z.enum(["rules", "voiceover"]).optional().default("rules"),
    },
  },
  async (args) => {
    const r = await checkAnnouncements(args);
    // Keep the agent's view short: verdict first, then the evidence
    if (!r.reached) {
      return asText([
        `Verdict: Not reached  (${r.engine} engine, ${r.browser})`,
        r.reason,
        "Steps:", ...r.stepsRun.map((l) => `  ${l}`),
        r.note,
      ].join("\n"));
    }
    const lines = [
      `Verdict: ${r.verdict}  (coverage ${r.coverage}; ${r.engine} engine, ${r.browser})`,
      `Expected: "${r.expectedText}"`,
      r.likelyCause ? `Likely cause: ${r.likelyCause}` : null,
      r.rulesHit.length ? `Rules: ${r.rulesHit.join(", ")}` : null,
      r.heardInstead.length ? `Heard instead: ${r.heardInstead.map((t) => `"${t}"`).join(", ")}` : null,
      "Announcements:",
      ...(r.announcements.length
        ? r.announcements.map((e) => `  ${String(e.t).padStart(5)} ms  ${e.status.padEnd(9)} ${e.rule ? e.rule + " " : ""}"${e.text}"${e.why ? `\n            why: ${e.why}` : ""}`)
        : ["  (none)"]),
      "Steps that reached this state:", ...r.stepsRun.map((l) => `  ${l}`),
      r.note,
    ].filter(Boolean);
    return asText(lines.join("\n"));
  }
);

server.registerTool(
  "get_announcer_fix",
  {
    title: "Get the Clearly announcer fix",
    description:
      "Returns the Clearly announcer (plain JS or React) and the rules it follows. Use it to fix messages that check_announcements says are Not heard, At risk or Partly heard. After applying it, run check_announcements again.",
    inputSchema: { framework: z.enum(["vanilla", "react"]).optional().default("vanilla") },
  },
  async ({ framework }) =>
    asText(
      [
        framework === "react" ? read("fix/Announcer.tsx") : read("fix/announcer.js"),
        "",
        "How to apply:",
        "- Load the announcer once per page so its region exists before anything changes.",
        "- Call announce(message) at the moment the user needs to know: the error after Apply, 'Added to cart', 'Generating answer.', then one complete 'Answer ready. ...' when a chat reply finishes.",
        "- Keep the visible text where it is (sighted users still need it). The announcer is an extra, hidden channel.",
        "- Don't announce streamed text word by word or sentence by sentence.",
        "- Don't create a new role=alert with the text already inside it; that's unreliable (rule R2).",
        "- R6 (focus lost): move focus to something nearby before removing the focused element, then announce what changed.",
        "- R7 (unused announcer): if the page already has an empty live region, send the message there.",
        "- R8 (error not tied to its field): add the error's id to the field's aria-describedby and set aria-invalid=\"true\".",
      ].join("\n")
    )
);

await server.connect(new StdioServerTransport());
