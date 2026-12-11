/**
 * Plays bot-vs-bot matches to measure how far apart the difficulty levels are.
 *   npx tsx scripts/bot-arena.ts [matches=40] [target=10]
 */
import { decide, newBotMemory, type BotMemory, type Difficulty } from '../src/ai/bot';
import { applyAction, createMatch, nextDealer, viewFor, type Seat } from '../src/engine';

const N = Number(process.argv[2] ?? 40);
const TARGET = Number(process.argv[3] ?? 10);

function play(levels: [Difficulty, Difficulty], seed: number) {
  let s = createMatch({ target: TARGET, seed }).state;
  const mem: BotMemory[] = [newBotMemory(), newBotMemory()];
  let guard = 0;
  while (s.phase !== 'matchEnd' && guard++ < 5000) {
    let acted = false;
    for (const seat of [0, 1] as Seat[]) {
      const d = decide(viewFor(s, seat), levels[seat], mem[seat]);
      if (d.action) {
        s = applyAction(s, d.action).state;
        acted = true;
        break;
      }
    }
    if (!acted && s.phase === 'roundEnd') s = applyAction(s, { type: 'next', seat: nextDealer(s.lastResult!), shuffle: s.stock.length < 10 }).state;
  }
  return s;
}

const pairs: [Difficulty, Difficulty][] = [
  ['intermediate', 'beginner'],
  ['expert', 'intermediate'],
  ['master', 'expert'],
  ['master', 'beginner'],
];
for (const [strong, weak] of pairs) {
  let wins = 0;
  let pts = 0;
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const flip = i % 2 === 1;
    const s = play(flip ? [weak, strong] : [strong, weak], 7000 + i);
    const seat = flip ? 1 : 0;
    if (s.winner === seat) wins++;
    pts += s.scores[seat] - s.scores[1 - seat];
  }
  console.log(
    `${strong.padEnd(12)} vs ${weak.padEnd(12)}  wins ${((wins / N) * 100).toFixed(0)}%  avg margin ${(pts / N).toFixed(1)}  (${((Date.now() - t0) / N / 1000).toFixed(1)}s/match)`,
  );
}
