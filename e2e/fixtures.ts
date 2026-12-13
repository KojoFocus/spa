import { newBotMemory } from '../src/ai/bot';
import { applyAction, createMatch, CURRENT_RULESET, needsShuffle, nextDealer, provenOffense, suit, type Action, type MatchState } from '../src/engine';

/**
 * A solo save in which the computer (seat 1) fails to follow suit, plays that suit later, and the player claims Ogban.
 * Built with the engine, so it replays exactly in the browser.
 */
export function ogbanSave(): string {
  for (let seed = 1; seed < 5000; seed++) {
    let s: MatchState = createMatch({ target: 20, seed, opening: 'dealer' }).state;
    const actions: Action[] = [];
    const act = (a: Action) => {
      s = applyAction(s, a).state;
      actions.push(a);
    };
    act({ type: 'next', seat: (1 - s.starter) as 0 | 1, shuffle: true });
    for (let guard = 0; guard < 200 && s.phase !== 'matchEnd'; guard++) {
      if (s.phase === 'roundEnd') {
        act({ type: 'next', seat: nextDealer(s.lastResult!), shuffle: needsShuffle(s) });
        continue;
      }
      if (s.phase === 'exchange') {
        act({ type: 'keep', seat: s.exchange.ready[0] ? 1 : 0 });
        continue;
      }
      const seat = s.turn;
      const hand = s.hands[seat];
      const led = s.trick.leader !== seat ? s.trick.cards[s.trick.leader] : null;
      const open = s.offenses.find((o) => o.seat === 1 && o.provenAt === null);
      let card = hand[0];
      if (led) {
        const follow = hand.filter((c) => suit(c) === suit(led));
        const off = hand.filter((c) => suit(c) !== suit(led));
        card = seat === 1 && !s.offenses.length && follow.length && off.length ? off[0] : (follow[0] ?? hand[0]);
      } else if (seat === 1 && open) card = hand.find((c) => suit(c) === open.suit) ?? hand[0];
      act({ type: 'play', seat, card });
      if (provenOffense(s, 0)) {
        act({ type: 'ogban', seat: 0, penalty: 'deduct' });
        const save = { v: 2, id: crypto.randomUUID(), seed, target: 20, difficulty: 'beginner', actions, memory: newBotMemory(), names: ['Tester', 'Ama'], startedAt: Date.now(), opening: 'dealer', ruleset: CURRENT_RULESET };
        return JSON.stringify(save);
      }
    }
  }
  throw new Error('No Ogban found');
}
