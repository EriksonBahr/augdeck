import { WebSocket } from 'ws';
import type { BusClient } from '../seams.js';

export class SocketClient implements BusClient {
  constructor(
    readonly id: string,
    private readonly socket: WebSocket,
  ) {}

  get bufferedAmount(): number {
    return this.socket.bufferedAmount;
  }

  send(payload: string | Uint8Array): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(payload);
  }

  close(): void {
    this.socket.close();
  }

  terminate(): void {
    this.socket.terminate();
  }
}
