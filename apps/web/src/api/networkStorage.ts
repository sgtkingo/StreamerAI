export const networkStoragePorts = {
  ftp: 21,
  ftps: 21,
  sftp: 22,
  nas: 445,
} as const;

export type NetworkStorageId = keyof typeof networkStoragePorts;

export function isNetworkStorageId(id: string): id is NetworkStorageId {
  return Object.hasOwn(networkStoragePorts, id);
}

export interface NetworkStorageSettings {
  host: string;
  port: number;
  username: string;
  password: string;
  path: string;
  share?: string;
  domain?: string;
  hostKey?: string;
  allowInsecure?: true;
}

export interface NetworkStorageStatus {
  configured: boolean;
  fileCount: number;
  checkedAt: string | null;
}
