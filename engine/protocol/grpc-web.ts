/**
 * gRPC-web (binary, "application/grpc-web+proto") framing.
 *
 * Body = sequence of frames: [flag:1][length:4 big-endian][payload].
 * flag 0x00 = message, flag 0x80 = trailers (HTTP/1-style "key: value\r\n").
 * The dish serves this on :9201 (the old dishy.starlink.com web UI used it).
 * React Native's fetch cannot do native gRPC (HTTP/2 trailers), but gRPC-web
 * is plain HTTP/1.1, so it works from the phone with no native module.
 */

export const DISH_SERVICE_PATH = '/SpaceX.API.Device.Device/Handle';
export const GRPC_WEB_CONTENT_TYPE = 'application/grpc-web+proto';

export function frameMessage(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = 0x00;
  new DataView(out.buffer).setUint32(1, payload.length, false);
  out.set(payload, 5);
  return out;
}

export function frameTrailers(trailers: Record<string, string>): Uint8Array {
  const text = Object.entries(trailers)
    .map(([k, v]) => `${k}:${v}\r\n`)
    .join('');
  const bytes = new TextEncoder().encode(text);
  const out = new Uint8Array(5 + bytes.length);
  out[0] = 0x80;
  new DataView(out.buffer).setUint32(1, bytes.length, false);
  out.set(bytes, 5);
  return out;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface ParsedGrpcWebBody {
  messages: Uint8Array[];
  trailers: Record<string, string>;
}

export function parseFrames(body: Uint8Array): ParsedGrpcWebBody {
  const messages: Uint8Array[] = [];
  const trailers: Record<string, string> = {};
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let pos = 0;
  while (pos < body.length) {
    if (pos + 5 > body.length) throw new Error('grpc-web: truncated frame header');
    const flag = body[pos];
    const len = view.getUint32(pos + 1, false);
    const start = pos + 5;
    if (start + len > body.length) throw new Error('grpc-web: truncated frame');
    const payload = body.subarray(start, start + len);
    if (flag & 0x80) {
      for (const line of new TextDecoder().decode(payload).split('\r\n')) {
        const i = line.indexOf(':');
        if (i > 0) trailers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
    } else {
      if (flag & 0x01) throw new Error('grpc-web: compressed frames not supported');
      messages.push(payload);
    }
    pos = start + len;
  }
  return { messages, trailers };
}

export class GrpcError extends Error {
  constructor(public readonly code: number, message: string) {
    super(`gRPC ${code}: ${message}`);
  }
}
