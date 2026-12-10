// TASK-084 phases B and C: libp2p framing and peer-id check, the rtc-node client, mixed webview/rust media and the
// call window's `rust` contract. Sockets, devices, codecs and the DOM are fakes: no rtc-node, camera or window.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { AUDIO_PROTOCOL, VIDEO_PROTOCOL, createCallLibp2p, createPeerGate, packChunk, parseChunk } from "../src/callLibp2p.ts";
import { createCallMedia, sdpHasVideo } from "../src/callMedia.ts";
import { RtcNode, type RtcChannel } from "../src/rtcNode.ts";

const settle = () => new Promise<void>((done) => setImmediate(done));
const g = globalThis as any;

// ---- framing ----

const chunk = (type: "key" | "delta", timestamp: number, data: number[]) =>
  packChunk({ type, timestamp, byteLength: data.length, copyTo: (into) => into.set(data) });

test("calls libp2p: a chunk survives the wire, also from inside a larger buffer", () => {
  for (const type of ["key", "delta"] as const) {
    const wire = chunk(type, 123_456_789, [1, 2, 3]);
    assert.equal(wire.length, 12);
    assert.equal(wire[0], type === "key" ? 1 : 2);
    const framed = new Uint8Array(4 + wire.length); // as rtc-node delivers it, after the channel id
    framed.set(wire, 4);
    const got = parseChunk(framed.subarray(4))!;
    assert.deepEqual([got.type, got.timestamp, [...got.data]], [type, 123_456_789, [1, 2, 3]]);
  }
});

test("calls libp2p: wrong type, empty, oversized or unusable chunks are dropped", () => {
  const ok = chunk("key", 1, [9]);
  assert.equal(parseChunk(new Uint8Array(0)), null);
  assert.equal(parseChunk(ok.subarray(0, 9)), null, "header only");
  for (const type of [0, 3, 255]) {
    const bad = ok.slice();
    bad[0] = type;
    assert.equal(parseChunk(bad), null, `type ${type}`);
  }
  for (const ts of [NaN, Infinity, -Infinity, 2 ** 53, 1e300]) assert.equal(parseChunk(chunk("key", ts, [9])), null, `ts ${ts}`);
  const max = new Uint8Array(512 * 1024);
  max[0] = 1;
  assert.ok(parseChunk(max));
  const over = new Uint8Array(512 * 1024 + 1);
  over[0] = 1;
  assert.equal(parseChunk(over), null);
});

// ---- peer-id check ----

const fakeChannel = (peer: string) => ({ peer, resets: 0, reset() { this.resets++; } });

test("calls libp2p: only the PeerId of the sealed signal gets through, held until it is known", () => {
  const accepted: string[] = [];
  const gate = createPeerGate<ReturnType<typeof fakeChannel>>((c) => accepted.push(c.peer));
  const [early, stranger] = [fakeChannel("bob"), fakeChannel("eve")];
  gate.offer(early);
  gate.offer(stranger);
  assert.deepEqual([accepted, early.resets, stranger.resets], [[], 0, 0]);
  gate.verify("bob");
  assert.deepEqual([accepted, early.resets, stranger.resets], [["bob"], 0, 1]);
  const [late, other] = [fakeChannel("bob"), fakeChannel("eve")];
  gate.offer(late);
  gate.offer(other);
  assert.deepEqual([accepted, other.resets], [["bob", "bob"], 1]);
});

