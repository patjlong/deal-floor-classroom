# The Deal Floor

**A live classroom game about mergers, acquisitions, and strategic alliances.** Built for a JMU strategic management class. Students become real companies, negotiate on their phones, and watch the room's deals unfold on the projector.

[Download](#download) · [First launch](docs/SETUP.md#launch-on-one-computer) · [Play with others](docs/HOSTING.md) · [How to play](docs/HOW-TO-PLAY.md) · [Run of show](docs/RUN-OF-SHOW.md)

![The Deal Floor projector during a practice market, showing available companies, claimed teams, and the countdown](docs/images/deal-floor.webp)

*The projector keeps the whole room on the same clock. Teams share private information, vote on offers, and see the completed deals on one board.*

## Download

On GitHub, choose **Code → Download ZIP** and extract it. Open the folder containing `package.json` and the launchers. Install [Node.js](https://nodejs.org/en/download) **22.12 or later**. You can also clone from the **Code** menu. [Download and installation walkthrough](docs/SETUP.md#download)

## Quick start

| Platform | Start here |
| --- | --- |
| Windows | Double-click [`Launch.cmd`](Launch.cmd) in the extracted folder. |
| macOS | Open [`Launch.command`](Launch.command) in the extracted folder. |
| Terminal | Run `node tools/launch.mjs` from the game folder. |

The launcher installs npm dependencies on first run, starts the server, and opens the presenter. A fresh classroom launch opens the fictional beverage story. Phone voting is optional. Right/PageDown closes an active poll immediately without discarding votes; ±30 adjusts its timer. Then test the [player page](http://127.0.0.1:8787/play/) in another tab. Keep the launcher window open. [Manual commands and troubleshooting](docs/SETUP.md)

**For a class:** One server runs the presenter and player pages together. Use [LAN hosting](docs/HOSTING.md#same-room-wi-fi) for a trusted shared network, or [Tailscale](docs/HOSTING.md#remote-access-through-tailscale) for remote devices. GitHub Pages is optional.

## What students do

```mermaid
flowchart LR
  O[Discuss, poll, and reconsider] --> A[Join and claim] --> B[Negotiate and vote] --> C[Reveal and discuss] --> D[Compare three strategies]
```

1. **Make an opening call.** Discuss the fictional beverage deal in groups. Run the 2:00 poll and 1:30 revote with the pilot offer in between (individual voting is optional), then compare a distribution alliance, a joint venture and a merger as a class.
2. **Claim a company.** After the presenter selects **START**, use the opening poll tab or scan the Join QR. Pick your discussion-group number and agree on one company with your team.
3. **Share intel and negotiate.** Strategy, financing, fit, due diligence, and regulatory risk are spread across team roles. Choose **Buy**, **Merge**, or **Team up**, then vote on a pairing during the ten-minute market.
4. **See the consequences.** The projector breaks down fit, cost, and risk. Students then compare three paths in a real case and see which one matches the announced choice.

The DoorDash and Instacart story comes before **Open QR and voting**. The projector reveals **Acquire** in gold. Each matching phone shows one green **Matched the real deal!** card with **Show this screen for candy.** The card stays available on Wrap until the room ends.

| Claim a company | Share role intel | See the case result |
| :---: | :---: | :---: |
| <img src="docs/images/company-picker.webp" width="245" alt="Phone picker with recognizable company brands"> | <img src="docs/images/role-intel.webp" width="245" alt="CEO role card listing the other roles available on this phone"> | <img src="docs/images/strategy-result.webp" width="245" alt="Green phone result showing that the student's acquisition choice matched the announced deal"> |

[Read the complete player guide](docs/HOW-TO-PLAY.md)

## Teach with it

| Resource | What's inside |
| --- | --- |
| [Setup and launch](docs/SETUP.md) | Install, launch, test a phone, and run on a classroom network. |
| [Facilitator run of show](docs/RUN-OF-SHOW.md) · [PDF](docs/RUN-OF-SHOW.pdf) | Opening discussion and about 23 minutes of gameplay with the full market, with projector cues, scoring, case discussion, and closeout. |
| [One-page facilitator cues](docs/CHEAT-SHEET.md) · [PDF](docs/CHEAT-SHEET.pdf) | Timing and controls to keep beside the laptop. |
| [Learning materials and cases](docs/LEARNING-SOURCES.md) | Assigned videos, real case sources, and how each source became a game activity. |
| [Scoring and metrics](docs/SCORING.md) | Vote flow, fit and penalties, worked score, ranking, and drill feedback. |
| [Architecture diagrams](docs/ARCHITECTURE.md) | Projector, phones, room server, and the game sequence. |
| [LAN and remote hosting](docs/HOSTING.md) | Network choices, Tailscale setup and shutdown, and where GitHub Pages fits. |
| [How it was built](docs/HOW-IT-WAS-BUILT.md) | Why the design works and a step-by-step guide for building another lesson. |
| [Privacy and classroom operation](SECURITY.md) | Room keys, local state, and safe network settings. |

## Develop and test

The browser code lives in [`play/`](play/) and [`present/`](present/). The [shared game model](shared/) controls roles, voting, scoring, and cases. The [local host](host/) runs the [room worker](worker/) using Miniflare.

Edit the UI, shared files, or assets, then run `npm run build` to refresh the served files. Restart the host after Worker changes. Run `npm test` for the rule and transport tests. With the server running, `npm run e2e` exercises a complete room. For the browser flow, install Chromium and WebKit with `npx playwright install chromium webkit`, then run `npm run e2e:browser`.

The original code is available under [MIT](LICENSE). Logos and branded artwork remain under their respective terms. [Asset credits and permissions](docs/ASSET-CREDITS.md)
