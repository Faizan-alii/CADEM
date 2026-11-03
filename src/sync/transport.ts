// The wire between two phones, kept behind three small interfaces so the sync logic does not care
// whether it runs over a TCP socket on Wi-Fi or over the in-memory test wire below.
//
// Every frame is one line of text (already encrypted by secureChannel). Nothing here understands records.

export interface FrameConnection {
  send(frame: string): Promise<void>;
  onFrame(handler: (frame: string) => void): void;
  onClose(handler: () => void): void;
  close(): void;
}

export interface FrameListener {
  // Starts accepting connections and tells the address the other phone should connect to.
  listen(onConnection: (connection: FrameConnection) => void): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

export interface FrameConnector {
  connect(host: string, port: number): Promise<FrameConnection>;
}

export type Transport = { listener: FrameListener; connector: FrameConnector };

// The real phone-to-phone transport needs a server socket, which Expo Go does not provide (it needs a
// development build with a native TCP module). Until that module is added this returns null and the
// screens say so instead of pretending to work.
export function getPhoneTransport(): Transport | null {
  return null;
}
export const TRANSPORT_UNAVAILABLE_MESSAGE =
  "Sending and receiving between phones needs a CADEM development build. It does not work inside Expo Go.";

// ---- In-memory wire for tests ----

class Endpoint implements FrameConnection {
  peer: Endpoint | null = null;
  private frameHandler: ((frame: string) => void) | null = null;
  private closeHandler: (() => void) | null = null;
  private queue: string[] = [];
  closed = false;

  async send(frame: string): Promise<void> {
    if (this.closed || !this.peer || this.peer.closed) throw new Error("connection closed");
    const peer = this.peer;
    setTimeout(() => peer.deliver(frame), 0);
  }
  deliver(frame: string) {
    if (this.closed) return;
    if (this.frameHandler) this.frameHandler(frame);
    else this.queue.push(frame);
  }
  onFrame(handler: (frame: string) => void) {
    this.frameHandler = handler;
    for (const frame of this.queue.splice(0)) handler(frame);
  }
  onClose(handler: () => void) {
    this.closeHandler = handler;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.closeHandler?.();
    const peer = this.peer;
    if (peer && !peer.closed) setTimeout(() => peer.close(), 0);
  }
}

export function createLoopbackTransport(address = { host: "127.0.0.1", port: 45454 }): Transport & { connectionsMade: () => number } {
  let accept: ((connection: FrameConnection) => void) | null = null;
  let made = 0;
  return {
    connectionsMade: () => made,
    listener: {
      async listen(onConnection) {
        accept = onConnection;
        return address;
      },
      async close() {
        accept = null;
      },
    },
    connector: {
      async connect(host, port) {
        if (!accept || host !== address.host || port !== address.port) throw new Error("connection refused");
        made += 1;
        const client = new Endpoint();
        const server = new Endpoint();
        client.peer = server;
        server.peer = client;
        const handler = accept;
        setTimeout(() => handler(server), 0);
        return client;
      },
    },
  };
}
