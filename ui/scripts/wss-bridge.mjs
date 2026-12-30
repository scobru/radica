// Zero-dependency local ws:// -> wss:// TLS bridge for ui/scripts/publish-freenet.sh.
// Pinned fdev builds tokio-tungstenite without TLS support, so it can only open ws:// URLs.
// This helper listens strictly on 127.0.0.1:<ephemeral>, rewrites the HTTP/1.1 Upgrade Host
// header to the upstream gateway's host, and tunnels bytes over verified TLS (rejectUnauthorized: true,
// RFC 6066 SNI, ALPN http/1.1) using Node.js built-ins only.
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { fileURLToPath } from "node:url";

export const MAX_HEADER_BYTES = 16384;
export const DEFAULT_HEADER_TIMEOUT_MS = 10_000;

const HEADER_END = Buffer.from("\r\n\r\n", "latin1");
const REQUEST_LINE_RE = /^[A-Z]+ \S+ HTTP\/1\.1$/;

/**
 * Parses and validates an upstream `wss://` gateway URL.
 * Strips brackets from IPv6 literals for `tls.connect` while preserving them in `hostHeader`,
 * and omits SNI (`servername: undefined`) for IP literals per RFC 6066.
 */
export function parseUpstreamUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    throw new Error("Upstream URL must be a non-empty string");
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch (err) {
    throw new Error(`Invalid upstream URL "${rawUrl}": ${err.message}`);
  }
  if (url.protocol !== "wss:") {
    throw new Error(`Unsupported protocol "${url.protocol}": expected "wss:"`);
  }
  if (!url.hostname) {
    throw new Error("Upstream URL must include a hostname");
  }
  if (url.username || url.password) {
    throw new Error("Upstream URL must not contain credentials");
  }
  if (url.search || url.hash) {
    throw new Error("Upstream URL must not contain query parameters or fragments");
  }

  const connectHost =
    url.hostname.startsWith("[") && url.hostname.endsWith("]")
      ? url.hostname.slice(1, -1)
      : url.hostname;
  if (!connectHost || /[\r\n\s]/.test(connectHost)) {
    throw new Error(`Invalid upstream hostname "${url.hostname}"`);
  }

  const port = url.port === "" ? 443 : Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid upstream port "${url.port}"`);
  }

  const hostHeader = url.host;
  if (!hostHeader || /[\r\n\s]/.test(hostHeader)) {
    throw new Error(`Invalid upstream Host header "${hostHeader}"`);
  }

  const servername = net.isIP(connectHost) ? undefined : connectHost;
  const basePath = url.pathname.replace(/\/+$/, "");

  return {
    connectHost,
    port,
    hostHeader,
    servername,
    basePath,
  };
}

/**
 * Rewrites the HTTP/1.1 Upgrade request head so `Host:` matches `upstreamHost` (case-insensitively,
 * dropping duplicate `Host:` lines or appending one if absent), validating the HTTP/1.1 request line
 * and preserving any raw trailing/pipelined bytes after `\r\n\r\n`. With `userToken`, adds it to the request's
 * query: a hosted node refuses connections without one, and clients such as Hive's git helper cannot send it.
 */
export function rewriteUpgradeHeaders(headBytes, upstreamHost, userToken) {
  if (typeof upstreamHost !== "string" || upstreamHost === "" || /[\r\n\s]/.test(upstreamHost)) {
    throw new Error(`Invalid upstream host "${upstreamHost}"`);
  }

  const buf = Buffer.isBuffer(headBytes)
    ? headBytes
    : headBytes instanceof Uint8Array
      ? Buffer.from(headBytes)
      : Buffer.from(String(headBytes), "latin1");

  const sepIdx = buf.indexOf(HEADER_END);
  if (sepIdx === -1) {
    throw new Error("Incomplete HTTP header block (missing CRLFCRLF terminator)");
  }

  const headerBlock = buf.subarray(0, sepIdx).toString("latin1");
  const lines = headerBlock.split("\r\n");
  let requestLine = lines[0] ?? "";
  if (!REQUEST_LINE_RE.test(requestLine)) {
    throw new Error(`Invalid HTTP/1.1 request line: "${requestLine}"`);
  }

  if (userToken) {
    const [method, target, version] = requestLine.split(" ");
    requestLine = `${method} ${target}${target.includes("?") ? "&" : "?"}userToken=${encodeURIComponent(userToken)} ${version}`;
  }

  const outLines = [requestLine];
  let hostSeen = false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^host\s*:/i.test(line)) {
      if (!hostSeen) {
        outLines.push(`Host: ${upstreamHost}`);
        hostSeen = true;
      }
      // Drop duplicate Host headers.
    } else {
      outLines.push(line);
    }
  }
  if (!hostSeen) {
    outLines.push(`Host: ${upstreamHost}`);
  }

  const headers = Buffer.from(`${outLines.join("\r\n")}\r\n\r\n`, "latin1");
  const remainder = Buffer.from(buf.subarray(sepIdx + HEADER_END.length));
  return { headers, remainder };
}

function respondAndClose(socket, response) {
  if (socket.destroyed) return;
  if (socket.writable && !socket.writableEnded) {
    socket.end(response);
    // Safety net so a peer that ignores FIN cannot linger indefinitely.
    socket.setTimeout(2000, () => socket.destroy());
  } else {
    socket.destroy();
  }
}

/**
 * Starts a loopback (`127.0.0.1:0`) plain-TCP listener that bridges HTTP/1.1 WebSocket Upgrade
 * connections to `rawUrl` over verified TLS (`rejectUnauthorized: true`, SNI, ALPN `http/1.1`).
 */
export async function createWssBridge(rawUrl, options = {}) {
  const upstream = parseUpstreamUrl(rawUrl);
  const ca = options.ca;
  const maxHeaderBytes = options.maxHeaderBytes ?? MAX_HEADER_BYTES;
  const headerTimeoutMs = options.headerTimeoutMs ?? DEFAULT_HEADER_TIMEOUT_MS;
  const onError =
    options.onError ??
    ((err, ctx) => {
      process.stderr.write(`wss-bridge [${ctx}]: ${err?.message ?? String(err)}\n`);
    });

  const activeSockets = new Set();

  const server = net.createServer((client) => {
    activeSockets.add(client);
    client.setNoDelay(true);

    let chunks = [];
    let doneHeaders = false;
    let clientClosed = false;
    let upstreamSocket = null;
    let upstreamConnected = false;
    let clientResponded = false;

    const cleanupTimer = () => {
      if (headerTimer !== null) {
        clearTimeout(headerTimer);
        headerTimer = null;
      }
    };

    let headerTimer = setTimeout(() => {
      headerTimer = null;
      if (doneHeaders || clientClosed) return;
      doneHeaders = true;
      clientClosed = true;
      chunks = [];
      client.removeListener("data", onData);
      clientResponded = true;
      respondAndClose(
        client,
        "HTTP/1.1 408 Request Timeout\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
      );
    }, headerTimeoutMs);

    const onClientError = (err) => {
      cleanupTimer();
      clientClosed = true;
      onError(err, "client");
      if (upstreamSocket && !upstreamSocket.destroyed) {
        upstreamSocket.destroy();
      }
      if (!client.destroyed) {
        client.destroy();
      }
    };

    const onClientEnd = () => {
      if (!doneHeaders) {
        cleanupTimer();
        clientClosed = true;
        chunks = [];
        if (!client.destroyed) client.destroy();
      }
    };

    const onClientClose = () => {
      cleanupTimer();
      clientClosed = true;
      activeSockets.delete(client);
      if (upstreamSocket && !upstreamSocket.destroyed) {
        upstreamSocket.destroy();
      }
    };

    client.on("error", onClientError);
    client.on("end", onClientEnd);
    client.on("close", onClientClose);

    function onData(chunk) {
      if (doneHeaders || clientClosed) return;
      chunks.push(chunk);
      const buf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      const scanLen = Math.min(buf.length, maxHeaderBytes);
      const sepIdx = buf.subarray(0, scanLen).indexOf(HEADER_END);

      if (sepIdx === -1) {
        if (buf.length >= maxHeaderBytes) {
          doneHeaders = true;
          cleanupTimer();
          client.removeListener("data", onData);
          chunks = [];
          clientResponded = true;
          respondAndClose(
            client,
            "HTTP/1.1 431 Request Header Fields Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
          );
        }
        return;
      }

      doneHeaders = true;
      cleanupTimer();
      client.pause();
      client.removeListener("data", onData);
      chunks = [];

      let rewritten;
      try {
        rewritten = rewriteUpgradeHeaders(buf, upstream.hostHeader, options.userToken);
      } catch {
        clientResponded = true;
        respondAndClose(
          client,
          "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
        return;
      }

      const tlsOptions = {
        host: upstream.connectHost,
        port: upstream.port,
        rejectUnauthorized: true,
        ALPNProtocols: ["http/1.1"],
      };
      if (upstream.servername !== undefined) {
        tlsOptions.servername = upstream.servername;
      }
      if (ca !== undefined) {
        tlsOptions.ca = ca;
      }

      upstreamSocket = tls.connect(tlsOptions);
      activeSockets.add(upstreamSocket);
      upstreamSocket.setNoDelay(true);

      upstreamSocket.once("secureConnect", () => {
        if (clientClosed || client.destroyed) {
          upstreamSocket.destroy();
          return;
        }
        upstreamConnected = true;
        const payload =
          rewritten.remainder.length > 0
            ? Buffer.concat([rewritten.headers, rewritten.remainder])
            : rewritten.headers;
        const ok = upstreamSocket.write(payload);
        upstreamSocket.pipe(client);
        if (ok) {
          client.pipe(upstreamSocket);
        } else {
          upstreamSocket.once("drain", () => {
            if (!client.destroyed && !upstreamSocket.destroyed) {
              client.pipe(upstreamSocket);
            }
          });
        }
      });

      upstreamSocket.on("error", (err) => {
        onError(err, "upstream");
        if (!upstreamConnected && !clientResponded && !client.destroyed) {
          clientResponded = true;
          respondAndClose(
            client,
            "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
          );
        } else if (!client.destroyed) {
          client.destroy();
        }
        if (!upstreamSocket.destroyed) {
          upstreamSocket.destroy();
        }
      });

      upstreamSocket.on("close", (hadError) => {
        activeSockets.delete(upstreamSocket);
        if (!upstreamConnected) {
          if (!clientResponded && !client.destroyed) {
            clientResponded = true;
            respondAndClose(
              client,
              "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
          }
          return;
        }
        if (hadError) {
          if (!client.destroyed) client.destroy();
        } else if (!client.destroyed) {
          client.end();
          setTimeout(() => {
            if (!client.destroyed) client.destroy();
          }, 250).unref();
        }
      });
    }

    client.on("data", onData);
  });

  await new Promise((resolve, reject) => {
    const onListenError = (err) => reject(err);
    server.once("error", onListenError);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", onListenError);
      resolve();
    });
  });

  server.on("error", (err) => onError(err, "server"));

  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("Failed to determine bridge listen address");
  }

  const host = "127.0.0.1";
  const port = addr.port;
  const address = `${host}:${port}`;
  const url = `ws://${address}${upstream.basePath}`;

  let closePromise = null;
  function close() {
    if (closePromise) return closePromise;
    closePromise = new Promise((resolve) => {
      for (const sock of activeSockets) {
        sock.destroy();
      }
      activeSockets.clear();
      server.close(() => resolve());
    });
    return closePromise;
  }

  return {
    server,
    host,
    port,
    address,
    url,
    upstream,
    close,
  };
}

function isCliEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

async function runCli() {
  process.stdout.on("error", () => {});

  const args = process.argv.slice(2);
  if (args.length !== 1 || !args[0]) {
    process.stderr.write("usage: node wss-bridge.mjs <wss-url>\n");
    process.exit(2);
  }

  let ca;
  if (process.env.WSS_BRIDGE_CA_FILE) {
    try {
      ca = fs.readFileSync(process.env.WSS_BRIDGE_CA_FILE);
    } catch (err) {
      process.stderr.write(`wss-bridge: failed to read WSS_BRIDGE_CA_FILE: ${err.message}\n`);
      process.exit(1);
    }
  }

  let bridge;
  try {
    bridge = await createWssBridge(args[0], { ca, userToken: process.env.WSS_BRIDGE_USER_TOKEN });
  } catch (err) {
    process.stderr.write(`wss-bridge: ${err.message}\n`);
    process.exit(1);
  }

  process.stdout.write(`${bridge.address}\n`);

  const shutdown = () => {
    bridge.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (isCliEntrypoint()) {
  runCli();
}
