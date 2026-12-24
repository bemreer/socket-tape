interface Task {
  at: number;
  run: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

/** Virtual time that can be paused or sped up while tasks are pending. */
export class PlaybackClock {
  private tasks = new Set<Task>();
  private base = 0;
  private startedAt = performance.now();
  private _speed = 1;
  private _paused = false;

  get speed() { return this._speed; }
  get paused() { return this._paused; }

  now(): number {
    return this._paused ? this.base : this.base + (performance.now() - this.startedAt) * this._speed;
  }

  /** Runs `run` when virtual time reaches `at`. Returns a cancel function. */
  schedule(at: number, run: () => void): () => void {
    const task: Task = { at, run };
    this.tasks.add(task);
    this.arm(task);
    return () => {
      clearTimeout(task.timer);
      this.tasks.delete(task);
    };
  }

  setSpeed(speed: number) {
    if (!(speed > 0)) throw new RangeError("Speed must be positive.");
    this.change(() => (this._speed = speed));
  }

  setPaused(paused: boolean) {
    this.change(() => (this._paused = paused));
  }

  private change(apply: () => void) {
    this.base = this.now();
    this.startedAt = performance.now();
    apply();
    for (const task of this.tasks) this.arm(task);
  }

  private arm(task: Task) {
    clearTimeout(task.timer);
    if (this._paused) return;
    task.timer = setTimeout(() => {
      this.tasks.delete(task);
      task.run();
    }, Math.max(0, (task.at - this.now()) / this._speed));
  }
}
