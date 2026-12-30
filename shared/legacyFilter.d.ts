import type { LogEntry } from "../ui/src/logfold.ts";

export declare const MAX_LOG_ID_BYTES: number;
export declare const MAX_LOG_BODY_BYTES: number;
export declare const MAX_PER_AUTHOR_CHAT: number;
export declare const MAX_PER_AUTHOR_SHARED: number;
export declare const MAX_PER_AUTHOR_SHARED_BOT: number;
export declare function survivesStrictVerify(rec: { sig?: unknown; cert?: unknown; nonce?: unknown }): boolean;
export declare function dmParticipants(logName: string): [string, string] | null;
export declare function logOwner(logName: string): string | null;
export declare function perAuthorCap(logName: string): number | null;
export declare function sanitizeLegacyLogEntries(
  logName: string,
  entries: Record<string, LogEntry> | null | undefined,
  now?: number,
  capOverride?: number | null,
): Record<string, LogEntry>;
export declare function sanitizeLegacyFeedState<T>(feed: T, ownerHex: string, now?: number): T;
