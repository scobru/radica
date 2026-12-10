// A client for rtc-node's WebSocket protocol (libp2p-rtc's PROTOCOL.md), ported from spore's rtcNode.ts: only what a
// call needs (hello, register, open, live send, reset). Runs in the call window; `node` is the native app's sidecar.

/** A channel to one peer. Events: `message` (detail: Uint8Array), `eof`, `stalled`, `resumed`, `closed`. */
export class RtcChannel extends EventTarget {
  readonly id: number;
  readonly peer: string;
  readonly protocol: string;
  credit = 0;
  closed = false;
  private readonly node: RtcNode;

  constructor(node: RtcNode, id: number, peer: string, protocol: string) {
    super();
    this.node = node;
    this.id = id;
    this.peer = peer;
    this.protocol = protocol;
  }

  /** Sends if the node gave us credit; false when not, and the caller drops it (live media). */
  send(data: Uint8Array): boolean {
    if (this.closed || this.credit === 0) return false;
    const frame = new Uint8Array(4 + data.byteLength);
    new DataView(frame.buffer).setUint32(0, this.id);
    frame.set(data, 4);
    this.credit--;
    this.node.sendFrame(frame);
    return true;
  }

  reset(): void {
    if (!this.closed) this.node.request("reset", { ch: this.id }).catch(() => {});
  }
}

type Pending = { resolve(value: any): void; reject(err: Error): void; map?: (ok: any) => unknown };

/** Event: `close`, the socket to the node is gone. */
export class RtcNode extends EventTarget {
  peerId = "";
  hint = "";
  private ws!: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly channels = new Map<number, RtcChannel>();
  private readonly handlers = new Map<string, (channel: RtcChannel) => void>();

  /** Connects and says hello. `url` carries `?token=…`. */
  static async connect(url: string): Promise<RtcNode> {
    const node = new RtcNode();
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url, "libp2p-rtc.v1");
      ws.binaryType = "arraybuffer";
      node.ws = ws;
      ws.onopen = () => resolve();
      // a refused handshake (wrong token, origin not allowed) may fire only `error`
      ws.onerror = () => reject(new Error("Cannot reach rtc-node"));
      ws.onclose = () => {
        reject(new Error("Cannot reach rtc-node"));
        node.gone();
      };
      ws.onmessage = (e) => node.onMessage(e.data);
    });
    const hello = await node.request<{ peerId: string; hint: string }>("hello", { version: 1 });
    node.peerId = hello.peerId;
    node.hint = hello.hint;
    return node;
  }

  close(): void {
    this.ws.close();
  }

  sendFrame(frame: Uint8Array): void {
    this.ws.send(frame as Uint8Array<ArrayBuffer>);
  }

  /** `map` runs on the reply as it arrives, before any later message is handled. */
  request<T = unknown>(op: string, params: Record<string, unknown> = {}, map?: (ok: any) => T): Promise<T> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, map });
      this.ws.send(JSON.stringify({ id, op, ...params }));
    });
  }

  /** Accepts channels peers open on `protocol`; `onChannel` gets each one. */
  async register(protocol: string, onChannel: (channel: RtcChannel) => void): Promise<void> {
    this.handlers.set(protocol, onChannel);
    await this.request("register", { protocol });
  }

  /** Opens a channel to `peer`; `hint` speeds that up. */
  open(peer: string, protocol: string, hint?: string): Promise<RtcChannel> {
    // created on the reply itself: its credit event can follow before an `await` resumes
    return this.request("open", { peer, protocol, ...(hint ? { hint } : {}) }, ({ ch }) => this.channel(ch, peer, protocol));
  }

  private channel(id: number, peer: string, protocol: string): RtcChannel {
    const channel = new RtcChannel(this, id, peer, protocol);
    this.channels.set(id, channel);
    return channel;
  }

  private closeChannel(channel: RtcChannel): void {
    channel.closed = true;
    this.channels.delete(channel.id);
    channel.dispatchEvent(new Event("closed"));
  }

  private gone(): void {
    for (const { reject } of this.pending.values()) reject(new Error("The connection to rtc-node closed"));
    this.pending.clear();
    for (const channel of [...this.channels.values()]) this.closeChannel(channel);
    this.dispatchEvent(new Event("close"));
  }

  private onMessage(data: ArrayBuffer | string): void {
    if (typeof data !== "string") {
      if (data.byteLength < 4) return;
      const channel = this.channels.get(new DataView(data).getUint32(0));
      channel?.dispatchEvent(new CustomEvent("message", { detail: new Uint8Array(data, 4) }));
      return;
    }
    const msg = JSON.parse(data);
    const waiting = msg.id === undefined ? undefined : this.pending.get(msg.id);
    if (waiting) {
      this.pending.delete(msg.id);
      if (msg.err) waiting.reject(new Error(`rtc-node: ${msg.err.message}`));
      else waiting.resolve(waiting.map ? waiting.map(msg.ok) : msg.ok);
      return;
    }
    if (msg.ev === "incoming") {
      const channel = this.channel(msg.ch, msg.peer, msg.protocol);
      const handler = this.handlers.get(msg.protocol);
      if (handler) handler(channel);
      else channel.reset();
      return;
    }
    if (msg.ev === "hint") this.hint = msg.hint;
    const channel = this.channels.get(msg.ch);
    if (!channel) return;
    if (msg.ev === "credit") channel.credit += msg.messages;
    else if (msg.ev === "eof" || msg.ev === "stalled" || msg.ev === "resumed") channel.dispatchEvent(new Event(msg.ev));
    else if (msg.ev === "closed") this.closeChannel(channel);
  }
}