test("calls libp2p: unverified channels held are capped, and an empty PeerId lets nobody in", () => {
  const accepted: string[] = [];
  const gate = createPeerGate<ReturnType<typeof fakeChannel>>((c) => accepted.push(c.peer));
  const channels = Array.from({ length: 10 }, () => fakeChannel("bob"));
  channels.forEach(gate.offer);
  assert.deepEqual(channels.map((c) => c.resets), [0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
  gate.verify("");
  const unnamed = fakeChannel("");
  gate.offer(unnamed);
  assert.deepEqual(accepted, []);
});

// ---- rtc-node client ----

/** rtc-node's side of the WebSocket: answers requests, and `say` / `frame` push events and data. */
class FakeSocket {
  static last: FakeSocket;
  static refuse = false;
  url: string;
  protocol: string;
  requests: any[] = [];
  frames: Uint8Array[] = [];
  closed = false;
  failOpens = 0;
  private channels = 0;
  onopen?: () => void;
  onerror?: () => void;
  onclose?: () => void;
  onmessage?: (e: { data: unknown }) => void;

  constructor(url: string, protocol: string) {
    this.url = url;
    this.protocol = protocol;
    FakeSocket.last = this;
    queueMicrotask(() => (FakeSocket.refuse ? this.onerror?.() : this.onopen?.()));
  }
  send(data: string | Uint8Array) {
    if (typeof data !== "string") return void this.frames.push(data);
    const m = JSON.parse(data);
    this.requests.push(m);
    let reply: object = { ok: {} };
    if (m.op === "hello") reply = { ok: { peerId: "me", hint: "my-hint" } };
    if (m.op === "open") reply = this.failOpens-- > 0 ? { err: { message: "no route" } } : { ok: { ch: ++this.channels } };
    queueMicrotask(() => this.say({ id: m.id, ...reply }));
  }
  say(msg: object) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  frame(ch: number, body: Uint8Array) {
    const bytes = new Uint8Array(4 + body.length);
    new DataView(bytes.buffer).setUint32(0, ch);
    bytes.set(body, 4);
    this.onmessage?.({ data: bytes.buffer });
  }
  close() {
    this.closed = true;
    this.onclose?.();
  }
  resets = () => this.requests.filter((r) => r.op === "reset").map((r) => r.ch);
}
g.WebSocket = FakeSocket;

test("calls libp2p: rtc-node client routes channels, spends credit and fails what is pending", async () => {
  const node = await RtcNode.connect("ws://127.0.0.1:1/v1?token=t");
  const ws = FakeSocket.last;
  assert.deepEqual([ws.url, ws.protocol, node.peerId, node.hint], ["ws://127.0.0.1:1/v1?token=t", "libp2p-rtc.v1", "me", "my-hint"]);

  const incoming: RtcChannel[] = [];
  await node.register("/p", (c) => incoming.push(c));
  ws.say({ ev: "incoming", ch: 7, peer: "bob", protocol: "/p" });
  ws.say({ ev: "incoming", ch: 8, peer: "bob", protocol: "/unknown" });
  assert.deepEqual([incoming.length, ws.resets()], [1, [8]]);

  const got: number[][] = [];
  incoming[0].addEventListener("message", (e) => got.push([...(e as CustomEvent<Uint8Array>).detail]));
  ws.onmessage!({ data: new Uint8Array([1, 2, 3]).buffer }); // too short for a channel id
  ws.frame(99, new Uint8Array([5]));
  ws.frame(7, new Uint8Array([4, 2]));
  assert.deepEqual(got, [[4, 2]]);

  const out = await node.open("bob", "/p");
  assert.equal(out.send(new Uint8Array([1])), false, "no credit yet");
  ws.say({ ev: "credit", ch: out.id, messages: 1 });
  assert.equal(out.send(new Uint8Array([1])), true);
  assert.equal(out.send(new Uint8Array([1])), false, "credit spent");
  assert.deepEqual([...ws.frames[0]], [0, 0, 0, out.id, 1]);

  const events: string[] = [];
  for (const e of ["closed", "eof"]) out.addEventListener(e, () => events.push(e));
  node.addEventListener("close", () => events.push("node"));
  ws.say({ ev: "eof", ch: out.id });
  const pending = node.request("slow");
  ws.onclose!();
  await assert.rejects(pending, /closed/);
  assert.deepEqual([events, out.closed, out.send(new Uint8Array([1]))], [["eof", "closed", "node"], true, false]);
});

test("calls libp2p: a node that refuses the socket is an error", async () => {
  FakeSocket.refuse = true;
  await assert.rejects(RtcNode.connect("ws://127.0.0.1:1/v1?token=bad"), /Cannot reach rtc-node/);
  FakeSocket.refuse = false;
});

// ---- libp2p media: who is heard ----

const decoded: number[][] = [];
const stopped: string[] = [];
class FakeStream {
  tracks: any[] = [];
  addTrack(t: any) { this.tracks.push(t); }
  removeTrack(t: any) { this.tracks = this.tracks.filter((x) => x !== t); }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === "audio"); }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === "video"); }
}
g.MediaStream = FakeStream;
let captured: MediaStreamConstraints[] = [];
let withTracks = false;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    mediaDevices: {
      getUserMedia: async (c: MediaStreamConstraints) => {
        captured.push(c);
        const s = new FakeStream();
        // libp2p tests keep no tracks, so there is nothing to encode
        if (withTracks)
          for (const kind of c.video ? ["audio", "video"] : ["audio"]) s.addTrack({ kind, enabled: true, stop: () => stopped.push(kind) });
        return s;
      },
    },
  },
});
g.AudioContext = class {
  currentTime = 0;
  async resume() {}
  async close() {}
  createMediaStreamDestination() {
    const stream = new FakeStream();
    stream.addTrack({ kind: "audio" });
    return { stream };
  }
};
g.AudioDecoder = class {
  state = "unconfigured";
  configure() { this.state = "configured"; }
  decode(c: { data: Uint8Array }) { decoded.push([...c.data]); }
  close() { this.state = "closed"; }
};
g.EncodedAudioChunk = class {
  data: Uint8Array;
  constructor(init: { data: Uint8Array }) { this.data = init.data; }
};

