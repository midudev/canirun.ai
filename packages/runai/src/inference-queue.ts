type QueueJob = () => Promise<void>;

export class FifoInferenceQueue {
  private readonly pending: QueueJob[] = [];
  private running = false;

  constructor(private readonly maxPending: number) {}

  get activeRequests(): number {
    return this.running ? 1 : 0;
  }

  get queuedRequests(): number {
    return this.pending.length;
  }

  get canAccept(): boolean {
    return !this.running || this.pending.length < this.maxPending;
  }

  run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (!this.canAccept) {
      return Promise.reject(new Error("Server is overloaded. Try again later."));
    }

    return new Promise<T>((resolve, reject) => {
      const cancel = () => {
        const index = this.pending.indexOf(job);
        if (index >= 0) this.pending.splice(index, 1);
        reject(signal?.reason);
      };
      const job = async () => {
        signal?.removeEventListener("abort", cancel);
        try {
          resolve(await fn());
        } catch (error) {
          reject(error);
        } finally {
          this.running = false;
          this.startNext();
        }
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.pending.push(job);
      this.startNext();
    });
  }

  private startNext(): void {
    if (this.running) return;
    const next = this.pending.shift();
    if (!next) return;
    this.running = true;
    void next();
  }
}
