/// <reference lib="webworker" />
import { decide, type BotMemory, type Difficulty } from '../../ai/bot';
import type { PlayerView } from '../../engine/view';

interface Request {
  id: number;
  view: PlayerView;
  level: Difficulty;
  memory: BotMemory;
}

self.onmessage = (e: MessageEvent<Request>) => {
  const { id, view, level, memory } = e.data;
  const decision = decide(view, level, memory);
  (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, decision, memory });
};
