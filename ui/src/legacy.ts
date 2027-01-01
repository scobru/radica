// Contract generations. A contract's key is BLAKE3(BLAKE3(wasm) || params), so every new contract.wasm or log.wasm
// moves every feed and log to a new, empty key. Each contract is looked up, once, under the earlier
// code hashes below (newest first), and what is found there is carried forward (merged) into the current key.
//
// When you rebuild contract.wasm or log.wasm: move its CURRENT hash to the front of its LEGACY list and put the new
// hash in CURRENT. legacy.test.ts fails until you do. Only list generations whose params have today's format.

export const CURRENT = {
  feed: "b3a184f386cdb88fcb2ff2b021c807652a6c1ddaf05e72db34470d725b3ab121", // v5: reject legacy comments/likes, prune future on update, strict delegated sigs (TASK-148), built with rustc 1.100.0
  log: "84efb902b685e88766d01113c6d734bf33a619a925ecc203f418f2dfd7218e23", // v4: v2-only non-owner, DM ACL, per-author caps & fair eviction, prune future on update, strict delegated sigs (TASK-148, TASK-066), built with rustc 1.100.0
  // images (media-contract/): content-addressed, so a new media.wasm leaves every image at its old key. Rebuild it only
  // when you must, and then list the old hash in LEGACY.media and look images up there too.
  media: "393faa96c8109d08700643c3bc419266dce25a0f380db6e16ce4ee6a125d0762",
};

export const LEGACY: Record<keyof typeof CURRENT, string[]> = {
  feed: ["1de9075bc1c26691d00dccfc15bccb11a8a6aea13424d2eab1de835b6a581bce", "e2809fdacbeeccd70a43a9651d6d59b8591a2d35ca0581ef709dd02f17a53367", "34c54f5687fa2807470907a05bd72070c03215505f8dcd1e35eb8c169e02343c", "6eed3cbfb9e9931660dc86c13834a1e24c4e14e547cd66cd2eb1f7a59950d5b6", "b1dd80fb71ed06047ded921e00dc4ad330c92cfd6299a1427423c56b5d8bba73"], // v4; v3; last v2 build; 42c394a, first build with the app path in params
  log: ["8fcda219199793fe05925782cd973175af513834eb5b7d18f39dfe81b5508458", "1435c72b0274a050c127e452cb84659516d025c29d2a605053ef1297563e956f", "004279a5303a2bda886df679cef284433b396ceb7e68132049d91b748d5acb6e", "4c17282a893595cb167387b785554e0bd100990d8b2a14a3fea290d65e306437", "690d6439e24f4dbd523f61c343b12a7276fd7466d9da8df741e5e371b12c4e8e"], // v3; v2; last v1 build; before: an author's newer entry did not replace the older under one key; 42c394a
  media: [],
};

/** The log builds from before conversations left the inbox: only these hold the old DM history. */
export const BEFORE_DM_SPLIT = LEGACY.log.slice(LEGACY.log.indexOf("004279a5303a2bda886df679cef284433b396ceb7e68132049d91b748d5acb6e"));

/** The generations to look `id` up under, newest first. `handles` and Mail sync logs (TASK-053) were first written
 *  under log v2 (b607b0a, 2026-11-20), so nothing older holds them. Only add a log here if no earlier build wrote it. */
export function legacyFor(id: string): string[] {
  if (id.startsWith("feed:")) return LEGACY.feed;
  if (id.startsWith("log:presence/")) return []; // TASK-172: a beat is worth nothing minutes later, never carried
  // Born under log v3: probe v3 and later only (nothing older wrote them).
  if (id.startsWith("log:ftcomments/") || id === "log:people" || id.startsWith("log:notices/")) {
    return LEGACY.log.slice(0, LEGACY.log.indexOf("8fcda219199793fe05925782cd973175af513834eb5b7d18f39dfe81b5508458") + 1);
  }
  if (id !== "log:handles" && !id.startsWith("log:mailbox/")) return LEGACY.log;
  return LEGACY.log.slice(0, LEGACY.log.indexOf("1435c72b0274a050c127e452cb84659516d025c29d2a605053ef1297563e956f") + 1);
}
