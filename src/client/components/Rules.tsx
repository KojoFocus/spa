import { Sheet } from './ui';

/** Concise rules: the full reference lives in docs/RULES.md. */
export function RulesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} label="How to play">
      <div className="max-h-[70dvh] overflow-y-auto pr-1 text-sm leading-relaxed text-cream/90">
        <h2 className="font-display text-2xl text-cream">How to play</h2>
        <Rule title="The deal">
          35 cards, 6 to ace, no ace of spades. Five cards each. The higher card of the led suit wins. There are no trumps. Win the fifth trick to
          win the round. The round's winner shuffles and deals the next one, and the loser plays first.
        </Rule>
        <Rule title="Playing">
          Follow the led suit if you can. Drag a card to the table, or tap it twice. The trick winner leads next.
        </Rule>
        <Rule title="Scoring">
          Winning the last trick with a 6 scores 3, a 7 scores 2, anything else 1. Win the last tricks with 6s in a row, or 7s
          in a row, and each one counts. A 6 and a 7 mixed: only the last counts. A 7 that cuts a 6 is like any other card: no reward, even when
          dried, and a run stops there.
        </Rule>
        <Rule title="Dry">
          Before a trick begins, declare the sixes and sevens you will finish with. Your opponent sees only the first. Win the last tricks with them, in any
          order, and each card's points double: a dry 6 is 6, a 6 and 7 is 10. A failed dry costs nothing.
        </Rule>
        <Rule title="Ogban">
          Fail to follow suit while holding it, and you risk Ogban. If your opponent proves it (you play that suit later) and claims, they choose
          +3 for themselves or −3 for you, and the round ends.
        </Rule>
        <Rule title="Exchanges">
          No card of 10 or higher? Swap two for the top two of the stock. If your opponent dealt, you pick the two; if you dealt, they pick,
          unseen. Five of one suit? Your opponent picks two of yours, unseen, to swap.
        </Rule>
        <Rule title="The stock">
          Unused cards carry over between rounds. When too few remain, the dealer shuffles. The dealer may also shuffle between rounds.
        </Rule>
      </div>
      <button className="btn btn-primary mt-4 w-full" onClick={onClose}>
        Got it
      </button>
    </Sheet>
  );
}

function Rule({ title, children }: { title: string; children: string }) {
  return (
    <section className="mt-4">
      <h3 className="label text-gold">{title}</h3>
      <p className="mt-1">{children}</p>
    </section>
  );
}
