/**
 * DishClient: typed calls to SpaceX.API.Device.Device/Handle over gRPC-web.
 *
 * The client only depends on a `Transport`, which moves raw HTTP bodies.
 * - HttpTransport: real network (a real dish at 192.168.100.1:9201, or the simulator).
 * - InProcessTransport: calls the simulator's HTTP handler directly, same bytes, no socket.
 * Swapping a real dish for the simulator is a one-line change of transport.
 */
import { decode, encode } from './codec';
import {
  DISH_SERVICE_PATH, GRPC_WEB_CONTENT_TYPE, GrpcError, frameMessage, parseFrames,
} from './grpc-web';
import {
  Request, Response, type DishHistoryMsg, type DishStatusMsg, type ObstructionMapMsg,
} from './schema';

export interface HttpLikeResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

export interface Transport {
  post(path: string, headers: Record<string, string>, body: Uint8Array): Promise<HttpLikeResponse>;
  readonly label: string;
}

export interface TrafficEvent {
  at: number;
  method: string;
  requestBytes: number;
  responseBytes: number;
  ms: number;
  ok: boolean;
  error?: string;
}

export class HttpTransport implements Transport {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 4000,
  ) {}

  get label() {
    return this.baseUrl;
  }

  async post(path: string, headers: Record<string, string>, body: Uint8Array): Promise<HttpLikeResponse> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.baseUrl + path, {
        method: 'POST',
        headers,
        body: body as unknown as BodyInit,
        signal: ctrl.signal,
      });
      const buf = new Uint8Array(await res.arrayBuffer());
      const out: Record<string, string> = {};
      res.headers.forEach((v, k) => (out[k.toLowerCase()] = v));
      return { status: res.status, headers: out, body: buf };
    } finally {
      clearTimeout(timer);
    }
  }
}

type Handler = (path: string, headers: Record<string, string>, body: Uint8Array) => Promise<HttpLikeResponse>;

export class InProcessTransport implements Transport {
  constructor(private readonly handler: Handler, readonly label = 'in-process simulator') {}
  post(path: string, headers: Record<string, string>, body: Uint8Array) {
    return this.handler(path, headers, body);
  }
}

export type RequestKind = 'get_status' | 'get_history' | 'get_device_info' | 'dish_get_obstruction_map';

export class DishClient {
  private nextId = 1n;
  onTraffic?: (e: TrafficEvent) => void;

  constructor(public transport: Transport) {}

  async handle(kind: RequestKind, extraHeaders: Record<string, string> = {}) {
    const id = this.nextId++;
    const reqBytes = frameMessage(encode(Request, { id, [kind]: {} }));
    const started = Date.now();
    try {
      const res = await this.transport.post(
        DISH_SERVICE_PATH,
        {
          'content-type': GRPC_WEB_CONTENT_TYPE,
          'x-grpc-web': '1',
          accept: GRPC_WEB_CONTENT_TYPE,
          // The dish rejects gRPC-web calls from other origins. React Native has no
          // CORS, so we can present the origin the dish's own web UI used.
          origin: 'https://dishy.starlink.com',
          ...extraHeaders,
        },
        reqBytes,
      );
      if (res.status !== 200) throw new GrpcError(14, `HTTP ${res.status}`);
      const { messages, trailers } = parseFrames(res.body);
      const code = Number(trailers['grpc-status'] ?? res.headers['grpc-status'] ?? 0);
      if (code !== 0) throw new GrpcError(code, trailers['grpc-message'] ?? res.headers['grpc-message'] ?? '');
      if (messages.length !== 1) throw new GrpcError(13, `expected 1 message, got ${messages.length}`);
      const decoded = decode(Response, messages[0]);
      this.onTraffic?.({ at: started, method: kind, requestBytes: reqBytes.length, responseBytes: res.body.length, ms: Date.now() - started, ok: true });
      return decoded;
    } catch (e) {
      this.onTraffic?.({ at: started, method: kind, requestBytes: reqBytes.length, responseBytes: 0, ms: Date.now() - started, ok: false, error: String((e as Error).message ?? e) });
      throw e;
    }
  }

  async status(h?: Record<string, string>): Promise<DishStatusMsg> {
    return (await this.handle('get_status', h)).dish_get_status ?? {};
  }

  async history(h?: Record<string, string>): Promise<DishHistoryMsg> {
    return (await this.handle('get_history', h)).dish_get_history ?? {};
  }

  async obstructionMap(h?: Record<string, string>): Promise<ObstructionMapMsg> {
    return (await this.handle('dish_get_obstruction_map', h)).dish_get_obstruction_map ?? {};
  }
}
