/**
 * Small concurrency limiter with priorities. Catalog requests go through it so twenty rows do
 * not open twenty connections at once on a weak box; higher-priority work (rows on screen,
 * details, streams) jumps the queue. A request cancelled while waiting never starts.
 */
export class Limiter {
  private running = 0;
  private queue: { run: () => void; priority: number; signal?: AbortSignal; onAbort: () => void }[] = [];

  constructor(private concurrency: number) {}

  setConcurrency(n: number) {
    this.concurrency = Math.max(1, Math.floor(n));
    this.pump();
  }

  get stats() {
    return { running: this.running, queued: this.queue.length, concurrency: this.concurrency };
  }

  run<T>(task: () => Promise<T>, { priority = 0, signal }: { priority?: number; signal?: AbortSignal } = {}): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    return new Promise<T>((resolve, reject) => {
      const item = {
        priority,
        signal,
        run: () => {
          signal?.removeEventListener('abort', item.onAbort);
          this.running++;
          task()
            .then(resolve, reject)
            .finally(() => {
              this.running--;
              this.pump();
            });
        },
        onAbort: () => {
          const i = this.queue.indexOf(item);
          if (i >= 0) this.queue.splice(i, 1);
          reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        },
      };
      signal?.addEventListener('abort', item.onAbort, { once: true });
      // Stable insert: higher priority first, FIFO within a priority.
      const at = this.queue.findIndex((q) => q.priority < priority);
      if (at < 0) this.queue.push(item);
      else this.queue.splice(at, 0, item);
      this.pump();
    });
  }

  private pump() {
    while (this.running < this.concurrency && this.queue.length) this.queue.shift()!.run();
  }
}
