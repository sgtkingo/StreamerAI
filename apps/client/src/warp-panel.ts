import { t } from "./i18n.js";
import type { WarpAnswer, WarpPhase, WarpScreen } from "./types.js";
import type { StepInfo } from "./warp-pairing.js";
import { validWarpTeam } from "@streamer-ai/discovery";

let nextId = 0;

// The main process owns every action. Only a response to the visible step
// from the local chooser can authorize it.
export class WarpPanel {
  readonly controller = new AbortController();
  screen?: WarpScreen;
  private answer?: (choice: number) => void;

  constructor(
    private readonly server: string,
    public team: string | undefined,
    public autoConnect: boolean | undefined,
    private readonly publish: () => void,
    private readonly live = false,
    private readonly preferenceChanged?: (enabled: boolean) => void,
  ) {}

  private show(
    view: Pick<
      WarpScreen,
      | "phase"
      | "title"
      | "detail"
      | "buttons"
      | "warning"
      | "busy"
      | "enterTeam"
    >,
  ) {
    this.screen = {
      id: ++nextId,
      server: this.server,
      live: this.live,
      team: this.team,
      autoConnect: this.autoConnect,
      ...view,
    };
    this.publish();
  }

  ask = (
    title: string,
    detail: string,
    buttons: string[],
    step: StepInfo,
  ): Promise<number> => {
    if (this.controller.signal.aborted) return Promise.resolve(0);
    return new Promise((resolve) => {
      const timer = step.refreshMs
        ? setTimeout(() => this.answer?.(-1), step.refreshMs)
        : undefined;
      this.answer = (choice) => {
        clearTimeout(timer);
        this.answer = undefined;
        if (choice !== 0 && this.screen) {
          this.screen = { ...this.screen, refreshing: true };
          this.publish();
        }
        resolve(choice);
      };
      this.show({
        title,
        detail,
        buttons,
        phase: step.phase,
        warning: step.warning,
        enterTeam: step.enterTeam,
      });
    });
  };

  pending = (phase: WarpPhase, title: string) => {
    this.show({ phase, title, detail: "", buttons: [t("Cancel")], busy: true });
  };

  progress = (progress: number) => {
    if (!this.screen || this.controller.signal.aborted) return;
    this.screen = {
      ...this.screen,
      title: t("Downloading Cloudflare One…"),
      progress,
    };
    this.publish();
  };

  respond(value: WarpAnswer) {
    if (
      !this.screen ||
      !value ||
      value.id !== this.screen.id ||
      (value.choice !== undefined &&
        (!Number.isInteger(value.choice) || !this.screen.buttons[value.choice]))
    )
      return;
    if (value.choice === 0) return this.cancel();
    if (this.screen.busy) return;
    if (this.screen.enterTeam && value.choice === 2) {
      if (!this.answer || !validWarpTeam(value.team)) return;
      this.team = value.team;
      this.autoConnect = true;
      this.answer(value.choice);
      return;
    }
    if (
      this.autoConnect !== undefined &&
      typeof value.autoConnect === "boolean" &&
      this.autoConnect !== value.autoConnect
    ) {
      this.autoConnect = value.autoConnect;
      this.screen.autoConnect = value.autoConnect;
      this.preferenceChanged?.(value.autoConnect);
    }
    // A preference change must survive a status refresh even without a click.
    if (value.choice !== undefined) this.answer?.(value.choice);
  }

  cancel() {
    this.controller.abort();
    this.answer?.(0);
  }
}
