// SPEC section 8 (practice mode): while bots are on, every group that has a human in it also gets 2 to 3
// bot teammates, so a lone tester sees role splits, team votes and pop-ups. The engine's botStep only
// drives its own bot groups; this adds the teammates for human groups. It returns plain engine messages
// (join, vote, propose) that the room applies through handle(), exactly like phone messages.
//
// Rules (SPEC section 8): bots join over a few seconds, vote 2 to 8 s after a ballot opens (mostly YES),
// and never propose for a team that already has a proposal under vote.
// Humans take the seats first, in join order: a bot teammate ahead of a later human leaves (engine botMatesToDrop),
// and bots fill only the seats left up to the five roles.
// Practice courtesy (the human is rehearsing, so the human leads the team):
// - bot teammates wait for the human's vote (up to 11 s), then vote the way the human did, so a human NO
//   is never outvoted and a human YES always passes. No human answer in 11 s: they vote as usual.
//   The phone shows one vote at a time (the first open ballot the human has not voted on), so bots touch
//   only that front ballot, and its 11 s and 2 to 8 s count from when it reached the front of the line.
// - bot teammates propose only in the last minute of the window, if the team still has no deal, so the
//   human has 4 minutes to make the team's own offer without a bot deal or a vote sheet in the way.
//   The engine's own bot groups follow the same rule: no offer TO a human's team before the last minute
//   (botStep, BOT_LAST_MINUTE_MS).
import { KIND_IDS, validateOffer, BOT_LAST_MINUTE_MS, CONFIG, botMatesToDrop, botMatesWanted } from '../shared/engine.js';
import * as DATA from '../shared/data.js';

export const HUMAN_FIRST_MS = 11000;        // bot teammates wait this long for the human's vote
export const BOT_PROPOSE_LEFT_MS = BOT_LAST_MINUTE_MS;   // bot teammates propose only with this much of the window left

const isBot = (d) => typeof d === 'string' && d.startsWith('bot-');
const COMPANY_IDS = DATA.COMPANIES.map((c) => c.id);

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const hasDeal = (state, co) => !!co && state.deals.some((d) => d.a === co || d.b === co);
const conn = (state, d) => !!state.players[d] && state.players[d].connected !== false;

export function humanTeamBotMsgs(state, now, rng) {
  const out = [];
  if (!state || !state.bots || !state.bots.on) return out;
  for (const t of Object.values(state.teams)) {
    const humans = t.members.filter((d) => !isBot(d));
    if (!humans.length) continue;
    const bots = t.members.filter(isBot);
    const done = hasDeal(state, t.co);

    // humans take the seats first: a bot teammate ahead of a human (or one too many) leaves, then a new one
    // may join at the end on a later step (engine botMatesToDrop; never while the team votes)
    if ((state.phase === 'join' || state.phase === 'deal') && !done) {
      const drop = botMatesToDrop(state, t);
      if (drop.length) {
        for (const d of drop) out.push({ t: 'leave', dev: d });
        continue;
      }
    }
    // join over a few seconds: at most one new bot teammate per team per step
    const want = botMatesWanted(state, t);
    if ((state.phase === 'join' || state.phase === 'deal') && !done && bots.length < want && t.members.length < 6 && rng() < 0.5) {
      let i = bots.length + 1;
      while (state.players['bot-' + t.grp + '-h' + i] && i < 40) i++;
      out.push({ t: 'join', dev: 'bot-' + t.grp + '-h' + i, grp: t.grp });
    }
    if (state.phase !== 'deal' || !t.co) continue;

    // votes: 2 to 8 s after the ballot opens, mostly YES; the human votes first and the bots follow
    const liveBots = bots.filter((d) => conn(state, d));
    const liveHumans = humans.filter((h) => conn(state, h));
    let behind = false;   // an earlier open ballot still waits for a live human: later ones are not on the phone yet
    let ended = 0;        // latest end of an earlier ballot of this team (the line moved up then)
    for (const b of state.ballots) {
      if (b.grp !== t.grp) continue;
      if (b.status !== 'open') { if (b.resolvedAt > ended) ended = b.resolvedAt; continue; }
      if (behind) continue;
      const humanWaiting = liveHumans.some((h) => b.votes[h] === undefined);
      if (humanWaiting) behind = true;
      // count from when the ballot reached the front of the line, not from when it was made:
      // a waiting offer's 15 s start then (engine openIncoming/queueClocks)
      let front = Math.max(b.at, ended);
      if (b.type === 'incoming') front = Math.max(front, b.expiresAt - CONFIG.voteSeconds * 1000);
      const age = now - front;
      if (humanWaiting && age < HUMAN_FIRST_MS) continue;   // let the human answer first
      // the humans agree: follow them (mixed or no human votes: vote as usual)
      const hv = liveHumans.map((h) => b.votes[h]).filter((v) => v !== undefined);
      const follow = hv.length && hv.every((v) => v === hv[0]) ? hv[0] : null;
      for (const d of liveBots) {
        if (b.votes[d] !== undefined) continue;
        if (age < 2000 + (hashStr(d + b.id) % 6000)) continue;
        const sayYes = follow !== null ? follow : rng() < (b.type === 'incoming' ? 0.7 : 0.85);
        out.push({ t: 'vote', dev: d, ballot: b.id, yes: sayYes });
      }
    }

    // proposals: now and then in the last minute, only when the team has nothing under vote and no deal
    const voting = state.ballots.some((b) => b.status === 'open' && b.grp === t.grp);
    if (voting || done || !liveBots.length) continue;
    const left = state.paused ? state.pausedLeft : state.dealEndsAt != null ? state.dealEndsAt - now : null;
    if (typeof left !== 'number' || left > BOT_PROPOSE_LEFT_MS) continue;   // last minute of the window only
    const pending = state.offers.some((o) => o.status === 'pending' && o.from === t.co);
    if (rng() > (pending ? 0.02 : 0.07)) continue;
    const cands = COMPANY_IDS.filter((id) => id !== t.co && !hasDeal(state, id));
    for (let tries = 0; tries < 6 && cands.length; tries++) {
      const to = cands[Math.floor(rng() * cands.length)];
      const kind = KIND_IDS[Math.floor(rng() * KIND_IDS.length)];
      if (validateOffer(state, t.co, to, kind).ok) {
        out.push({ t: 'propose', dev: liveBots[Math.floor(rng() * liveBots.length)], to, kind });
        break;
      }
    }
  }
  return out.slice(0, 10);
}
