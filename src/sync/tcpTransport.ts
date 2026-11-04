import { LineFramer } from "./framing";
import type { FrameConnection, FrameConnector, FrameListener, Transport } from "./transport";

// The phone transport: frames as lines of text over a plain TCP connection on the local network.
// It is written against a tiny interface that both `react-native-tcp-socket` (on the phone) and
// Node's own `net` module (in the tests) satisfy, so the same code is exercised on real sockets in tests.
// Plain TCP is not encrypted by itself: every frame is already encrypted by secureChannel.

export type TcpSocketLike = {
  write(data: string): unknown;
  destroy(): unknown;
  setEncoding?(encoding: string): unknown;
  on(event: string, handler: (...args: any[]) => void): unknown;
};
export type TcpServerLike = {
  listen(options: { port: number; host: string }, callback?: () => void): unknown;
  close(callback?: () => void): unknown;
  on(event: string, handler: (...args: any[]) => void): unknown;
};
export type TcpModule = {
  createServer(connectionListener: (socket: TcpSocketLike) => void): TcpServerLike;
  createConnection(options: { host: string; port: number }, callback?: () => void): TcpSocketLike;
};

export type TcpOptions = {
  // The phone's Wi-Fi address as the other phone should reach it, or null if there is none.
  getLocalAddress: () => Promise<string | null>;
  connectTimeoutMs?: number;
  // Test seam: fixed port instead of a random one.
  fixedPort?: number;
  bindHost?: string;
};

// Short, safe text about a failure (never any record data) so a person can report it.
function describe(problem: unknown): string {
  const text = problem instanceof Error ? problem.message : typeof problem === "string" ? problem : JSON.stringify(problem);
  return String(text ?? "unknown").slice(0, 160);
}

const FIRST_PORT = 49152;
const PORT_COUNT = 16000;
const LISTEN_ATTEMPTS = 5;

function wrap(socket: TcpSocketLike): FrameConnection {
  const framer = new LineFramer();
  let frameHandler: ((frame: string) => void) | null = null;
  let closeHandler: (() => void) | null = null;
  let closed = false;
  const early: string[] = [];

  const markClosed = () => {
    if (closed) return;
    closed = true;
    closeHandler?.();
  };
  socket.setEncoding?.("utf8");
  socket.on("data", (data: unknown) => {
    const frames = framer.push(typeof data === "string" ? data : String(data));
    if (frames === null) {
      socket.destroy();
      markClosed();
      return;
    }
    for (const frame of frames) {
      if (frameHandler) frameHandler(frame);
      else early.push(frame);
    }
  });
  socket.on("close", markClosed);
  socket.on("error", () => {
    socket.destroy();
    markClosed();
  });

  return {
    async send(frame: string) {
      if (closed) throw new Error("connection closed");
      socket.write(`${frame}\n`);
    },
    onFrame(handler) {
      frameHandler = handler;
      for (const frame of early.splice(0)) handler(frame);
    },
    onClose(handler) {
      closeHandler = handler;
      if (closed) handler();
    },
    close() {
      socket.destroy();
      markClosed();
    },
  };
}

export function createTcpTransport(tcp: TcpModule, options: TcpOptions): Transport {
  const active = new Set<FrameConnection>();
  let server: TcpServerLike | null = null;

  const listener: FrameListener = {
    async listen(onConnection) {
      let host: string | null;
      try {
        host = await options.getLocalAddress();
      } catch (problem) {
        throw new Error(`address-failed: ${describe(problem)}`);
      }
      if (!host || host === "0.0.0.0") throw new Error(`no-wifi-address: the phone reported "${host ?? "none"}"`);
      let lastError = "";
      for (let attempt = 0; attempt < LISTEN_ATTEMPTS; attempt += 1) {
        const port = options.fixedPort ?? FIRST_PORT + Math.floor(Math.random() * PORT_COUNT);
        const candidate = tcp.createServer((socket) => {
          const connection = wrap(socket);
          active.add(connection);
          connection.onClose(() => active.delete(connection));
          onConnection(connection);
        });
        const started = await new Promise<boolean>((resolve) => {
          candidate.on("error", (problem: unknown) => {
            lastError = describe(problem);
            resolve(false);
          });
          try {
            candidate.listen({ port, host: options.bindHost ?? "0.0.0.0" }, () => resolve(true));
          } catch (problem) {
            lastError = describe(problem);
            resolve(false);
          }
          // A server that neither starts nor fails would hang the screen forever.
          setTimeout(() => {
            if (!lastError) lastError = "the server did not start within 5 seconds";
            resolve(false);
          }, 5000);
        });
        if (started) {
          server = candidate;
          return { host, port };
        }
        try {
          candidate.close();
        } catch {
          // already closed
        }
      }
      throw new Error(`listen-failed: ${lastError || "unknown reason"}`);
    },
    async close() {
      for (const connection of [...active]) connection.close();
      active.clear();
      const current = server;
      server = null;
      if (current) await new Promise<void>((resolve) => {
        try {
          current.close(() => resolve());
        } catch {
          resolve();
        }
        setTimeout(resolve, 500);
      });
    },
  };

  const connector: FrameConnector = {
    connect(host, port) {
      return new Promise<FrameConnection>((resolve, reject) => {
        let settled = false;
        const socket = tcp.createConnection({ host, port }, () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(wrap(socket));
        });
        const fail = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            socket.destroy();
          } catch {
            // already closed
          }
          reject(new Error("connection failed"));
        };
        const timer = setTimeout(fail, options.connectTimeoutMs ?? 8000);
        socket.on("error", fail);
      });
    },
  };

  return { listener, connector };
}
