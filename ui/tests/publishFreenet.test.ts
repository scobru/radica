// Run with: npm test
// TASK-143: local ws:// -> wss:// TLS bridge (ui/scripts/wss-bridge.mjs) and publish script
// (ui/scripts/publish-freenet.sh) unit + real-TLS integration tests.
// Per TASK-107, TLS certificates and keys are generated ephemerally at runtime via openssl.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import {
  MAX_HEADER_BYTES,
  createWssBridge,
  parseUpstreamUrl,
  rewriteUpgradeHeaders,
} from "../scripts/wss-bridge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLISH_SCRIPT = path.resolve(__dirname, "../scripts/publish-freenet.sh");
const WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

interface EphemeralCert {
  dir: string;
  keyPath: string;
  certPath: string;
  key: Buffer;
  cert: Buffer;
}

/** Generates a fresh self-signed ECDSA P-256 cert + key at runtime via openssl. */
function generateEphemeralCert(cn: string, san: string): EphemeralCert {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "radica-wss-cert-"));
  const keyPath = path.join(dir, "server.key");
  const certPath = path.join(dir, "server.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "1",
      "-subj",
      `/CN=${cn}`,
      "-addext",
      `subjectAltName=${san}`,
    ],
    { stdio: "pipe" },
  );
  return {
    dir,
    keyPath,
    certPath,
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
  };
}

/** Encodes a small RFC 6455 WebSocket frame (unmasked from server, masked from client). */
function encodeWsFrame(opcode: number, payload: Buffer, masked: boolean): Buffer {
  assert.ok(payload.length < 126, "helper expects payload < 126 bytes");
  const headerLen = masked ? 6 : 2;
  const out = Buffer.alloc(headerLen + payload.length);
  out[0] = 0x80 | (opcode & 0x0f);
  out[1] = (masked ? 0x80 : 0x00) | payload.length;
  if (masked) {
    const mask = crypto.randomBytes(4);
    mask.copy(out, 2);
    for (let i = 0; i < payload.length; i++) {
      out[6 + i] = payload[i] ^ mask[i & 3];
    }
  } else {
    payload.copy(out, 2);
  }
  return out;
}

/** Decodes one small RFC 6455 WebSocket frame from `buf`, or returns null if incomplete. */
function decodeWsFrame(buf: Buffer): { opcode: number; payload: Buffer; consumed: number } | null {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  const len = buf[1] & 0x7f;
  assert.ok(len < 126, "helper expects payload < 126 bytes");
  const offset = masked ? 6 : 2;
  if (buf.length < offset + len) return null;
  const payload = Buffer.alloc(len);
  if (masked) {
    const mask = buf.subarray(2, 6);
    for (let i = 0; i < len; i++) {
      payload[i] = buf[offset + i] ^ mask[i & 3];
    }
  } else {
    buf.subarray(offset, offset + len).copy(payload);
  }
  return { opcode, payload, consumed: offset + len };
}

interface CapturedTlsRequest {
  requestLine: string;
  headers: Record<string, string>;
  rawHead: string;
  alpnProtocol: string | false | null;
  servername: string | false | null | undefined;
  framesReceived: Array<{ opcode: number; payload: Buffer }>;
}

