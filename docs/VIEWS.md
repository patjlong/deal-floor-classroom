# The Deal Floor: engine views, messages, events, errors

Everything here is produced by `shared/engine.js`. The Durable Object calls the engine and sends the
results; the phone and projector pages only draw them. Examples below are real engine output (trimmed
where marked `...`). Run `demoPhoneViews(data)` or `fakeGame(data, {step})` to see more.

Contents: 1 Concepts, 2 Messages (what clients send), 3 Phone view, 4 Presenter view, 5 Events,
6 Error reasons, 7 Phone screens and demo names, 8 Calling the engine (for the Worker).

## 1. Concepts

- **Team** = a discussion group, numbered 1 to 12. **Player** = one phone. A device id (`dev`) is a player.
- **Roles come from join order inside a team.** The first phone is the CEO. `rolesFor(size, index)`:

  | Team size | Phone 1 | Phone 2 | Phone 3 | Phone 4 | Phone 5+ |
  |---|---|---|---|---|---|
  | 1 | all five roles | | | | |
  | 2 | CEO + Integration | CFO + Due Diligence + Board | | | |
  | 3 | CEO + Board | CFO + Integration | Due Diligence | | |
  | 4 | CEO + Board | CFO | Due Diligence | Integration | |
  | 5 | CEO | CFO | Due Diligence | Integration | Board |
  | 6+ | same as 5 | | | | phones 5, 6, ... are all Board Members |

  The spec fixed the size 1, 2 and "CEO also gets Board" at size 3 cases. Size 2 Board (CFO) and the size 3
  Integration (CFO) and size 4 Board (CEO) are the engine's choices so that every team always has all five
  intel kinds. Roles are recomputed from the live member list: if a phone leaves, the later phones move up.
  **Seats:** roles count only seated members. A phone that has been disconnected longer than `CONFIG.awayMs`
  (25 s) is `away`: it keeps its place in the list but holds no role and no seat, so a ghost left by a second
  browser or a closed tab never keeps the only Due Diligence. When it reconnects it takes its seat back. Away
  phones do not count toward `CONFIG.maxTeam` (8): a full group or room drops its away phones before refusing a join.
- **Vote rule** (team votes on outgoing proposals and on incoming offers): the proposer counts as YES. It
  passes when YES is more than half of the team's **connected** members. It fails when NO is more than half.
  If everyone connected has voted and it is tied, the CEO's YES breaks the tie. After `CONFIG.voteSeconds`
  (15 s) with no clear majority it passes only if YES > NO (or tied with the CEO on YES). Nobody connected
  means it fails at the timeout. Votes can be changed until the vote ends.
- **Flow:** propose -> team vote (ballot `type: "propose"`) -> offer to the target. If the target is a house
  company (nobody claimed it) the offer is accepted at once, unless the Computer is saving its last free companies
  for late groups (`houseHeld` below: one per joined group with no company, plus one while fewer than 12 groups are
  here). A proposal to such a company is refused, and a vote already running on one ends with a `voteCancelled`
  event whose `why` is `"held"`. Otherwise the target team gets an incoming ballot
  (`type: "incoming"`), Accept = YES. One proposal under vote per team. One pending outgoing offer per company
  (a newer passed proposal replaces it: only bots or an old client do that, the phone waits). A deal makes every other pending offer and vote touching either company
  end. Window end cancels votes and expires pending offers.
- **Blocked deals** (two giants in the same industry, BUY or MERGE) are still made and score as failed. The
  projector gets a `blocked` event for the gavel.
- **Opening:** a fresh presenter starts with the fictional beverage story. The first phone poll creates a room,
  then the pilot offer separates the two polls. After the class debrief, the title’s **START** opens normal Join in
  the same room. Phone voting is optional. Use Right/PageDown to advance and Left/PageUp to revisit the pre-poll story slides. Fizz attempts one muted pour on each entry to its slide. If playback is blocked, select **Play pour**. The 2:00 poll and 1:30 revote show a QR, its matching player URL, a countdown, and live counts and bars by choice. Right/PageDown closes voting early and the timer closes it at expiry. Use the 30-second controls to adjust the timer. Each close shows placements and counts, with ties marked and a separate no-votes message. Right from the first results shows the Insight pilot, then opens the revote. Right from the second results shows the before/after counts, then the title.
- **Phases** (phones follow the phase): `join`, `deal`, `reveal`, `mirror`, `drill`, `wrap`.
  **Projector steps** 0..8 map to phases with `STEP_PHASE = [join, join, join, deal, reveal, mirror, mirror, drill, wrap]`.
  The admin message `step` sets both, so two presenters and a refresh stay in sync. Re-entering `deal`
  from a later step restarts the 10:00 window.
- **Reveal** is driven by the presenter: admin `reveal` marks deals revealed one at a time (`deal: "all"` for
  all). A second presenter page that is not being driven follows the driving page forward: each `reveal` event moves it to that card, and the driver sends `deal: "all"` when it reaches the ranking or reveals a mirror case outcome. The drill answer follows the shared release state. It never follows ← (there is no stored presenter cursor), and a followed card shows at its stamp with no build. Left/PageUp from a mirror outcome reopens that case?s question in the current tab. In phase `reveal` a phone shows "Eyes up!" until its own deal is revealed. In `mirror`, `drill` and
  `wrap` every result is visible. A team with no deal sees its "no deal" card once every deal is revealed (or at once if the room
  has no deals).
- **Time.** The engine never reads a clock. Every call that needs the time takes `now` (ms). `tick(state, now)` runs
  vote timeouts and the window end in time order. `nextAlarm(state)` is the next timestamp to wake for.
- **Privacy.** `viewFor(state, dev)` is the only thing a phone may receive. `presenterView(state)` is for the
  presenter sockets only. It holds scores of every deal and no device ids.

