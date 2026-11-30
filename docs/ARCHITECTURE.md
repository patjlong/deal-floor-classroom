# Architecture and game flow

[Home](../README.md) · [Hosting](HOSTING.md) · [Scoring](SCORING.md) · [Rebuild guide](HOW-IT-WAS-BUILT.md)

The asset build checks whether the published files still match the source. See the [build and recovery guide](PUBLIC-ASSET-BUILD.md) for how it handles renamed assets, the optional Rust comparator, and recovery after an interrupted build.

## What runs where

```mermaid
flowchart LR
  ZIP[GitHub source download] --> BUILD[npm ci builds public directory]
  BUILD --> HOST[Node and Miniflare host]
  PRES[Presenter browser] <-->|Room control and aggregate view| HOST
  PLAY[Student phone browsers] <-->|Actions and private player views| HOST
  HOST --> FILES[Presenter, phone UI, and assets]
  HOST --> ROUTE[Worker API]
  ROUTE --> ROOM[One Durable Object per room]
  ROOM --> ENGINE[Rules engine and company data]
  ROOM --> DB[(Local room persistence)]
```

The [host](../host/mini-host.mjs) has a static-asset allowlist and runs the Worker in [Miniflare](https://developers.cloudflare.com/workers/testing/miniflare/). The [build script](../tools/build-public.mjs) copies browser code and ships the pinned QR and animation libraries from npm. The [Worker entry](../worker/index.js) routes room requests and the [room](../worker/room.js) owns the timer, writes, and personalized views. The [client](../shared/client.js) prefers a WebSocket and can use HTTP long polling plus POST when WebSockets fail. Both browsers use the same room authority. `.local-state/` is generated on the server and stays out of Git.

## One action through the room

```mermaid
sequenceDiagram
  participant F as Facilitator
  participant R as Room
  participant P as Player phone
  F->>R: Create room and receive presenter key
  F-->>P: Display QR with room code
  P->>R: Join, claim a company, propose or vote
  R->>R: Validate and apply rules
  R-->>P: Send that device its updated view
  R-->>F: Send totals and activity for the projector
  F->>R: Reveal results or end room
  R-->>P: Advance the phone view
```

The presenter key is generated per room. The QR carries the room code. Opening the first phone poll creates the room and displays its QR. Students vote before choosing a numbered group. At **START**, the same room and QR switch to normal Join. Phone voting is optional. Use Right/PageDown to advance and Left/PageUp to revisit the pre-poll story slides. Fizz attempts one muted pour on each entry to its slide. If playback is blocked, select **Play pour**. The 2:00 poll and 1:30 revote show a QR, its matching player URL, a countdown, and live counts and bars by choice. Right/PageDown closes voting early and the timer closes it at expiry. Use the 30-second controls to adjust the timer. Each close shows placements and counts, with ties marked and a separate no-votes message. Right from the first results shows the Insight pilot, then opens the revote. Right from the second results shows the before/after counts, then the title. Right/PageDown or **START** opens Join in the same room. Top Exit asks for confirmation and closes the room from any phase. Moving the presentation advances the phones together. The engine’s phone projections keep role information and individual drill feedback scoped to each player. See [view and event reference](VIEWS.md) for the complete message and screen vocabulary.

## Lesson flow

```mermaid
flowchart LR
  O[Fictional beverage story and group choices] --> P[First poll, pilot offer, second poll]
  P --> Q[Class debrief: alliance, joint venture, merger]
  Q --> S[The Deal Floor title and Start]
  S --> A[Join and pick a company]
  A --> B[Deal rules]
  B --> C[Ten-minute negotiation]
  C --> D[Reveal deal scores and rank teams]
  D --> E[Discuss two real cases]
  E --> F[Compare three strategies on each phone]
  F --> G[Reveal announced choice]
  G --> H[Wrap and end the room]
```

The projector and phones do not advance in lockstep within every screen. For example, each phone can finish the drill at its own pace. The presenter controls the transition to the answer and the end of the session. [Facilitator run of show](RUN-OF-SHOW.md)
