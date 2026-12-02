# Reflection

## Skills applied

- Realtime multiplayer on one authority: a Cloudflare Worker in front of a Durable Object, run locally with Miniflare so a classroom does not need a Cloudflare account.
- A pure rules engine (`shared/engine.js`) with no DOM and no clock of its own. Tests can drive joins, votes, and scoring by passing `now`.
- Per-client authorization. Phones get a private view. The presenter key stays out of the player URL and moves in the WebSocket subprotocol or a header.
- A degraded network path: WebSocket first, then HTTP long poll and POST, including leases so a silent phone does not decide a vote by itself.
- Rate limiting on room creation, loopback-by-default hosting, and an explicit facilitator note for LAN and Tailscale.
- Split clients: a GSAP projector and a phone UI that only render the view the room sends.
- `node:test` for rules and protocol, plus Playwright scripts for a full room when I want a browser pass.
- Teaching content with sources: company facts, case links, and a separate credits file so brand marks are not mistaken for MIT-licensed code.

## What I learned

- Private information is the mechanic, not a coat of paint. If every phone saw every fact, the negotiation would be a form. Splitting CEO, CFO, diligence, integration, and board notes is what makes a group talk.
- The server has to be the clock and the vote counter. A phone tab that locks or falls back to polling will otherwise look "present" and stall the room, or drop out and change the majority. The room keeps its own idea of who is still here.
- A buy and a merge cannot be scored so that one structure always wins, or the lesson answers itself. The weights are a teaching model, and I had to check them with simulated deals instead of trusting the first formula.
- Rehearsals changed the product. The build notes record solo runs, multi-phone tests, and a two-person walk-through, then dismissible phone directions, clearer drill feedback, and a final action that updates every device. A later pass removed animated strips on the projector so the board stayed readable.
- Demo views (`?demo=`) are what make the projector and the phone checkable without seating a class. They are still not a substitute for one real room on the host, because the Durable Object is where keys, timers, and disconnects actually meet.
- The design notes call a file `SPEC.md` that this public repository does not contain. Comments that point at a missing spec are a trap for the next person, including future me.

## Real-world use and career relevance

The classroom is small. The shape is the same one I keep seeing in real systems: many clients, one authority, and a rule for what each client is allowed to know.

A phone that can see another team's diligence notes is an access-control bug, the same class of bug as an API that returns another tenant's record. Keeping the presenter key out of the QR link is the same habit as keeping an admin credential out of a shared URL. The long-poll fallback is an availability choice: a locked phone or a hostile network should degrade, not fork the game.

I also had to separate a teaching model from a claim about the world. Fit points are not a valuation, and a card that matches an announced acquisition does not mean that deal was wise. That line matters in GRC and in any AI-assisted product: show the source, label the model, and do not let a polished board sound like an audit opinion.

Running Durable Objects on a laptop with Miniflare, with tests that never touch a live account, is the same pattern I want for agent and workflow prototypes: local, repeatable, and explicit about which secrets and which networks are in scope.
