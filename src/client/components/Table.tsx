import { animate, AnimatePresence, LayoutGroup, motion, useMotionValue, type PanInfo } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cardLabel, rank, sortHand, suit, SUIT_SYMBOL, type CardId } from '../../engine/cards';
import { canDryCard } from '../../engine/rules';
import { validDryOrder } from '../../engine/scoring';
import { other, type Action, type GameEvent, type OgbanEvidence, type RoundResult, type Seat, type TrickRecord } from '../../engine/types';
import type { PlayerView } from '../../engine/view';
import { reducedMotion } from '../lib/prefs';
import { play as playSound, preloadSounds, vibrate } from '../lib/sound';
import { CardView } from './CardView';
import { MatchEnd } from './MatchEnd';
import { Sheet } from './ui';

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
export type ActionInput = DistributiveOmit<Action, 'seat'>;

export interface TableProps {
  view: PlayerView;
  /** [me, opponent] */
  names: [string, string];
  /** Latest events with the view's seq, used for sounds. */
  events?: { seq: number; list: GameEvent[] };
  onAction: (a: ActionInput) => void | Promise<unknown>;
  opponentThinking?: boolean;
  opponentAway?: boolean;
  /** Whether this player may deal the next round (or finish the match). The round winner deals. */
  canDeal?: boolean;
  dealWaitingText?: string;
  /** For the round's loser when they cannot deal: confirms the review so the winner deals. */
  onReady?: () => void;
  readyLabel?: string;
  /** Tells a solo controller that the player is mid-selection, so the bot should wait. */
  onSelecting?: (selecting: boolean) => void;
  /** Tells a solo controller that a shuffle, deal or the opponent's dry is on screen, so the bot should wait. */
  onBusy?: (busy: boolean) => void;
  /** The player may not act yet: the computer is deciding whether to dry before the trick. */
  hold?: boolean;
  onMenu: () => void;
  onRematch?: () => void;
  rematchLabel?: string;
  onHome: () => void;
  top?: ReactNode;
  matchEndExtra?: ReactNode;
}

const SUIT_WORD: Record<string, string> = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };

// Shuffle and deal timings, in ms from the moment the events arrive.
const LEAD = 320; // the deck moves to the middle of the table
const RIFFLE = 1250;
const STEP = 130; // between dealt cards
const PACKET = 150; // extra pause between the 3-3-2-2 packets
const FLIGHT = 420;
const DECK_SIZE = 35;

interface DealPlan {
  shuffle: boolean;
  dealer: Seat;
  riffleAt: number;
  /** Dealt cards in dealing order: who receives each, when it leaves the deck and when it lands. */
  cards: { seat: Seat; leave: number; land: number }[];
  end: number;
}

/** Plans the shuffle and deal that `events` describe, in the real dealing order: 3 to the opponent, 3 to the dealer, 2, 2. */
function planDeal(events: GameEvent[], fallbackDealer: Seat, reduced: boolean): DealPlan | null {
  const shuffle = events.some((e) => e.type === 'shuffled');
  const dealt = events.find((e): e is Extract<GameEvent, { type: 'dealt' }> => e.type === 'dealt');
  if (!shuffle && !dealt) return null;
  const dealer = dealt?.dealer ?? fallbackDealer;
  if (reduced) return { shuffle, dealer, riffleAt: 0, cards: [], end: 0 };
  const riffleAt = LEAD;
  let t = LEAD + (shuffle ? RIFFLE : 0);
  const cards: DealPlan['cards'] = [];
  if (dealt) {
    for (const [seat, n] of [
      [dealt.starter, 3],
      [dealt.dealer, 3],
      [dealt.starter, 2],
      [dealt.dealer, 2],
    ] as const) {
      for (let i = 0; i < n; i++) {
        cards.push({ seat, leave: t, land: t + FLIGHT });
        t += STEP;
      }
      t += PACKET;
    }
  }
  const end = cards.length ? cards[cards.length - 1].land + 180 : t + 120;
  return { shuffle, dealer, riffleAt, cards, end };
}