## 2. Messages (client to engine)

All are JSON objects `{t, ...}`. Optional `id` (string or number, a string at most `CONFIG.maxIdLength` = 96 characters): a repeated `id` is ignored and reported ok.
The Worker must overwrite `dev` with the id of the connection the message came from. Bad input never throws:
it returns `{ok:false, reason}` and changes nothing.

Order stamp (round 3): `shared/client.js` adds `cid` (its page id, 1 to 16 word characters) and `cn` (a counter that
only goes up, kept on every retry of the same message). For messages that SET something (`join`, `leave`, `propose`,
`vote` per ballot, `drill`, and the admin ops `step`/`phase`, `bots`, `pause`/`resume`/`togglePause`), a message whose
`cn` is not above the last one applied from the same device, page id and kind is answered `{ok:true, code:"stale"}`
and changes nothing: a late retry never undoes a newer choice (a late "step 6" after "step 7", a late "group 3" after
"group 4"). Messages that ADD something (`addTime`, `reveal`, `investigate`, `claim`, `deal`) are never refused this way.
A message with no stamp, or a bad one, is handled as before. The engine keeps the last `cn` per (device, kind) for up to
4 page ids and 400 pairs in `state.order`.

| `t` | Fields | Allowed in | Effect |
|---|---|---|---|
| `coldOpenVote` | `dev`, `round` (1 or 2), `choice` (`buy`, `merge`, `team`) | matching opening poll | Record a device’s choice before it joins a group. |
| `join` | `dev`, `grp` (int 1..12) | join, deal | Join a team (creates it). Same group again: no change. Practice: a full group sends its newest bot teammate away to seat a human (not mid-vote). A different group moves the player (not if the old team has a deal: `haveDeal`; not while the old team has a vote open, its own proposal or an incoming offer: `votingNow`). |
| `leave` | `dev` | any | Remove the player. An empty team with no deal frees its company. Not while the team has a vote open (`votingNow`), like a move. |
| `claim` | `dev`, `co` (company id) | join, deal | The player's team picks a company. Any member may pick; the first pick wins for the team. |
| `propose` | `dev`, `to` (company id), `kind` (`buy`, `merge`, `contract`, `stake`, `jv`) | deal | Opens a team vote. Proposer's YES is automatic. `merge` only if tiers differ by at most 1. Refused with `votingNow` while the team has any vote open (its own proposal or an incoming offer). |
| `vote` | `dev`, `yes` (boolean) or `vote` (`"yes"`/`"no"`), optional `ballot` (id) | deal | Vote on an open ballot of the player's team. No `ballot`: the first one this player has not voted on. |
| `investigate` | `dev`, `co` | deal | Due Diligence holder reveals a company's risk card. Two per **team** (kept if the role moves to another phone), repeats are free, not your own company. |
| `drill` | `dev`, `picks` `{acquire:{pro,con}, merge:{pro,con}, ally:{pro,con}}` (each 0..3), `final` (`acquire`, `merge`, `ally`) | drill, wrap with `drill.stage` equal to `open`; any device (joined or not) | One message with all picks. A resend overwrites. At most `CONFIG.maxPlayers` devices (`full`). Over POST, a device that is neither a player nor already in the drill needs a live channel and a token from the per-IP join bucket, like a join. |
| `admin` | `op` and fields below | any | Presenter only (the Worker checks the key). |

Admin ops (`{t:"admin", op, ...}`):

