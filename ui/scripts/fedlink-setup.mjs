// Connects your own running fedlink bridge to the published Radica (TASK-132): adds Radica's directory log as its
// `radica` source through the bridge's admin API, then prints what to enter in Settings → Fediverse bridge.
//   npm run fedlink:setup [-- --admin-port 8081]
// Safe to re-run: do so after `log.wasm` changes, which moves the directory log to a new id.
import path from "node:path";
import { parseArgs } from "node:util";
import { toBase58 } from "../src/base58.ts";
import { instanceOf } from "../src/contractKey.ts";
import { CURRENT } from "../src/legacy.ts";
import { RADICA_APP_PATH } from "../src/whoiam.ts";
import { adminUrl, approvalMode, ensureRadicaSource, waitForBridge } from "../testnet/fedlink/bridge.mjs";

/** The id of the published Radica's directory log (as `network.ts` addresses it), the contract a bridge mirrors. */
export const productionDirectoryId = () => toBase58(instanceOf(CURRENT.log, new TextEncoder().encode(`radica/directory|${RADICA_APP_PATH}`)));

/** → `{ domain, key, directory, source, mode }`; throws when the bridge does not answer or refuses the source. */
export async function setupFedlink(adminPort, { timeoutMs = 10_000 } = {}) {
  const base = adminUrl({ admin: adminPort });
  const directory = productionDirectoryId();
  const status = await waitForBridge(base, { timeoutMs });
  if (!status.portal) throw new Error("the bridge has no portal, so nobody could claim a handle: set `portal` in fedlink.toml");
  const source = await ensureRadicaSource(base, directory);
  return { domain: status.domain, key: status.bridge_key, directory, source, mode: approvalMode(status) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try {
    const { values } = parseArgs({ options: { "admin-port": { type: "string", default: "8081" } } });
    const r = await setupFedlink(Number(values["admin-port"]));
    console.log(`Radica's directory log ${r.directory}: source ${r.source}
Approval mode: ${r.mode ?? "unknown"} (change it in the bridge's admin UI)

Radica → Settings → Fediverse bridge:
  domain  ${r.domain}
  key     ${r.key}`);
  } catch (e) {
    console.error(`fedlink:setup: ${e.message}`);
    process.exitCode = 1;
  }
}
