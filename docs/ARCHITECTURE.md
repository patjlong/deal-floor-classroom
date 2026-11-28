# Architecture and game flow

[Home](../README.md) · [Hosting](HOSTING.md) · [Scoring](SCORING.md) · [Rebuild guide](HOW-IT-WAS-BUILT.md)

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

The presenter key is generated per room. The QR carries the room code. Moving the presentation advances the phones together. The engine’s phone projections keep role information and individual drill feedback scoped to each player. See [view and event reference](VIEWS.md) for the complete message and screen vocabulary.

## Lesson flow

```mermaid
flowchart LR
  A[Join and pick a company] --> B[Hook and deal rules]
  B --> C[Five-minute negotiation]
  C --> D[Reveal score and rank deals]
  D --> E[Discuss two real cases]
  E --> F[Compare three strategies on each phone]
  F --> G[Reveal announced choice]
  G --> H[Wrap and end the room]
```

The projector and phones do not advance in lockstep within every screen. For example, each phone can finish the drill at its own pace. The presenter controls the transition to the answer and the end of the session. [Facilitator run of show](RUN-OF-SHOW.md)
