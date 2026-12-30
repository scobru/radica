//! Radica log contract: an append-only set of signed entries anyone can add to.
//! Parameters name the log and the app (UTF-8 `radica/<log name>|<app path>`, e.g.
//! `radica/inbox/<pubkey>|/v1/contract/web/<radica key>/`), so an entry signed for one log cannot be replayed into
//! another. An entry is signed by its author's key, or by an app key the author delegated for that app path (Viso),
//! in which case it carries the delegation. What an entry means (a message, a moderation event) is decided by the
//! clients, which know each entry's author for sure.
//!
//! Signed message, v2 (`v: 2` on the entry; must match ui/src/crypto.ts logMsg2): `radica/log/v2|` then each field
//! as `<byte length>:<bytes>`: parameters hex, author, id, ts, BLAKE3 hex of the body, nonce. BLAKE3 of the message
//! needs `POW_BITS` leading zero bits (the nonce is ground for it, cheaply since the body is only hashed once), except
//! for the log's owner. Legacy entries (no `v`) sign, and are checked exactly as before:
//!   radica/log/v1:<parameters hex>:<author>:<id>:<ts>:<body>
//!
//! A log named `<name>/<64-hex key>` belongs to that key. Caps (`MAX_ENTRIES`, `MAX_STATE_BYTES`) keep a full
//! validation under the node's 5 s per call. Past the count cap, a log that belongs to someone, or a chat
//! (`room/`, `dm/`, `community-chat/`), drops others' entries, legacy first then oldest first, never the owner's; any
//! other shared log (communities, receipts, proofs) refuses new entries instead, so a flood can block it but never
//! erase what it holds. On update, entries by others dated more than `MAX_SKEW_MS` past the node clock wait for their
//! time; validation reads no clock, so a state's validity is the same on every node.
//!
//! Merge is a union keyed `<author>:<id>`; the same key with two bodies keeps the larger signature, so every node
//! converges (idempotent, commutative, associative).

use ed25519_dalek::{Signature, VerifyingKey};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use whoiam_delegation::Cert;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Entry {
    pub author: String, // hex pubkey
    pub id: String,
    pub ts: u64,
    pub body: String,
    pub sig: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cert: Option<Cert>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v: Option<u8>, // 2: signed the v2 way; none: legacy
    #[serde(default, skip_serializing_if = "is_zero")]
    pub nonce: u64,
}

