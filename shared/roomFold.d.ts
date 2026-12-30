import type { LogEntry } from "../ui/src/logfold.ts";
import type { PrivateRoom } from "../ui/src/types.ts";

export interface FoldRoomOptions {
  maintainerPk?: string;
  aiReporters?: readonly string[];
  gardenerPk?: string;
  expectedCreator?: string;
  /** Called with the in-progress room after every entry the fold applied. */
  onStep?: (room: PrivateRoom) => void;
}

export declare function orderedEntries<T extends { ts?: number; author?: string; id?: string }>(
  entries: T[] | Record<string, T> | null | undefined,
): T[];

export declare function foldRoom(
  entries: LogEntry[] | Record<string, LogEntry> | null | undefined,
  roomId: string,
  opts?: FoldRoomOptions,
): PrivateRoom | null;

export declare function roomJoinProofs(
  entries: LogEntry[] | Record<string, LogEntry> | null | undefined,
  roomId: string,
  opts?: Pick<FoldRoomOptions, "maintainerPk" | "aiReporters">,
): { creatorListed: Set<string>; joinProofs: Map<string, string> };

export declare function foldPostEdits(
  entries: LogEntry[] | Record<string, LogEntry> | null | undefined,
  max?: number,
): Map<string, { caption: string; ts: number }>;

export declare function foldBlocklist(
  entries: LogEntry[] | Record<string, LogEntry> | null | undefined,
  curator: string,
  type?: "block" | "mod",
  initial?: Iterable<string>,
  opts?: { requireHexTarget?: boolean },
): Set<string>;

export interface BridgeBadge {
  /** Opaque name of the outside account: the same account always has the same one per bridge. */
  acct: string;
  /** Public username or Matrix id, "" unless the member chose to show it. */
  user: string;
  ts: number;
  sig: string;
}
export interface BridgeLinks {
  /** "" until the bridge announces that it supports linking. */
  net: "" | "matrix" | "telegram";
  /** Raw body and time of the bridge's newest `bridge_links` entry. */
  body: string;
  ts: number;
  requests: Record<string, { h: string; exp: number; badge: boolean; user: boolean; ts: number }>;
  links: Record<string, { h: string; badge?: BridgeBadge }>;
  live: Record<string, { h: string; badge?: BridgeBadge }>;
}

export declare function foldBridgeLinks(
  entries: LogEntry[] | Record<string, LogEntry> | null | undefined,
  room: Pick<PrivateRoom, "id" | "members" | "bridges"> | null | undefined,
): Record<string, BridgeLinks>;

export declare function liveBridgeLink(
  links: Record<string, BridgeLinks>,
  bridge: string,
  member: unknown,
): { h: string; badge?: BridgeBadge } | null;
