import type { ServerAnnouncement } from "@streamer-ai/discovery";
export interface ClientState {
  clientId: string;
  selected: ServerAnnouncement | null;
}
export interface RecoveryStatus {
  server: string;
  state: "checking" | "waiting" | "access" | "blocked";
  attempt: number;
  detail?: string;
}
export interface ClientBridge {
  state(): Promise<ClientState>;
  discover(): Promise<ServerAnnouncement[]>;
  connect(input: { address: string; expectedServerId?: string }): Promise<void>;
  forget(): Promise<void>;
  onRecovery(listener: (status: RecoveryStatus | null) => void): void;
  recovery(action: "retry" | "choose"): Promise<void>;
}
declare global {
  interface Window {
    streamerClient: ClientBridge;
  }
}