| `op` | Fields | Effect |
|---|---|---|
| `coldVoteTime` | `round` (1 or 2), `seconds` (-30 or 30) | Adjust the matching active poll deadline. A deadline at or before the current time closes the poll. |
| `coldOpenStage` | `stage` | Advance the opening. The stage order is `vote1`, `results1`, `evidence`, `vote2`, `results2`, `comparison`, `hold` (the game title), `join`. Setting `join` clears the opening state for the same room. |
| `phase` | `phase` | Go to a phase. |
| `step` | `step` (0..8) | Set the projector step and the matching phase. |
| `addTime` | `seconds` (e.g. 30 or -30), `confirm`, `endsAt` | Move the window end (or the paused time left). Deal phase only. A cut without `confirm: true` that would leave 5 s or less is refused (`almostOut`); the projector sends `confirm: true` only on the second press. `endsAt` (the end time the page saw) is sent but not used. |
| `pause`, `resume`, `togglePause` | | Stop or restart the window clock. Votes keep running. |
| `deal` (alias `offer`) | `from`, `to`, `kind` | Manual deal entry (M panel). Same pair rules, any phase. |
| `cancelDeal` | `deal` (id) | Undo a deal. |
| `accept` | `offer` (id) | Force-accept a pending offer. |
| `claim` | `grp`, `co` | Give a company to a group by hand (works with no phones in that group). Refused with `groupHasDeal` when the group's company is already in a deal (one deal per group). |
| `unclaim` | `co` | Free a company that has no deal. |
| `kick` | `target` (a player's device id) | Remove that player. `dev` is not used: the room always sets it to the presenter's own device. Refused with `noPlayer` when no such player (or a bot) is named. |
| `purgeAway` | optional `grp` | Remove every away phone (gone longer than 25 s), in all groups or one. |
| `clearGroup` | `grp` | Remove every phone and bot in a group. Its open votes are stopped first (why `admin`) and its pending offers end (why `released`), so clearing never makes a deal. A deal it made stays. |
| `reveal` | `deal` (id or `"all"`) | Mark a deal revealed (phones show the result card). |
| `awardBonus` | `grp`, `reason` (`discussion`, `negotiation`, `teamwork`, `diligence`), `on` (boolean) | During reveal, award or undo +1 for a numbered group. Each reason counts once per group. |
| `bots` | optional `on` (default: toggle; pages should send `on` explicitly), `groups` (0..12, default 8), `seed` | Turn bots on or off. The room drives them with `botStep`. Bot groups are the highest group numbers with no human in them. Turning bots off removes every bot player, its votes and drill answers; a bot-only team with no deal frees its company. |
| `drillOpen` | | Open the ballot during phase `drill` before release. Repeating it while open is a no-op. |
| `drillReveal` | | Reveal the announced choice in drill or wrap after the ballot has opened. Locks submissions and makes each phone's final-choice result available. |
| `end` | | End a room at Wrap. Retains completed results, rejects further play, and changes connected phones to the `ended` screen. Repeated End requests succeed without changing the room. |
| `reset` | | New game. `gen` goes up by 1 and `seq` keeps counting. Every phone drops back to the group screen. |

## 3. Phone view: `viewFor(state, dev, now?)`

One object per phone. Sent whenever it changes (a change of `seq` alone is not sent). `seq` only goes up (drop a view with a smaller `seq` than the
last one with the same `gen`). `now` (ms) is present only if the room passed it: use it to correct clock skew
for countdowns (`skew = view.now - Date.now()`).

```jsonc
{
  "v": 2,
  "gen": 1,                // game generation (changes on reset)
  "seq": 27,               // bumps on every state change
  "phase": "deal",         // join | deal | reveal | mirror | drill | wrap
  "step": 3,               // projector step 0..8
  "screen": "vote",        // what to show: see section 7
  "timer": { "endsAt": 1800000601250, "paused": false, "left": null },   // deal window; left = ms left when paused
  "me":   { "grp": 3, "role": "ceo", "roles": ["ceo"], "roleLabels": ["CEO"], "av": 11,
            "index": 0, "solo": false, "connected": true },              // null before joining
  "team": { "grp": 3, "co": "nike", "name": "Nike", "size": 5, "hasDeal": false,
            "members": [ { "role": "ceo", "roles": ["ceo"], "av": 11, "connected": true, "you": true }, "..." ] },
  "groups": null,          // only on screen "group": { "max": 12, "sizes": { "3": 5, "4": 3 } } (phones already in each group)
  "pick":   null,          // only on "pick" / "waitpick": { "companies": [ { "co", "name", "taken", "grp" } ] }
  "intel":  { "ceo": { } },// only your roles, during join (after the pick) and deal. See below.
  "floor":  { },           // deal phase with a company: the floor, see below
  "vote":   { },           // an open ballot you have not voted on, or null
  "deal":   null,          // your team's deal, or null
  "result": null,          // your team's result card once revealed, or null
  "wrap":   null,          // phase wrap only
  "drill":  null,          // phases drill and wrap: { stage, sent, final, picks }
  "log":    [ { "id": 17, "ts": 1800000000850, "type": "declined", "text": "Skims says no to Nike.", "from": "nike", "to": "skims", "kind": "buy" } ]   // last 8 events of your team
}
```

Field meanings:

- `team.hasDeal` (round 5.4): the team's company is in a deal. During the reveal, before its card is shown, the phone's
  "eyes up" card uses it: "Your result is coming" or "No deal for your team. Watch the others."
- `me.role` is the first role (the badge). `me.roles` is every intel screen this phone gets (tabs). `me.av` is an avatar
  index 0..11 (stable per player). `me.solo` is true for a one-person team. Show "Share what you see with your team!" when `team.size > 1`.
- `team.members` has no names, only role, avatar and connection. Show them as "Your CFO". Only seated members are
  listed and `team.size` counts them (away phones are left out).
- `log` entries carry `id`, `ts`, `type`, `text` plus, when the event has them, `from`, `to`, `kind`, `passed`,
  `ballotType`, `why`, `ballot`, `yes` and `no` (on `voteResult` the counts; on `vote` `yes` is true or false). The phone toasts new `voteResult`, `declined`, `expired` and `voteCancelled` entries for its team.
- `groups.sizes` maps group number to how many phones are already in it (for the group buttons).
- `pick.companies[i]`: `taken` is true if a team holds it or it is already in a deal. `grp` is the holder's group number ("Group 4").

### `coldOpen`

While the room runs the phone opening, `screen` is `coldOpen` and the object contains `scenario`, `stage`, and
the device’s own `choice` for that round (or `null`). At Start the same tab displays the normal group picker.

### `vote` (and `floor.proposal`, `floor.incoming[i]`)

```json
{ "id": "b1", "type": "propose", "from": "nike", "to": "skims", "fromName": "Nike", "toName": "Skims",
  "kind": "buy", "label": "BUY", "line": "You own them. Pay a premium.",
  "text": "Your CFO wants to BUY Skims.", "byRole": "cfo", "mine": false, "myVote": null,
  "yes": 1, "no": 0, "total": 5, "expiresAt": 1800000016350 }
```

`type`: `propose` (your team's own proposal, buttons Yes / No) or `incoming` (another team's offer to you, buttons
Accept / Decline; `text` is "Nike wants to BUY us."). `text` is ready to show. `mine` is true for the proposer. `myVote` is
`true`, `false` or `null`. `yes`/`no`/`total` count connected members. `expiresAt` is the vote deadline (15 s after it opened).
Send `{t:"vote", yes, ballot: id}`.

### `floor` (deal phase, team has a company)

```json
{ "open": true, "canPropose": true,
  "proposal": null,
  "pendingOut": { "offer": "o1", "to": "skims", "toName": "Skims", "kind": "buy", "label": "BUY", "toTeam": true },
  "incoming": [ ],
  "targets": [ { "co": "pepsico", "name": "PepsiCo", "status": "house", "grp": null, "kinds": ["buy", "merge", "contract", "stake", "jv"] },
               { "co": "poppi", "name": "Poppi", "status": "team", "grp": 4, "kinds": ["buy", "contract", "stake", "jv"] } ] }
```

- `canPropose`: false while your team is voting (its own proposal or an incoming offer) or already has a deal.
- `proposal`: your team's open proposal ballot (a `vote` object) or null. `incoming`: open incoming ballots for your team.
- `pendingOut`: your company's offer waiting for an answer (`toTeam` false never happens: house deals are instant).
  Show "Waiting for Skims..." (a disabled button: the phone offers no new proposal while its offer is out, though
  the engine still accepts one and replaces the offer; the target phones then toast "<Sender> took back its offer.").
- `targets` (every company): `status` is `mine`, `house` (the Computer says yes at once), `team` (another group
  must vote) or `deal` (taken, greyed out). `kinds` are the deal kinds you may propose to it right now
  (no `merge` when the sizes are too far apart). Empty when taken or when you already have a deal.
  `held: true` on a `house` row means the Computer is saving it for a group with no company (`kinds` is empty).
  The regulator rule is NOT in `kinds` (it is the Board's secret).

### `intel` (one entry per role in `me.roles`)

```jsonc
"ceo":   { "role": "ceo", "co": "nike", "needs": [ { "tag": "fans", "label": "Young fan base" } ],
           "offers": [ { "tag": "brand", "label": "Famous brand" }, "..." ], "tieBreak": true }
"cfo":   { "role": "cfo", "co": "nike", "rows": [ { "co": "pepsico", "name": "PepsiCo", "fit": 10, "options": [
             { "kind": "buy", "label": "BUY", "cost": 6, "level": 3, "costLabel": "$$$", "payoff": 10,
               "tooExpensive": false, "allowed": true }, "...merge, contract, stake, jv" ] }, "...12 more" ] }
"dd":    { "role": "dd", "co": "nike", "limit": 2, "used": 1, "left": 1,
           "picks": [ { "co": "poppi", "name": "Poppi", "term": "diligence", "label": "Poor due diligence",
                        "text": "$8.9M \"gut healthy\" class action settlement (2025)",
                        "triggers": [ { "kind": "buy", "label": "BUY" }, "..." ] } ],
           "targets": [ { "co": "pepsico", "name": "PepsiCo", "done": false }, "..." ] }
"integ": { "role": "integ", "co": "nike", "rows": [ { "co": "poppi", "name": "Poppi", "fit": 20, "stars": 3,
             "theyOffer": [ { "tag": "fans", "label": "Young fan base" } ], "iOffer": [ ], "audience": false }, "..." ] }
"board": { "role": "board", "co": "nike", "kinds": ["buy", "merge"],
           "pairs": [ { "a": "pepsico", "b": "coca-cola", "aName": "PepsiCo", "bName": "Coca-Cola",
                        "industry": ["drinks"], "mine": false }, "..." ], "mine": [ ] }
```

- **CEO:** your company's needs and offers (labels from `TAGS`). `tieBreak`: your YES decides a tied vote. The phone's CEO
  tab also shows the team's own risk card under "Your own risk" (from `data.js` on the phone, not from this view), and
  the vote and propose hints add "Our own risk: <term>" when the deal would trigger it (`riskApplies`).
- **CFO:** every other company, five options each. `cost` is the setup cost points from `CONFIG.cost`, `level` 0..3 for the
  price tag (`costLabel`: "No extra cost", "$", "$$", "$$$"). `payoff` is what the deal would earn before risks
  (`round(fit * share)`). `tooExpensive` is `cost > payoff`; on a BUY it also counts your own risk card's penalty when
  that card hits you as the buyer (Overpayment, Strategic misalignment, or a card that hits both sides): `cost + penalty > payoff`.
  The phone prices an incoming BUY (they buy you) with your card as the target instead. `allowed` is false for a MERGE the size rule forbids, and for a BUY of a bigger company.
  (These are game points, not company facts.)
- **Due Diligence:** two checks per team (`limit`). `picks` are the risk cards the team already revealed; they stay with
  whoever holds Due Diligence now. Checks open only in the deal phase (the phone shows the grid disabled before). Send
  `{t:"investigate", co}` for a company in `targets` with `done: false`. `triggers` are the deal kinds that trigger the risk; `null` when the card can never hit a deal with your company
(a Cultural clash card seen by a startup or mid-size team: the phone's company list then shows "Risk found, can’t hit you",
and the deal screens show "Risk found, not triggered here").
  `side` narrows it for BUY and stake (they have a buyer and a target): `"buyer"` (Overpayment, Strategic misalignment)
  counts only when that company is the buyer, `"target"` (Poor due diligence) only when it is the one being bought, and
  `null` always. MERGE, contract and joint venture risks count for both sides. A phone that proposes BUY or stake to
  a company is the buyer, so a `"buyer"` risk on the target does not hit that deal.
  On an incoming BUY or stake offer the sender is the buyer, so a `"target"` risk on the sender does not hit it.
  The phone's hint chips follow both rules, and its risk card adds "In a BUY or stake: only when they buy." (or "...are bought.").
  The penalty number is never shown.
- **Integration:** `fit` is 10 per matched tag (both ways) plus 5 for the same audience. `stars` is 0 when `fit` is 0
  (no fit: the reveal calls it Strategic misalignment; the phone shows "No fit" and a red "Fit: none" hint), else 1 to 5 (`1 + floor(fit / 10)`, max 5). `theyOffer` = what they bring that you need, `iOffer` = what you bring that they need.
- **Board:** `pairs` = every pairing the regulators would block on BUY or MERGE (two giants in the same industry).
  `mine` = the companies that would be blocked with yours. TEAM UP is fine.

### `deal` and `result`

```json
"deal": { "id": "d1", "kind": "stake", "label": "TEAM UP: Buy a stake", "partner": "pepsico",
          "partnerName": "PepsiCo", "house": true, "partnerGrp": null }
```
`offeredToUs` is there only for a deal made from an offer: `true` when the offer came to your team and your team said yes,
`false` when your team sent it. A deal entered by hand (M panel) has no side, so the field is left out.
`deal` appears once your team has a deal (deal phase: screen `deal`, "Deal made! Wait for the reveal"). `house` true means
the partner is the Computer. In `reveal` and `mirror` it is only present once the result is visible, and it is null in `drill` and `wrap` (use `result`).

```json
"result": { "kind": "deal", "deal": "d1", "dealKind": "stake", "label": "TEAM UP: Buy a stake", "house": true,
            "a": "pepsico", "b": "celsius", "partner": "pepsico", "partnerName": "PepsiCo", "outcome": "success", "value": 15, "fit": 30, "cost": 3,
            "matches": ["Young fan base", "New products / tech"], "audience": false, "blocked": false,
            "risks": [ { "co": "nike", "term": "overpay", "label": "Overpayment", "text": "...", "penalty": 10, "blocks": false },
                       { "co": "poppi", "term": "diligence", "label": "Due Diligence found it", "text": "...", "penalty": 10, "blocks": false, "known": true } ],
            "real": { "text": "PepsiCo bought a stake in Celsius: ...", "kind": "stake", "matched": true, "src": "https://..." } }
```
`penalty` (round 5.2) is the points that risk took off the score (`scoreDeal`, from the company's risk card in
`data.js`); the phone shows it as "−N" on the card. `known: true` (round 3) marks a risk on a company the other side's Due Diligence had checked before the deal (the deal
keeps the list as `deal.known`). The risk still hits with the same penalty; a known "Poor due diligence" card is
labelled "Due Diligence found it" instead, because the team did its due diligence and took the risk knowingly. The
same `known` and label appear in the presenter view's `deals[i].score.risks`. Any other known risk gets a gold line under its card (round 5.4):
the projector says "Group N's Due Diligence found it.", the phone "Your Due Diligence found it." (its lead checked the
partner) or "Their Due Diligence found it." (the partner's lead checked us). No match: the WHAT FIT card says "Nothing fit."
A Cultural clash card (Olipop "vs a corporate parent", Skims "vs a corporate giant") hits only when the partner is a
large or giant company bigger than the card's owner (`cultureFits`).
`a` and `b` (round 5.5) are the deal's two companies, proposer first, as on the projector. A clean TEAM UP (no risk
hit, not failed) gets a green "NO RISKS HIT" card naming the risk it dodged, the same `dodgedText` line as the
projector's ("Dodged: Overpayment (a BUY takes it)."), scored with the same `dodgeAlts`: only a BUY the game allows
(the bigger company buys) and a MERGE only when the two are close enough in size. When that BUY or MERGE would be
blocked it reads "Dodged: Regulatory issues (a BUY is blocked)." None when the allowed BUY or MERGE would take no risk.
`cost` is the price of that deal kind (`CONFIG.cost`, the CFO's number, 0 when blocked); it comes off the value, and the
phone shows it as a "Price -N" row like the projector's PRICE chip. `outcome`: `success`, `meh` or `failed` (a deal with no fit at all, `fit` 0, is always `failed`, even a free contract that scores 0). `blocked` true means the regulators stopped it (outcome is `failed`; one risk
with `blocks: true`). `real` is null unless the pair really happened (data.js `REAL_PAIRS`); `matched` says whether the
chosen kind equals the real one. `note` is there only when `matched` is true and the outcome is `meh`: one line built
from data.js `KINDS[kind].line`, for example "Real life picked the safe deal: Sign a deal. Easy in, easy out." Show it under the
REAL LIFE line so copying real life never reads as a mistake. A team with no deal gets `{ "kind": "solo", "text": "Real life: ..." }` (text from `SOLO_FACTS`, or "No deal this round.").

### `wrap` and `drill`

Both projections carry `drill.stage`: `intro` holds phone ballots during the grocery story, `open` accepts submissions, and `released` locks submissions. **Open QR and voting** sends `drillOpen`. The room wakes waiting guest polls when the open flag changes.

Once revealed, the phone's `drill` carries its own submission and the announced route in `answer`. The presenter drill includes `"revealed": true`. A finished room reports `"ended": true` in the presenter view and room info. Phones receive `screen: "ended"` with no team or drill details.

```json
"wrap":  { "failureRate": 0.5, "failed": 2, "total": 4, "counts": { "success": 1, "meh": 1, "failed": 2, "blocked": 1 }, "benchmark": 0.7 }
"drill": { "stage": "open", "sent": true, "final": "ally", "picks": { "acquire": { "pro": 0, "con": 1 }, "merge": { "pro": 2, "con": 0 }, "ally": { "pro": 3, "con": 2 } } }
```
`wrap.failureRate` is 0..1 for this room (failed or blocked deals over all deals), `benchmark` is the 70% line from the
spec. The drill steps (ACQUIRE, MERGE, ALLY, Final pick) live in the phone page; the engine only stores the finished
answer. `drill.sent` flips to true after the `drill` message. The drill cards come from `data.js` `DRILL`.

## 4. Presenter view: `presenterView(state, now?)`

Everything the projector needs, no device ids. Send only to sockets that proved the admin key.

```jsonc
{
  "v": 2, "gen": 1, "seq": 39, "step": 3, "phase": "deal", "now": 1800000253000,
  "timer":  { "endsAt": 1800000721000, "paused": false, "left": null, "seconds": 600 },
  "counts": { "players": 16, "connected": 16, "teams": 6, "claimed": 6, "deals": 6, "free": 2, "held": false },
  "teams": [ { "grp": 7, "co": "skims", "name": "Skims", "size": 1, "connected": 1,
               "members": [ { "role": "ceo", "roles": ["ceo", "..."], "av": 3, "connected": true, "bot": true } ],
               "away": 0, "deal": "d6", "voting": null, "incoming": [], "checks": 0 } ],
  "companies": [ { "co": "pepsico", "name": "PepsiCo", "tier": "giant", "grp": null, "house": true, "deal": null, "status": "open" } ],
  "ballots":       [ { "id": "b3", "type": "propose", "grp": 8, "co": "waymo", "from": "waymo", "to": "uber", "kind": "contract",
                       "role": "ceo", "yes": 2, "no": 0, "total": 3, "at": 1800000139000, "expiresAt": 1800000154000, "status": "open" } ],
  "recentBallots": [ { "id": "b2", "...": "same fields", "status": "passed", "why": null } ],
  "offers":        [ { "id": "o2", "from": "nike", "to": "skims", "kind": "buy", "fromGrp": 3, "toGrp": 5, "by": "g3p2", "status": "pending", "at": 1800000140000 } ],
  "recentOffers":  [ { "id": "o1", "...": "same fields", "status": "accepted", "resolvedAt": 1800000142000 } ],
  "deals": [ { "id": "d1", "a": "waymo", "b": "uber", "kind": "contract", "label": "TEAM UP: Contract", "ga": 8, "gb": null,
               "house": true, "at": 1800000142000, "revealed": false,
               "score": { "fit": 35, "matches": ["Self-driving tech", "..."], "audience": true, "share": 0.4, "cost": 0,
                          "risks": [ { "co": "waymo", "term": "learning", "label": "Learning race", "text": "...", "penalty": 8 } ],
                          "blocked": false, "value": 6, "outcome": "meh", "real": { "text": "...", "kind": "contract", "matched": true, "src": "..." } } } ],
  "revealed": [ ],
  "events": [ ],
  "drill":   { "stage": "intro", "finals": { "acquire": 0, "merge": 0, "ally": 0 }, "count": 0,
               "acquire": { "pros": [0,0,0,0], "cons": [0,0,0,0] }, "merge": { }, "ally": { }, "sent": 0 },
  "summary": { "failureRate": 0.17, "failed": 1, "total": 6, "counts": { "success": 1, "meh": 4, "failed": 1, "blocked": 0 }, "solo": ["pepsico", "..."], "benchmark": 0.7 },
  "bots": { "on": true, "groups": 6 }
}
```

- `teams` sorted by group number. `members` are the seated members in join order (that is role order); `bot` marks a
  fake player. `size` counts seated members, `away` the phones gone longer than 25 s (they hold no role).
  `deal` is the team's deal id; `voting` the id of its open proposal ballot; `incoming` its open incoming ballot ids; `checks` how many
  investigations it has used. A team added by admin `claim` with no phones has `size: 0`.
- `coldOpen`: present during the phone opening. Contains `scenario`, `stage`, and `counts` (one set of
  `buy`, `merge`, and `team` tallies per round). The active poll also exposes `voteEndsAt`.
- `"teamRanking"`: present from reveal through wrap. Contains `rows` (one row per participating numbered group,
  including groups without a deal) and `activityComplete`. Each row identifies the group and company
  (`grp`, `co`, `name`) and deal (`dealId`, `kind`, `outcome`), if any. Its `total` is the base
  deal score (`base`, or 0 without a deal), early-close points (`speed`), and floor points (`manual`).
  `awards` lists the observed reasons, worth +1 each. The first three unblocked market closes earn
  +3, +2, and +1, with the same speed points for both numbered groups in a deal. `closePlace` and
  `closeMs` report the eligible close’s order and elapsed market time where recorded.
  `proposals`, `offers`, and `closed` count proposals that opened a group vote, proposals sent as offers,
  and unblocked deals closed, respectively. The projector flags two or more proposals with zero or one
  close for discussion. Older rooms may have incomplete activity, with unknown proposal or offer counts
  shown as `null`. Rows sort by total, then base score, then group number.
- `counts.free`: companies with no group and no deal. `counts.held`: true while the Computer says no to new offers so
  a late group can still pick (see `houseHeld`). The M panel shows both.
- `companies`: all of data.js in order. `status`: `open` (unclaimed, in the Computer's hands), `team`, `deal`. `deal` is the deal id.
- `ballots`: votes in progress with a live tally (`yes`/`no` out of `total` connected) for the "team voting" ring. `expiresAt` for the 15 s ring.
- `offers`: pending ones (animated lines in flight). `recentOffers`/`recentBallots`: last 8 / 6 finished, with `status`
  (`accepted`, `declined`, `expired`, `replaced`, `cancelled`; ballots: `passed`, `failed`, `cancelled`).
- `deals[i].score` is the full scoring (always present: the projector decides when to show it). `revealed` follows
  admin `reveal`. `risks[].penalty` is the points taken off. A blocked deal has one risk with `blocks: true`.
- `events`: the last 200 events, oldest first (section 5). A new client should treat `id`s it has not seen as new.
- `drill`: live tally. `pros[i]`/`cons[i]` count students who picked card i (0..3) for each option, `finals` the final picks,
  `count` and `sent` the number of phones that finished. Bot answers are left out once real students answer: two or more
  real phones in the room or the drill. One real phone next to bots is a rehearsal, so the bots keep counting (round 3).
- `summary`: the room's failure rate vs `benchmark` (0.7), counts by outcome, companies with no deal.

## 5. Events: `state.events[]` (also `presenterView().events`)

Append-only, at most 200 kept. Every event has `id` (1, 2, 3, ...), `ts` (ms), `type`, and a plain-words `text` for the ticker.
The ticker text uses the kind label without its "TEAM UP: " prefix: "Nike offers to BUY Skims.", "Waymo offers to sign a contract with Uber.", "Waymo + Uber: Contract."
`grp` is the main group, `toGrp` the other side when there is one (used to build each phone's `log`).

| `type` | Extra fields | When |
|---|---|---|
| `join` | `grp`, `av`, `role`, `size` | a phone joined a team (SFX `join`) |
| `leave` | `grp` | a phone left |
| `claim` | `grp`, `co` | a team picked a company (SFX `claim`) |
| `unclaim` | `grp`, `co` | admin freed a company |
| `propose` | `ballot`, `grp`, `co`, `to`, `kind`, `role` | a team vote opened (SFX `propose`) |
| `vote` | `ballot`, `ballotType`, `grp`, `co`, `yes`, `role` | one member voted (SFX `voteYes` / `voteNo`) |
| `voteResult` | `ballot`, `ballotType` (`propose`/`incoming`), `grp`, `co`, `from`, `to`, `kind`, `passed`, `yes`, `no`, `total`, `timeout` | a vote ended |
| `offer` | `offer`, `from`, `to`, `kind`, `grp`, `toGrp` (null = house) | a passed proposal became an offer (SFX `offer`, animated line) |
| `accepted` | `offer`, `from`, `to`, `kind`, `grp` (the accepter), `toGrp` (the proposer), `house` | the target said yes (SFX `accept`) |
| `declined` | same | the target said no (SFX `decline`) |
| `deal` | `deal`, `a`, `b`, `kind`, `ga`, `gb`, `grp`, `toGrp`, `house` | a deal exists (SFX `buy` / `merge` / `ally` by kind) |
| `blocked` | `deal`, `a`, `b`, `kind`, `ga`, `gb` | the deal is blocked by regulators (gavel slam, SFX `blocked`) |
| `expired` | `offer`, `from`, `to`, `kind`, `grp`, `toGrp`, `why` (`window`, `taken`, `released`) | a pending offer ran out (window end, or the other deal won) |
| `voteCancelled` | `ballot`, `grp`, `co`, `from`, `to`, `kind`, `why` (`taken`) | a team's proposal vote stopped because the target made another deal |
| `investigate` | `grp`, `co`, `target` | Due Diligence checked `target` (the result is private) |
| `phase` | `phase`, `step` | phase changed |
| `clock` | `delta` or `paused` | admin changed the clock |
| `reveal` | `deal` (id or `"all"`) | admin revealed a deal |
| `dealCancelled` | `deal`, `a`, `b` | admin undid a deal |
| `bots` | `on`, `groups` | bots turned on or off |
| `purge` | `n` | admin removed `n` away phones |
| `clearGroup` | `grp`, `n` | admin emptied a group |

`kind` values: `buy`, `merge`, `contract`, `stake`, `jv`. Company fields are ids from data.js.

## 6. Error reasons (shown on the phone)

`conn.send(msg)` resolves `{ok, reason}`. `handle()` also returns `code`. Show `reason` as is (they are short, plain words).
`{name}` and `{n}` are filled in.

| `code` | `reason` text |
|---|---|
| `bad` | Something went wrong. Try again. |
| `closed` | Not open right now. |
| `closedWindow` | The deal window is not open. |
| `joinFirst` | Join a group first. |
| `badGroup` | Pick a group from 1 to 12. |
| `full` | The room is full. |
| `teamFull` | That group is full. |
| `alreadyPicked` | Your group already picked. |
| `taken` | Group {n} has that one. |
| `hasDeal` | {name} already has a deal. |
| `haveDeal` | You already have a deal. |
| `pickCompany` | Pick a company first. |
| `pickKind` | Pick BUY, MERGE or TEAM UP. |
| `sameCompany` | Pick a different company. |
| `noCompany` | Your group has not picked yet. |
| `votingNow` | Your team is voting now. |
| `mergeSize` | Too different in size to merge. Try {alt}. ({alt} is "BUY or TEAM UP", or "TEAM UP" when the proposer is the smaller one) |
| `buySize` | Too small to buy them. Try {alt}. ({alt} is "MERGE or TEAM UP" when the sizes are one step apart, else "TEAM UP") |
| `groupHasDeal` | Group {n} already has a deal. |
| `noVote` | No vote is open. |
| `notDD` | Only Due Diligence can check. |
| `noChecks` | You used both checks. |
| `ownCompany` | That is your own company. |
| `badDrill` | Pick all six first. |
| `noDeal` | No deal to change. |
| `noOffer` | That offer is gone. |
| `houseHeld` | Saved for a group with no company. (The Computer keeps one free company per joined group that has not picked, plus one for a group that has not joined while fewer than 12 groups are here.) |
| `noPlayer` | That phone is not in the game. |
| `almostOut` | Almost no time left. Press − again. |

A duplicate or no-change message returns `ok: true` with no reason.

## 7. Phone screens and demo names

`view.screen` says what to draw:

| `screen` | When | Draw |
|---|---|---|
| `coldOpen` | room in the opening polls or discussion | The current poll, the pilot offer, or an opening discussion cue. |
| `group` | phase join/deal, not in a team | "Your group number?" buttons 1-12 (`groups.sizes`) |
| `pick` | in a team, no company yet, first member | A gold "Group N" chip with "Wrong group? Change it" beside it at the top, then "Pick your company" (14 tiles, taken ones show "Group N") |
| `waitpick` | same, not the first member | The same "Group N" chip and "Wrong group? Change it" at the top, then "Pick your group's company" plus "Anyone in your group can pick. First pick wins." and the picker |
| `team` | phase join, team has a company | In this order: one compact header row (product, "You're on Team Nike!", logo, "Group N · tier"), the avatars, your role and intel tabs, then "Share what you see with your team!", and at the bottom "Wrong group? Change it" (`canChangeGroup` in `play/logic.js`). "Show my intel" scrolls the intel up when little of it shows (`intelScroll`) |
| `floor` | phase deal | the deal floor: intel tabs, propose flow, `floor.pendingOut` ("Waiting for ..."), `floor.incoming`, and "Wrong group? Change it" until the team has a deal (hidden while a team vote is open) |
| `vote` | an unvoted ballot exists | the vote popup for `view.vote` (propose or incoming) |
| `deal` | phase deal, team has a deal | "Deal made! Wait for the reveal" |
| `eyes` | reveal/mirror, result not visible yet (also anyone not in a team) | "Eyes up!" |
| `result` | reveal/mirror, result visible | the team's result card (`view.result`) |
| `drill` | phase drill | a waiting story cue in `intro`, a ballot in `open` (client steps ACQUIRE, MERGE, ALLY, Final; `drill.sent` true shows "Sent!"), or individual feedback in `released` |
| `wrap` | phase wrap | room failure rate vs 70%, "Thanks for playing" |

`demoPhoneViews(data)` returns `{ [name]: view }` for `play/?demo=<name>`. Each value is a real `viewFor` result plus
`screenName` and `demoUi` (a hint for client-only steps, or null):

`group`, `pick`, `waitpick`, `team-joined`,
`intel-ceo`, `intel-cfo`, `intel-dd` (one check used), `intel-integ`, `intel-board`, `intel-merged` (CEO + Integration phone),
`intel-all` (one-person team, all five tabs), `floor`,
`propose-company` (`demoUi {step:"company"}`), `propose-kind` (`{step:"kind", to:"skims"}`), `propose-ally` (`{step:"ally", to:"skims", kind:"team"}`),
`vote`, `vote-incoming`, `waiting` (floor with `pendingOut`), `deal-done`, `eyes-up`,
`my-result` (success), `my-result-meh`, `my-result-failed`, `my-result-blocked`, `my-result-solo`,
`drill-acquire` (`{step:"acquire", picks:{}}`), `drill-merge`, `drill-ally`, `drill-final`, `drill-sent`, `wrap`,
`reconnecting` (`demoUi {status:"reconnecting"}`, the floor view under the reconnect banner).

The projector equivalent is `fakeGame(data, {step: 0..8, groups, seed})`, which returns a `presenterView`
(step 0 has teams half full, step 3 has a vote in progress, step 4 has some deals revealed, step 7 has a drill tally).

## 8. Calling the engine (for the Worker)

```js
import * as DATA from '/shared/data.js'
import { createGame, handle, tick, setConnected, nextAlarm, viewFor, presenterView, botStep, makeRng } from '/shared/engine.js'

let state = createGame(DATA)                       // or JSON.parse(storedJson): the data is not stored, the engine re-attaches data.js
const r = handle(state, msg, now)                  // { state, ok, code, reason }; reduce(state, msg, now) returns just the state
state = r.state
state = tick(state, now)                           // on every alarm: vote timeouts, window end, bot schedule
for (const m of botStep(state, now, makeRng(now))) state = handle(state, m, now).state   // only if state.bots.on
state = setConnected(state, dev, true | false, now)  // socket open/close, or a poll lately (30 s)
state = setConnectedMany(state, liveSet, now)      // the room's form: every human player at once, votes decided once
const at = nextAlarm(state)                        // ms timestamp, or null: setAlarm(at) (and skip if null)
viewFor(state, dev, now)                           // one phone;  presenterView(state, now) for admin sockets
```

- State is plain JSON (a few KB, under 60 KB for a full room). Persist it after every change. `state !== before` tells you something changed.
  `state.seq` also bumps on every public change (not on a bot-schedule tick).
- Every message goes through `handle`/`reduce`, after you set `msg.dev` from the connection. Admin messages only after the key check.
- A phone that joins a socket is not in `state.players` until it sends `join`. After a Durable Object wake-up, call
  `setConnected` for every open socket (everyone not on a socket is marked disconnected).
- Dev ids starting with `bot-` are reserved for bots (they are never marked disconnected): reject them from real sockets.
- Send a phone only when its own view changed, ignoring `seq` and `now` (most state changes touch only a few phones).
  The room keys each socket and each held long-poll by that content, so a vote in one group sends nothing to the others.
- Connection changes go through `setConnectedMany` in one batch: due timers run first, every flag is set, and votes are
  re-tallied once, only when someone dropped. A phone coming back never decides a vote by itself.

## Phone UI notes (round 1)

These live in `play/` (rules in `play/logic.js`, tested by `tests/play-logic.test.mjs` and `tools/play-tap-check.mjs`); the engine view is unchanged.

- **Tap guard:** after a screen, sheet or role-card change caused by a tap, a click within 64 px of that tap is swallowed for 800 ms. A change pushed by the server locks the whole screen for 400 ms. On the TEAM UP kind screen and the drill final screen, a tap counts only if the finger went down at least 700 ms after the screen appeared. Script and keyboard clicks pass.
- **Busy buttons let go:** join, vote, pick, check and drill sends each release their busy state after at most 10 s (vote 5 s, join 6 s), so a stalled send never leaves a button dead.
- **Wording:** sentences drop the "TEAM UP: " prefix ("Team vote: Buy a stake with Skims"). The vote card uses the server's `text`. The team receiving a BUY or stake reads "BUY: They would own you. They pay a premium." or "Buy a stake: They would own a slice of you. Stronger tie."
- **Refused kinds:** on the deal-type step, a BUY the size rule forbids reads "Too small to buy them." and a MERGE "Too different in size to merge."
- **Logos:** square-ish logos (width under 1.6 times the height) get class `sq` and are drawn 1.4 times larger, like the projector.
