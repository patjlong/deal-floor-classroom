# The Deal Floor

**A live classroom game about mergers, acquisitions, and strategic alliances.** Built for a JMU strategic management class. Students become real companies, negotiate on their phones, and watch the room's deals unfold on the projector.

[Download](#download) · [Launch](docs/SETUP.md#launch-on-one-computer) · [Classroom setup](docs/SETUP.md#set-up-a-classroom) · [How to play](docs/HOW-TO-PLAY.md) · [Run of show](docs/RUN-OF-SHOW.md)

![The Deal Floor projector during a practice market, showing available companies, claimed teams, and the countdown](docs/images/deal-floor.webp)

*The projector keeps the whole room on the same clock. Teams share private information, vote on offers, and see the completed deals on one board.*

## Download

On GitHub, choose **Code → Download ZIP**, extract it, and open a terminal in the folder containing `package.json`. You can also clone from the **Code** menu. Install [Node.js](https://nodejs.org/en/download) **22.12 or later** first.

## Quick start

```sh
npm ci
npm start
```

Open [the presenter on this computer](http://127.0.0.1:8787/present/), select **Start**, and test the [player page](http://127.0.0.1:8787/play/) in a second tab. To use real phones, start with `npm start -- --lan` and open the presenter at the host computer's network address. [Full setup, rehearsal, and connection troubleshooting](docs/SETUP.md)

## What students do

1. **Claim a company.** Scan once and join your discussion group. The first person in each group claims the company.
2. **Share intel and negotiate.** Strategy, financing, fit, due diligence, and regulatory risk are spread across team roles. Choose **Buy**, **Merge**, or **Team up**, then vote on a pairing during the five-minute market.
3. **See the consequences.** The projector breaks down fit, cost, and risk. Students then compare three paths in a real case and see which one matches the announced choice.

| Claim a company | Share role intel | See the case result |
| :---: | :---: | :---: |
| <img src="docs/images/company-picker.webp" width="245" alt="Phone picker with recognizable company brands"> | <img src="docs/images/role-intel.webp" width="245" alt="CEO role card listing the other roles available on this phone"> | <img src="docs/images/strategy-result.webp" width="245" alt="Green phone result showing that the student's acquisition choice matched the announced deal"> |

[Read the complete player guide](docs/HOW-TO-PLAY.md)

## Teach with it

| Resource | What's inside |
| --- | --- |
| [Setup and launch](docs/SETUP.md) | Install, launch, test a phone, and run on a classroom network. |
| [Facilitator run of show](docs/RUN-OF-SHOW.md) · [PDF](docs/RUN-OF-SHOW.pdf) | An 18-minute script with projector cues, voting, scoring, case discussion, and closeout. |
| [One-page facilitator cues](docs/CHEAT-SHEET.md) · [PDF](docs/CHEAT-SHEET.pdf) | Timing and controls to keep beside the laptop. |
| [How it was built](docs/HOW-IT-WAS-BUILT.md) | Lesson design, browser and room architecture, media, and testing. |
| [Privacy and classroom operation](SECURITY.md) | Room keys, local state, and safe network settings. |

## Develop and test

The browser code lives in [`play/`](play/) and [`present/`](present/). The [shared game model](shared/) controls roles, voting, scoring, and cases. The [local host](host/) runs the [room worker](worker/) using Miniflare.

Edit the UI, shared files, or assets, then run `npm run build` to refresh the served files. Restart the host after Worker changes. Run `npm test` for the rule and transport tests. With the server running, `npm run e2e` exercises a complete room. For the browser flow, install Chromium and WebKit with `npx playwright install chromium webkit`, then run `npm run e2e:browser`.

The original code is available under [MIT](LICENSE). Logos and branded artwork remain under their respective terms. [Asset credits and permissions](docs/ASSET-CREDITS.md)
