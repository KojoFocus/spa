import type { NextFunction, Request, Response } from 'express';

/** Fixed-window, in-memory rate limiter keyed by client IP. Suitable for a single instance. */
export function rateLimit(opts: { windowMs: number; max: number; key: string }) {
  const hits = new Map<string, { n: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, opts.windowMs).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    if (process.env.DISABLE_RATE_LIMIT === '1') return next();
    const id = `${opts.key}:${req.ip}`;
    const now = Date.now();
    let h = hits.get(id);
    if (!h || h.reset <= now) hits.set(id, (h = { n: 0, reset: now + opts.windowMs }));
    h.n++;
    if (h.n > opts.max) {
      res.setHeader('Retry-After', Math.ceil((h.reset - now) / 1000));
      return res.status(429).json({ error: 'Too many attempts. Please wait a moment.' });
    }
    next();
  };
}

/** Per-socket event budget. Returns false when the socket exceeds it. */
export function socketBudget(max = 60, windowMs = 5000) {
  let n = 0;
  let reset = Date.now() + windowMs;
  return () => {
    if (process.env.DISABLE_RATE_LIMIT === '1') return true;
    const now = Date.now();
    if (now > reset) {
      n = 0;
      reset = now + windowMs;
    }
    return ++n <= max;
  };
}
