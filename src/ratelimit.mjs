export class SlidingWindowLimiter {
  constructor({ windowMs = 60000, cleanupMs = 300000 } = {}) {
    this.windowMs = windowMs;
    this.buckets = new Map();
    this.cleanup = setInterval(() => this.prune(), cleanupMs);
    if (this.cleanup.unref) this.cleanup.unref();
  }

  check(bucket, limit) {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    let hits = this.buckets.get(bucket);
    if (!hits) {
      hits = [];
      this.buckets.set(bucket, hits);
    }
    while (hits.length && hits[0] <= windowStart) hits.shift();
    if (hits.length >= limit) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetMs: Math.max(0, hits[0] + this.windowMs - now),
      };
    }
    hits.push(now);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - hits.length),
      resetMs: this.windowMs,
    };
  }

  prune() {
    const cutoff = Date.now() - this.windowMs;
    for (const [bucket, hits] of this.buckets) {
      while (hits.length && hits[0] <= cutoff) hits.shift();
      if (!hits.length) this.buckets.delete(bucket);
    }
  }

  close() {
    clearInterval(this.cleanup);
  }
}

export class Semaphore {
  constructor(max = 8) {
    this.max = max;
    this.active = 0;
    this.queue = [];
  }

  async acquire(timeoutMs = 30000) {
    if (this.active < this.max) {
      this.active += 1;
      return true;
    }
    return new Promise((resolve) => {
      const waiter = { resolve, timer: null };
      waiter.timer = setTimeout(() => {
        const index = this.queue.indexOf(waiter);
        if (index !== -1) this.queue.splice(index, 1);
        resolve(false);
      }, timeoutMs);
      this.queue.push(waiter);
    });
  }

  release() {
    const next = this.queue.shift();
    if (next) {
      clearTimeout(next.timer);
      next.resolve(true);
    } else {
      this.active = Math.max(0, this.active - 1);
    }
  }
}
