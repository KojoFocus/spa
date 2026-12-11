import { motion, type HTMLMotionProps } from 'motion/react';
import { forwardRef } from 'react';
import { cardSpoken, isRed, rank, rankLabel, suit, SUIT_SYMBOL, type CardId } from '../../engine/cards';
import { usePrefs } from '../lib/prefs';

export type CardSize = 'normal' | 'small' | 'mini' | 'large';

interface Props extends Omit<HTMLMotionProps<'div'>, 'children'> {
  card: CardId | null;
  faceDown?: boolean;
  size?: CardSize;
  selected?: boolean;
  dimmed?: boolean;
  badge?: number | string | null;
}

/** A playing card. `card` may be null for an unknown card (always shown face down). */
export const CardView = forwardRef<HTMLDivElement, Props>(function CardView(
  { card, faceDown, size = 'normal', selected, dimmed, badge, className = '', ...rest },
  ref,
) {
  const { theme } = usePrefs();
  const down = faceDown || !card;
  const r = card ? rank(card) : 0;
  const sym = card ? SUIT_SYMBOL[suit(card)] : '';
  const label = card ? rankLabel(card) : '';
  const classes = [
    'card',
    size !== 'normal' ? size : '',
    down ? 'face-down' : '',
    selected ? 'selected' : '',
    dimmed ? 'dimmed' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <motion.div ref={ref} className={classes} aria-label={down ? 'face-down card' : cardSpoken(card!)} {...rest}>
      {card && (
        <div className={`card-face ${isRed(card) ? 'red' : ''}`} aria-hidden>
          {size !== 'mini' && (
            <span className="idx">
              <span>{label}</span>
              <span className="s">{sym}</span>
            </span>
          )}
          <span className="pip">
            {size === 'mini' ? (
              <span style={{ fontSize: '0.62em', fontWeight: 650, letterSpacing: '-0.04em' }}>
                {label}
                {sym}
              </span>
            ) : r >= 11 ? (
              <span className="court">{label}</span>
            ) : (
              sym
            )}
          </span>
          {size === 'large' && (
            <span className="idx br">
              <span>{label}</span>
              <span className="s">{sym}</span>
            </span>
          )}
        </div>
      )}
      <div className={`card-back back-${theme}`} aria-hidden />
      {badge != null && (
        <span className="absolute -top-2 -right-2 z-10 grid h-5 min-w-5 place-items-center rounded-full bg-gold px-1 text-[11px] font-bold text-felt shadow">
          {badge}
        </span>
      )}
    </motion.div>
  );
});
