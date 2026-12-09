/**
 * The simulator's gRPC-web endpoint, as a plain function over HTTP bodies so it
 * can be mounted on a Node HTTP server (laptop) or called in-process (phone).
 * Every response goes through the same protobuf encoder and gRPC-web framing.
 */
import type { HttpLikeResponse } from '../protocol/client';
import { decode, encode } from '../protocol/codec';
import { DISH_SERVICE_PATH, GRPC_WEB_CONTENT_TYPE, concat, frameMessage, frameTrailers, parseFrames } from '../protocol/grpc-web';
import { Request, Response } from '../protocol/schema';
import type { DishSim } from './dish-sim';

export interface HandledCall {
  method: string;
  requestBytes: number;
  responseBytes: number;
  summary: string;
}

function grpcError(code: number, message: string): HttpLikeResponse {
  return {
    status: 200,
    headers: { 'content-type': GRPC_WEB_CONTENT_TYPE },
    body: frameTrailers({ 'grpc-status': String(code), 'grpc-message': message }),
  };
}

export function makeDishHandler(sim: DishSim, onCall?: (c: HandledCall) => void) {
  return async (path: string, headers: Record<string, string>, body: Uint8Array): Promise<HttpLikeResponse> => {
    if (path !== DISH_SERVICE_PATH) return grpcError(12, `unknown method ${path}`);
    const { messages } = parseFrames(body);
    if (messages.length !== 1) return grpcError(3, 'expected exactly one request message');
    const req = decode(Request, messages[0]);
    // Simulator-only: lets the app replay past syncs ("backfill"). A real dish ignores it.
    const at = headers['x-sim-time'] ? Number(headers['x-sim-time']) : sim.now();

    let res: Record<string, unknown>;
    let method: string;
    let summary = '';
    if (req.get_status) {
      method = 'get_status';
      const s = sim.status(at);
      res = { dish_get_status: s };
      summary = `drop=${(s.pop_ping_drop_rate ?? 0).toFixed(2)} latency=${Math.round(s.pop_ping_latency_ms ?? 0)} ms`;
    } else if (req.get_history) {
      method = 'get_history';
      const h = sim.history(at);
      res = { dish_get_history: h };
      summary = `current=${h.current} outages=${h.outages?.length ?? 0}`;
    } else if (req.dish_get_obstruction_map) {
      method = 'dish_get_obstruction_map';
      const m = sim.obstructionMap(at);
      res = { dish_get_obstruction_map: m };
      summary = `${m.num_rows}x${m.num_cols}`;
    } else if (req.get_device_info) {
      method = 'get_device_info';
      res = { get_device_info: { device_info: sim.status(at).device_info } };
    } else {
      return grpcError(12, 'request not supported by simulator');
    }
    const payload = encode(Response, { id: req.id, ...res });
    const out = concat(frameMessage(payload), frameTrailers({ 'grpc-status': '0', 'grpc-message': '' }));
    onCall?.({ method, requestBytes: body.length, responseBytes: out.length, summary });
    return { status: 200, headers: { 'content-type': GRPC_WEB_CONTENT_TYPE }, body: out };
  };
}
