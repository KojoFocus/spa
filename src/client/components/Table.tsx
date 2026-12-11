import { AnimatePresence, LayoutGroup, motion, type PanInfo } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cardLabel, sortHand, suit, SUIT_SYMBOL, type CardId } from '../../engine/cards';
import { validDryOrder } from '../../engine/scoring';
import { other, type Action, type GameEvent, type RoundResult, type Seat, type TrickRecord } from '../../engine/types';
import type { PlayerView } from '../../engine/view';
import { reducedMotion } from '../lib/prefs';
import { play as playSound, vibrate } from '../lib/sound';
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
  onMenu: () => void;
  onRematch?: () => void;
  rematchLabel?: string;
  onHome: () => void;
  top?: ReactNode;
  matchEndExtra?: ReactNode;
}

const SUIT_WORD: Record<string, string> = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };

export function Table(props: TableProps) {
  const { view: v, names } = props;
  const me = v.seat;
  const opp = other(me);
  const [mode, setMode] = useState<'idle' | 'dry' | 'exchange'>('idle');
  const [picks, setPicks] = useState<CardId[]>([]);
  const [raised, setRaised] = useState<CardId | null>(null);
  // Number of completed tricks already shown sliding to the pile, per round.
  const [ack, setAck] = useState({ round: v.round, tricks: v.tricks.length });
  const [ogbanOpen, setOgbanOpen] = useState(false);
  const [blindPicks, setBlindPicks] = useState<number[]>([]);
  const tableRef = useRef<HTMLDivElement>(null);
  const oppHandRef = useRef<HTMLDivElement>(null);
  const oppSlotRef = useRef<HTMLDivElement>(null);
  const seen = useRef({ seq: props.events?.seq ?? -1 });
  const reduced = reducedMotion();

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
    for (const e of ev.list) {
      if (e.type === 'cardPlayed') playSound(e.seat === me ? 'place' : 'flip');
      else if (e.type === 'dealt') playSound('deal');
      else if (e.type === 'dryDeclared') playSound('dry');
      else if (e.type === 'ogbanClaimed') {
        playSound('ogban');
        vibrate(60);
      } else if (e.type === 'roundEnded' && e.result.kind === 'tricks') setTimeout(() => playSound(e.result.winner === me ? 'win' : 'lose'), reduced ? 0 : 900);
    }
  }, [props.events, me, reduced]);

  const act = useCallback(
    (a: ActionInput) => {
      setRaised(null);
      void props.onAction(a);
    },
    [props],
  );

  const myTurn = v.phase === 'play' && v.turn === me;
  const led = v.trick.leader !== me ? v.trick.cards[v.trick.leader] : null;
  const dried = (v.myDry ?? []).filter((c) => v.hand.includes(c));
  const handCards = useMemo(() => sortHand(v.hand.filter((c) => !dried.includes(c))), [v.hand, dried]);
  const trickEmpty = v.trick.cards.every((c) => c === null);
  const canDry = v.phase === 'play' && trickEmpty && !v.myDry && v.hand.length > 0;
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

  const status = (() => {
    if (v.phase === 'exchange') {
      if (v.exchange.chooseFor) return `Choose two of ${names[1]}'s cards`;
      if (v.exchange.awaitingOpponent) return `${names[1]} is choosing two of your cards…`;
      if (v.exchange.reason && !v.exchange.ready[me]) return mode === 'exchange' ? `Select two cards · ${picks.length}/2` : v.exchange.reason === 'noTen' ? 'No ten in your hand' : 'All one suit';
      return `${names[1]} is considering an exchange…`;
    }
    if (v.phase === 'play') {
      if (mode === 'dry') return dryError ?? (picks.length ? `Dry ${picks.length} · first card is shown` : 'Select cards in playing order');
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
    return (
      <CardView
        key={card}
        layoutId={card}
        card={card}
        size={row === 'dry' ? 'small' : 'normal'}
        data-hand-card
        tabIndex={0}
        role="button"
        aria-pressed={isRaised || picked >= 0}
        selected={picked >= 0 || isRaised}
        badge={picked >= 0 && mode === 'dry' ? picked + 1 : null}
        dimmed={myTurn && mode === 'idle' && !!led && suit(card) !== suit(led) && v.hand.some((c) => suit(c) === suit(led))}
        drag={dragEnabled}
        dragSnapToOrigin
        dragMomentum={false}
        whileDrag={{ scale: 1.08, zIndex: 40, rotate: 0 }}
        onDragStart={() => setRaised(null)}
        onDragEnd={(_, info) => onCardDragEnd(card, info)}
        onTap={() => onCardTap(card)}
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => onCardKey(e, card)}
        animate={{ y: isRaised || picked >= 0 ? -14 : 0 }}
        transition={{ type: 'spring', stiffness: 520, damping: 38 }}
        style={{ marginLeft: i === 0 ? 0 : row === 'hand' ? 'calc(var(--card-w) * -0.12)' : 4, touchAction: 'none', zIndex: i }}
        className="cursor-grab active:cursor-grabbing"
      />
    );
  };
  const onCardDragEnd = onDragEnd;

  return (
    <LayoutGroup>
      <div className="mx-auto flex h-[100dvh] w-full max-w-md flex-col select-none safe-top">
        {/* top bar */}
        <div className="flex items-center justify-between px-3">
          <button className="btn btn-quiet btn-sm -ml-1 text-xl" aria-label="Match menu" onClick={props.onMenu}>
            ⋯
          </button>
          <div className="label tabular">
            Round {v.round} · First to {v.target}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-mist tabular" title="Cards left in the stock">
            <span className="inline-block h-3.5 w-2.5 rounded-[2px] border border-white/40 bg-white/10" aria-hidden />
            {v.stockCount}
          </div>
        </div>
        {props.top}

        {/* opponent */}
        <PlayerStrip name={names[1]} score={v.scores[opp]} active={v.phase === 'play' && v.turn === opp && !linger} away={props.opponentAway} align="top" />
        <div className="flex min-h-[calc(var(--card-h)*0.72)] items-start justify-center gap-3 px-3">
          <div ref={oppHandRef} className="flex items-start">
            <AnimatePresence initial={false}>
              {Array.from({ length: oppHandBacks }, (_, i) => (
                <CardView
                  key={`ob${i}`}
                  card={null}
                  size="small"
                  layout
                  initial={{ opacity: 0, y: -20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.1 } }}
                  style={{ marginLeft: i === 0 ? 0 : 'calc(var(--card-w) * -0.45)' }}
                />
              ))}
            </AnimatePresence>
          </div>
          {v.opponentDry && oppDryRemaining > 0 && (
            <div className="flex flex-col items-center gap-1">
              <span className="label text-gold">Dry</span>
              <div className="flex">
                {v.opponentDry.exposed && <CardView layoutId={v.opponentDry.exposed} card={v.opponentDry.exposed} size="small" />}
                {Array.from({ length: v.opponentDry.hidden }, (_, i) => (
                  <CardView key={`od${i}`} card={null} size="small" style={{ marginLeft: 'calc(var(--card-w) * -0.5)' }} />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* table */}
        <div className="relative flex flex-1 items-center px-3">
          <div
            ref={tableRef}
            className={`relative mx-auto flex h-full max-h-[300px] min-h-[200px] w-full items-center justify-center rounded-[28px] border transition-colors ${
              dragEnabled ? 'border-gold/25' : 'border-white/6'
            }`}
            style={{ background: 'radial-gradient(ellipse at center, rgb(255 255 255 / 0.05), transparent 70%)' }}
            aria-label="Table"
          >
            <div className="flex flex-col items-center gap-2 pr-14">
              <div ref={oppSlotRef} className="grid place-items-center" style={{ width: 'var(--card-w)', height: 'var(--card-h)' }}>
                {centre[opp] ? (
                  <TableCard card={centre[opp]!} fromOpponent oppHandRef={oppHandRef} slotRef={oppSlotRef} reduced={reduced} />
                ) : (
                  <Slot />
                )}
              </div>
              <div className="grid place-items-center" style={{ width: 'var(--card-w)', height: 'var(--card-h)' }}>
                {centre[me] ? <CardView key={centre[me]!} layoutId={centre[me]!} card={centre[me]!} /> : <Slot glow={dragEnabled} />}
              </div>
            </div>
            <div className={`transition-opacity duration-300 ${showSummary ? 'opacity-0' : 'opacity-100'}`}>
              <PlayedPile tricks={pileTricks} me={me} earlier={v.earlierPlayed.length + v.hiddenDiscardCount} />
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
        <div className="flex min-h-9 items-center justify-center px-4 text-center text-sm text-mist" role="status" aria-live="polite">
          <span className={dryError ? 'text-gold' : ''}>{status}</span>
        </div>

        {/* my dry */}
        {dried.length > 0 && (
          <div className="flex items-center justify-center gap-2 pb-1">
            <span className="label text-gold">Dry</span>
            <div className="flex items-end">{dried.map((c, i) => renderHandCard(c, i, 'dry'))}</div>
            {v.phase === 'play' && (
              <button className="btn btn-quiet btn-sm" onClick={() => act({ type: 'withdrawDry' })}>
                Withdraw
              </button>
            )}
          </div>
        )}

        {/* my hand */}
        <div className="flex min-h-[calc(var(--card-h)+18px)] items-end justify-center px-2 pt-3" role="group" aria-label="Your hand">
          {handCards.map((c, i) => renderHandCard(c, i, 'hand'))}
        </div>

        <PlayerStrip name={names[0]} score={v.scores[me]} active={myTurn && !linger} align="bottom" />

        {/* context actions */}
        <div className="safe-bottom flex min-h-14 items-center justify-center gap-2 px-3 pt-1">
          {v.phase === 'exchange' && <ExchangeControls v={v} mode={mode} picks={picks} setMode={setMode} act={act} />}
          {v.phase === 'play' &&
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
      </div>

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
      className={`rounded-[10%] border border-dashed transition-colors ${glow ? 'border-gold/45' : 'border-white/15'}`}
      style={{ width: 'var(--card-w)', height: 'var(--card-h)', borderRadius: 'calc(var(--card-w) * 0.1)' }}
    />
  );
}

/** Opponent card: flies from their hand, flips and lands. */
function TableCard({
  card,
  oppHandRef,
  slotRef,
  reduced,
}: {
  card: CardId;
  fromOpponent?: boolean;
  oppHandRef: React.RefObject<HTMLDivElement | null>;
  slotRef: React.RefObject<HTMLDivElement | null>;
  reduced: boolean;
}) {
  const [from] = useState(() => {
    const h = oppHandRef.current?.getBoundingClientRect();
    const s = slotRef.current?.getBoundingClientRect();
    if (!h || !s || reduced) return null;
    return { x: h.left + h.width / 2 - (s.left + s.width / 2), y: h.top + h.height / 2 - (s.top + s.height / 2) };
  });
  return (
    <CardView
      key={card}
      layoutId={card}
      card={card}
      initial={from ? { x: from.x, y: from.y, rotateY: 180, scale: 0.7 } : false}
      animate={{ x: 0, y: 0, rotateY: 0, scale: 1 }}
      transition={{ duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }}
      style={{ perspective: 800 }}
    />
  );
}

function PlayedPile({ tricks, me, earlier }: { tricks: TrickRecord[]; me: Seat; earlier: number }) {
  const opp = other(me);
  return (
    <div className="absolute top-3 right-3 bottom-3 flex w-[68px] flex-col items-center justify-center gap-1" aria-label="Played cards">
      {earlier > 0 && (
        <div className="relative mb-1" title={`${earlier} cards from earlier rounds`}>
          <CardView card={null} size="mini" />
          <CardView card={null} size="mini" className="absolute top-0.5 left-0.5" />
          <span className="absolute -right-2 -bottom-2 rounded-full bg-felt-deep px-1.5 text-[10px] text-mist tabular">{earlier}</span>
        </div>
      )}
      {tricks.map((t, i) => (
        <div key={i} className="flex gap-0.5" aria-label={`Trick ${i + 1}: ${cardLabel(t.cards[me])} and ${cardLabel(t.cards[opp])}`}>
          <CardView layoutId={t.cards[opp]} card={t.cards[opp]} size="mini" className={t.winner === opp ? '' : 'opacity-70'} />
          <CardView layoutId={t.cards[me]} card={t.cards[me]} size="mini" className={t.winner === me ? '' : 'opacity-70'} />
        </div>
      ))}
    </div>
  );
}

function PlayerStrip({ name, score, active, away, align }: { name: string; score: number; active: boolean; away?: boolean; align: 'top' | 'bottom' }) {
  return (
    <div className={`flex items-center justify-center gap-2 px-4 ${align === 'top' ? 'pt-2 pb-1.5' : 'pt-1 pb-0'}`}>
      <span className={`inline-block ${active ? 'turn-dot' : 'h-[7px] w-[7px]'}`} aria-hidden />
      <span className={`max-w-[50%] truncate text-sm ${active ? 'text-cream' : 'text-mist'}`}>{name}</span>
      {away && <span className="text-xs text-gold">· away</span>}
      <motion.span key={score} className="text-lg font-semibold tabular" initial={{ scale: 1.35, color: '#e8c279' }} animate={{ scale: 1, color: '#f5f0e5' }}>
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
  const total = result.lines.reduce((a, l) => a + l.points, 0);
  const title =
    result.kind === 'ogban'
      ? `Ogban · ${nameOf(result.ogban!.claimant)} ${result.ogban!.claimant === me ? 'catch' : 'catches'} ${result.ogban!.offender === me ? 'you' : names[1]}`
      : result.winner === me
        ? 'You win the round'
        : `${names[1]} wins the round`;
  const failedDry = result.dries.find((d) => !d.success);
  return (
    <motion.div
      className="absolute inset-x-3 z-20 rounded-3xl border border-white/10 bg-felt-raised/95 p-5 shadow-2xl backdrop-blur"
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8 }}
    >
      <p className={`font-display text-xl ${result.winner === me ? 'text-gold' : 'text-cream'}`}>{title}</p>
      {result.kind === 'ogban' ? (
        <p className="mt-1 text-sm text-mist">
          Failed to follow {SUIT_WORD[result.ogban!.suit]} in trick {result.ogban!.trick + 1}. {result.ogban!.penalty === 'add' ? '+3' : '−3'}{' '}
          {result.ogban!.penalty === 'add' ? `to ${nameOf(result.ogban!.claimant).toLowerCase()}` : `to ${nameOf(result.ogban!.offender).toLowerCase()}`}.
        </p>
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
      {failedDry && <p className="mt-1 text-xs text-mist">{failedDry.seat === me ? 'Your' : `${names[1]}'s`} dry did not hold.</p>}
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