function libp2pMedia(t: TestContext) {
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  decoded.length = 0;
  captured = [];
  withTracks = false;
  const states: string[] = [];
  let remotes = 0;
  const media = createCallLibp2p("ws://127.0.0.1:1/v1?token=t", { onState: (s) => states.push(s), onRemoteStream: () => remotes++ });
  const opens = () => FakeSocket.last.requests.filter((r) => r.op === "open").map(({ peer, protocol, hint }) => ({ peer, protocol, hint }));
  const incoming = (ch: number, peer: string, protocol = AUDIO_PROTOCOL) => FakeSocket.last.say({ ev: "incoming", ch, peer, protocol });
  return { media, states, remotes: () => remotes, opens, incoming };
}

test("calls libp2p: the callee hears only the caller named in the invite", async (t) => {
  const m = libp2pMedia(t);
  assert.deepEqual(await m.media.answer("audio", { p2p: { peerId: "caller", hint: "h" } }), { p2p: { peerId: "me", hint: "my-hint" } });
  await settle();
  const ws = FakeSocket.last;
  assert.deepEqual(ws.requests.filter((r) => r.op === "register").map((r) => r.protocol), [VIDEO_PROTOCOL, AUDIO_PROTOCOL]);
  assert.deepEqual(m.opens(), [{ peer: "caller", protocol: AUDIO_PROTOCOL, hint: "h" }], "audio only: no video channel");

  m.incoming(50, "stranger");
  m.incoming(51, "caller", VIDEO_PROTOCOL); // video in a voice call
  assert.deepEqual([ws.resets(), m.states], [[50, 51], []]);
  m.incoming(52, "caller");
  assert.deepEqual([m.states, m.remotes()], [["connected"], 1]);

  ws.frame(50, chunk("key", 1, [6, 6]));
  ws.frame(52, new Uint8Array([3, 0, 0, 0, 0, 0, 0, 0, 0, 7])); // unknown chunk type
  ws.frame(52, chunk("key", 1, [5, 5]));
  assert.deepEqual(decoded, [[5, 5]]);

  ws.say({ ev: "closed", ch: 52 });
  assert.deepEqual(m.states, ["connected", "disconnected"]);
  t.mock.timers.tick(15_000);
  assert.deepEqual(m.states, ["connected", "disconnected", "failed"]);

  m.media.close();
  assert.equal(ws.closed, true, "the socket to rtc-node is closed");
});

test("calls libp2p: the caller holds channels until the answer names the callee", async (t) => {
  const m = libp2pMedia(t);
  await m.media.offer("audio");
  m.incoming(60, "callee");
  m.incoming(61, "stranger");
  assert.deepEqual([FakeSocket.last.resets(), m.states, m.opens()], [[], [], []]);
  FakeSocket.last.failOpens = 1;
  await m.media.accept({ p2p: { peerId: "callee", hint: "h" } });
  assert.deepEqual([FakeSocket.last.resets(), m.states], [[61], ["connected"]]);
  await settle();
  t.mock.timers.tick(2000); // the first open failed: again, without the hint
  await settle();
  assert.deepEqual(m.opens().map((o) => [o.peer, o.hint]), [["callee", "h"], ["callee", undefined]]);
  m.media.close();
});

test("calls libp2p: no offer or answer without a PeerId, and no devices after hang up", async (t) => {
  const m = libp2pMedia(t);
  await assert.rejects(m.media.answer("audio", { sdp: "o" }), /no offer/);
  await assert.rejects(m.media.accept({ p2p: { peerId: "p", hint: "" } }), /no answer/);
  assert.equal(captured.length, 0, "no device was opened");
  m.media.close();
  await assert.rejects(m.media.offer("audio"), /ended/);
});