/** Starts a local TLS server that speaks HTTP/1.1 WebSocket Upgrade and echoes WS frames. */
async function startEchoTlsWsServer(cert: EphemeralCert) {
  const requests: CapturedTlsRequest[] = [];
  const sockets = new Set<tls.TLSSocket>();

  const server = tls.createServer(
    {
      key: cert.key,
      cert: cert.cert,
      ALPNProtocols: ["http/1.1"],
    },
    (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => {});

      let buf: Buffer = Buffer.alloc(0);
      let upgraded = false;
      let captured: CapturedTlsRequest | null = null;

      const drainFrames = () => {
        while (true) {
          const frame = decodeWsFrame(buf);
          if (!frame) return;
          buf = Buffer.from(buf.subarray(frame.consumed));
          captured!.framesReceived.push({ opcode: frame.opcode, payload: frame.payload });
          // Echo back unmasked with same opcode.
          socket.write(encodeWsFrame(frame.opcode, frame.payload, false));
        }
      };

      socket.on("data", (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        if (!upgraded) {
          const sep = buf.indexOf("\r\n\r\n");
          if (sep === -1) return;
          const rawHead = buf.subarray(0, sep).toString("latin1");
          buf = Buffer.from(buf.subarray(sep + 4));
          const lines = rawHead.split("\r\n");
          const headers: Record<string, string> = {};
          for (let i = 1; i < lines.length; i++) {
            const idx = lines[i].indexOf(":");
            if (idx !== -1) {
              const name = lines[i].slice(0, idx).trim().toLowerCase();
              headers[name] = lines[i].slice(idx + 1).trim();
            }
          }
          captured = {
            requestLine: lines[0],
            headers,
            rawHead,
            alpnProtocol: socket.alpnProtocol,
            servername: socket.servername,
            framesReceived: [],
          };
          requests.push(captured);

          const wsKey = headers["sec-websocket-key"] ?? "";
          const accept = crypto
            .createHash("sha1")
            .update(wsKey + WS_MAGIC)
            .digest("base64");
          socket.write(
            "HTTP/1.1 101 Switching Protocols\r\n" +
              "Upgrade: websocket\r\n" +
              "Connection: Upgrade\r\n" +
              `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
          );
          upgraded = true;
        }
        drainFrames();
      });
    },
  );

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");

  return {
    port: addr.port,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}

/** Reads an HTTP response (until EOF or until CRLFCRLF) from a TCP socket. */
function readUntilClose(socket: net.Socket, timeoutMs = 5000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("timed out waiting for socket close"));
    }, timeoutMs);
    socket.on("data", (c) => parts.push(c));
    socket.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(parts));
    });
  });
}

/** Runs a child command asynchronously and returns exit code, stdout, stderr, and elapsed ms. */
function runCommand(
  cmd: string,
  args: string[],
  env: Record<string, string | undefined>,
): Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; elapsedMs: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const child = spawn(cmd, args, { env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      resolve({ code, signal, stdout, stderr, elapsedMs: Date.now() - start });
    });
  });
}

/** Checks whether a PID is still alive. */
function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

// ---------------------------------------------------------------------------
// 1. parseUpstreamUrl unit tests
// ---------------------------------------------------------------------------

test("parseUpstreamUrl: standard host, ports, base path, trailing slashes, IPv4 and IPv6", () => {
  assert.deepEqual(parseUpstreamUrl("wss://freenet-gateway.scobrudot.dev"), {
    connectHost: "freenet-gateway.scobrudot.dev",
    port: 443,
    hostHeader: "freenet-gateway.scobrudot.dev",
    servername: "freenet-gateway.scobrudot.dev",
    basePath: "",
  });

  assert.deepEqual(parseUpstreamUrl("wss://gateway.example:8443"), {
    connectHost: "gateway.example",
    port: 8443,
    hostHeader: "gateway.example:8443",
    servername: "gateway.example",
    basePath: "",
  });

  // Default wss port 443 is omitted from Host header
  assert.deepEqual(parseUpstreamUrl("wss://gateway.example:443"), {
    connectHost: "gateway.example",
    port: 443,
    hostHeader: "gateway.example",
    servername: "gateway.example",
    basePath: "",
  });

  // Base path & trailing slash normalization
  assert.deepEqual(parseUpstreamUrl("wss://gateway.example/"), {
    connectHost: "gateway.example",
    port: 443,
    hostHeader: "gateway.example",
    servername: "gateway.example",
    basePath: "",
  });
  assert.deepEqual(parseUpstreamUrl("wss://gateway.example:8443/custom/base///"), {
    connectHost: "gateway.example",
    port: 8443,
    hostHeader: "gateway.example:8443",
    servername: "gateway.example",
    basePath: "/custom/base",
  });

  // IPv4 literal: SNI omitted per RFC 6066
  assert.deepEqual(parseUpstreamUrl("wss://127.0.0.1:9443/sub/"), {
    connectHost: "127.0.0.1",
    port: 9443,
    hostHeader: "127.0.0.1:9443",
    servername: undefined,
    basePath: "/sub",
  });

  // IPv6 literal: brackets stripped for connectHost, preserved for Host header, SNI omitted
  assert.deepEqual(parseUpstreamUrl("wss://[::1]:8443/v2/"), {
    connectHost: "::1",
    port: 8443,
    hostHeader: "[::1]:8443",
    servername: undefined,
    basePath: "/v2",
  });
  assert.deepEqual(parseUpstreamUrl("wss://[::1]:443"), {
    connectHost: "::1",
    port: 443,
    hostHeader: "[::1]",
    servername: undefined,
    basePath: "",
  });
});

test("parseUpstreamUrl: rejects non-wss schemes, credentials, query/fragment, empty and invalid URLs", () => {
  const cases: Array<[unknown, RegExp]> = [
    ["", /non-empty/i],
    ["   ", /non-empty/i],
    [null, /non-empty/i],
    [undefined, /non-empty/i],
    ["not-a-url", /invalid upstream url/i],
    ["wss://", /invalid upstream url/i],
    ["ws://gateway.example", /unsupported protocol/i],
    ["https://gateway.example", /unsupported protocol/i],
    ["http://gateway.example", /unsupported protocol/i],
    ["wss://alice:secret@gateway.example", /credentials/i],
    ["wss://alice@gateway.example", /credentials/i],
    ["wss://gateway.example/path?foo=bar", /query|fragment/i],
    ["wss://gateway.example/path#frag", /query|fragment/i],
  ];
  for (const [input, pattern] of cases) {
    assert.throws(() => parseUpstreamUrl(input as string), pattern, `expected throw for ${JSON.stringify(input)}`);
  }
});

// ---------------------------------------------------------------------------
// 2. rewriteUpgradeHeaders unit tests
// ---------------------------------------------------------------------------

test("rewriteUpgradeHeaders: case-insensitive rewrite, duplicate collapse, missing insertion, and raw trailing bytes", () => {
  const trailing = Buffer.from([0x81, 0x85, 0xde, 0xad, 0xbe, 0xef, 0x00, 0xff, 0x42]);

  // Case-insensitive + duplicate Host collapse + non-Host preservation + trailing bytes
  const raw = Buffer.concat([
    Buffer.from(
      "GET /v1/contract/command?encodingProtocol=native HTTP/1.1\r\n" +
        "hOsT : 127.0.0.1:43210\r\n" +
        "Connection: Upgrade\r\n" +
        "HOST: spoofed.invalid\r\n" +
        "Upgrade: websocket\r\n" +
        "Sec-WebSocket-Version: 13\r\n" +
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
      "latin1",
    ),
    trailing,
  ]);
  const res = rewriteUpgradeHeaders(raw, "freenet-gateway.scobrudot.dev");
  assert.equal(
    res.headers.toString("latin1"),
    "GET /v1/contract/command?encodingProtocol=native HTTP/1.1\r\n" +
      "Host: freenet-gateway.scobrudot.dev\r\n" +
      "Connection: Upgrade\r\n" +
      "Upgrade: websocket\r\n" +
      "Sec-WebSocket-Version: 13\r\n" +
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
  );
  assert.deepEqual(res.remainder, trailing);

  // Missing Host header gets appended
  const noHost = Buffer.from("GET /ws HTTP/1.1\r\nUpgrade: websocket\r\n\r\n", "latin1");
  const inserted = rewriteUpgradeHeaders(noHost, "[::1]:8443");
  assert.equal(
    inserted.headers.toString("latin1"),
    "GET /ws HTTP/1.1\r\nUpgrade: websocket\r\nHost: [::1]:8443\r\n\r\n",
  );
  assert.equal(inserted.remainder.length, 0);
});

test("rewriteUpgradeHeaders: rejects invalid request lines, missing terminator, and bad upstreamHost", () => {
  assert.throws(
    () => rewriteUpgradeHeaders(Buffer.from("GET / HTTP/1.1\r\nHost: a\r\n", "latin1"), "up.example"),
    /incomplete/i,
  );
  assert.throws(
    () => rewriteUpgradeHeaders(Buffer.from("GET / HTTP/1.0\r\nHost: a\r\n\r\n", "latin1"), "up.example"),
    /invalid http\/1\.1 request line/i,
  );
  assert.throws(
    () => rewriteUpgradeHeaders(Buffer.from("get / HTTP/1.1\r\nHost: a\r\n\r\n", "latin1"), "up.example"),
    /invalid http\/1\.1 request line/i,
  );
  assert.throws(
    () => rewriteUpgradeHeaders(Buffer.from("MALFORMED\r\nHost: a\r\n\r\n", "latin1"), "up.example"),
    /invalid http\/1\.1 request line/i,
  );
  assert.throws(
    () => rewriteUpgradeHeaders(Buffer.from("GET / HTTP/1.1\r\nHost: a\r\n\r\n", "latin1"), ""),
    /invalid upstream host/i,
  );
  assert.throws(
    () => rewriteUpgradeHeaders(Buffer.from("GET / HTTP/1.1\r\nHost: a\r\n\r\n", "latin1"), "bad\r\nInjected: 1"),
    /invalid upstream host/i,
  );
});

// ---------------------------------------------------------------------------
// 3. createWssBridge integration tests against real local tls.createServer
// ---------------------------------------------------------------------------

test("createWssBridge: real TLS WebSocket upgrade, Host/ALPN/SNI checks, chunked headers, pipelined frames, and reuse", async () => {
  const cert = generateEphemeralCert("localhost", "DNS:localhost,IP:127.0.0.1");
  const tlsServer = await startEchoTlsWsServer(cert);

  try {
    // (a) Hostname upstream: SNI must be "localhost", Host rewritten to "localhost:<port>", ALPN "http/1.1"
    const hostBridge = await createWssBridge(`wss://localhost:${tlsServer.port}/custom/base/`, {
      ca: cert.cert,
      onError: () => {},
    });
    try {
      const listenAddr = hostBridge.server.address();
      assert.ok(listenAddr && typeof listenAddr !== "string");
      assert.equal(listenAddr.address, "127.0.0.1");
      assert.equal(hostBridge.url, `ws://127.0.0.1:${hostBridge.port}/custom/base`);

      // Connection 1: chunked header delivery split across \r\n\r\n + pipelined WebSocket frame
      const wsKey = crypto.randomBytes(16).toString("base64");
      const expectedAccept = crypto
        .createHash("sha1")
        .update(wsKey + WS_MAGIC)
        .digest("base64");
      const firstPayload = Buffer.from("pipelined-hello");
      const secondPayload = Buffer.from([0x01, 0x02, 0xfe, 0xff]);
      const fullHead =
        `GET /custom/base/v1/contract/command?encodingProtocol=native&userToken=tok1 HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${hostBridge.port}\r\n` +
        `Connection: Upgrade\r\n` +
        `Upgrade: websocket\r\n` +
        `Sec-WebSocket-Version: 13\r\n` +
        `Sec-WebSocket-Key: ${wsKey}\r\n\r\n`;

      const sock = net.connect(hostBridge.port, "127.0.0.1");
      await new Promise<void>((res, rej) => {
        sock.once("connect", res);
        sock.once("error", rej);
      });

      // Deliver header in chunks, splitting right inside the trailing \r\n\r\n, with pipelined frame attached
      const split1 = 30;
      const split2 = fullHead.length - 2; // between \r\n and \r\n
      sock.write(Buffer.from(fullHead.slice(0, split1), "latin1"));
      await new Promise((r) => setTimeout(r, 15));
      sock.write(Buffer.from(fullHead.slice(split1, split2), "latin1"));
      await new Promise((r) => setTimeout(r, 15));
      sock.write(
        Buffer.concat([
          Buffer.from(fullHead.slice(split2), "latin1"),
          encodeWsFrame(0x1, firstPayload, true),
        ]),
      );

      let recv: Buffer = Buffer.alloc(0);
      const waitFor = (pred: () => boolean, label: string) =>
        new Promise<void>((resolve, reject) => {
          if (pred()) return resolve();
          const timer = setTimeout(() => reject(new Error(`timeout waiting for ${label}`)), 5000);
          const onData = (d: Buffer) => {
            recv = Buffer.concat([recv, d]);
            if (pred()) {
              clearTimeout(timer);
              sock.off("data", onData);
              resolve();
            }
          };
          sock.on("data", onData);
          sock.once("error", (e) => {
            clearTimeout(timer);
            reject(e);
          });
        });

      await waitFor(() => recv.indexOf("\r\n\r\n") !== -1, "101 upgrade response");
      const sep = recv.indexOf("\r\n\r\n");
      const respHead = recv.subarray(0, sep).toString("latin1");
      recv = Buffer.from(recv.subarray(sep + 4));
      assert.match(respHead, /^HTTP\/1\.1 101 Switching Protocols\r\n/);
      assert.match(respHead, new RegExp(`Sec-WebSocket-Accept: ${expectedAccept.replace(/[+]/g, "\\+")}`));

      // Receive echoed pipelined text frame
      await waitFor(() => decodeWsFrame(recv) !== null, "echoed pipelined frame");
      const echo1 = decodeWsFrame(recv)!;
      recv = Buffer.from(recv.subarray(echo1.consumed));
      assert.equal(echo1.opcode, 0x1);
      assert.deepEqual(echo1.payload, firstPayload);

      // Send a second binary frame after upgrade is established
      sock.write(encodeWsFrame(0x2, secondPayload, true));
      await waitFor(() => decodeWsFrame(recv) !== null, "echoed second frame");
      const echo2 = decodeWsFrame(recv)!;
      assert.equal(echo2.opcode, 0x2);
      assert.deepEqual(echo2.payload, secondPayload);

      sock.destroy();

      assert.equal(tlsServer.requests.length, 1);
      const req1 = tlsServer.requests[0];
      assert.equal(
        req1.requestLine,
        "GET /custom/base/v1/contract/command?encodingProtocol=native&userToken=tok1 HTTP/1.1",
      );
      assert.equal(req1.headers["host"], `localhost:${tlsServer.port}`);
      assert.equal(req1.alpnProtocol, "http/1.1");
      assert.equal(req1.servername, "localhost");
      assert.equal(req1.framesReceived.length, 2);

      // Connection 2 on the same bridge proves reuse across retry attempts
      const sock2 = net.connect(hostBridge.port, "127.0.0.1");
      await new Promise<void>((res, rej) => {
        sock2.once("connect", res);
        sock2.once("error", rej);
      });
      sock2.write(
        `GET /custom/base/retry HTTP/1.1\r\nHost: 127.0.0.1:${hostBridge.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${wsKey}\r\n\r\n`,
      );
      const got101 = await new Promise<string>((resolve, reject) => {
        let acc = "";
        const t = setTimeout(() => reject(new Error("timeout on retry conn")), 5000);
        sock2.on("data", (d) => {
          acc += d.toString("latin1");
          if (acc.includes("\r\n\r\n")) {
            clearTimeout(t);
            resolve(acc);
          }
        });
        sock2.once("error", reject);
      });
      assert.match(got101, /^HTTP\/1\.1 101 Switching Protocols/);
      sock2.destroy();
      assert.equal(tlsServer.requests.length, 2);
    } finally {
      await hostBridge.close();
    }

    // (b) IP literal upstream: SNI must be omitted per RFC 6066, Host rewritten to "127.0.0.1:<port>"
    const ipBridge = await createWssBridge(`wss://127.0.0.1:${tlsServer.port}`, {
      ca: cert.cert,
      onError: () => {},
    });
    try {
      const sock = net.connect(ipBridge.port, "127.0.0.1");
      await new Promise<void>((res, rej) => {
        sock.once("connect", res);
        sock.once("error", rej);
      });
      sock.write(
        `GET /ip-check HTTP/1.1\r\nHost: 127.0.0.1:${ipBridge.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
      );
      const got101 = await new Promise<string>((resolve, reject) => {
        let acc = "";
        const t = setTimeout(() => reject(new Error("timeout on IP conn")), 5000);
        sock.on("data", (d) => {
          acc += d.toString("latin1");
          if (acc.includes("\r\n\r\n")) {
            clearTimeout(t);
            resolve(acc);
          }
        });
        sock.once("error", reject);
      });
      assert.match(got101, /^HTTP\/1\.1 101 Switching Protocols/);
      sock.destroy();

      const ipReq = tlsServer.requests[2];
      assert.equal(ipReq.headers["host"], `127.0.0.1:${tlsServer.port}`);
      assert.equal(ipReq.alpnProtocol, "http/1.1");
      assert.ok(!ipReq.servername, `expected no SNI for IP literal, got ${String(ipReq.servername)}`);
    } finally {
      await ipBridge.close();
    }
  } finally {
    await tlsServer.close();
    fs.rmSync(cert.dir, { recursive: true, force: true });
  }
});

test("createWssBridge: rejects oversized headers (431), invalid request line (400), and idle headers (408)", async () => {
  const cert = generateEphemeralCert("localhost", "DNS:localhost,IP:127.0.0.1");
  const tlsServer = await startEchoTlsWsServer(cert);
  const bridge = await createWssBridge(`wss://localhost:${tlsServer.port}`, {
    ca: cert.cert,
    headerTimeoutMs: 120,
    onError: () => {},
  });

  try {
    // 1. Oversized headers > MAX_HEADER_BYTES -> 431 without touching upstream
    const s431 = net.connect(bridge.port, "127.0.0.1");
    await new Promise<void>((res, rej) => {
      s431.once("connect", res);
      s431.once("error", rej);
    });
    const bigHeader = `GET / HTTP/1.1\r\nX-Pad: ${"A".repeat(MAX_HEADER_BYTES + 64)}\r\n`;
    const p431 = readUntilClose(s431);
    s431.write(bigHeader);
    const resp431 = (await p431).toString("latin1");
    assert.match(resp431, /^HTTP\/1\.1 431 Request Header Fields Too Large\r\n/);

    // 2. Invalid request line -> 400 without touching upstream
    const s400 = net.connect(bridge.port, "127.0.0.1");
    await new Promise<void>((res, rej) => {
      s400.once("connect", res);
      s400.once("error", rej);
    });
    const p400 = readUntilClose(s400);
    s400.write("NOT_A_REQUEST_LINE\r\nHost: x\r\n\r\n");
    const resp400 = (await p400).toString("latin1");
    assert.match(resp400, /^HTTP\/1\.1 400 Bad Request\r\n/);

    // 3. Idle / incomplete headers -> 408 after headerTimeoutMs without touching upstream
    const s408 = net.connect(bridge.port, "127.0.0.1");
    await new Promise<void>((res, rej) => {
      s408.once("connect", res);
      s408.once("error", rej);
    });
    const p408 = readUntilClose(s408);
    s408.write("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n");
    const resp408 = (await p408).toString("latin1");
    assert.match(resp408, /^HTTP\/1\.1 408 Request Timeout\r\n/);

    // None of the rejected connections should have reached the upstream TLS server
    assert.equal(tlsServer.requests.length, 0);
  } finally {
    await bridge.close();
    await tlsServer.close();
    fs.rmSync(cert.dir, { recursive: true, force: true });
  }
});

test("createWssBridge: rejects untrusted self-signed cert (default CA and wrong CA) and hostname mismatch with 502 while staying alive", async () => {
  const serverCert = generateEphemeralCert("localhost", "DNS:localhost,IP:127.0.0.1");
  const wrongHostCert = generateEphemeralCert("other.invalid", "DNS:other.invalid");
  const otherCert = generateEphemeralCert("localhost", "DNS:localhost,IP:127.0.0.1");
  const tlsServer = await startEchoTlsWsServer(serverCert);
  const wrongHostServer = await startEchoTlsWsServer(wrongHostCert);

  const probe502 = async (port: number, label: string) => {
    const sock = net.connect(port, "127.0.0.1");
    await new Promise<void>((res, rej) => {
      sock.once("connect", res);
      sock.once("error", rej);
    });
    const pResp = readUntilClose(sock);
    sock.write(
      `GET /${label} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
    );
    const resp = (await pResp).toString("latin1");
    assert.match(resp, /^HTTP\/1\.1 502 Bad Gateway\r\n/, `${label} should get 502`);
  };

  try {
    // (a) Default system CA store (no `ca` option): self-signed cert must be rejected and bridge stays alive
    const defaultErrors: Array<{ ctx: string; message: string }> = [];
    const defaultBridge = await createWssBridge(`wss://localhost:${tlsServer.port}`, {
      onError: (err: Error, ctx: string) => defaultErrors.push({ ctx, message: err.message }),
    });
    try {
      await probe502(defaultBridge.port, "default-ca-1");
      await probe502(defaultBridge.port, "default-ca-2");
      assert.ok(defaultErrors.length >= 2);
      assert.ok(defaultErrors.every((e) => e.ctx === "upstream"));
    } finally {
      await defaultBridge.close();
    }

    // (b) Explicit `ca` that does not sign `serverCert`
    const wrongCaBridge = await createWssBridge(`wss://localhost:${tlsServer.port}`, {
      ca: otherCert.cert,
      onError: () => {},
    });
    try {
      await probe502(wrongCaBridge.port, "wrong-ca");
    } finally {
      await wrongCaBridge.close();
    }

    // (c) Trusted CA, but cert SAN ("other.invalid") does not match upstream host ("localhost")
    const mismatchBridge = await createWssBridge(`wss://localhost:${wrongHostServer.port}`, {
      ca: wrongHostCert.cert,
      onError: () => {},
    });
    try {
      await probe502(mismatchBridge.port, "hostname-mismatch");
    } finally {
      await mismatchBridge.close();
    }

    assert.equal(tlsServer.requests.length, 0, "untrusted TLS handshake must never deliver HTTP headers");
    assert.equal(wrongHostServer.requests.length, 0, "hostname-mismatched TLS handshake must never deliver HTTP headers");
  } finally {
    await tlsServer.close();
    await wrongHostServer.close();
    fs.rmSync(serverCert.dir, { recursive: true, force: true });
    fs.rmSync(wrongHostCert.dir, { recursive: true, force: true });
    fs.rmSync(otherCert.dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 4. End-to-end ui/scripts/publish-freenet.sh tests with a fake fdev
// ---------------------------------------------------------------------------

/** Creates a fake `fdev` executable script that records invocations, inspects the bridge process, and speaks WS. */
function writeFakeFdev(dir: string, statePath: string, failCount = 0): string {
  const fdevPath = path.join(dir, "fake-fdev");
  const script = `#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const statePath = ${JSON.stringify(statePath)};
const failCount = ${JSON.stringify(failCount)};
const args = process.argv.slice(2);

function loadState() {
  if (!fs.existsSync(statePath)) return { calls: [], attempts: 0 };
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}
function saveState(s) {
  fs.writeFileSync(statePath, JSON.stringify(s, null, 2));
}

function findBridgeProcess(ppid) {
  if (!fs.existsSync("/proc")) return null;
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (pid === process.pid) continue;
    try {
      const cmdline = fs.readFileSync(\`/proc/\${pid}/cmdline\`, "utf8").split("\\0").filter(Boolean);
      if (!cmdline.some((a) => a.includes("wss-bridge.mjs"))) continue;
      const stat = fs.readFileSync(\`/proc/\${pid}/stat\`, "utf8");
      const rparen = stat.lastIndexOf(")");
      const fields = stat.slice(rparen + 2).split(" ");
      const procPpid = Number(fields[1]);
      if (procPpid !== ppid) continue;
      const envRaw = fs.readFileSync(\`/proc/\${pid}/environ\`, "utf8").split("\\0").filter(Boolean);
      const envKeys = envRaw.map((kv) => kv.split("=")[0]);
      return { pid, cmdline, envKeys };
    } catch {
      // process exited or unreadable
    }
  }
  return null;
}

if (args[0] === "website" && args[1] === "list") {
  const xdg = process.env.XDG_CONFIG_HOME;
  const keyFile = path.join(xdg, "freenet", "website-keys", "radica.toml");
  const mode = fs.statSync(keyFile).mode & 0o777;
  const contents = fs.readFileSync(keyFile, "utf8").trim();
  const state = loadState();
  state.listCheck = {
    xdg,
    keyFileMode: mode,
    hasWebsiteKeyEnv: "WEBSITE_KEY" in process.env,
    keyContents: contents,
  };
  saveState(state);
  process.stdout.write("radica " + (process.env.FAKE_FDEV_ADDRESS || "TestRadicaKey123") + "\\n");
  process.exit(0);
}

if (args[0] === "website" && args[1] === "update") {
  const state = loadState();
  state.attempts += 1;
  const attempt = state.attempts;
  const nodeUrl = process.env.FREENET_NODE_URL || "";
  const parsed = new URL(nodeUrl);
  const bridgeProc = findBridgeProcess(process.ppid);

  // If connecting to a real listening port (wss:// bridge test), perform an actual WS Upgrade + frame echo.
  let wsEcho = null;
  if (process.env.FAKE_FDEV_CONNECT === "1") {
    if (parsed.protocol !== "ws:") {
      process.stderr.write("URL error: TLS support not compiled in\\n");
      process.exit(1);
    }
    const port = Number(parsed.port || 80);
    const key = crypto.randomBytes(16).toString("base64");
    const target = parsed.pathname + parsed.search;
    const msg = Buffer.from("fdev-attempt-" + attempt);
    const maskedFrame = Buffer.alloc(6 + msg.length);
    maskedFrame[0] = 0x81;
    maskedFrame[1] = 0x80 | msg.length;
    const mask = crypto.randomBytes(4);
    mask.copy(maskedFrame, 2);
    for (let i = 0; i < msg.length; i++) maskedFrame[6 + i] = msg[i] ^ mask[i & 3];

    wsEcho = await new Promise((resolve, reject) => {
      const sock = net.connect(port, parsed.hostname);
      let buf = Buffer.alloc(0);
      let upgraded = false;
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error("fake-fdev ws timeout"));
      }, 5000);
      sock.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      sock.on("connect", () => {
        sock.write(
          \`GET \${target} HTTP/1.1\\r\\n\` +
            \`Host: \${parsed.host}\\r\\n\` +
            \`Connection: Upgrade\\r\\n\` +
            \`Upgrade: websocket\\r\\n\` +
            \`Sec-WebSocket-Version: 13\\r\\n\` +
            \`Sec-WebSocket-Key: \${key}\\r\\n\\r\\n\`,
        );
      });
      sock.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (!upgraded) {
          const sep = buf.indexOf("\\r\\n\\r\\n");
          if (sep === -1) return;
          const head = buf.subarray(0, sep).toString("latin1");
          if (!head.startsWith("HTTP/1.1 101 ")) {
            clearTimeout(timer);
            sock.destroy();
            reject(new Error("expected 101, got: " + head.split("\\r\\n")[0]));
            return;
          }
          buf = Buffer.from(buf.subarray(sep + 4));
          upgraded = true;
          sock.write(maskedFrame);
        }
        if (upgraded && buf.length >= 2) {
          const len = buf[1] & 0x7f;
          if (buf.length >= 2 + len) {
            clearTimeout(timer);
            const payload = buf.subarray(2, 2 + len).toString("utf8");
            sock.destroy();
            resolve(payload);
          }
        }
      });
    });
  }

  state.calls.push({
    attempt,
    args,
    nodeUrl,
    xdg: process.env.XDG_CONFIG_HOME,
    hasWebsiteKeyEnv: "WEBSITE_KEY" in process.env,
    bridgeProc,
    wsEcho,
  });
  saveState(state);

  if (attempt <= failCount) {
    process.stderr.write("simulated transient publish failure on attempt " + attempt + "\\n");
    process.exit(1);
  }
  process.exit(0);
}

process.stderr.write("unexpected fake-fdev args: " + args.join(" ") + "\\n");
process.exit(2);
`;
  fs.writeFileSync(fdevPath, script, { mode: 0o755 });
  return fdevPath;
}

test("publish-freenet.sh: ws:// gateway bypasses the bridge, strips trailing slashes, and cleans up temp dir", async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "radica-pub-ws-"));
  try {
    const distDir = path.join(workDir, "dist-app");
    fs.mkdirSync(distDir);
    const statePath = path.join(workDir, "state.json");
    const fakeFdev = writeFakeFdev(workDir, statePath, 0);
    const expectedKey = "FakeRadicaAddressWs123";

    const res = await runCommand("bash", [PUBLISH_SCRIPT, distDir, fakeFdev], {
      ...process.env,
      GATEWAY: "ws://127.0.0.1:17509/custom/base///",
      WEBSITE_KEY: "dummy-test-placeholder-content",
      RADICA_KEY: expectedKey,
      FAKE_FDEV_ADDRESS: expectedKey,
      RETRY_DELAY: "0",
    });

    assert.equal(res.code, 0, `expected exit 0, stderr: ${res.stderr}`);
    assert.equal(
      res.stdout.trim(),
      `Radica is at http://127.0.0.1:17509/custom/base/v1/contract/web/${expectedKey}/`,
    );

    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.equal(state.listCheck.hasWebsiteKeyEnv, false);
    assert.equal(state.listCheck.keyFileMode, 0o600);
    assert.equal(state.calls.length, 1);
    assert.equal(state.calls[0].hasWebsiteKeyEnv, false);
    assert.equal(state.calls[0].bridgeProc, null, "ws:// must not start wss-bridge.mjs");
    assert.match(
      state.calls[0].nodeUrl,
      /^ws:\/\/127\.0\.0\.1:17509\/custom\/base\/v1\/contract\/command\?encodingProtocol=native&userToken=[0-9a-f]{64}$/,
    );
    assert.equal(fs.existsSync(state.calls[0].xdg), false, "XDG_CONFIG_HOME temp dir must be removed on exit");
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("publish-freenet.sh: wss:// bridges over real TLS, rewrites Host, isolates bridge env, retries on same bridge, and cleans up", async () => {
  const cert = generateEphemeralCert("localhost", "DNS:localhost,IP:127.0.0.1");
  const tlsServer = await startEchoTlsWsServer(cert);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "radica-pub-wss-"));

  try {
    const distDir = path.join(workDir, "dist-app");
    fs.mkdirSync(distDir);
    const statePath = path.join(workDir, "state.json");
    // Fail attempt 1, succeed on attempt 2 through the same bridge
    const fakeFdev = writeFakeFdev(workDir, statePath, 1);
    const expectedKey = "FakeRadicaAddressWss456";

    const res = await runCommand("bash", [PUBLISH_SCRIPT, distDir, fakeFdev], {
      ...process.env,
      GATEWAY: `wss://localhost:${tlsServer.port}/sub/path/`,
      WEBSITE_KEY: "dummy-test-placeholder-content",
      RADICA_KEY: expectedKey,
      FAKE_FDEV_ADDRESS: expectedKey,
      FAKE_FDEV_CONNECT: "1",
      WSS_BRIDGE_CA_FILE: cert.certPath,
      RETRY_DELAY: "0",
    });

    assert.equal(res.code, 0, `expected exit 0, stderr: ${res.stderr}`);
    assert.match(res.stderr, /Attempt 1 failed\./);
    assert.equal(
      res.stdout.trim(),
      `Radica is at https://localhost:${tlsServer.port}/sub/path/v1/contract/web/${expectedKey}/`,
    );

    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.equal(state.calls.length, 2, "should run attempt 1 then retry attempt 2");

    const [call1, call2] = state.calls;
    assert.equal(call1.hasWebsiteKeyEnv, false);
    assert.equal(call2.hasWebsiteKeyEnv, false);
    assert.equal(call1.wsEcho, "fdev-attempt-1");
    assert.equal(call2.wsEcho, "fdev-attempt-2");

    // Both attempts go through the exact same local bridge URL and bridge PID
    assert.equal(call1.nodeUrl, call2.nodeUrl);
    assert.match(
      call1.nodeUrl,
      /^ws:\/\/127\.0\.0\.1:\d+\/sub\/path\/v1\/contract\/command\?encodingProtocol=native&userToken=[0-9a-f]{64}$/,
    );
    assert.ok(call1.bridgeProc, "expected running wss-bridge.mjs child process");
    assert.ok(call2.bridgeProc, "expected same wss-bridge.mjs child process on retry");
    assert.equal(call1.bridgeProc.pid, call2.bridgeProc.pid, "retry must reuse the same bridge process");

    // Security invariant: bridge env has neither WEBSITE_KEY nor XDG_CONFIG_HOME
    assert.equal(
      call1.bridgeProc.envKeys.includes("WEBSITE_KEY"),
      false,
      "bridge must not inherit WEBSITE_KEY",
    );
    assert.equal(
      call1.bridgeProc.envKeys.includes("XDG_CONFIG_HOME"),
      false,
      "bridge must not inherit XDG_CONFIG_HOME",
    );

    // Real TLS server saw both attempts with rewritten Host, ALPN http/1.1, and SNI "localhost"
    assert.equal(tlsServer.requests.length, 2);
    for (const req of tlsServer.requests) {
      assert.equal(req.headers["host"], `localhost:${tlsServer.port}`);
      assert.equal(req.alpnProtocol, "http/1.1");
      assert.equal(req.servername, "localhost");
      assert.match(
        req.requestLine,
        /^GET \/sub\/path\/v1\/contract\/command\?encodingProtocol=native&userToken=[0-9a-f]{64} HTTP\/1\.1$/,
      );
    }

    // Cleanup invariants: no lingering bridge process and no temp XDG dir after script exits
    assert.equal(isPidAlive(call1.bridgeProc.pid), false, "bridge process must be terminated on exit");
    assert.equal(fs.existsSync(call1.xdg), false, "XDG_CONFIG_HOME temp dir must be removed on exit");
  } finally {
    await tlsServer.close();
    fs.rmSync(cert.dir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("publish-freenet.sh: cleans up bridge and temp dir when all 3 attempts fail", async () => {
  const cert = generateEphemeralCert("localhost", "DNS:localhost,IP:127.0.0.1");
  const tlsServer = await startEchoTlsWsServer(cert);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "radica-pub-exhaust-"));

  try {
    const distDir = path.join(workDir, "dist-app");
    fs.mkdirSync(distDir);
    const statePath = path.join(workDir, "state.json");
    const fakeFdev = writeFakeFdev(workDir, statePath, 3);
    const expectedKey = "FakeRadicaExhaustKey";

    const res = await runCommand("bash", [PUBLISH_SCRIPT, distDir, fakeFdev], {
      ...process.env,
      GATEWAY: `wss://localhost:${tlsServer.port}`,
      WEBSITE_KEY: "dummy-test-placeholder-content",
      RADICA_KEY: expectedKey,
      FAKE_FDEV_ADDRESS: expectedKey,
      FAKE_FDEV_CONNECT: "1",
      WSS_BRIDGE_CA_FILE: cert.certPath,
      RETRY_DELAY: "0",
    });

    assert.equal(res.code, 1);
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.equal(state.calls.length, 3);
    const pid = state.calls[0].bridgeProc.pid;
    assert.equal(state.calls[1].bridgeProc.pid, pid);
    assert.equal(state.calls[2].bridgeProc.pid, pid);
    assert.equal(isPidAlive(pid), false, "bridge process must be terminated after exhausted retries");
    assert.equal(fs.existsSync(state.calls[0].xdg), false, "XDG_CONFIG_HOME temp dir must be removed on failure");
  } finally {
    await tlsServer.close();
    fs.rmSync(cert.dir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("publish-freenet.sh: rejects unsupported schemes and missing hostname cleanly", async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "radica-pub-bad-"));
  try {
    const distDir = path.join(workDir, "dist-app");
    fs.mkdirSync(distDir);
    const fakeFdev = writeFakeFdev(workDir, path.join(workDir, "state.json"), 0);

    for (const [gateway, errRe] of [
      ["https://freenet-gateway.scobrudot.dev", /Unsupported GATEWAY/],
      ["http://127.0.0.1:7509", /Unsupported GATEWAY/],
      ["wss:///", /Unsupported GATEWAY|Invalid GATEWAY/],
      ["wss:///only-a-path", /Invalid GATEWAY.*missing hostname/],
    ] as const) {
      const res = await runCommand("bash", [PUBLISH_SCRIPT, distDir, fakeFdev], {
        ...process.env,
        GATEWAY: gateway,
        WEBSITE_KEY: "dummy-test-placeholder-content",
        RADICA_KEY: "FakeKey",
      });
      assert.notEqual(res.code, 0, `expected non-zero exit for ${gateway}`);
      assert.match(res.stderr, errRe, `unexpected stderr for ${gateway}: ${res.stderr}`);
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("publish-freenet.sh: bridge startup failure (missing NODE) fails quickly without hanging and cleans up", async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "radica-pub-fail-"));
  try {
    const distDir = path.join(workDir, "dist-app");
    fs.mkdirSync(distDir);
    const statePath = path.join(workDir, "state.json");
    const fakeFdev = writeFakeFdev(workDir, statePath, 0);
    const expectedKey = "FakeRadicaStartupFail";

    const res = await runCommand("bash", [PUBLISH_SCRIPT, distDir, fakeFdev], {
      ...process.env,
      GATEWAY: "wss://localhost:443",
      WEBSITE_KEY: "dummy-test-placeholder-content",
      RADICA_KEY: expectedKey,
      FAKE_FDEV_ADDRESS: expectedKey,
      NODE: "/nonexistent/radica-missing-node-binary",
    });

    assert.notEqual(res.code, 0, "expected non-zero exit when NODE is missing");
    assert.match(res.stderr, /Failed to start local wss:\/\/ TLS bridge/);
    assert.ok(res.elapsedMs < 3000, `expected fast failure (<3000ms), took ${res.elapsedMs}ms`);

    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.equal(fs.existsSync(state.listCheck.xdg), false, "XDG_CONFIG_HOME temp dir must be cleaned up on failure");
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
