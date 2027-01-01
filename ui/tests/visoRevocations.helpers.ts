import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import { blake3 } from "@noble/hashes/blake3.js";
import { cborEncode, type CborValue } from "../src/cbor.ts";
import { canonicalBase, connectMessage, RADICA_APP_PATH, type Cert } from "../src/whoiam.ts";

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));
export const enc = new TextEncoder();
/** The only valid content of a `revoked:` slot. */
export const CONTENT = enc.encode("1");

const le = (n: number, bytes: number) => Uint8Array.from({ length: bytes }, (_, i) => Math.floor(n / 2 ** (8 * i)) & 255);
/** Viso's slot message (common/src/state.rs), written here on its own to check the app's. */
export const slotMsg = (pk: string, name: string, time: number, bytes: Uint8Array) =>
  ed.etc.concatBytes(enc.encode("whoiam-slot-v1"), ed.etc.hexToBytes(pk), le(enc.encode(name).length, 4), enc.encode(name), le(time, 8), blake3(bytes));

/** An identity contract state whose slots are signed by `sk`; `null`: a destroyed persona. */
export function state(sk: Uint8Array, slots: Record<string, [number, Uint8Array]> | null): Uint8Array {
  if (!slots) return cborEncode({ slots: {}, destroyed: { time_ms: 1, sig: new Uint8Array(64) } });
  const owner = ed.etc.bytesToHex(ed.getPublicKey(new Uint8Array(32).fill(7)));
  const out: Record<string, CborValue> = {};
  for (const [name, [time_ms, bytes]] of Object.entries(slots)) out[name] = { time_ms, bytes, sig: ed.sign(slotMsg(owner, name, time_ms, bytes), sk) };
  return cborEncode({ slots: out, destroyed: null });
}

/** Radica's certificate for app key `appPub`, signed by the persona `sk` at `ts`. */
export function canonicalCert(sk: Uint8Array, appPub: string, ts: number): Cert {
  const base = canonicalBase();
  if (!base.endsWith(RADICA_APP_PATH)) throw new Error("tests run as the published app");
  const challenge = `wd1.${appPub}.00`;
  return { base, challenge, ts, sig: ed.etc.bytesToHex(ed.sign(connectMessage(ed.getPublicKey(sk), base, challenge, ts), sk)) };
}
