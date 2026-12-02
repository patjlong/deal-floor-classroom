# The Deal Floor

A live classroom game: students claim companies on their phones, negotiate mergers, acquisitions, and alliances, and watch the results on a projector.

![Language: JavaScript](https://img.shields.io/badge/language-JavaScript-f7df1e)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

**Educational project.** I built this for a JMU strategic management class. It is not an official JMU product, and it is not affiliated with the companies whose names and marks appear in the roster. Those marks are teaching content. Each brand keeps its own rights. The [MIT license](LICENSE) covers the original source code and does not grant trademark rights. Details: [asset credits](docs/ASSET-CREDITS.md).

![Projector opening for a fresh local room: the fictional Ridgeline Beverage Distribution case](docs/images/presenter-live.png)

*Projector on a fresh local room. Captured from the Miniflare host at `http://127.0.0.1:8787/present/`.*

## What it does

- A student joins from a phone, picks a discussion group, and claims one company with that group.
- Strategy, price, diligence, integration, and regulatory notes are split across roles, so the group has to talk before it commits.
- During a timed market the group proposes a buy, a merge, or a team-up, then votes. The projector is the shared clock.
- When the market closes, the projector walks through fit, price, and risk. A later drill asks each student to compare three structures on a real case and shows the announced choice.
- One computer runs the room. Phones and the projector use the same server. The client prefers a WebSocket and falls back to HTTP long polling.

| Projector market (built-in demo) | Phone: private role card | Phone: prices during the market |
| :---: | :---: | :---: |
| <img src="docs/images/presenter-market.png" width="360" alt="Projector market in demo mode, with company deals and a countdown"> | <img src="docs/images/player-team.png" width="180" alt="Phone card for Team Nike, CEO role, with needs and offers the other roles do not see"> | <img src="docs/images/player-floor.png" width="180" alt="Phone market view for the CFO, with deal prices for several companies"> |

The market and phone-card shots use the app's demo views (`/present/?demo=3`, `/play/?demo=team-joined`, `/play/?demo=floor`), served by the same local host. The demo market is labeled DEMO on screen. The room-code screen is [presenter-join.png](docs/images/presenter-join.png). The live phone entry screen, with no room code yet, is [player-entry.png](docs/images/player-entry.png).

## Why I built it

A strategic management class has to feel the difference between buying a company, merging, and teaming up, and it has to happen in one meeting. Slides make that difference easy to nod at. A short market makes a team spend information that the other roles cannot see, then live with the score. I used recognizable companies so the debrief can set a game result next to a deal those firms actually announced.

More on what I was practicing: [REFLECTION.md](REFLECTION.md).

## How I build with AI

Claude Code helped write the code; I designed the rules and reviewed every change. AI-assisted concept art supplied backgrounds and illustrated objects, and the motion clips were rendered in Blender ([how it was built](docs/HOW-IT-WAS-BUILT.md)). I directed the lesson, the rules, and what the room is allowed to see.

This portfolio copy was prepared by Grok, independently reviewed by Gemini through Antigravity, and orchestrated and leak-screened by Claude Code, with me directing and approving.

Across my projects I combine several assistants and local models (Claude Code, Codex, Gemini through Antigravity, Grok, and local Qwen and Inkling models) instead of relying on one.

## Architecture

```mermaid
flowchart LR
  subgraph browsers
    PRES[Projector page]
    PLAY[Phone pages]
  end
  HOST[Node host and Miniflare]
  WORK[Worker routes]
  ROOM[One Durable Object per room]
  ENGINE[Rules engine and company data]
  PRES <-->|Presenter key, full board| HOST
  PLAY <-->|Room code, private view| HOST
  HOST --> WORK --> ROOM --> ENGINE
  ROOM --> STATE[(Local room state)]
```

| Piece | What it owns |
| --- | --- |
| `host/mini-host.mjs` | Runs the Worker and Durable Objects in Miniflare on the classroom computer. Serves the built browser files. Listens on loopback unless you pass `--lan`. |
| `worker/` | Creates rooms, rate-limits new rooms per IP, and keeps one `GameRoom` object as the authority for the clock and the writes. |
| `shared/engine.js` | Pure rules: roles, ballots, offers, scoring, and the view each device is allowed to see. Callers pass the time. |
| `shared/data.js` | Companies, deal types, risks, and the closing drill. Fact cards keep source links. |
| `shared/client.js` | WebSocket first. HTTP long poll and POST if the socket cannot stay up. |
| `present/` | Projector screens, GSAP motion, sound, and the facilitator controls. |
| `play/` | Phone join, role intel, votes, results, and the individual drill. |
| `tools/build-public.mjs` | Copies the browser app into `public/` and vendors the pinned GSAP and QR libraries. |

A longer diagram and the lesson sequence are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Message shapes are in [docs/VIEWS.md](docs/VIEWS.md).

## How it works

The Durable Object is the only writer. The engine returns the next state, and the room persists that state. A phone never receives the presenter view. `viewFor` builds that device's screen, including only the role notes that belong to it. The presenter view has scores and activity, and it does not include device ids.

The player link and QR carry the four-letter room code. The presenter key is not in that URL. The client sends the key as a WebSocket subprotocol (`dfk.<key>`) or in the `x-df-key` header on the long poll. Creating rooms is capped per IP (10 per hour on the Worker path; the local host raises that default). Practice bots can fill a rehearsal. They stay out of a room that already has a class on the floor.

The scoring weights are a teaching model, tuned so a buy and a merge are a tradeoff rather than one always winning. They are not a valuation. Company facts used on the cards are sourced in `shared/data.js` and [docs/LEARNING-SOURCES.md](docs/LEARNING-SOURCES.md).

Code comments refer to a design writeup named `SPEC.md`. That file is not in this repository.

## Quickstart

Prerequisite: Node.js 22.12 or later. I used Node.js 22.22.2.

From the folder that contains `package.json`:

```bash
npm ci
node host/mini-host.mjs
```

`npm ci` installs the lockfile. The `postinstall` script builds `public/`. On this machine that build reported `public built (191 files)`. The host then prints a loopback URL. Open these in a browser and leave the process running:

- Projector: `http://127.0.0.1:8787/present/`
- Phone: `http://127.0.0.1:8787/play/`

A fresh projector opens the fictional beverage story. Type the room code on the phone, or scan the QR once the presenter is showing one. `127.0.0.1` only works on the computer that runs the host.

`Launch.cmd` (Windows) and `Launch.command` (macOS) call `node tools/launch.mjs`, which installs dependencies on first run and opens the presenter. I verified `npm ci` and `node host/mini-host.mjs`. I did not launch the game through those double-click scripts.

For phones on a trusted classroom network, or for Tailscale, use [docs/HOSTING.md](docs/HOSTING.md). GitHub Pages can hold a writeup. It cannot run the room.

## Tests

```bash
npm test
```

That script is `node --test tests/*.test.mjs`. It covers the rules engine, the room and transport, the phone and presenter logic, and the view documentation.

I ran it on 2026-12-02 with Node.js v22.22.2, after `npm ci`:

```text
# tests 240
# pass 240
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 164248.631
```

With the host already running, `npm run e2e` walks a scripted room. `npm run e2e:browser` needs Playwright's Chromium and WebKit (`npx playwright install chromium webkit`). I did not run those two in this pass. I did open the presenter and the phone in headless Chromium against the local host to capture the screenshots above.

## Project status and limitations

This is a classroom release, package version 2.0.0. The npm package is marked `private` so it is not published to the npm registry. You run it from this repository.

- A live class needs the host process on one computer. Phones only open the page.
- The default bind is loopback. Do not put the presenter key on a shared network you do not trust. See [SECURITY.md](SECURITY.md).
- Scores, penalties, and the regulatory cards are authored teaching mechanics. A match against an announced deal is labeled as a match. It is not a claim that the strategy was the best one.
- `npm audit` on 2026-12-02 reported 2 high findings, both the `ws` unbounded-pong issue pulled in by `miniflare`. I left the lockfile as pinned. The local host is not a public site, and it binds to loopback unless you ask for LAN.
- `SPEC.md` is cited in the source and is not shipped here.

## Repo layout

```text
assets/          art, logos, motion, manifests
docs/            facilitator guides, architecture, screenshots
host/            Miniflare host
play/            phone UI
present/         projector UI
shared/          engine, company data, network client
tests/           node:test files
tools/           build, launch, e2e, load test
worker/          Worker, GameRoom Durable Object, limiter, bots
Launch.cmd       Windows first-run launcher
Launch.command   macOS first-run launcher
LICENSE          MIT for the original code
REFLECTION.md    what this project was practice for
SECURITY.md      room keys, local state, network defaults
```

## Classroom materials

| Guide | Use |
| --- | --- |
| [Setup](docs/SETUP.md) | Install, first launch, a phone check |
| [How to play](docs/HOW-TO-PLAY.md) | Player-facing steps |
| [Run of show](docs/RUN-OF-SHOW.md) | Facilitator timing |
| [Cheat sheet](docs/CHEAT-SHEET.md) | One-page cues |
| [Hosting](docs/HOSTING.md) | LAN and Tailscale |
| [Scoring](docs/SCORING.md) | Fit, price, penalties |
| [Learning sources](docs/LEARNING-SOURCES.md) | Videos and cases behind the lesson |
| [Asset credits](docs/ASSET-CREDITS.md) | Marks, libraries, and what MIT does not cover |
