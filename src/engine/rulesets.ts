import { adoptRules, applyAction, createMatch, type MatchOptions } from './engine';
import type { RuleConfig } from './rules';
import { RuleError, type Action, type GameEvent, type MatchState } from './types';

/**
 * The rules solo logs were played under, by version. A log is replayed (in the browser and by the server's check) with
 * the rules of its time, so a rule change never alters a score already earned.
 */
export const RULESETS = {
  /** Any card could be dried. */
  1: { dryLowCardsOnly: false, cutSevenPlain: false },
  /** Only sixes and sevens can be dried. */
  2: { cutSevenPlain: false },
  /** A 7 that cuts a 6 counts like any other card. */
  3: {},
} satisfies Record<number, Partial<RuleConfig>>;

export type Ruleset = keyof typeof RULESETS;
export const CURRENT_RULESET = 3;

/** From action index `from` on, the match was played under `ruleset`. */
export interface RulesStep {
  from: number;
  ruleset: Ruleset;
}

/** How a solo log records its rules. */
export interface RulesMarks {
  /** The rules the match is under now. Absent: version 1. */
  ruleset?: Ruleset;
  /** Saves that moved from version 1 to 2 only: the action index of the move. */
  rulesFrom?: number;
  /** Every version the match was played under, when it moved from one to another. */
  rulesLog?: RulesStep[];
}

/** The versions a log was played under, in order. Throws when the marks make no sense (they may come from a client). */
export function rulesSteps(m: { [K in keyof RulesMarks]?: unknown }): RulesStep[] {
  const bad = () => new RuleError('badRules', 'Invalid rules history.');
  const known = (r: unknown): r is Ruleset => r === 1 || r === 2 || r === 3;
  if (m.rulesLog !== undefined && m.rulesLog !== null) {
    const log = m.rulesLog as RulesStep[];
    if (!Array.isArray(log) || !log.length || log.length > CURRENT_RULESET) throw bad();
    log.forEach((s, i) => {
      if (!s || !known(s.ruleset) || !Number.isInteger(s.from)) throw bad();
      if (i === 0 ? s.from !== 0 : s.from < log[i - 1].from || s.ruleset <= log[i - 1].ruleset) throw bad();
    });
    return log.map((s) => ({ from: s.from, ruleset: s.ruleset }));
  }
  const ruleset = m.ruleset ?? 1;
  if (!known(ruleset)) throw bad();
  if (ruleset === 2 && Number.isInteger(m.rulesFrom) && (m.rulesFrom as number) > 0)
    return [
      { from: 0, ruleset: 1 },
      { from: m.rulesFrom as number, ruleset: 2 },
    ];
  return [{ from: 0, ruleset }];
}

/** Rebuilds a match from its log, moving it to each version of the rules where the log did. */
export function replayUnder(
  opts: Omit<MatchOptions, 'rules'>,
  actions: readonly Action[],
  steps: readonly RulesStep[],
): { state: MatchState; events: GameEvent[] } {
  const start = createMatch({ ...opts, rules: RULESETS[steps[0].ruleset] });
  let state = start.state;
  const events = [...start.events];
  const move = (when: (from: number) => boolean) => {
    for (const s of steps.slice(1)) if (when(s.from)) state = adoptRules(state, RULESETS[s.ruleset]);
  };
  actions.forEach((a, i) => {
    move((from) => from === i);
    const r = applyAction(state, a);
    state = r.state;
    events.push(...r.events);
  });
  // Moves made since the last action, so the match goes on under its latest rules.
  move((from) => from >= actions.length);
  return { state, events };
}
