import type { ServerAnnouncement } from "@streamer-ai/discovery";
export interface ClientState {
  clientId: string;
  selected: ServerAnnouncement | null;
  microphone?: Pick<ServerAnnouncement, "url" | "serverId" | "householdId">;
  location?: ClientState["microphone"];
  warp?: { team?: string; autoConnect: boolean };
}
export interface WarpConfiguration {
  serverId: string;
  url: string;
  team: string | null;
  autoConnect: boolean;
}
export type WarpPhase = "install" | "signin" | "connect" | "verify";
export interface WarpScreen {
  id: number;
  server: string;
  team?: string;
  phase: WarpPhase;
  title: string;
  detail: string;
  warning?: string;
  buttons: string[];
  autoConnect?: boolean;
  busy?: boolean;
  refreshing?: boolean;
  live?: boolean;
  progress?: number;
  enterTeam?: boolean;
}
export interface WarpAnswer {
  id: number;
  choice?: number;
  autoConnect: boolean;
  team?: string;
}
export interface RecoveryStatus {
  server: string;
  state: "checking" | "waiting" | "access" | "blocked";
  attempt: number;
  detail?: string;
}
export interface ClientBridge {
  readonly language: string;
  quit(): Promise<void>;
  state(): Promise<ClientState>;
  onState(listener: (state: ClientState) => void): void;
  discover(): Promise<ServerAnnouncement[]>;
  connect(input: { address: string; expectedServerId?: string }): Promise<void>;
  forget(): Promise<void>;
  onWarp(listener: (screen: WarpScreen | null) => void): void;
  answerWarp(answer: WarpAnswer): Promise<void>;
  configureWarp(config: WarpConfiguration): Promise<void>;
  onRecovery(listener: (status: RecoveryStatus | null) => void): void;
  recovery(action: "retry" | "choose"): Promise<void>;
}
declare global {
  interface Window {
    streamerClient: ClientBridge;
  }
}
