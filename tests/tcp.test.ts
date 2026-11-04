// Phase 08 transport: the phone transport adapter over REAL TCP sockets (Node's `net` module on 127.0.0.1, which has the
// same shape as react-native-tcp-socket). Full two-phone sessions over TCP are in twodevices.test.ts.
// This does NOT test the React Native native module, Wi-Fi, or two phones.
import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";

import { SCHEMA_VERSION } from "../src/data/schema";
import { LineFramer } from "../src/sync/framing";
import { MAX_FRAME_CHARS } from "../src/sync/secureChannel";
import { SyncSession, parseQr, type SyncDeps } from "../src/sync/session";
import { createTcpTransport, type TcpModule } from "../src/sync/tcpTransport";
import type { Snapshot } from "../src/sync/transfer";

const tcp = net as unknown as TcpModule;
const empty: Snapshot = { RESCUER: [], INCIDENT: [], VICTIM: [], SUPPLY: [] };
const waitFor = async (condition: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
const session = (role: "host" | "guest", transport: ReturnType<typeof createTcpTransport>, extra: Partial<SyncDeps> = {}) =>
  new SyncSession({
    role,
    listener: role === "host" ? transport.listener : undefined,
    connector: role === "guest" ? transport.connector : undefined,
    deviceId: role === "host" ? "host-device-0001" : "guest-device-0001",
    deviceName: "Phone",
    schemaVersion: SCHEMA_VERSION,
    getSnapshot: async () => empty,
    getBases: async () => new Map(),
    ...extra,
  });

test("framer: frames split across chunks, joined chunks, blank lines, CRLF and an oversize line", () => {
  const framer = new LineFramer();
  assert.deepEqual(framer.push("abc"), []);
  assert.deepEqual(framer.push("def\nghi"), ["abcdef"]);
  assert.deepEqual(framer.push("\n\n\njkl\r\nmno\n"), ["ghi", "jkl", "mno"]);
  assert.deepEqual(new LineFramer().push("one\ntwo\nthree\n"), ["one", "two", "three"]);
  assert.equal(new LineFramer().push("x".repeat(MAX_FRAME_CHARS + 1)), null, "a line with no end and too long is refused");
});

test("TCP: an unknown program speaking to the port is dropped and the session survives", async () => {
  const transport = createTcpTransport(tcp, { getLocalAddress: async () => "127.0.0.1" });
  const host = session("host", transport, { helloTimeoutMs: 2000 });
  await host.start();
  const qr = parseQr(host.qrText!);
  assert.ok(qr.ok && qr.data.port >= 49152);
  if (!qr.ok) return;
  await new Promise<void>((resolve) => {
    const stranger = net.createConnection({ host: qr.data.host, port: qr.data.port }, () => {
      stranger.write("GET / HTTP/1.1\r\n\r\n" + "garbage\n");
    });
    stranger.on("close", () => resolve());
    stranger.on("error", () => resolve());
    setTimeout(resolve, 1500);
  });
  assert.equal(host.state, "waiting", "the stranger did not end the session");
  await host.cancel();
  assert.equal(host.state, "cancelled");
  await assert.rejects(transport.connector.connect(qr.data.host, qr.data.port), "the port is closed after the session");
});

test("TCP: no Wi-Fi address, an unreachable host and an expired session are reported without hanging", async () => {
  const offline = createTcpTransport(tcp, { getLocalAddress: async () => null });
  const noWifi = session("host", offline);
  await noWifi.start();
  assert.equal(noWifi.state, "failed");
  assert.equal(noWifi.errorCode, "listen-failed");
  assert.match(noWifi.errorDetail ?? "", /no-wifi-address/, "the screen can show why sharing did not start");

  const free = await new Promise<number>((resolve) => {
    const probe = net.createServer().listen({ port: 0, host: "127.0.0.1" }, () => {
      const port = (probe.address() as net.AddressInfo).port;
      probe.close(() => resolve(port));
    });
  });
  const transport = createTcpTransport(tcp, { getLocalAddress: async () => "127.0.0.1", connectTimeoutMs: 1500 });
  const lonely = session("guest", transport);
  const started = Date.now();
  await lonely.start({ sessionId: "session-0001", senderDeviceId: "host-device-0001", host: "127.0.0.1", port: free, secret: new Uint8Array(32), expiresAt: new Date(Date.now() + 60_000).toISOString() });
  assert.equal(lonely.state, "failed");
  assert.equal(lonely.errorCode, "unreachable");
  assert.ok(Date.now() - started < 3000);

  const shortLived = session("host", transport, { ttlMs: 80 });
  await shortLived.start();
  const qr = parseQr(shortLived.qrText!);
  assert.ok(qr.ok);
  await waitFor(() => shortLived.state === "expired");
  if (qr.ok) await assert.rejects(transport.connector.connect(qr.data.host, qr.data.port), "the port is closed after expiry");
});
