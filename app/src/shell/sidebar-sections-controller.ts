import type { SidebarSection } from "./shell-fields";
import type { ShellState } from "./shell-state";

export class SidebarSectionsController {
  constructor(private readonly state: ShellState) {}

  select(section: SidebarSection): void {
    this.state.change({ sidebarTopic: section });
  }
}