fn is_zero(n: &u64) -> bool {
    *n == 0
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct LogState {
    #[serde(default)]
    pub entries: BTreeMap<String, Entry>, // "<author>:<id>" -> entry
}

/// What a peer holds: key -> signature prefix.
pub type Summary = BTreeMap<String, String>;

pub const MAX_BODY: usize = 64 * 1024;
pub const MAX_ID: usize = 100;
pub const MAX_ENTRIES: usize = 10_000; // ~195 µs per entry to validate: ~2 s, against the node's 5 s per call
pub const MAX_PER_AUTHOR_CHAT: usize = 2_000;
pub const MAX_PER_AUTHOR_SHARED: usize = 500;
pub const MAX_PER_AUTHOR_SHARED_BOT: usize = 5_000;
pub const MAX_STATE_BYTES: usize = 38 * 1024 * 1024;
pub const POW_BITS: u32 = 12;
pub const MAX_SKEW_MS: u64 = 10 * 60 * 1000;

/// `<tag>|` then each field as `<byte length>:<bytes>` (same as contract/src/lib.rs `lp`).
pub fn lp(tag: &str, fields: &[&str]) -> String {
    let mut m = format!("{tag}|");
    for f in fields {
        m.push_str(&f.len().to_string());
        m.push(':');
        m.push_str(f);
    }
    m
}

pub fn entry_msg2(params_hex: &str, e: &Entry) -> String {
    let body = blake3::hash(e.body.as_bytes()).to_hex();
    lp("radica/log/v2", &[params_hex, &e.author, &e.id, &e.ts.to_string(), body.as_str(), &e.nonce.to_string()])
}

pub fn pow_bits(msg: &str) -> u32 {
    let mut n = 0;
    for b in blake3::hash(msg.as_bytes()).as_bytes() {
        n += b.leading_zeros();
        if *b != 0 {
            break;
        }
    }
    n
}

fn is_lower_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Allowed authors for `dm/<pkA>:<pkB>` (including Notes `dm/<pk>:<pk>`) and `dm/secret_<pkA>_<pkB>`.
pub fn dm_participants(name: &str) -> Option<[String; 2]> {
    let rest = name.strip_prefix("dm/")?;
    if let Some(pair) = rest.strip_prefix("secret_") {
        let (a, b) = pair.split_once('_')?;
        return (is_lower_hex64(a) && is_lower_hex64(b)).then(|| [a.to_string(), b.to_string()]);
    }
    let (a, b) = rest.split_once(':')?;
    (is_lower_hex64(a) && is_lower_hex64(b)).then(|| [a.to_string(), b.to_string()])
}

/// Whom the log belongs to (a last name segment that is a 64-hex key), optional DM participant ACL,
/// whether others' entries make room past the cap (owned logs and chats) instead of refusing (shared logs),
/// and the per-author cap applied to non-owner authors.
pub struct Kind {
    pub owner: Option<String>,
    pub allowed_authors: Option<[String; 2]>,
    pub evicts: bool,
    pub per_author_cap: Option<usize>,
}

pub fn kind(params_hex: &str) -> Kind {
    let params = hex::decode(params_hex).ok().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    let name = params.split('|').next().unwrap_or("").strip_prefix("radica/").unwrap_or("");
    let last = name.rsplit('/').next().unwrap_or("");
    let owner = (name.contains('/') && is_lower_hex64(last)).then(|| last.to_string());
    let allowed_authors = dm_participants(name);
    let chat = ["room/", "dm/", "community-chat/"].iter().any(|p| name.starts_with(p));
    let evicts = owner.is_some() || chat;
    let per_author_cap = if name.starts_with("dm/") {
        None
    } else if evicts {
        Some(MAX_PER_AUTHOR_CHAT)
    } else if matches!(name, "handles" | "supporter-receipts" | "reports") {
        Some(MAX_PER_AUTHOR_SHARED_BOT)
    } else {
        Some(MAX_PER_AUTHOR_SHARED)
    };
    Kind { owner, allowed_authors, evicts, per_author_cap }
}

fn err(m: &str) -> ContractError {
    ContractError::Other(m.into())
}

pub fn entry_msg(params_hex: &str, e: &Entry) -> String {
    format!("radica/log/v1:{params_hex}:{}:{}:{}:{}", e.author, e.id, e.ts, e.body)
}

pub fn check(params_hex: &str, key: &str, e: &Entry) -> Result<(), ContractError> {
    if key != format!("{}:{}", e.author, e.id) || e.id.is_empty() || e.id.len() > MAX_ID || e.body.len() > MAX_BODY {
        return Err(err("bad entry key or size"));
    }
    let k = kind(params_hex);
    if let Some([a, b]) = &k.allowed_authors {
        if e.author != *a && e.author != *b {
            return Err(err("author is not a DM participant"));
        }
    }
    let is_owner = k.owner.as_deref() == Some(e.author.as_str());
    let msg = match e.v {
        None => {
            if !is_owner {
                return Err(err("non-owner entries must use v2"));
            }
            entry_msg(params_hex, e)
        }
        Some(2) => {
            if !is_lower_hex64(&e.author) {
                return Err(err("v2 authors are lowercase hex"));
            }
            let m = entry_msg2(params_hex, e);
            if !is_owner && pow_bits(&m) < POW_BITS {
                return Err(err("not enough proof of work"));
            }
            m
        }
        Some(_) => return Err(err("unknown signature version")),
    };
    let sig: [u8; 64] = hex::decode(&e.sig).map_err(|_| err("sig not hex"))?.try_into().map_err(|_| err("sig must be 64 bytes"))?;
    let sig = Signature::from_bytes(&sig);
    match &e.cert {
        None => {
            let pk: [u8; 32] = hex::decode(&e.author).map_err(|_| err("author not hex"))?.try_into().map_err(|_| err("author must be 32 bytes"))?;
            VerifyingKey::from_bytes(&pk)
                .map_err(|_| err("bad author key"))?
                .verify_strict(msg.as_bytes(), &sig)
                .map_err(|_| err("bad signature"))
        }
        Some(cert) => {
            let params = String::from_utf8(hex::decode(params_hex).map_err(|_| err("params"))?).map_err(|_| err("params not UTF-8"))?;
            let app = params.rsplit_once('|').map(|(_, app)| app).ok_or_else(|| err("this log takes no delegated signatures"))?;
            let app_key = whoiam_delegation::check(&e.author, app, cert).map_err(|_| err("bad delegation"))?;
            if app_key.is_weak() {
                return Err(err("weak delegated key"));
            }
            app_key.verify_strict(msg.as_bytes(), &sig).map_err(|_| err("bad signature"))
        }
    }
}

/// Drop others' entries dated beyond `now + MAX_SKEW_MS` so a tainted first PUT heals on update.
fn prune_future(k: &Kind, state: &mut LogState, now: u64) {
    let max_ts = now.saturating_add(MAX_SKEW_MS);
    state.entries.retain(|_, e| k.owner.as_deref() == Some(e.author.as_str()) || e.ts <= max_ts);
}

/// Merge `inc` into `state` with no clock: for validation, tests and tools. See `merge_at`.
pub fn merge(params_hex: &str, state: &mut LogState, inc: LogState) -> Result<(), ContractError> {
    merge_at(params_hex, state, inc, u64::MAX / 2)
}

/// Merge `inc` into `state` with configurable caps (used by `merge_at` and fast unit tests).
/// Enforces per-author caps on non-owners by dropping that author's oldest entries (never refusing a valid update),
/// and on global overflow either refuses (shared logs) or evicts fairly by `(is_v2, Reverse(within_author_rank), ts, sig, key)`.
pub fn merge_at_with_caps(
    params_hex: &str,
    state: &mut LogState,
    inc: LogState,
    now: u64,
    max_entries: usize,
    per_author_cap: Option<usize>,
) -> Result<(), ContractError> {
    let k = kind(params_hex);
    prune_future(&k, state, now);
    for (key, e) in inc.entries {
        if k.owner.as_deref() != Some(e.author.as_str()) && e.ts > now.saturating_add(MAX_SKEW_MS) {
            continue;
        }
        if state.entries.get(&key).map_or(true, |cur| (e.ts, &e.sig) > (cur.ts, &cur.sig)) {
            check(params_hex, &key, &e)?;
            state.entries.insert(key, e);
        }
    }
    if let Some(cap) = per_author_cap {
        let mut by_author: BTreeMap<String, Vec<(u64, String, String)>> = BTreeMap::new();
        for (key, e) in &state.entries {
            if k.owner.as_deref() == Some(e.author.as_str()) {
                continue;
            }
            by_author.entry(e.author.clone()).or_default().push((e.ts, e.sig.clone(), key.clone()));
        }
        let mut drop_keys = Vec::new();
        for mut list in by_author.into_values() {
            if list.len() > cap {
                // Sort newest-first: keep `cap` newest, drop the rest.
                list.sort_by(|a, b| (std::cmp::Reverse(a.0), std::cmp::Reverse(a.1.as_str()), std::cmp::Reverse(a.2.as_str())).cmp(&(std::cmp::Reverse(b.0), std::cmp::Reverse(b.1.as_str()), std::cmp::Reverse(b.2.as_str()))));
                for (_, _, key) in list.into_iter().skip(cap) {
                    drop_keys.push(key);
                }
            }
        }
        for key in drop_keys {
            state.entries.remove(&key);
        }
    }
    if state.entries.len() > max_entries {
        if !k.evicts {
            return Err(err("log is full"));
        }
        // Compute each non-owner entry's recency rank `r` within its own author (0 = newest).
        let mut by_author: BTreeMap<String, Vec<(bool, u64, String, String)>> = BTreeMap::new();
        for (key, e) in &state.entries {
            if k.owner.as_deref() == Some(e.author.as_str()) {
                continue;
            }
            by_author.entry(e.author.clone()).or_default().push((e.v.is_some(), e.ts, e.sig.clone(), key.clone()));
        }
        let mut others: Vec<(bool, std::cmp::Reverse<usize>, u64, String, String)> = Vec::new();
        for mut list in by_author.into_values() {
            list.sort_by(|a, b| (std::cmp::Reverse(a.0), std::cmp::Reverse(a.1), std::cmp::Reverse(a.2.as_str()), std::cmp::Reverse(a.3.as_str())).cmp(&(std::cmp::Reverse(b.0), std::cmp::Reverse(b.1), std::cmp::Reverse(b.2.as_str()), std::cmp::Reverse(b.3.as_str()))));
            for (r, (is_v2, ts, sig, key)) in list.into_iter().enumerate() {
                others.push((is_v2, std::cmp::Reverse(r), ts, sig, key));
            }
        }
        // Worst first: legacy before v2, deepest within-author rank before newer ranks, then oldest ts, sig, key.
        others.sort();
        let excess = state.entries.len() - max_entries;
        for (_, _, _, _, key) in others.into_iter().take(excess) {
            state.entries.remove(&key);
        }
    }
    if ser(state)?.len() > MAX_STATE_BYTES {
        return Err(err("log too large"));
    }
    Ok(())
}

/// Merge `inc` into `state`; fails on a forged or oversized entry, or on a shared log that would go past its cap. An
/// entry replaces the one under its key when it is newer (its author signs `ts`, and the key starts with the author,
/// so only they can replace it): an author keeps one entry per key for state that only matters as of now (a read
/// mark, a hidden room). Equal times fall back to the signature, so every peer keeps the same one. Entries by others
/// dated past `now + MAX_SKEW_MS` are left out until then.
pub fn merge_at(params_hex: &str, state: &mut LogState, inc: LogState, now: u64) -> Result<(), ContractError> {
    let cap = kind(params_hex).per_author_cap;
    merge_at_with_caps(params_hex, state, inc, now, MAX_ENTRIES, cap)
}

fn prefix(s: &str) -> String {
    s.chars().take(16).collect()
}

pub fn summarize(s: &LogState) -> Summary {
    s.entries.iter().map(|(k, e)| (k.clone(), prefix(&e.sig))).collect()
}

pub fn delta(s: &LogState, peer: &Summary) -> LogState {
    let have: BTreeSet<(&String, String)> = peer.iter().map(|(k, v)| (k, v.clone())).collect();
    LogState {
        entries: s.entries.iter().filter(|(k, e)| !have.contains(&(*k, prefix(&e.sig)))).map(|(k, e)| (k.clone(), e.clone())).collect(),
    }
}

fn de<T: for<'a> Deserialize<'a> + Default>(b: &[u8]) -> Result<T, ContractError> {
    if b.is_empty() {
        return Ok(T::default());
    }
    serde_json::from_slice(b).map_err(|e| ContractError::Deser(e.to_string()))
}

fn ser<T: Serialize>(v: &T) -> Result<Vec<u8>, ContractError> {
    serde_json::to_vec(v).map_err(|e| ContractError::Deser(e.to_string()))
}

fn now_ms() -> u64 {
    freenet_stdlib::time::now().timestamp_millis().max(0) as u64
}

pub struct RadicaLogContract;

#[contract]
impl ContractInterface for RadicaLogContract {
    fn validate_state(p: Parameters<'static>, state: State<'static>, _r: RelatedContracts<'static>) -> Result<ValidateResult, ContractError> {
        let params = hex::encode(p.as_ref());
        let ok = de::<LogState>(state.as_ref()).is_ok_and(|s| {
            let mut canon = LogState::default();
            merge(&params, &mut canon, s.clone()).is_ok() && canon == s
        });
        Ok(if ok { ValidateResult::Valid } else { ValidateResult::Invalid })
    }

    fn update_state(p: Parameters<'static>, state: State<'static>, data: Vec<UpdateData<'static>>) -> Result<UpdateModification<'static>, ContractError> {
        let params = hex::encode(p.as_ref());
        let now = now_ms();
        let mut cur: LogState = de(state.as_ref())?;
        prune_future(&kind(&params), &mut cur, now);
        for item in data {
            let parts: Vec<Vec<u8>> = match item {
                UpdateData::State(s) => vec![s.as_ref().to_vec()],
                UpdateData::Delta(d) => vec![d.as_ref().to_vec()],
                UpdateData::StateAndDelta { state, delta } => vec![state.as_ref().to_vec(), delta.as_ref().to_vec()],
                _ => return Err(ContractError::InvalidUpdate),
            };
            for part in parts {
                merge_at(&params, &mut cur, de(&part)?, now)?; // keep the reason: the node logs it
            }
        }
        Ok(UpdateModification::valid(State::from(ser(&cur)?)))
    }

    fn summarize_state(_p: Parameters<'static>, state: State<'static>) -> Result<StateSummary<'static>, ContractError> {
        Ok(StateSummary::from(ser(&summarize(&de(state.as_ref())?))?))
    }

    fn get_state_delta(_p: Parameters<'static>, state: State<'static>, summary: StateSummary<'static>) -> Result<StateDelta<'static>, ContractError> {
        let d = delta(&de(state.as_ref())?, &de(summary.as_ref())?);
        Ok(StateDelta::from(if d.entries.is_empty() { vec![] } else { ser(&d)? }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    const P: &str = "7261646963612f74657374"; // "radica/test"

    fn hx(k: &SigningKey) -> String {
        hex::encode(k.verifying_key().as_bytes())
    }
    fn params(name: &str) -> String {
        hex::encode(format!("radica/{name}|/v1/contract/web/Radica1/"))
    }
    /// Legacy v1 entry (only valid for a log's owner now).
    fn entry(k: &SigningKey, id: &str, ts: u64, body: &str, params: &str) -> (String, Entry) {
        let author = hx(k);
        let mut e = Entry { author: author.clone(), id: id.into(), ts, body: body.into(), sig: String::new(), cert: None, v: None, nonce: 0 };
        e.sig = hex::encode(k.sign(entry_msg(params, &e).as_bytes()).to_bytes());
        (format!("{author}:{id}"), e)
    }
    /// A v2 entry; `pow` grinds the nonce.
    fn entry2_body(k: &SigningKey, id: &str, ts: u64, body: &str, params: &str, pow: bool) -> (String, Entry) {
        let mut e = Entry { author: hx(k), id: id.into(), ts, body: body.into(), sig: String::new(), cert: None, v: Some(2), nonce: 0 };
        while pow && pow_bits(&entry_msg2(params, &e)) < POW_BITS {
            e.nonce += 1;
        }
        e.sig = hex::encode(k.sign(entry_msg2(params, &e).as_bytes()).to_bytes());
        (format!("{}:{id}", e.author), e)
    }
    fn entry2(k: &SigningKey, id: &str, ts: u64, params: &str, pow: bool) -> (String, Entry) {
        entry2_body(k, id, ts, "{}", params, pow)
    }
    fn state(es: Vec<(String, Entry)>) -> LogState {
        LogState { entries: es.into_iter().collect() }
    }
    fn merged(parts: &[LogState]) -> LogState {
        let mut s = LogState::default();
        for p in parts {
            merge(P, &mut s, p.clone()).unwrap();
        }
        s
    }

    #[test]
    fn merge_laws_and_delta_path() {
        let (a, b) = (SigningKey::from_bytes(&[1; 32]), SigningKey::from_bytes(&[2; 32]));
        let s = vec![
            state(vec![entry2_body(&a, "1", 1, "hi", P, true), entry2_body(&b, "1", 2, "yo", P, true)]),
            state(vec![entry2_body(&a, "1", 1, "same id, other body", P, true)]),
            state(vec![entry2_body(&b, "2", 3, "{\"type\":\"chat\"}", P, true)]),
        ];
        for x in &s {
            assert_eq!(merged(&[x.clone(), x.clone()]), merged(&[x.clone()]));
            for y in &s {
                assert_eq!(merged(&[x.clone(), y.clone()]), merged(&[y.clone(), x.clone()]));
                for z in &s {
                    assert_eq!(merged(&[merged(&[x.clone(), y.clone()]), z.clone()]), merged(&[x.clone(), merged(&[y.clone(), z.clone()])]));
                }
                let (x, y) = (merged(&[x.clone()]), merged(&[y.clone()]));
                let mut via = x.clone();
                merge(P, &mut via, delta(&y, &summarize(&x))).unwrap();
                assert_eq!(via, merged(&[x.clone(), y.clone()]));
            }
        }
        let all = merged(&s);
        assert!(delta(&all, &summarize(&all)).entries.is_empty());
    }

    #[test]
    fn an_author_s_newer_entry_replaces_the_older_under_one_key() {
        let a = SigningKey::from_bytes(&[1; 32]);
        let old = state(vec![entry2_body(&a, "read:room", 1, "{\"upto\":1}", P, true)]);
        let new = state(vec![entry2_body(&a, "read:room", 2, "{\"upto\":2}", P, true)]);
        for s in [merged(&[old.clone(), new.clone()]), merged(&[new.clone(), old.clone()])] {
            assert_eq!(s.entries.len(), 1);
            assert_eq!(s.entries.values().next().unwrap().ts, 2, "the newer one wins, whatever the order");
        }
        // a peer that has the old one gets the new one through the delta, and keeps one entry
        let mut peer = merged(&[old.clone()]);
        let d = delta(&merged(&[new.clone()]), &summarize(&peer));
        merge(P, &mut peer, d).unwrap();
        assert_eq!(peer, merged(&[new]));
    }

    #[test]
    fn forgeries_and_replays_are_rejected() {
        let (a, b) = (SigningKey::from_bytes(&[1; 32]), SigningKey::from_bytes(&[2; 32]));
        let mut s = LogState::default();
        // signed for another log
        assert!(merge(P, &mut s, state(vec![entry2_body(&a, "1", 1, "x", "6f74686572", true)])).is_err());
        // body changed in transit
        let (k, mut e) = entry2_body(&a, "1", 1, "x", P, true);
        e.body = "y".into();
        assert!(merge(P, &mut s, state(vec![(k, e)])).is_err());
        // stored under someone else's key
        let (_, e) = entry2_body(&a, "1", 1, "x", P, true);
        assert!(merge(P, &mut s, state(vec![(format!("{}:1", hx(&b)), e)])).is_err());
        assert!(s.entries.is_empty());
    }

    #[test]
    fn viso_delegated_entries() {
        let who = SigningKey::from_bytes(&[3; 32]);
        let app_key = SigningKey::from_bytes(&[103; 32]);
        let delegation = |app: &str| {
            let base = format!("http://127.0.0.1:7509{app}");
            let challenge = format!("wd1.{}.n1", hx(&app_key));
            let msg = whoiam_delegation::connect_message(who.verifying_key().as_bytes(), &base, &challenge, 7);
            Cert { base, challenge, ts: 7, sig: hex::encode(who.sign(&msg).to_bytes()) }
        };
        let with_app = hex::encode(format!("radica/inbox/{}|/v1/contract/web/Radica1/", hx(&who)));
        let signed = |params: &str, cert: Cert| {
            let mut e = Entry { author: hx(&who), id: "1".into(), ts: 1, body: "hi".into(), sig: String::new(), cert: Some(cert), v: Some(2), nonce: 0 };
            e.sig = hex::encode(app_key.sign(entry_msg2(params, &e).as_bytes()).to_bytes());
            (format!("{}:1", e.author), e)
        };
        let mut s = LogState::default();
        merge(&with_app, &mut s, state(vec![signed(&with_app, delegation("/v1/contract/web/Radica1/"))])).unwrap();
        // a delegation for another app, or a log without an app path, does not take it
        assert!(merge(&with_app, &mut LogState::default(), state(vec![signed(&with_app, delegation("/v1/contract/web/Other/"))])).is_err());
        assert!(merge(P, &mut LogState::default(), state(vec![signed(P, delegation("/v1/contract/web/Radica1/"))])).is_err());
    }

    // ---- v2 / TASK-148 ----

    fn keys(n: usize) -> Vec<SigningKey> {
        (0..n).map(|i| SigningKey::from_bytes(&{ let mut b = [9u8; 32]; b[..8].copy_from_slice(&(i as u64).to_le_bytes()); b })).collect()
    }

    #[test]
    fn kinds_follow_the_log_name() {
        let pk_a = "aa".repeat(32);
        let pk_b = "bb".repeat(32);
        assert_eq!(kind(&params(&format!("inbox/{pk_a}"))).owner.as_deref(), Some(pk_a.as_str()));
        assert_eq!(kind(&params(&format!("inbox/{pk_a}"))).per_author_cap, Some(MAX_PER_AUTHOR_CHAT));
        let dm = kind(&params(&format!("dm/{pk_a}:{pk_b}")));
        assert!(dm.evicts && dm.owner.is_none() && dm.per_author_cap.is_none());
        assert_eq!(dm.allowed_authors, Some([pk_a.clone(), pk_b.clone()]));
        let sdm = kind(&params(&format!("dm/secret_{pk_a}_{pk_b}")));
        assert_eq!(sdm.allowed_authors, Some([pk_a.clone(), pk_b.clone()]));
        assert!(kind(&params("room/x1")).evicts && kind(&params("community-chat/c_a")).evicts);
        assert_eq!(kind(&params("room/x1")).per_author_cap, Some(MAX_PER_AUTHOR_CHAT));
        let handles = kind(&params("handles"));
        assert!(handles.owner.is_none() && !handles.evicts && handles.per_author_cap == Some(MAX_PER_AUTHOR_SHARED_BOT));
        let shared = kind(&params("communities"));
        assert!(shared.owner.is_none() && !shared.evicts && shared.per_author_cap == Some(MAX_PER_AUTHOR_SHARED));
        assert!(kind(&params(&pk_a)).owner.is_none(), "a bare key is a name, not an owned log");
    }

    #[test]
    fn v2_needs_proof_of_work_except_from_the_owner() {
        let (a, o) = (SigningKey::from_bytes(&[1; 32]), SigningKey::from_bytes(&[2; 32]));
        let p = params("communities");
        merge(&p, &mut LogState::default(), state(vec![entry2(&a, "1", 1, &p, true)])).unwrap();
        let (k, mut lazy) = entry2(&a, "1", 1, &p, false);
        while pow_bits(&entry_msg2(&p, &lazy)) >= POW_BITS {
            lazy.nonce += 1;
        }
        lazy.sig = hex::encode(a.sign(entry_msg2(&p, &lazy).as_bytes()).to_bytes());
        assert!(merge(&p, &mut LogState::default(), state(vec![(k, lazy)])).is_err());
        let mine = params(&format!("inbox/{}", hx(&o)));
        merge(&mine, &mut LogState::default(), state(vec![entry2(&o, "1", 1, &mine, false)])).unwrap();
        // the body is signed through its hash
        let (k, mut e) = entry2(&a, "2", 1, &p, true);
        e.body = "{\"x\":1}".into();
        assert!(merge(&p, &mut LogState::default(), state(vec![(k, e)])).is_err());
    }

    #[test]
    fn non_owner_legacy_v1_rejected() {
        let (o, stranger) = (SigningKey::from_bytes(&[1; 32]), SigningKey::from_bytes(&[2; 32]));
        // Shared log, room, DM, and stranger writing to inbox all reject v1
        let shared = params("handles");
        assert!(merge(&shared, &mut LogState::default(), state(vec![entry(&stranger, "1", 1, "{}", &shared)])).is_err());
        let room = params("room/r1");
        assert!(merge(&room, &mut LogState::default(), state(vec![entry(&stranger, "1", 1, "{}", &room)])).is_err());
        let dm = params(&format!("dm/{}:{}", hx(&o), hx(&stranger)));
        assert!(merge(&dm, &mut LogState::default(), state(vec![entry(&o, "1", 1, "{}", &dm)])).is_err());
        let inbox = params(&format!("inbox/{}", hx(&o)));
        assert!(merge(&inbox, &mut LogState::default(), state(vec![entry(&stranger, "1", 1, "{}", &inbox)])).is_err());
        // Owner legacy v1 on their own owned log remains accepted for carry-forward
        merge(&inbox, &mut LogState::default(), state(vec![entry(&o, "mine", 1, "{}", &inbox)])).unwrap();
    }

    #[test]
    fn dm_acl_enforced_for_dm_secret_and_notes() {
        let (a, b, c) = (SigningKey::from_bytes(&[1; 32]), SigningKey::from_bytes(&[2; 32]), SigningKey::from_bytes(&[3; 32]));
        let (ha, hb) = (hx(&a), hx(&b));
        for name in [format!("dm/{ha}:{hb}"), format!("dm/secret_{ha}_{hb}")] {
            let p = params(&name);
            let mut s = LogState::default();
            merge(&p, &mut s, state(vec![entry2(&a, "1", 1, &p, true), entry2(&b, "2", 2, &p, true)])).unwrap();
            assert!(merge(&p, &mut s, state(vec![entry2(&c, "3", 3, &p, true)])).is_err());
            assert_eq!(s.entries.len(), 2);
        }
        // Notes: only self may write
        let notes = params(&format!("dm/{ha}:{ha}"));
        let mut s = LogState::default();
        merge(&notes, &mut s, state(vec![entry2(&a, "n1", 1, &notes, true)])).unwrap();
        assert!(merge(&notes, &mut s, state(vec![entry2(&b, "n2", 2, &notes, true)])).is_err());
    }

    #[test]
    fn room_fair_eviction_and_per_author_cap_preserve_merge_laws() {
        let (victim, flooder, other) = (SigningKey::from_bytes(&[1; 32]), SigningKey::from_bytes(&[2; 32]), SigningKey::from_bytes(&[3; 32]));
        let p = params("room/r1");
        let v_old = state(vec![entry2(&victim, "v1", 10, &p, true)]);
        let f_batch = state(vec![
            entry2(&flooder, "f1", 100, &p, true),
            entry2(&flooder, "f2", 200, &p, true),
            entry2(&flooder, "f3", 300, &p, true),
            entry2(&flooder, "f4", 400, &p, true),
        ]);
        let o_msg = state(vec![entry2(&other, "o1", 50, &p, true)]);
        let run = |parts: &[LogState]| {
            let mut s = LogState::default();
            for part in parts {
                merge_at_with_caps(&p, &mut s, part.clone(), 1_000, 4, Some(3)).unwrap();
            }
            s
        };
        let r1 = run(&[v_old.clone(), f_batch.clone(), o_msg.clone()]);
        let r2 = run(&[f_batch.clone(), o_msg.clone(), v_old.clone()]);
        let r3 = run(&[o_msg.clone(), v_old.clone(), f_batch.clone()]);
        assert_eq!(r1, r2, "commutativity");
        assert_eq!(r2, r3, "associativity/order independence");
        assert_eq!(run(&[r1.clone(), r1.clone()]), r1, "idempotence");
        assert_eq!(r1.entries.len(), 4);
        assert!(r1.entries.contains_key(&format!("{}:v1", hx(&victim))), "victim's older message survives flooder");
        assert!(r1.entries.contains_key(&format!("{}:o1", hx(&other))), "other's message survives flooder");
        assert!(r1.entries.contains_key(&format!("{}:f4", hx(&flooder))));
        assert!(r1.entries.contains_key(&format!("{}:f3", hx(&flooder))));
        assert!(!r1.entries.contains_key(&format!("{}:f1", hx(&flooder))), "flooder's oldest dropped first");
        assert!(!r1.entries.contains_key(&format!("{}:f2", hx(&flooder))), "flooder's second oldest dropped first");
    }

    #[test]
    fn shared_log_per_author_cap_and_global_refusal() {
        let ks = keys(5);
        let shared = params("communities");
        // Single author past per_author_cap=2 drops their own oldest instead of refusing
        let mut s = LogState::default();
        merge_at_with_caps(&shared, &mut s, state(vec![
            entry2(&ks[0], "1", 10, &shared, true),
            entry2(&ks[0], "2", 20, &shared, true),
            entry2(&ks[0], "3", 30, &shared, true),
        ]), 1_000, 4, Some(2)).unwrap();
        assert_eq!(s.entries.len(), 2);
        assert!(!s.entries.contains_key(&format!("{}:1", hx(&ks[0]))));
        // Multiple authors past global max_entries=4 refuse with "log is full"
        merge_at_with_caps(&shared, &mut s, state(vec![
            entry2(&ks[1], "1", 40, &shared, true),
            entry2(&ks[2], "1", 50, &shared, true),
        ]), 1_000, 4, Some(2)).unwrap();
        assert_eq!(s.entries.len(), 4);
        assert!(merge_at_with_caps(&shared, &mut s.clone(), state(vec![entry2(&ks[3], "1", 60, &shared, true)]), 1_000, 4, Some(2)).is_err());

        // Fast MAX_ENTRIES boundary check without grinding 10,000 PoW nonces (distinct authors stay under per_author_cap)
        let mut full = LogState::default();
        let (_, base) = entry2(&ks[0], "d", 1, &shared, true);
        for i in 0..MAX_ENTRIES {
            let mut d = base.clone();
            d.author = format!("{i:064x}");
            full.entries.insert(format!("{}:d", d.author), d);
        }
        assert!(merge_at(&shared, &mut full, state(vec![entry2(&ks[4], "over", 2, &shared, true)]), 1_000).is_err());
    }

    #[test]
    fn others_cannot_date_ahead() {
        let a = SigningKey::from_bytes(&[1; 32]);
        let p = params("room/x");
        let mut s = LogState::default();
        merge_at(&p, &mut s, state(vec![entry2(&a, "1", 1_000 + MAX_SKEW_MS + 1, &p, true)]), 1_000).unwrap();
        assert!(s.entries.is_empty());
        merge_at(&p, &mut s, state(vec![entry2(&a, "1", 1_000 + MAX_SKEW_MS, &p, true)]), 1_000).unwrap();
        assert_eq!(s.entries.len(), 1);
    }

    #[test]
    fn future_entries_from_first_put_pruned_on_update() {
        let a = SigningKey::from_bytes(&[1; 32]);
        let p = params("room/x");
        let mut s = state(vec![entry2(&a, "fut", 1 << 60, &p, true)]);
        let r = RadicaLogContract::validate_state(Parameters::from(hex::decode(&p).unwrap()), State::from(ser(&s).unwrap()), RelatedContracts::default());
        assert!(matches!(r, Ok(ValidateResult::Valid)));
        // A merge at real `now` prunes existing future entries from `cur`
        let real = entry2(&a, "real", 1_000, &p, true);
        merge_at(&p, &mut s, state(vec![real.clone()]), 1_000).unwrap();
        assert_eq!(s.entries.len(), 1);
        assert!(s.entries.contains_key(&real.0));
        assert!(!s.entries.contains_key(&format!("{}:fut", hx(&a))));
    }

    // Shared vector with ui/tests/crypto.test.ts: change both or neither.
    #[test]
    fn v2_vector_matches_the_ui() {
        let e = Entry { author: "ab".repeat(32), id: "x:1".into(), ts: 5, body: "{}".into(), sig: String::new(), cert: None, v: Some(2), nonce: 7 };
        assert_eq!(entry_msg2("7a", &e), format!("radica/log/v2|2:7a64:{}3:x:11:564:{}1:7", "ab".repeat(32), blake3::hash(b"{}").to_hex()));
    }
}