export function Table(props: TableProps) {
  const { view: v, names } = props;
  const me = v.seat;
  const opp = other(me);
  const [mode, setMode] = useState<'idle' | 'dry' | 'exchange'>('idle');
  const [picks, setPicks] = useState<CardId[]>([]);
  const [dryHint, setDryHint] = useState(false);
  // Card recordings load while the table appears, so the first card played already sounds real.
  useEffect(() => preloadSounds(), []);
  const [raised, setRaised] = useState<CardId | null>(null);
  // Number of completed tricks already shown sliding to the pile, per round.
  const [ack, setAck] = useState({ round: v.round, tricks: v.tricks.length });
  const [ogbanOpen, setOgbanOpen] = useState(false);
  const [blindPicks, setBlindPicks] = useState<number[]>([]);
  const tableRef = useRef<HTMLDivElement>(null);
  const oppHandRef = useRef<HTMLDivElement>(null);
  const oppSlotRef = useRef<HTMLDivElement>(null);
  const benchRef = useRef<HTMLDivElement>(null);
  const handRef = useRef<HTMLDivElement>(null);
  const deckAnchorRef = useRef<HTMLDivElement>(null);
  const seen = useRef({ seq: props.events?.seq ?? -1 });
  const firstSeq = useRef(props.events?.seq ?? -1);
  const reduced = reducedMotion();
  // Layout ids are per round, so a card never flies in from where it lay in an earlier round.
  const lid = (c: CardId) => `${v.round}:${c}`;

  // Shuffle and deal on screen. Derived during render, so dealt cards never flash before they arrive.
  const evSeq = props.events?.seq ?? -1;
  const plan = useMemo(
    () => (evSeq !== firstSeq.current && props.events ? planDeal(props.events.list, other(v.starter), reduced) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [evSeq, reduced],
  );
  const [clock, setClock] = useState<{ seq: number; t0: number; now: number } | null>(null);
  useEffect(() => {
    if (!plan || plan.end <= 0) return;
    const t0 = performance.now();
    setClock({ seq: evSeq, t0, now: t0 });
    const marks = new Set([plan.riffleAt, plan.riffleAt + RIFFLE, plan.end, ...plan.cards.flatMap((c) => [c.leave, c.land])]);
    const ids = [...marks].map((ms) =>
      setTimeout(() => setClock((c) => (c && c.seq === evSeq ? { ...c, now: performance.now() } : c)), ms + 4),
    );
    return () => ids.forEach(clearTimeout);
  }, [plan, evSeq]);
  const elapsed = clock && clock.seq === evSeq ? clock.now - clock.t0 : 0;
  const dealing = !!plan && elapsed < plan.end;
  const riffling = dealing && plan.shuffle && elapsed >= plan.riffleAt && elapsed < plan.riffleAt + RIFFLE;
  const dealtSoFar = dealing ? plan.cards.filter((c) => elapsed >= c.leave).length : 0;
  const myLands = useMemo(() => (plan ? plan.cards.filter((c) => c.seat === me).map((c) => c.land) : []), [plan, me]);
  const oppLands = useMemo(() => (plan ? plan.cards.filter((c) => c.seat !== me).map((c) => c.land) : []), [plan, me]);
  const deckCentred = v.phase === 'deal' || dealing;

  // The opponent's dry is set aside on the table and play waits a moment, so it is seen before the trick goes on.
  const oppDry = evSeq !== firstSeq.current ? props.events?.list.find((e) => e.type === 'dryDeclared' && e.seat === opp) : undefined;
  const [dryShown, setDryShown] = useState(-1);
  const showDry = !!oppDry && dryShown !== evSeq && !!v.opponentDry && v.phase === 'play';
  useEffect(() => {
    if (!oppDry) return;
    const id = setTimeout(() => setDryShown(evSeq), reduced ? 2200 : 3200);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evSeq, !!oppDry, reduced]);

  const deckCount =
    v.phase === 'deal' && v.round === 0 && !dealing ? DECK_SIZE : v.stockCount + (dealing ? plan.cards.length - dealtSoFar : 0);
  useEffect(() => {
    props.onBusy?.(dealing || showDry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealing, showDry]);

  // Hold a just-completed trick in the centre briefly before it slides to the side pile.
  // Derived during render so the round summary never flashes before the last trick is shown.
  const trickStarted = v.trick.cards.some(Boolean);
  const pendingTrick = ack.round === v.round && v.tricks.length > ack.tricks && !trickStarted;
  const linger: TrickRecord | null = pendingTrick ? v.tricks[v.tricks.length - 1] : null;
  useEffect(() => {
    if (ack.round !== v.round || trickStarted) {
      if (ack.round !== v.round || ack.tricks !== v.tricks.length) setAck({ round: v.round, tricks: v.tricks.length });
      return;
    }
    if (v.tricks.length > ack.tricks) {
      const id = setTimeout(() => setAck({ round: v.round, tricks: v.tricks.length }), reduced ? 450 : 1000);
      return () => clearTimeout(id);
    }
    if (v.tricks.length < ack.tricks) setAck({ round: v.round, tricks: v.tricks.length });
  }, [ack, v.round, v.tricks.length, trickStarted, reduced]);

  // Leave selection modes when they no longer apply.
  useEffect(() => {
    if (mode === 'dry' && (v.phase !== 'play' || v.trick.cards.some(Boolean) || v.myDry)) setMode('idle');
    if (mode === 'exchange' && (v.phase !== 'exchange' || !v.exchange.reason)) setMode('idle');
  }, [mode, v.phase, v.trick.cards, v.myDry, v.exchange.reason]);
  useEffect(() => {
    setPicks([]);
    setDryHint(false);
    props.onSelecting?.(mode !== 'idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  useEffect(() => {
    if (raised && !v.hand.includes(raised)) setRaised(null);
  }, [v.hand, raised]);
  useEffect(() => {
    if (!v.exchange.chooseFor) setBlindPicks([]);
  }, [v.exchange.chooseFor]);

  // Sounds for incoming events.
  useEffect(() => {
    const ev = props.events;
    if (!ev || ev.seq === seen.current.seq) return;
    seen.current.seq = ev.seq;
    // The last card of a round is brought down hard.
    const last = ev.list.some((e) => e.type === 'roundEnded');
    for (const e of ev.list) {
      // Sounds land with the card: mine slides from the hand, the opponent's flies over the table.
      if (e.type === 'cardPlayed') playSound(last ? 'slam' : 'slap', reduced ? 0 : e.seat === me ? 0.14 : 0.3);
      else if (e.type === 'trickWon') playSound('sweep', reduced ? 0.25 : 1.0);
      else if (e.type === 'dryDeclared') playSound('dry');
      else if (e.type === 'exchanged') playSound('deal', 0.1);
      else if (e.type === 'ogbanClaimed') {
        playSound('ogban');
        vibrate(60);
      }
    }
    const p = planDeal(ev.list, other(v.starter), reduced);
    if (p?.shuffle) playSound('riffle', (p.riffleAt + 275) / 1000);
    if (p && !p.cards.length && ev.list.some((e) => e.type === 'dealt')) playSound('deal', 0.05);
    for (const c of p?.cards ?? []) playSound('deal', (c.leave + 40) / 1000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.events, me, reduced]);

  const act = useCallback(
    (a: ActionInput) => {
      setRaised(null);
      void props.onAction(a);
    },
    [props],
  );

  // Nobody plays while the cards are still being dealt or a dry is being shown.
  const myTurn = v.phase === 'play' && v.turn === me && !dealing && !showDry && !props.hold;
  const led = v.trick.leader !== me ? v.trick.cards[v.trick.leader] : null;
  const dried = (v.myDry ?? []).filter((c) => v.hand.includes(c));
  const handCards = useMemo(() => sortHand(v.hand.filter((c) => !dried.includes(c))), [v.hand, dried]);
  const trickEmpty = v.trick.cards.every((c) => c === null);
  const dryable = (c: CardId) => canDryCard(rank(c), v.rules);
  const canDry = v.phase === 'play' && trickEmpty && !v.myDry && v.hand.some(dryable);
  const reviewOpen = v.phase === 'roundEnd' && v.lastResult?.kind === 'tricks' && v.lastResult.round === v.round;
  const ogbanAvailable = v.phase === 'play' || reviewOpen;
  const centre = linger ? linger.cards : v.trick.cards;
  const pileTricks = linger ? v.tricks.slice(0, -1) : v.tricks;
  const showSummary = v.phase === 'roundEnd' && !linger && v.lastResult;

  const tryPlay = (card: CardId) => {
    if (!myTurn) return false;
    act({ type: 'play', card });
    return true;
  };

  const onCardTap = (card: CardId) => {
    if (mode === 'dry') {
      if (!dryable(card)) {
        setDryHint(true);
        playSound('error');
        return;
      }
      setDryHint(false);
      setPicks((p) => (p.includes(card) ? p.filter((x) => x !== card) : [...p, card]));
      playSound('select');
      return;
    }
    if (mode === 'exchange') {
      setPicks((p) => (p.includes(card) ? p.filter((x) => x !== card) : p.length < 2 ? [...p, card] : p));
      playSound('select');
      return;
    }
    if (!myTurn) return;
    if (raised === card) tryPlay(card);
    else {
      setRaised(card);
      playSound('select');
    }
  };

  const onDragEnd = (card: CardId, info: PanInfo) => {
    const r = tableRef.current?.getBoundingClientRect();
    const x = info.point.x - window.scrollX;
    const y = info.point.y - window.scrollY;
    const overTable = r && x >= r.left - 12 && x <= r.right + 12 && y >= r.top - 12 && y <= r.bottom + 12;
    if (overTable || info.offset.y < -110) tryPlay(card);
  };

  // Enter is delivered as a tap by Motion's press gesture; Space is handled here (button semantics).
  const onCardKey = (e: KeyboardEvent<HTMLDivElement>, card: CardId) => {
    if (e.key === ' ') {
      e.preventDefault();
      onCardTap(card);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const els = Array.from(document.querySelectorAll<HTMLElement>('[data-hand-card]'));
      const i = els.indexOf(e.currentTarget);
      els[(i + (e.key === 'ArrowRight' ? 1 : -1) + els.length) % els.length]?.focus();
    } else if (e.key === 'Escape') {
      setRaised(null);
      setMode('idle');
    }
  };

  const dryError = mode === 'dry' && picks.length > 1 && !validDryOrder(picks) ? 'Put another suit between cards of the same suit.' : null;

  const oppDryRemaining = v.opponentDry ? (v.opponentDry.exposed ? 1 : 0) + v.opponentDry.hidden : 0;
  const oppHandBacks = Math.max(0, v.handCounts[opp] - oppDryRemaining);
  // Where the opponent's newest card on the table came from: their set-aside dry (it got smaller) or their hand.
  const prevBench = useRef<{ count: number; exposed: CardId | null }>({ count: 0, exposed: null });
  const playedFromBench = oppDryRemaining < prevBench.current.count;
  const shownCardPlayed = playedFromBench && !!centre[opp] && centre[opp] === prevBench.current.exposed;
  useEffect(() => {
    prevBench.current = { count: oppDryRemaining, exposed: v.opponentDry?.exposed ?? null };
  });

  const firstDealer = other(v.starter);
  const status = (() => {
    if (dealing) {
      const who = plan.dealer === me ? 'You' : names[1];
      if (plan.shuffle && elapsed < plan.riffleAt + RIFFLE) return plan.dealer === me ? 'You shuffle' : `${who} shuffles`;
      return plan.cards.length ? (plan.dealer === me ? 'You deal' : `${who} deals`) : '';
    }
    if (v.phase === 'deal') {
      if (firstDealer === me) return 'You deal first';
      return props.canDeal ? `${names[1]} has not dealt yet` : (props.dealWaitingText ?? `${names[1]} shuffles first…`);
    }
    if (v.phase === 'exchange') {
      if (v.exchange.chooseFor) return `Choose two of ${names[1]}'s cards`;
      if (v.exchange.awaitingOpponent) return `${names[1]} is choosing two of your cards…`;
      if (v.exchange.reason && !v.exchange.ready[me]) return mode === 'exchange' ? `Select two cards · ${picks.length}/2` : v.exchange.reason === 'noTen' ? 'No ten in your hand' : 'All one suit';
      return `${names[1]} is considering an exchange…`;
    }
    if (v.phase === 'play') {
      if (showDry && v.opponentDry) {
        const shown = v.opponentDry.exposed ? cardLabel(v.opponentDry.exposed) : '';
        return v.opponentDry.count === 1 ? `${names[1]} dries ${shown}` : `${names[1]} dries ${v.opponentDry.count} cards · ${shown} shown`;
      }
      if (mode === 'dry') return dryError ?? (dryHint ? 'Only sixes and sevens can be dried' : picks.length ? `Dry ${picks.length} · first card is shown` : 'Select cards in playing order');
      if (linger) return linger.winner === me ? 'You take the trick' : `${names[1]} takes the trick`;
      if (myTurn) return led ? `Your turn · follow ${SUIT_SYMBOL[suit(led)]}` : 'Your lead';
      if (props.opponentAway) return `${names[1]} is reconnecting…`;
      return props.opponentThinking ? `${names[1]} is thinking…` : `${names[1]} to play`;
    }
    return '';
  })();

  const dragEnabled = myTurn && mode === 'idle';

  const renderHandCard = (card: CardId, i: number, row: 'hand' | 'dry') => {
    const picked = picks.indexOf(card);
    const isRaised = raised === card;
    // A gentle fan: cards turn about a point below the hand.
    const fan = row === 'hand' ? (i - (handCards.length - 1) / 2) * 2.4 : 0;
    // While dealing, each card waits face down in the deck until it lands, then turns over.
    const unseen = dealing && row === 'hand' && elapsed < (myLands[i] ?? 0);
    return (
      <CardView
        key={lid(card)}
        layoutId={lid(card)}
        card={card}
        size={row === 'dry' ? 'small' : 'normal'}
        data-hand-card
        tabIndex={0}
        role="button"
        aria-pressed={isRaised || picked >= 0}
        selected={picked >= 0 || isRaised}
        badge={picked >= 0 && mode === 'dry' ? picked + 1 : null}
        dimmed={(mode === 'dry' && row === 'hand' && !dryable(card)) || (myTurn && mode === 'idle' && !!led && suit(card) !== suit(led) && v.hand.some((c) => suit(c) === suit(led)))}
        drag={dragEnabled}
        dragSnapToOrigin
        dragMomentum={false}
        whileDrag={{ scale: 1.08, zIndex: 40, rotate: 0 }}
        onDragStart={() => setRaised(null)}
        onDragEnd={(_, info) => onCardDragEnd(card, info)}
        onTap={() => onCardTap(card)}
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => onCardKey(e, card)}
        initial={dealing ? { opacity: 0, rotateY: 90, rotate: fan } : { opacity: 0, y: -10, rotate: fan }}
        animate={{ y: isRaised || picked >= 0 ? -14 : 0, rotate: fan, opacity: unseen ? 0 : 1, rotateY: unseen ? 90 : 0 }}
        transition={{
          type: 'spring',
          stiffness: 520,
          damping: 38,
          opacity: { duration: dealing ? 0 : 0.2 },
          rotateY: { duration: 0.2, ease: 'easeOut' },
        }}
        style={{
          marginLeft: i === 0 ? 0 : row === 'hand' ? 'calc(var(--card-w) * -0.12)' : 4,
          touchAction: 'none',
          zIndex: i,
          transformOrigin: '50% 150%',
          transformPerspective: 700,
        }}
        className="cursor-grab active:cursor-grabbing"
      />
    );
  };
  const onCardDragEnd = onDragEnd;

  return (
    <LayoutGroup>
      <div className="table-root select-none safe-top">
        <header className="tb-head">
          <button className="btn btn-quiet btn-sm -ml-1 text-xl" aria-label="Match menu" onClick={props.onMenu}>
            ⋯
          </button>
          <div className="flex min-w-0 flex-col items-center gap-0.5 text-center">
            <div className="label tabular">
              {v.round > 0 ? `Round ${v.round} · ` : ''}First to {v.target}
            </div>
            {props.top}
          </div>
          <div aria-hidden />
        </header>

        {/* opponent */}
        <section className="tb-opp">
          <div className="tb-name">
            <PlayerStrip name={names[1]} score={v.scores[opp]} active={v.phase === 'play' && v.turn === opp && !linger && !dealing} away={props.opponentAway} />
          </div>
          <div ref={oppHandRef} className="tb-cards">
            <AnimatePresence initial={false}>
              {Array.from({ length: oppHandBacks }, (_, i) => (
                <CardView
                  key={`ob${v.round}-${i}`}
                  data-opp-back
                  card={null}
                  size="small"
                  layout
                  initial={dealing ? { opacity: 0 } : { opacity: 0, y: -20 }}
                  animate={{ opacity: dealing && elapsed < (oppLands[i] ?? 0) ? 0 : 1, y: 0 }}
                  transition={{ opacity: { duration: dealing ? 0 : 0.25 } }}
                  exit={{ opacity: 0, transition: { duration: 0.1 } }}
                  style={{ marginLeft: i === 0 ? 0 : 'calc(var(--card-w) * -0.45)' }}
                />
              ))}
            </AnimatePresence>
          </div>
        </section>

        {/* table */}
        <div className="tb-felt-wrap">
          <div ref={tableRef} className="tb-felt" data-live={dragEnabled} aria-label="Table">
            <div className={`tb-slots transition-opacity duration-300 ${deckCentred ? 'opacity-0' : 'opacity-100'}`}>
              <div ref={oppSlotRef} className="tb-slot" style={{ zIndex: 1 }}>
                {/* The opponent's dry is set aside on the table, beside their side of the trick, until it is played. */}
                <div ref={benchRef} className={`tb-bench-dry ${showDry ? 'is-new' : ''}`} aria-label={v.opponentDry ? `${names[1]}'s dry` : undefined}>
                  {v.opponentDry && oppDryRemaining > 0 && (
                    <BenchDry
                      key={`bd${v.round}-${v.opponentDry.count}-${v.opponentDry.exposed ?? ''}`}
                      exposed={v.opponentDry.exposed}
                      hidden={v.opponentDry.hidden}
                      fresh={showDry}
                      handRef={oppHandRef}
                      lid={lid}
                      reduced={reduced}
                    />
                  )}
                </div>
                {centre[opp] ? (
                  <TableCard
                    card={centre[opp]!}
                    layoutId={lid(centre[opp]!)}
                    originRef={playedFromBench ? benchRef : oppHandRef}
                    slotRef={oppSlotRef}
                    reduced={reduced || shownCardPlayed}
                    dried={!!v.opponentDry?.played.includes(centre[opp]!)}
                  />
                ) : (
                  <Slot />
                )}
              </div>
              <div className="tb-slot" style={{ zIndex: 2 }}>
                {centre[me] ? (
                  <CardView
                    key={lid(centre[me]!)}
                    layoutId={lid(centre[me]!)}
                    card={centre[me]!}
                    selected={!!v.myDry?.includes(centre[me]!)}
                    badge={v.myDry?.includes(centre[me]!) ? 'Dry' : null}
                  />
                ) : (
                  <Slot glow={dragEnabled} />
                )}
              </div>
            </div>
            {/* the stock: beside the play, or in the middle while it is shuffled and dealt */}
            <div className="tb-deck">{!deckCentred && deckCount > 0 && <DeckStack count={deckCount} />}</div>
            {deckCentred && (
              <div className="tb-deck-centre">
                <div ref={deckAnchorRef} className="tb-deck-anchor" aria-hidden />
                {riffling ? <Riffle key={`r${evSeq}`} /> : <DeckStack count={deckCount} />}
              </div>
            )}
            <div className={`transition-opacity duration-300 ${showSummary ? 'opacity-0' : 'opacity-100'}`}>
              <PlayedPile tricks={pileTricks} me={me} earlier={v.earlierPlayed.length + v.hiddenDiscardCount} lid={lid} />
            </div>
            <AnimatePresence>
              {showSummary && (
                <RoundSummary
                  key={`sum${v.round}-${v.lastResult!.kind}`}
                  result={v.lastResult!}
                  me={me}
                  names={names}
                  view={v}
                  canDeal={props.canDeal ?? true}
                  waitingText={props.dealWaitingText}
                  onNext={(shuffle) => act({ type: 'next', shuffle })}
                  onReady={props.onReady}
                  readyLabel={props.readyLabel}
                />
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* status */}
        <div className="tb-status" role="status" aria-live="polite">
          <span className={dryError ? 'text-gold' : ''}>{status}</span>
        </div>

        {/* me */}
        <section className="tb-me">
          {dried.length > 0 && (
            <div className="tb-dry flex items-center gap-2">
              <span className="label text-gold">Dry</span>
              <div className="flex items-end">{dried.map((c, i) => renderHandCard(c, i, 'dry'))}</div>
              {v.phase === 'play' && (
                <button className="btn btn-quiet btn-sm" onClick={() => act({ type: 'withdrawDry' })}>
                  Withdraw
                </button>
              )}
            </div>
          )}

          <div ref={handRef} className="tb-hand" role="group" aria-label="Your hand">
            {handCards.map((c, i) => renderHandCard(c, i, 'hand'))}
          </div>

          <div className="tb-name">
            <PlayerStrip name={names[0]} score={v.scores[me]} active={myTurn && !linger && !dealing} />
          </div>

          {/* context actions */}
          <div className="tb-actions">
            {v.phase === 'deal' && !dealing && props.canDeal && (
              <button className="btn btn-primary" onClick={() => act({ type: 'next', shuffle: true })} autoFocus>
                Shuffle &amp; deal
              </button>
            )}
            {!dealing && v.phase === 'exchange' && <ExchangeControls v={v} mode={mode} picks={picks} setMode={setMode} act={act} />}
            {!dealing &&
              v.phase === 'play' &&
              (mode === 'dry' ? (
                <>
                  <button className="btn btn-quiet" onClick={() => setMode('idle')}>
                    Cancel
                  </button>
                  <button
                    className="btn btn-gold"
                    disabled={!picks.length || !!dryError || !canDry}
                    onClick={() => {
                      act({ type: 'dry', cards: picks });
                      setMode('idle');
                    }}
                  >
                    Dry {picks.length > 0 ? picks.length : ''}
                  </button>
                </>
              ) : (
                <>
                  {canDry && (
                    <button className="btn" onClick={() => setMode('dry')}>
                      Dry
                    </button>
                  )}
                  <button className="btn btn-quiet" onClick={() => setOgbanOpen(true)}>
                    Ogban
                  </button>
                </>
              ))}
            {v.phase === 'roundEnd' && reviewOpen && (
              <button className="btn btn-quiet" onClick={() => setOgbanOpen(true)}>
                Ogban
              </button>
            )}
          </div>
        </section>
      </div>

      {dealing && plan.cards.length > 0 && clock?.seq === evSeq && (
        <DealFlights
          key={evSeq}
          plan={plan}
          t0={clock.t0}
          elapsed={elapsed}
          me={me}
          anchorRef={deckAnchorRef}
          handRef={handRef}
          oppRef={oppHandRef}
        />
      )}

      <Sheet open={ogbanOpen && ogbanAvailable} onClose={() => setOgbanOpen(false)} label="Claim Ogban">
        <h2 className="font-display text-2xl text-gold">Ogban</h2>
        <p className="mt-1 text-sm text-mist">Did {names[1]} fail to follow suit, then play that suit later? Choose the penalty.</p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button
            className="surface rounded-2xl px-3 py-4 text-center"
            onClick={() => {
              setOgbanOpen(false);
              act({ type: 'ogban', penalty: 'add' });
            }}
          >
            <span className="block text-3xl font-semibold tabular">+3</span>
            <span className="text-xs text-mist">to you</span>
          </button>
          <button
            className="surface rounded-2xl px-3 py-4 text-center"
            onClick={() => {
              setOgbanOpen(false);
              act({ type: 'ogban', penalty: 'deduct' });
            }}
          >
            <span className="block text-3xl font-semibold tabular">−3</span>
            <span className="text-xs text-mist">to {names[1]}</span>
          </button>
        </div>
        <button className="btn btn-quiet mt-3 w-full" onClick={() => setOgbanOpen(false)}>
          Not now
        </button>
      </Sheet>

      <Sheet open={!!v.exchange.chooseFor} onClose={() => undefined} dismissable={false} label="Choose cards for the exchange">
        <h2 className="text-xl font-medium">Choose two cards</h2>
        <p className="mt-1 text-sm text-mist">
          {names[1]} holds {v.exchange.chooseFor?.reason === 'sameSuit' ? 'five cards of one suit' : 'no ten'}. Pick two of their cards, unseen, to
          replace.
        </p>
        <div className="mt-5 flex justify-center gap-2">
          {Array.from({ length: v.exchange.chooseFor?.count ?? 0 }, (_, i) => (
            <CardView
              key={i}
              card={null}
              size="small"
              role="button"
              tabIndex={0}
              aria-label={`Card ${i + 1}`}
              aria-pressed={blindPicks.includes(i)}
              animate={{ y: blindPicks.includes(i) ? -12 : 0 }}
              className={blindPicks.includes(i) ? 'selected' : ''}
              onTap={() => setBlindPicks((p) => (p.includes(i) ? p.filter((x) => x !== i) : p.length < 2 ? [...p, i] : p))}
              onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
                if (e.key === ' ') setBlindPicks((p) => (p.includes(i) ? p.filter((x) => x !== i) : p.length < 2 ? [...p, i] : p));
              }}
            />
          ))}
        </div>
        <button className="btn btn-primary mt-6 w-full" disabled={blindPicks.length !== 2} onClick={() => act({ type: 'pickBlind', positions: blindPicks })}>
          Exchange these two
        </button>
      </Sheet>

      {v.phase === 'matchEnd' && (
        <MatchEnd
          won={v.winner === me}
          names={names}
          scores={[v.scores[me], v.scores[opp]]}
          resigned={v.resigned === null ? null : v.resigned === me ? 'me' : 'opponent'}
          onRematch={props.onRematch}
          rematchLabel={props.rematchLabel}
          onHome={props.onHome}
          extra={props.matchEndExtra}
        />
      )}
    </LayoutGroup>
  );
}

function Slot({ glow }: { glow?: boolean }) {
  return (
    <div
      className={`border border-dashed transition-colors ${glow ? 'border-gold/45 bg-gold/[0.03]' : 'border-white/15'}`}
      style={{ width: 'var(--card-w)', height: 'calc(var(--card-w) * 1.42)', borderRadius: 'calc(var(--card-w) * 0.1)' }}
    />
  );
}

/** Opponent card: flies from their hand, flips and lands. */
/**
 * The opponent's dry, set aside: the first card face up for everyone to see, the rest face down under it. When it is
 * declared (`fresh`), the cards travel there from the opponent's hand, the first one turning over.
 */
function BenchDry({
  exposed,
  hidden,
  fresh,
  handRef,
  lid,
  reduced,
}: {
  exposed: CardId | null;
  hidden: number;
  fresh: boolean;
  handRef: RefObject<HTMLDivElement | null>;
  lid: (c: CardId) => string;
  reduced: boolean;
}) {
  // Decided once, when the dry appears: later renders (cards being played from it) do not travel again.
  const [travel] = useState(fresh && !reduced);
  return (
    <div className="flex flex-col items-end gap-1">
      <span className="label text-gold">Dry</span>
      <div className="flex" style={{ perspective: 800 }}>
        {exposed && <BenchCard card={exposed} layoutId={lid(exposed)} handRef={handRef} travel={travel} delay={0} style={{ zIndex: 4 }} />}
        {Array.from({ length: hidden }, (_, i) => (
          <BenchCard
            key={`od${i}`}
            card={null}
            handRef={handRef}
            travel={travel}
            delay={0.12 * (i + (exposed ? 1 : 0))}
            style={{ zIndex: 3 - i, marginLeft: exposed || i > 0 ? 'calc(var(--card-w) * -0.55)' : 0 }}
          />
        ))}
      </div>
    </div>
  );
}

/** One card of a set-aside dry. With `travel`, it flies in from the opponent's hand (a shown card turns over). */
function BenchCard({
  card,
  layoutId,
  handRef,
  travel,
  delay,
  style,
}: {
  card: CardId | null;
  layoutId?: string;
  handRef: RefObject<HTMLDivElement | null>;
  travel: boolean;
  delay: number;
  style: CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(1);
  const rotateY = useMotionValue(0);
  const opacity = useMotionValue(travel ? 0 : 1);
  useLayoutEffect(() => {
    if (!travel || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const h = handRef.current?.getBoundingClientRect();
    x.set(h ? h.left + h.width / 2 - (r.left + r.width / 2) : 0);
    y.set(h ? h.top + h.height / 2 - (r.top + r.height / 2) : -30);
    scale.set(0.8);
    if (card) rotateY.set(180);
    const move = { duration: 0.7, delay, ease: [0.25, 0.7, 0.25, 1] as const };
    const runs = [
      animate(x, 0, move),
      animate(y, 0, move),
      animate(scale, 1, move),
      animate(rotateY, 0, move),
      animate(opacity, 1, { duration: 0.15, delay }),
    ];
    return () => runs.forEach((a) => a.stop());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The flight is on a wrapper: the card's own transform belongs to its layout id (it later moves to the trick).
  return (
    <motion.div ref={ref} style={{ ...style, position: 'relative', x, y, scale, opacity }}>
      <CardView layoutId={layoutId} card={card} selected={!!card} style={{ rotateY }} />
    </motion.div>
  );
}

/**
 * The opponent's card arriving on the table: it flies from where it was (their hand, or their set-aside dry) and turns
 * face up. `still`: no flight of its own (reduced motion, or a shown dry card that moves there by its layout id).
 */
function TableCard({
  card,
  layoutId,
  originRef,
  slotRef,
  reduced: still,
  dried,
}: {
  card: CardId;
  layoutId: string;
  originRef: RefObject<HTMLDivElement | null>;
  slotRef: RefObject<HTMLDivElement | null>;
  reduced: boolean;
  /** A card of the opponent's dry: marked so it is still seen as one once it is in the trick. */
  dried: boolean;
}) {
  const [from] = useState(() => {
    const h = originRef.current?.getBoundingClientRect();
    const s = slotRef.current?.getBoundingClientRect();
    if (!h || !s || still) return null;
    return { x: h.left + h.width / 2 - (s.left + s.width / 2), y: h.top + h.height / 2 - (s.top + s.height / 2) };
  });
  return (
    <CardView
      key={layoutId}
      layoutId={layoutId}
      card={card}
      selected={dried}
      badge={dried ? 'Dry' : null}
      initial={from ? { x: from.x, y: from.y, rotateY: 180, scale: 0.7 } : false}
      animate={{ x: 0, y: 0, rotateY: 0, scale: 1 }}
      transition={{ duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }}
      style={{ perspective: 800 }}
    />
  );
}

function PlayedPile({ tricks, me, earlier, lid }: { tricks: TrickRecord[]; me: Seat; earlier: number; lid: (c: CardId) => string }) {
  const opp = other(me);
  return (
    <div className="tb-pile" aria-label="Played cards">
      {earlier > 0 && (
        <div className="relative m-1" title={`${earlier} cards from earlier rounds`}>
          <CardView card={null} size="mini" />
          <CardView card={null} size="mini" style={{ position: 'absolute', top: 2, left: 2 }} />
          <span className="absolute -right-2 -bottom-2 rounded-full bg-felt-deep px-1.5 text-[10px] text-mist tabular">{earlier}</span>
        </div>
      )}
      {tricks.map((t, i) => (
        <div key={i} className="tb-trick" aria-label={`Trick ${i + 1}: ${cardLabel(t.cards[me])} and ${cardLabel(t.cards[opp])}`}>
          <CardView layoutId={lid(t.cards[opp])} card={t.cards[opp]} size="mini" className={t.winner === opp ? '' : 'opacity-70'} />
          <CardView layoutId={lid(t.cards[me])} card={t.cards[me]} size="mini" className={t.winner === me ? '' : 'opacity-70'} />
        </div>
      ))}
    </div>
  );
}

/** The stock: a squared deck whose thickness follows the number of cards, with the count beneath. */
function DeckStack({ count }: { count: number }) {
  const layers = Math.max(1, Math.min(5, Math.ceil(count / 8)));
  return (
    <motion.div layoutId="deck" className="tb-deck-stack" role="img" aria-label={`Stock: ${count} cards`} transition={{ duration: 0.32, ease: [0.3, 0.7, 0.3, 1] }}>
      {Array.from({ length: layers }, (_, i) => (
        <CardView key={i} card={null} style={{ position: 'absolute', left: -i * 1.2, top: -i * 1.2 }} />
      ))}
      <span className="tb-deck-count tabular">{count}</span>
    </motion.div>
  );
}

/**
 * A riffle shuffle: the deck is cut into two halves, the halves are riffled together card by card, bent into a bridge
 * and squared. Lasts RIFFLE ms.
 */
function Riffle() {
  const d = RIFFLE / 1000;
  const n = 16;
  const half = (side: 1 | -1) => (
    <motion.div
      className="absolute inset-0"
      initial={{ x: '0%', rotate: 0, opacity: 1 }}
      animate={{ x: ['0%', `${side * 64}%`, `${side * 64}%`, `${side * 30}%`], rotate: [0, side * 7, side * 7, side * 3], opacity: [1, 1, 1, 0] }}
      transition={{ duration: 0.74 * d, times: [0, 0.3, 0.9, 1], ease: 'easeInOut' }}
    >
      {[0, 1, 2].map((i) => (
        <CardView key={i} card={null} style={{ position: 'absolute', left: -i * 1.2, top: -i * 1.2 }} />
      ))}
    </motion.div>
  );
  return (
    <div className="tb-deck-stack" role="img" aria-label="Shuffling">
      {half(-1)}
      {half(1)}
      <motion.div
        className="absolute inset-0"
        style={{ transformOrigin: '50% 100%' }}
        animate={{ scaleY: [1, 1, 0.93, 1, 1], y: [0, 0, -4, 0, 0], x: [0, 0, 0, -2, 0] }}
        transition={{ duration: d, times: [0, 0.74, 0.82, 0.92, 1] }}
      >
        {Array.from({ length: n }, (_, i) => {
          const side = i % 2 ? 1 : -1;
          const delay = 0.24 * d + (i / n) * 0.48 * d;
          return (
            <motion.div
              key={i}
              className="absolute inset-0"
              initial={{ x: `${side * 64}%`, y: -6, rotate: side * 7, opacity: 0 }}
              animate={{ x: `${((i * 7) % 5) - 2}%`, y: -i * 0.3, rotate: (((i * 5) % 5) - 2) * 0.6, opacity: 1 }}
              transition={{ delay, duration: 0.12, ease: 'easeOut', opacity: { delay, duration: 0.01 } }}
            >
              <CardView card={null} />
            </motion.div>
          );
        })}
      </motion.div>
    </div>
  );
}

/**
 * The dealt cards in flight, from the deck to each player's hand, in dealing order. The real cards stay hidden until
 * theirs lands; the player's own cards arrive edge-on and turn over in the hand.
 */
function DealFlights({
  plan,
  t0,
  elapsed,
  me,
  anchorRef,
  handRef,
  oppRef,
}: {
  plan: DealPlan;
  t0: number;
  elapsed: number;
  me: Seat;
  anchorRef: RefObject<HTMLDivElement | null>;
  handRef: RefObject<HTMLDivElement | null>;
  oppRef: RefObject<HTMLDivElement | null>;
}) {
  const [geo, setGeo] = useState<{
    from: { left: number; top: number; width: number };
    start: number;
    to: ({ x: number; y: number; scale: number; rotate: number } | null)[];
  } | null>(null);
  useLayoutEffect(() => {
    const a = anchorRef.current?.getBoundingClientRect();
    if (!a || !a.width) return;
    const mine = Array.from(handRef.current?.querySelectorAll<HTMLElement>('[data-hand-card]') ?? []);
    const theirs = Array.from(oppRef.current?.querySelectorAll<HTMLElement>('[data-opp-back]') ?? []);
    let mi = 0;
    let oi = 0;
    const to = plan.cards.map((c) => {
      const mineCard = c.seat === me;
      const idx = mineCard ? mi++ : oi++;
      const el = mineCard ? mine[idx] : theirs[idx];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: r.left + r.width / 2 - (a.left + a.width / 2),
        y: r.top + r.height / 2 - (a.top + a.height / 2),
        scale: el.offsetWidth / a.width,
        rotate: mineCard ? (idx - (mine.length - 1) / 2) * 2.4 : 0,
      };
    });
    setGeo({ from: { left: a.left, top: a.top, width: a.width }, start: performance.now() - t0, to });
    // Measured once, when the deal begins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!geo) return null;
  const dur = FLIGHT / 1000;
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-30" aria-hidden>
      {plan.cards.map((c, i) => {
        const to = geo.to[i];
        if (!to || elapsed >= c.land) return null;
        const delay = Math.max(0, (c.leave - geo.start) / 1000);
        const spin = (i % 2 ? 1 : -1) * (5 + ((i * 3) % 5));
        return (
          <CardView
            key={i}
            card={null}
            style={{ position: 'absolute', left: geo.from.left, top: geo.from.top, ['--card-w' as string]: `${geo.from.width}px`, transformPerspective: 700, zIndex: i }}
            initial={{ opacity: 0, x: 0, y: 0, scale: 1, rotate: 0, rotateY: 0 }}
            animate={{ opacity: 1, x: to.x, y: to.y, scale: to.scale, rotate: [0, spin, to.rotate], rotateY: c.seat === me ? [0, 0, 90] : 0 }}
            transition={{
              delay,
              duration: dur,
              ease: [0.25, 0.7, 0.35, 1],
              opacity: { delay, duration: 0.01 },
              rotate: { delay, duration: dur, times: [0, 0.45, 1] },
              rotateY: { delay, duration: dur, times: [0, 0.62, 1] },
            }}
          />
        );
      })}
    </div>,
    document.body,
  );
}

function PlayerStrip({ name, score, active, away }: { name: string; score: number; active: boolean; away?: boolean }) {
  return (
    <div
      className={`flex max-w-[16rem] items-center gap-2 rounded-full border py-1 pr-3.5 pl-3 transition-colors duration-300 ${
        active ? 'border-gold/40 bg-gold/[0.07]' : 'border-white/[0.08] bg-black/10'
      }`}
    >
      <span className={`inline-block flex-none ${active ? 'turn-dot' : 'h-[7px] w-[7px] rounded-full bg-white/15'}`} aria-hidden />
      <span className={`min-w-0 truncate text-sm ${active ? 'text-cream' : 'text-mist'}`}>{name}</span>
      {away && <span className="flex-none text-xs text-gold">away</span>}
      <motion.span
        key={score}
        className="text-lg leading-6 font-semibold tabular"
        initial={{ scale: 1.35, color: '#e8c279' }}
        animate={{ scale: 1, color: '#f5f0e5' }}
      >
        {score}
      </motion.span>
      {active && <span className="sr-only">to play</span>}
    </div>
  );
}

function ExchangeControls({
  v,
  mode,
  picks,
  setMode,
  act,
}: {
  v: PlayerView;
  mode: string;
  picks: CardId[];
  setMode: (m: 'idle' | 'dry' | 'exchange') => void;
  act: (a: ActionInput) => void;
}) {
  const me = v.seat;
  if (!v.exchange.reason || v.exchange.ready[me] || v.exchange.awaitingOpponent) return null;
  if (mode === 'exchange')
    return (
      <>
        <button className="btn btn-quiet" onClick={() => setMode('idle')}>
          Cancel
        </button>
        <button
          className="btn btn-primary"
          disabled={picks.length !== 2}
          onClick={() => {
            act({ type: 'exchange', cards: picks });
            setMode('idle');
          }}
        >
          Exchange two
        </button>
      </>
    );
  return (
    <>
      <button className="btn" onClick={() => act({ type: 'keep' })}>
        Keep hand
      </button>
      <button
        className="btn btn-primary"
        onClick={() => (v.exchange.selector === 'self' ? setMode('exchange') : act({ type: 'requestBlind' }))}
      >
        {v.exchange.selector === 'self' ? 'Exchange two' : 'Ask for exchange'}
      </button>
    </>
  );
}

/**
 * The Ogban evidence, played again: the trick where the led suit was not followed, then the later card of that suit
 * that proves it was held. Plays once when the round ends; Replay shows it again.
 */
function OgbanReplay({ evidence, offender, me, names }: { evidence: OgbanEvidence; offender: Seat; me: Seat; names: [string, string] }) {
  const [run, setRun] = useState(0);
  const reduced = reducedMotion();
  const who = offender === me ? 'You' : names[1];
  const leader = offender === me ? names[1] : 'You';
  const sym = SUIT_SYMBOL[suit(evidence.led)];
  const steps = reduced ? [0, 0, 0, 0] : [0.25, 0.95, 1.85, 2.4];
  useEffect(() => {
    if (reduced) return;
    playSound('lay', steps[0] + 0.12);
    playSound('lay', steps[1] + 0.12);
    playSound('lay', steps[2] + 0.12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, reduced]);
  const card = (c: CardId, at: number, caption: string, mark: boolean) => (
    <div className="flex flex-col items-center gap-1">
      <CardView
        card={c}
        size="small"
        selected={mark}
        initial={reduced ? false : { opacity: 0, y: -14, rotateY: 180 }}
        animate={{ opacity: 1, y: 0, rotateY: 0 }}
        transition={{ delay: at, duration: 0.35, ease: 'easeOut' }}
        style={{ transformPerspective: 600 }}
      />
      <motion.span
        className={`text-[11px] leading-none ${mark ? 'text-gold' : 'text-mist'}`}
        initial={reduced ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: at + 0.25 }}
      >
        {caption}
      </motion.span>
    </div>
  );
  return (
    <div className="mt-3" role="group" aria-label={`Replay: ${who} did not follow ${SUIT_WORD[suit(evidence.led)]} in trick ${evidence.trick + 1}, then played ${cardLabel(evidence.proof)} in trick ${evidence.provenAt + 1}`}>
      <div key={run} className="flex items-start justify-center gap-3">
        <div className="flex flex-col items-center gap-1.5">
          <span className="label">Trick {evidence.trick + 1}</span>
          <div className="flex gap-1.5">
            {card(evidence.led, steps[0], `${leader} led`, false)}
            {card(evidence.card, steps[1], `not ${sym}`, true)}
          </div>
        </div>
        <motion.span
          className="self-center pt-4 text-mist"
          aria-hidden
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: steps[2] - 0.3 }}
        >
          →
        </motion.span>
        <div className="flex flex-col items-center gap-1.5">
          <span className="label">Trick {evidence.provenAt + 1}</span>
          {card(evidence.proof, steps[2], `had ${sym}`, true)}
        </div>
      </div>
      {!reduced && (
        <div className="mt-1 flex justify-center">
          <motion.button
            className="btn btn-quiet btn-sm"
            onClick={() => setRun((r) => r + 1)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: steps[3] }}
          >
            Replay
          </motion.button>
        </div>
      )}
    </div>
  );
}

function RoundSummary({
  result,
  me,
  names,
  view,
  canDeal,
  waitingText,
  onNext,
  onReady,
  readyLabel,
}: {
  result: RoundResult;
  me: Seat;
  names: [string, string];
  view: PlayerView;
  canDeal: boolean;
  waitingText?: string;
  onNext: (shuffle: boolean) => void;
  onReady?: () => void;
  readyLabel?: string;
}) {
  const nameOf = (s: Seat) => (s === me ? 'You' : names[1]);
  const objectOf = (s: Seat) => (s === me ? 'you' : names[1]);
  const total = result.lines.reduce((a, l) => a + l.points, 0);
  const title =
    result.kind === 'ogban'
      ? `Ogban · ${nameOf(result.ogban!.claimant)} ${result.ogban!.claimant === me ? 'catch' : 'catches'} ${result.ogban!.offender === me ? 'you' : names[1]}`
      : result.winner === me
        ? 'You win the round'
        : `${names[1]} wins the round`;
  return (
    <motion.div
      className="absolute inset-x-0 z-20 mx-auto w-[min(calc(100%-24px),24rem)] rounded-3xl border border-white/10 bg-felt-raised/95 p-5 shadow-2xl backdrop-blur short:p-4"
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8 }}
    >
      <p className={`font-display text-xl ${result.winner === me ? 'text-gold' : 'text-cream'}`}>{title}</p>
      {result.kind === 'ogban' ? (
        <>
          <p className="mt-1 text-sm text-mist">
            {result.ogban!.evidence ? '' : `Failed to follow ${SUIT_WORD[result.ogban!.suit]} in trick ${result.ogban!.trick + 1}. `}
            {result.ogban!.penalty === 'add' ? '+3' : '−3'}{' '}
            to {result.ogban!.penalty === 'add' ? objectOf(result.ogban!.claimant) : objectOf(result.ogban!.offender)}.
          </p>
          {result.ogban!.evidence && <OgbanReplay evidence={result.ogban!.evidence} offender={result.ogban!.offender} me={me} names={names} />}
        </>
      ) : (
        <ul className="mt-2 space-y-0.5 text-sm text-mist">
          {result.lines.map((l, i) => (
            <li key={i} className="flex justify-between tabular">
              <span>{l.label}</span>
              <span>+{l.points}</span>
            </li>
          ))}
          <li className="flex justify-between border-t border-white/10 pt-1 font-semibold text-cream tabular">
            <span>Round</span>
            <span>+{total}</span>
          </li>
        </ul>
      )}
      {/* Every dry of the round, face up: all its cards have been played by now. */}
      {result.kind === 'tricks' &&
        result.dries.map((d) => (
          <div key={d.seat} role="group" className="tb-sum-dry mt-3 flex items-center gap-2" aria-label={`${d.seat === me ? 'Your' : `${names[1]}'s`} dry: ${d.cards.map(cardLabel).join(', ')}`}>
            <span className="label text-gold">{d.seat === me ? 'Your dry' : `${names[1]}'s dry`}</span>
            <div className="flex gap-1">
              {d.cards.map((c) => (
                <CardView key={c} card={c} size="mini" selected={d.success} />
              ))}
            </div>
            {!d.success && <span className="ml-auto text-xs text-mist">did not hold</span>}
          </div>
        ))}
      <div className="mt-4 flex items-center justify-between gap-2">
        <span className="text-sm text-mist tabular">
          {view.scores[me]} – {view.scores[other(me)]}
        </span>
        {canDeal ? (
          result.decided ? (
            <button className="btn btn-gold" onClick={() => onNext(false)} autoFocus>
              Finish match
            </button>
          ) : view.needsShuffle ? (
            <button className="btn btn-primary" onClick={() => onNext(true)} autoFocus>
              Shuffle &amp; deal
            </button>
          ) : (
            <div className="flex gap-1">
              <button className="btn btn-quiet btn-sm" onClick={() => onNext(true)}>
                Shuffle
              </button>
              <button className="btn btn-primary" onClick={() => onNext(false)} autoFocus>
                Deal
              </button>
            </div>
          )
        ) : onReady ? (
          <button className="btn btn-primary" onClick={onReady} autoFocus>
            {readyLabel ?? 'Ready'}
          </button>
        ) : (
          <span className="text-sm text-mist">{waitingText ?? 'Waiting…'}</span>
        )}
      </div>
      {canDeal && view.needsShuffle && !result.decided && <p className="mt-2 text-xs text-mist">Not enough cards for another round.</p>}
    </motion.div>
  );
}