// ---- webview side of a call with a rust device ----

const SDP_AUDIO = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const SDP_VIDEO = `${SDP_AUDIO}m=video 9 UDP/TLS/RTP/SAVPF 96\r\n`;
const SDP_REFUSED = `${SDP_AUDIO}m=video 0 UDP/TLS/RTP/SAVPF 96\r\n`;

test("calls rust: a refused or absent video line means no video", () => {
  assert.equal(sdpHasVideo(SDP_VIDEO), true);
  assert.equal(sdpHasVideo(SDP_AUDIO), false);
  assert.equal(sdpHasVideo(SDP_REFUSED), false);
});

test("calls rust: a webview video call with an audio-only peer releases the camera", async () => {
  g.RTCPeerConnection = class {
    iceGatheringState = "complete";
    localDescription: unknown;
    addTrack() {}
    async createOffer() { return { type: "offer", sdp: SDP_VIDEO }; }
    async createAnswer() { return { type: "answer", sdp: SDP_AUDIO }; }
    async setLocalDescription(d: unknown) { this.localDescription = d; }
    async setRemoteDescription() {}
    close() {}
  };
  const deps = { onState: () => {}, onRemoteStream: () => {} };
  withTracks = true;

  const caller = createCallMedia(deps);
  await caller.offer("video");
  assert.equal(caller.audioOnly, false);
  stopped.length = 0;
  await caller.accept({ sdp: SDP_REFUSED });
  assert.deepEqual([stopped, caller.audioOnly, caller.localStream!.getVideoTracks().length], [["video"], true, 0]);
  caller.close();
  assert.deepEqual(stopped, ["video", "audio"]);

  captured = [];
  const callee = createCallMedia(deps);
  await callee.answer("video", { sdp: SDP_AUDIO });
  assert.deepEqual([captured[0].video, callee.audioOnly], [false, true], "the camera never turns on");
  callee.close();
  withTracks = false;
});

// ---- the call window with the `rust` backend ----

test("calls rust: the window is controls only", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const elements = new Map<string, any>();
  const element = () => ({
    hidden: true, textContent: "", dataset: {} as Record<string, string>, attrs: {} as Record<string, string>, listeners: {} as Record<string, () => void>,
    classList: { add() {}, remove() {} },
    getAttribute(n: string) { return this.attrs[n] ?? null; },
    setAttribute(n: string, v: string) { this.attrs[n] = v; },
    addEventListener(type: string, f: () => void) { this.listeners[type] = f; },
  });
  const $ = (id: string) => elements.get(id) ?? elements.set(id, element()).get(id);
  const posted: any[] = [];
  g.document = { getElementById: (id: string) => $(id.replace("call-", "")), documentElement: element() };
  g.window = {
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    ipc: { postMessage: (m: string) => posted.push(JSON.parse(m.replace(/^cw:/, ""))) },
  };
  captured = [];
  await import("../src/callWindow.ts");
  const take = () => posted.splice(0);
  assert.deepEqual(take(), [{ v: 1, ev: "ready" }]);

  const call = "1".repeat(32);
  g.window.radicaCall({ v: 1, op: "open", call, role: "callee", media: "audio", backend: "rust", peer: { key: "k", name: "Bob" }, offer: "o" });
  assert.deepEqual([$("name").textContent, $("accept").hidden, $("audio-only").hidden, $("camera").hidden], ["Bob", false, false, true]);
  assert.deepEqual(take(), [], "nothing happens before Accept");

  $("accept").listeners.click();
  $("mute").listeners.click();
  $("mute").listeners.click();
  assert.deepEqual(take(), [
    { v: 1, call, ev: "accept" },
    { v: 1, call, ev: "mute", on: true },
    { v: 1, call, ev: "mute", on: false },
  ]);
  assert.equal(captured.length, 0, "the host holds the microphone, not the webview");

  g.window.radicaCall({ v: 1, op: "state", call, state: "connected" });
  assert.equal($("status").textContent, "Connected");
  g.window.radicaCall({ v: 1, op: "state", call, state: "failed", message: "No microphone was found" });
  assert.deepEqual([$("status").textContent, $("mute").hidden, $("hangup").hidden], ["No microphone was found", true, true]);
  assert.deepEqual(take(), [], "the host tells the page itself");
});
