import type { TaskRecord, TaskTracker, Unsubscribe } from "@warble/core";
import type { UpdateHost } from "./shell-state";

/** Thumbnails start and finish by the hundred; the footer only needs to catch up a few times a second. */
const REFRESH_INTERVAL_MS = 150;

export class FooterTasksController {
  recentTasks: readonly TaskRecord[] = [];
  detailsOpen = false;
  private activeTasks: readonly TaskRecord[] = [];
  private stopListening: Unsubscribe | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly host: UpdateHost,
    private readonly tasks: Pick<TaskTracker, "subscribe">,
  ) {}

  connect(): void {
    this.stopListening = this.tasks.subscribe((active, recent) => {
      this.activeTasks = active;
      this.recentTasks = recent;
      this.scheduleRefresh();
    });
  }

  disconnect(): void {
    this.stopListening?.();
    this.stopListening = null;
    clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer !== undefined) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.host.requestUpdate();
    }, REFRESH_INTERVAL_MS);
  }

  get working(): boolean {
    return this.activeTasks.length > 0;
  }

  get status(): string {
    const primary = this.activeTasks[0];
    if (!primary) return "Ready";
    const sameKindCount = this.activeTasks.filter((task) => task.kind === primary.kind).length;
    return `${primary.label}${sameKindCount > 1 ? ` (${sameKindCount})` : ""}…`;
  }

  toggleDetails(): void {
    this.detailsOpen = !this.detailsOpen;
    this.host.requestUpdate();
  }

  closeDetails(): void {
    this.detailsOpen = false;
    this.host.requestUpdate();
  }
}
