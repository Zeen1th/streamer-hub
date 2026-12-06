// Sends the published board at most as often as needed: one payload per change, retried with backoff until the host
// accepts it. "Sent" is recorded only after the host said ok, so a failed publish is never silently dropped.

import type { FirstBoardRow } from './firstChatter';

export interface BoardPayload {
  rows: FirstBoardRow[];
  at: number;
}

export interface BoardSenderOptions {
  send: (payload: BoardPayload) => Promise<{ ok: boolean }>;
  delayMs?: number;
  retryDelaysMs?: number[];
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

export interface BoardSender {
  publish(rows: FirstBoardRow[], at: number): void;
  flush(): Promise<boolean>;
  readonly lastSent: string | null;
}

export function createBoardSender(options: BoardSenderOptions): BoardSender {
  const delayMs = options.delayMs ?? 5000;
  const retryDelays = options.retryDelaysMs ?? [15_000, 60_000, 300_000];
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));

  let lastSent: string | null = null;
  let pending: BoardPayload | null = null;
  let timer: unknown = null;
  let attempt = 0;
  let inFlight = false;

  const schedule = (ms: number) => {
    timer = setTimer(() => {
      timer = null;
      void flush();
    }, ms);
    const unref = (timer as { unref?: () => void } | null)?.unref;
    if (typeof unref === 'function') unref.call(timer);
  };

  const cancel = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  async function flush(): Promise<boolean> {
    cancel();
    if (!pending) return true;
    if (inFlight) return false;
    const payload = pending;
    const json = JSON.stringify(payload.rows);
    inFlight = true;
    let ok = false;
    try {
      ok = !!(await options.send(payload))?.ok;
    } catch {
      ok = false;
    }
    inFlight = false;
    if (ok) {
      lastSent = json;
      if (pending === payload) pending = null;
      attempt = 0;
      return true;
    }
    const wait = retryDelays[Math.min(attempt, retryDelays.length - 1)];
    attempt += 1;
    schedule(wait);
    return false;
  }

  return {
    publish(rows, at) {
      const json = JSON.stringify(rows);
      if (json === lastSent) return;
      pending = { rows, at };
      attempt = 0;
      cancel();
      schedule(delayMs);
    },
    flush,
    get lastSent() {
      return lastSent;
    },
  };
}
