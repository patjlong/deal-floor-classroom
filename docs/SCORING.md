# Deal rules, scoring, and class metrics

[Home](../README.md) · [Player guide](HOW-TO-PLAY.md) · [Learning sources](LEARNING-SOURCES.md)

The market score rewards fit and makes the cost of a deal structure visible. It is a teaching model in points. Company context and historical cases have separate sources. The model does not forecast returns or tell students what regulators will do.

## From offer to completed deal

```mermaid
flowchart LR
  A[Choose a target and structure] --> B[Proposing team votes]
  B -->|Decline or time runs out| H[Try another offer if the window remains open]
  B -->|Pass| C{Who controls the target?}
  C -->|Eligible Computer company| D[Take the valid offer]
  C -->|Student group| E[Receiving team votes]
  E -->|Accept| F[Complete deal and lock both companies]
  E -->|Decline or expire| H
  D --> F
  F --> G[Score at reveal]
```

- **One deal per company.** A company already in a deal cannot make or accept a second one. Computer companies normally accept eligible offers, with a reserve for late discussion groups.
- **Size filters.** Buy requires a buyer at least as large as the target in the authored size tiers. Merge allows the same or neighboring tiers. Team up uses an alliance subtype. The pair must still be eligible.
- **Ballots.** The proposer’s vote starts as Yes. A majority of connected teammates can settle a ballot early. If all vote and tie, a connected CEO’s Yes breaks the tie. At the 15-second timeout, more Yes than No passes. A positive tie can pass with the CEO’s Yes. Otherwise the vote fails.
- **Information.** The five roles know different facts. A team gets two due diligence checks during the market. If a checked risk applies, it can still deduct points. For a diligence penalty, the reveal labels the risk as found instead of assigning blame for a missed check.

## Calculate a score

1. For each capability tag that A offers and B needs, add 10 fit points. Do the same for B’s offerings against A’s needs. A shared audience adds 5 points once. Both directions can contribute to fit.
2. Multiply fit by the structure’s **Keeps** factor. Subtract its fixed price and the risk penalties that apply. Round the result with JavaScript’s `Math.round`.
3. Apply the outcome rules. Buy and Merge between two giants in a shared industry are blocked. They score **−30**. Otherwise zero fit always fails. A score of 15 or above with positive fit succeeds. A score from 0 to 14 with positive fit is **MEH**. A negative score fails.

| Structure | Keeps | Price | Design intent |
| --- | ---: | ---: | --- |
| Buy | 1.3 | 6 | Capture the most benefit through control, with a higher price and buyer-side risk. |
| Merge | 1.1 | 4 | Capture much of the benefit while sharing leadership and integration work. |
| Joint venture | 0.7 | 5 | Build and fund a new operation together. |
| Stake | 0.6 | 3 | Own a portion while accepting less control. |
| Contract | 0.4 | 0 | Keep the most flexibility and the least modeled benefit. |

Each company’s risk card has a penalty and a set of deal types that trigger it. Buy and Stake have a direction. The buyer carries overpayment and strategic drift. Poor due diligence comes from the target. Cultural clash needs the partner to be both larger and classified large or giant. The current values are inspectable in [the roster](../shared/data.js) and [the engine](../shared/engine.js).

### Worked example from the current roster

Nike and SKIMS have three capability matches and different audience tags, so `Fit = 30`. A **Contract** keeps `30 × 0.4 = 12`, costs `0`, and triggers no risk. The outcome is **MEH at 12**. A **Buy** for the same pair computes `30 × 1.3 − 6 − 10 − 8 = 15`, with overpayment and cultural clash applied. That clears the simulated Success threshold. The real NikeSKIMS partnership was a collaboration. The comparison illustrates why a contract can be rational when flexibility matters, even with a lower modeled score. [NikeSKIMS announcement](https://about.nike.com/en/newsroom/releases/nikeskims-official-announcement)

Reproduce the scores from the repo root:

```sh
node --input-type=module -e "import * as data from './shared/data.js'; import {scoreDeal} from './shared/engine.js'; for (const kind of ['contract', 'buy']) console.log(kind, scoreDeal(data, {a:'nike', b:'skims', kind}));"
```

## What the class sees

| Metric | How it is made |
| --- | --- |
| Market clock and counters | The room sets a ten-minute window and shows the active groups and completed deals. The facilitator can pause it or adjust time. |
| Team ranking | Each numbered group has its own row, including groups without a deal. Total points are base deal score (0 with no deal) plus early-close points and floor points. The deal card still shows the base score and its outcome stamp. |
| Early-close points | The first three eligible closes during the market earn +3, +2, and +1. Both numbered groups in the same deal receive the same speed points. Times are elapsed from the market start. |
| Floor points | The presenter can give a group +1 each for Good discussion, Strong negotiation, Teamwork, and Due diligence. The dialog shows awarded reasons and allows undo. |
| Team activity | Proposals started counts tries that began a group vote. Offers sent counts proposals that moved to an offer. Deals closed counts the group's closes, including a deal it accepted. Discussion cues flag two or more tries with no close, or two or more tries with one close. The activity counts are discussion inputs. Older rooms may have incomplete counts. |
| Room failure rate | Failed deals divided by all completed deals, rounded to a percentage for display. Blocked deals are failures. MEH deals count in the denominator. A company with no deal stays out of both counts. With zero completed deals the projector shows no room rate. |
| Real-life match on a deal | The selected structure matches an authored historical pairing. For Buy and Stake the buyer must match too. The annotation is separate from game points. |
| Capstone response count | Each device can submit one reason for and one against each of Acquire, Merge, and Ally, plus one final choice. A revision replaces its earlier submission until reveal. The projector counts the reasons and final picks across submitted devices. |
| Capstone feedback | The projector shows the announced **Acquire** choice in gold. A matching phone shows a single green claim card through Wrap. A different final pick shows **Different from the real deal**. A phone with no submission gets a neutral answer card. Reasons are discussion inputs. The match check uses the final strategy only. |

Practice bots can contribute to room activity. The capstone tally excludes bot submissions when there are multiple real participants and at least one real response. A solo rehearsal can still display the bot responses.
