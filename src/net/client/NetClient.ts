/**
 * One connection attempt to a host and its life afterwards. It validates everything that arrives, so nothing above
 * this file ever sees unchecked data: text through parseServerMessage, binary through the wire decoders. A bad frame
 * closes the socket. One NetClient is one socket; reconnecting means making another.
 */
import { CLOSE, CONNECT_TIMEOUT_MS, HEADER_BYTES, MAX_SERVER_FRAME, SLOTS, STATE_BYTES, SUBPROTOCOL } from '../protocol/constants';
import { parseServerMessage, type ClientMessage, type ServerMessage } from '../protocol/messages';
import { MSG, REC, messageCount, messageType, readFx, readRecord, type FxEvent } from '../protocol/wire';

/** The part of the browser's WebSocket that is used. */
export interface SocketLike {
  binaryType: string;
  readonly readyState: number;
  /** Bytes queued but not sent. A socket without it is treated as never backed up. */
  readonly bufferedAmount?: number;
  send(d: string | ArrayBufferView): void;
  close(code?: number): void;
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  onerror: (() => void) | null;
}

export interface SocketEnv {
  socket(url: string, protocol: string): SocketLike;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

export interface NetEvents {
  open(): void;
  message(m: ServerMessage): void;
  binary(v: DataView): void;
  /** Something that failed validation arrived. The socket has already been closed with the protocol code. */
  invalid(): void;
  /** The socket ended without being asked to: closed by the other end, failed, or not ready in time (code 0). */
  closed(code: number): void;
}

const OPEN = 1;
/** The largest binary packet is a full STATE batch; FX packets are smaller. */
const MAX_BINARY = HEADER_BYTES + SLOTS * STATE_BYTES;

export class NetClient {
  private socket: SocketLike | null = null;
  private timer: number | null = null;
  private dead = false;
  private readonly record = new Float64Array(REC.LEN);
  private readonly effect: FxEvent = { slot: 0, kind: 0, other: -1, tick: 0, value: 0, value2: 0, x: 0, y: 0, z: 0 };

  constructor(private readonly env: SocketEnv, url: string, private readonly events: NetEvents) {
    let socket: SocketLike;
    try {
      socket = env.socket(url, SUBPROTOCOL);
      socket.binaryType = 'arraybuffer';
    } catch {
      // Reported later, so that no event arrives while the caller is still constructing.
      this.timer = env.setTimeout(() => this.finish(0), 0);
      return;
    }
    this.socket = socket;
    this.timer = env.setTimeout(() => this.finish(0), CONNECT_TIMEOUT_MS);
    socket.onopen = () => {
      if (!this.dead) this.events.open();
    };
    socket.onmessage = (e) => {
      if (!this.dead) this.receive(e.data);
    };
    socket.onclose = (e) => this.finish(e.code);
    socket.onerror = () => {}; // a close always follows, and the connect timer covers a socket that never says
  }

  get isOpen(): boolean {
    return !this.dead && this.socket?.readyState === OPEN;
  }

  get backlog(): number {
    return this.socket?.bufferedAmount ?? 0;
  }

  /** The host has answered: the connect timeout no longer applies. */
  ready(): void {
    this.clearTimer();
  }

  send(message: ClientMessage): boolean {
    return this.transmit(JSON.stringify(message));
  }

  /** The socket copies the bytes before returning, so the caller may reuse its buffer. */
  sendBytes(bytes: Uint8Array): boolean {
    return this.transmit(bytes);
  }

  /** Closes on purpose. No further events are delivered. */
  close(code = 1000): void {
    if (this.dead) return;
    this.release();
    try {
      this.socket?.close(code);
    } catch {
      // Already gone.
    }
  }

  private transmit(data: string | Uint8Array): boolean {
    if (!this.isOpen) return false;
    try {
      this.socket!.send(data);
      return true;
    } catch {
      return false;
    }
  }

  private finish(code: number): void {
    if (this.dead) return;
    this.close();
    this.events.closed(code);
  }

  private release(): void {
    this.dead = true;
    this.clearTimer();
    const socket = this.socket;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = () => {};
  }

  private clearTimer(): void {
    if (this.timer !== null) this.env.clearTimeout(this.timer);
    this.timer = null;
  }

  private receive(data: unknown): void {
    if (typeof data === 'string') {
      const message = data.length <= MAX_SERVER_FRAME ? parseServerMessage(data) : null;
      if (message) {
        this.events.message(message);
        return;
      }
    } else if (data instanceof ArrayBuffer && data.byteLength <= MAX_BINARY) {
      const view = new DataView(data);
      if (this.sound(view)) {
        this.events.binary(view);
        return;
      }
    }
    this.close(CLOSE.protocol);
    this.events.invalid();
  }

  private sound(view: DataView): boolean {
    const type = messageType(view);
    if (type === 0) return false;
    const count = messageCount(view);
    for (let i = 0; i < count; i++) {
      const ok = type === MSG.STATE ? readRecord(view, i, this.record) : readFx(view, i, this.effect);
      if (!ok) return false;
    }
    return true;
  }
}
