# How The Deal Floor was built

[Home](../README.md) · [Learning sources](LEARNING-SOURCES.md) · [Scoring](SCORING.md) · [Architecture diagrams](ARCHITECTURE.md)

## From classroom exercise to game

The lesson started with a question about how to teach the difference between mergers, acquisitions and alliances in under 20 minutes. A QR-linked projector let the class drive the exercise. The design gave each team member part of the evidence so students would need to talk before committing. The real-company roster made the firms and strategic choices recognizable.

The five roles apply the prep video's strategy, financing, due diligence, integration and legal preparation steps. Communication is the shared sixth step. Real examples follow the simulation so the class can compare a game score with how a company actually acted. The final drill repeats the same reasoning sequence on a new case.

Three design choices make the exercise fit one class meeting. Group discussion makes private role information useful. A five-minute clock limits the market. A shared reveal turns completed deals into examples the class can explain. The individual drill gives each student a chance to apply the lesson after the team activity. [Learning source map](LEARNING-SOURCES.md)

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

## Recreate a lesson from this source

1. **Choose the decision to teach.** Write a one-sentence objective, such as “distinguish control from collaboration.” Pick two examples for the debrief and one case that supports a good argument for all three options. Record the source and date for every fact you plan to show.
2. **Author the company cards.** Start in [`shared/data.js`](../shared/data.js). Give each company a stable ID, size tier, audience, needs and offerings from the shared tag set, and a limited risk with explicit triggers. Put historical matches in `REAL_PAIRS` and keep announced case outcomes in `DRILL`. For a historical example, the selected structure and buyer direction should match the source.
3. **Tune the game model.** The fit, price, and penalty calculation lives in [`shared/engine.js`](../shared/engine.js). Use [the scoring reference](SCORING.md) to check a favorable deal, a risky deal, a blocked deal and an alliance that trades points for flexibility. Run `node tools/sim.mjs` to inspect simulated runs. Review the score math before changing weights or the thresholds.
4. **Keep the two interfaces aligned.** Put private information and input controls under `play/`. Put the shared clock, market, reveal and discussion under `present/`. The Worker owns the clock and validates state changes. Use the existing role views rather than copying private data into the projector state.
5. **Build the visual layer.** Supply phone and projector backgrounds, company cards, role icons and optional motion. Register new file paths in [`assets/manifest.json`](../assets/manifest.json) or the [motion manifest](../assets/motion/manifest.json). Brand marks have their own usage terms. Use generic illustrations if your class does not need the original brands. Edit the paper run of show with the new cases and timing.
6. **Rebuild and rehearse.** Run `npm ci`, `npm run build`, and `npm test` at the repo root. Start the app with the [setup guide](SETUP.md). Run `npm run e2e` with the default local host running. Try a multi-phone group vote, a house offer, the complete drill and the final shutdown. Use the [hosting guide](HOSTING.md) for real phones or remote participants.

The repo includes the runnable media and source code for the lesson. The original image-generation work files and Blender scene files are outside the release. Reuse the rendered media under its terms or make substitutes using the manifests as the interface.
