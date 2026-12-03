# Reflection

## Why I built it

I built The Deal Floor for a JMU strategic management class. The activity left the first 10 to 15 minutes to groups already presenting. The exam is merge, acquire, or ally, so the game ends on that drill. Of four scored concepts, Deal Floor was lowest, 5 to 5.5 against 8 to 8.5 for the top, and I chose it with real companies students would recognize. A short market makes a team spend facts the other roles cannot see.

Version 1 was GitHub Pages plus an ntfy.sh relay, one phone per group. Per-IP limits could not serve every student's phone behind one campus NAT address. A Cloudflare quick tunnel came next, with long polling, because quick tunnels have no server-sent events and allow 200 in-flight requests. That night I dropped the laptop server so startup was one link and Start. The room moved to Cloudflare Workers, one Durable Object per room. Vercel was rejected: stateless functions, a 300 second cap on the free plan. This copy runs on Miniflare.

## What went wrong and what I did

The notes said all 17 review findings were fixed. Codex CLI v0.172.0 had to cite evidence a fix remained broken, and marked 4: a held Left key could end the deal window, a failed lookup could resume an old rehearsal, a failed reveal lacked a retry, and bots-off could count bot votes. Repairs batch removals, drop bot votes before re-tally, cut stalled POSTs after 8 seconds, block held keys, and make START ask when lookup fails.

The check went from 2 bot deals to 1 only after 1,000 games, 81 percent on the new engine and 82 on the old. Waits now respect the 800 ms tap lock and the 600 ms confirm gap. When 300-game sims had a mean right at 30 percent, a 1,200-game run met all targets. Phones still import the shared company file, so devtools can read every hidden risk card. That limit is open.

## How I keep AI-written code honest

Claude Code built the engine, server, projector, and phone app. Codex did the art, the procedural audio, and the release hardening. Grok and Higgsfield made imagery and logos, and Blender rendered the motion clips. Review was three Claude passes plus Codex, with a skeptic check on each finding. This copy was prepared by Grok, reviewed by Gemini through Antigravity, and leak-screened by Claude Code.

I am a business information systems student without a computer science degree, and not a deeply technical person. I can read view rules like a schema, and I set what each role sees. Most JavaScript was not written, or fully reviewed, line by line, by me.

On December 2, 2026, npm test passed 240 tests on Node.js 22.22.2. When a staged apply timed out, Codex switched to proxy-free curl. A later activation matched 13 of 13 disk hashes and 12 of 12 asset hashes read-only.

## What I'd do differently

My course supplement and the repo README still name different tools, and comments cite a missing SPEC.md. A path without slashes left stray files until .assetsignore returned 404. The live class service is retired at my request, and I show this local copy.

## Skills applied

- Realtime multiplayer on one authority: a Cloudflare Worker in front of a Durable Object, run locally with Miniflare so a classroom does not need a Cloudflare account.
- A pure rules engine (`shared/engine.js`) with no DOM and no clock of its own. Tests can drive joins, votes, and scoring by passing `now`.
- Per-client authorization. Phones get a private view. The presenter key stays out of the player URL and moves in the WebSocket subprotocol or a header.
- A degraded network path: WebSocket first, then HTTP long poll and POST, including leases so a silent phone does not decide a vote by itself.
- Rate limiting on room creation, loopback-by-default hosting, and an explicit facilitator note for LAN and Tailscale.
- Split clients: a GSAP projector and a phone UI that only render the view the room sends.
- `node:test` for rules and protocol, plus Playwright scripts for a full room when I want a browser pass.
- Teaching content with sources: company facts, case links, and a separate credits file so brand marks are not mistaken for MIT-licensed code.
