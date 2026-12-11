import { motion } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { reducedMotion } from '../lib/prefs';
import { play } from '../lib/sound';

interface Props {
  won: boolean;
  names: [string, string];
  scores: [number, number];
  resigned: 'me' | 'opponent' | null;
  onRematch?: () => void;
  rematchLabel?: string;
  onHome: () => void;
  extra?: ReactNode;
}

export function MatchEnd({ won, names, scores, resigned, onRematch, rematchLabel = 'Rematch', onHome, extra }: Props) {
  const reduced = reducedMotion();
  useEffect(() => {
    if (won) play('victory');
  }, [won]);
  return (
    <motion.div
      className="fixed inset-0 z-40 grid place-items-center bg-black/60 px-6 backdrop-blur-[2px]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduced ? 0 : 0.4 }}
    >
      {won && !reduced && <GoldBurst />}
      <motion.div
        className={`relative max-h-[calc(100dvh-16px)] w-full max-w-sm overflow-y-auto rounded-[28px] border p-8 text-center shadow-2xl short:p-5 ${
          won ? 'border-gold/50 bg-gradient-to-b from-[#2a4a3f] to-felt-raised' : 'border-white/10 bg-felt-raised'
        }`}
        style={won ? { boxShadow: '0 0 80px rgb(232 194 121 / 0.35)' } : undefined}
        initial={reduced ? false : { scale: 0.85, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 20 }}
      >
        <p className="label">{resigned ? (resigned === 'me' ? 'You resigned' : `${names[1]} resigned`) : 'Match over'}</p>
        <h2 className={`mt-3 font-display text-4xl ${won ? 'gold-text' : 'text-cream'}`}>{won ? 'You win' : `${names[1]} wins`}</h2>
        <p className="mt-4 text-3xl font-semibold tabular">
          {scores[0]} <span className="text-mist">–</span> {scores[1]}
        </p>
        <p className="mt-1 text-xs text-mist">
          {names[0]} · {names[1]}
        </p>
        {extra}
        <div className="mt-7 grid gap-2">
          {onRematch && (
            <button className={`btn ${won ? 'btn-gold' : 'btn-primary'}`} onClick={onRematch} autoFocus>
              {rematchLabel}
            </button>
          )}
          <button className="btn btn-quiet" onClick={onHome}>
            Home
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

/** Golden particles drifting from the top: drawn on a canvas, cheap on mobile. */
function GoldBurst() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      canvas.width = innerWidth * dpr;
      canvas.height = innerHeight * dpr;
    };
    resize();
    window.addEventListener('resize', resize);
    const colors = ['#f6dc9b', '#e8c279', '#c59a4a', '#fff1c9', '#b8862f'];
    const parts = Array.from({ length: 110 }, () => ({
      x: innerWidth / 2 + (Math.random() - 0.5) * 80,
      y: innerHeight * 0.38,
      vx: (Math.random() - 0.5) * 9,
      vy: -Math.random() * 11 - 3,
      w: 3 + Math.random() * 5,
      h: 6 + Math.random() * 8,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      c: colors[Math.floor(Math.random() * colors.length)],
    }));
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      const fade = Math.max(0, 1 - (t - start) / 4200);
      for (const p of parts) {
        p.vy += 0.22;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.r += p.vr;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)));
        ctx.restore();
      }
      if (fade > 0) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);
  return <canvas ref={ref} className="pointer-events-none fixed inset-0 h-full w-full" aria-hidden />;
}
