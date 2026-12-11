import { isCardId, type CardId } from './cards';
import { RuleError, type Action, type Seat } from './types';

/**
 * Parses an untrusted action payload (for example from a WebSocket). The seat is never taken from the payload:
 * the caller supplies the authenticated seat.
 */
export function parseAction(input: unknown, seat: Seat): Action {
  if (!input || typeof input !== 'object') throw new RuleError('badAction', 'Invalid action.');
  const a = input as Record<string, unknown>;
  const cards = (v: unknown, max: number): CardId[] => {
    if (!Array.isArray(v) || v.length > max || !v.every(isCardId)) throw new RuleError('badAction', 'Invalid cards.');
    return v.slice();
  };
  switch (a.type) {
    case 'keep':
    case 'requestBlind':
    case 'withdrawDry':
    case 'shuffle':
    case 'resign':
      return { type: a.type, seat };
    case 'exchange':
      return { type: 'exchange', seat, cards: cards(a.cards, 2) };
    case 'pickBlind': {
      const p = a.positions;
      if (!Array.isArray(p) || p.length !== 2 || !p.every((i) => Number.isInteger(i))) throw new RuleError('badAction', 'Invalid choice.');
      return { type: 'pickBlind', seat, positions: p.slice() as number[] };
    }
    case 'play':
      if (!isCardId(a.card)) throw new RuleError('badAction', 'Invalid card.');
      return { type: 'play', seat, card: a.card };
    case 'dry':
      return { type: 'dry', seat, cards: cards(a.cards, 5) };
    case 'ogban':
      if (a.penalty !== 'add' && a.penalty !== 'deduct') throw new RuleError('badAction', 'Invalid penalty.');
      return { type: 'ogban', seat, penalty: a.penalty };
    case 'next':
      return { type: 'next', seat, shuffle: a.shuffle === true };
    default:
      throw new RuleError('badAction', 'Unknown action.');
  }
}
