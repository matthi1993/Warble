import type { Unsubscribe } from "./emitter";

export type TaskPriority = "urgent" | "high" | "preload" | "normal" | "background" | "deferred";
export type TaskStatus = "queued" | "running" | "completed" | "cancelled" | "failed";
export type FinishedTaskStatus = "completed" | "cancelled" | "failed";

export interface TaskRecord {
  id: number;
  kind: string;
  label: string;
  priority: TaskPriority;
  status: TaskStatus;
  target?: string;
  completed?: number;
  total?: number;
  workers?: number;
  startedAt: number;
  finishedAt?: number;
}

export interface BeginTaskOptions {
  kind: string;
  label: string;
  priority: TaskPriority;
  status?: "queued" | "running";
  target?: string;
  completed?: number;
  total?: number;
  workers?: number;
}

export interface TaskHandle {
  readonly id: number;
  update(update: Partial<Omit<TaskRecord, "id" | "startedAt">>): void;
  finish(status?: FinishedTaskStatus): void;
  discard(): void;
}

export type TaskListener = (active: readonly TaskRecord[], recent: readonly TaskRecord[]) => void;

/** Lower ranks are scheduled first; mirrors `Priority` in the Rust task pool. */
export const PRIORITY_ORDER: Record<TaskPriority, number> = {
  urgent: 0,
  high: 1,
  preload: 2,
  normal: 3,
  background: 4,
  deferred: 5,
};

export class TaskTracker {
  private readonly active = new Map<number, TaskRecord>();
  private readonly finished: TaskRecord[] = [];
  private readonly listeners = new Set<TaskListener>();
  private nextId = 1;
  private publishPending = false;

  constructor(private readonly recentLimit = 12) {}

  begin(options: BeginTaskOptions): TaskHandle {
    const id = this.nextId++;
    const status = options.status ?? "running";
    this.active.set(id, {
      id,
      ...options,
      status,
      workers: options.workers ?? (status === "running" ? 1 : 0),
      startedAt: Date.now(),
    });
    this.schedulePublish();
    let finished = false;
    return {
      id,
      update: (update) => {
        const current = this.active.get(id);
        if (finished || !current) return;
        const workers =
          update.workers ??
          (update.status === "running" ? 1 : update.status === "queued" ? 0 : current.workers);
        this.active.set(id, { ...current, ...update, workers });
        this.schedulePublish();
      },
      finish: (status = "completed") => {
        if (finished) return;
        finished = true;
        this.finish(id, status);
      },
      discard: () => {
        if (finished) return;
        finished = true;
        this.active.delete(id);
        this.schedulePublish();
      },
    };
  }

  subscribe(listener: TaskListener): Unsubscribe {
    this.listeners.add(listener);
    const active = this.activeSnapshot();
    listener(active, this.recentSnapshot(active));
    return () => this.listeners.delete(listener);
  }

  private finish(id: number, status: FinishedTaskStatus): void {
    const current = this.active.get(id);
    this.active.delete(id);
    if (current) {
      this.finished.unshift({ ...current, status, workers: 0, finishedAt: Date.now() });
      this.finished.length = Math.min(this.finished.length, this.recentLimit);
    }
    this.schedulePublish();
  }

  private schedulePublish(): void {
    if (this.publishPending) return;
    this.publishPending = true;
    queueMicrotask(() => this.publish());
  }

  private publish(): void {
    this.publishPending = false;
    const active = this.activeSnapshot();
    const recent = this.recentSnapshot(active);
    for (const listener of this.listeners) listener(active, recent);
  }

  private activeSnapshot(): TaskRecord[] {
    return [...this.active.values()].sort(
      (a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.startedAt - b.startedAt,
    );
  }

  private recentSnapshot(active: readonly TaskRecord[]): TaskRecord[] {
    const newestActive = [...active].sort((a, b) => b.startedAt - a.startedAt);
    return [...newestActive, ...this.finished].slice(0, this.recentLimit);
  }
}
