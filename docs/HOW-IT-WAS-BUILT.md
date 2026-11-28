# How The Deal Floor was built

## From classroom exercise to game

The lesson started with a question about how to teach the difference between mergers, acquisitions and alliances in under 20 minutes. A QR-linked projector let the class drive the exercise. The design gave each team member part of the evidence so students would need to talk before committing. The real-company roster made the firms and strategic choices recognizable.

The five roles apply the prep video's strategy, financing, due diligence, integration and legal preparation steps. Communication is the shared sixth step. Real examples follow the simulation so the class can compare a game score with how a company actually acted. The final drill repeats the same reasoning sequence on a new case.

## Source map

| Path | Role |
| --- | --- |
| `shared/data.js` | Company needs, capabilities, risks, facts and source links. Also holds deal types and the final drill. |
| `shared/engine.js` | State transitions, team roles, ballots, offers, scoring and private views. Pure rules can be simulated without a server. |
| `worker/` | Room creation, the Durable Object per room, timers, bots and delivery of game views. |
| `shared/client.js` | The WebSocket client with long-poll fallback. |
| `present/` | Projector slides, live activity, animations, built-in sound and host controls. |
| `play/` | Mobile join, team intel, votes, results and the individual drill. |
| `assets/` | Art and motion. The manifests map game keys to media, sizes and source details. |
| `host/` | Local server. Miniflare provides the Worker and Durable Objects on the host computer. |

## Visuals, sound and iteration

AI-assisted concept art supplied backgrounds, illustrated objects and effects. The market and reveal use dark trading-floor backgrounds, company marks, large type and a consistent color for each deal type. Motion inserts were assembled and rendered in Blender. The browser drives slide animation, sound effects and music. See [asset credits](ASSET-CREDITS.md) for third-party marks.

The design went through solo rehearsals, multi-phone room tests and a two-person walk-through. Follow-up work added dismissible phone directions, positive and negative drill feedback, two-phone rehearsal filling, and a final end action that updates everyone in the room. The published source includes automated rule and protocol tests alongside the reusable classroom run of show.

## Adapt the lesson

Change the roster, cases and sources in `shared/data.js`, then rebuild the browser files with `npm run build`. Keep the times in the run of show consistent with `CONFIG.dealSeconds` in the engine. Play through a one-phone group, a multi-phone vote, the individual drill and the final shutdown before using your adaptation with a class.
