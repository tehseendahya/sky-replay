import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { decode, encode } from '../protocol/codec';
import { concat, frameMessage, frameTrailers, parseFrames } from '../protocol/grpc-web';
import { ALL_SCHEMAS, DishGetHistoryResponse, DishOutage, OutageCause, Request, Response } from '../protocol/schema';

const proto = readFileSync(new URL('../proto/spacex/api/device/device.proto', import.meta.url), 'utf8')
  + readFileSync(new URL('../proto/spacex/api/common/status/status.proto', import.meta.url), 'utf8');

/** field name -> number for one message in the .proto source. */
function protoFields(message: string) {
  const short = message.split('.').pop()!;
  const m = proto.match(new RegExp(`message ${short} \\{([\\s\\S]*?)\\n\\}`));
  if (!m) throw new Error(`message ${short} not in .proto`);
  const fields = new Map<string, number>();
  for (const line of m[1].split('\n')) {
    const f = line.match(/^\s+(?:repeated\s+)?[\w.]+\s+(\w+)\s*=\s*(\d+);/);
    if (f && !line.includes('enum')) fields.set(f[1], Number(f[2]));
  }
  return fields;
}

describe('schema matches the dish .proto', () => {
  for (const schema of ALL_SCHEMAS) {
    it(`${schema.name} field numbers`, () => {
      const fromProto = protoFields(schema.name);
      for (const f of schema.fields) expect(fromProto.get(f.name), `${schema.name}.${f.name}`).toBe(f.no);
    });
  }
});

describe('protobuf codec', () => {
  it('encodes a get_status request exactly like protoc would', () => {
    // id=1, get_status (field 1004, LEN, empty): 08 01 | e2 3e 00
    expect(Array.from(encode(Request, { id: 1n, get_status: {} }))).toEqual([0x08, 0x01, 0xe2, 0x3e, 0x00]);
  });

  it('round-trips outages with nanosecond timestamps beyond 2^53', () => {
    const o = { cause: OutageCause.OBSTRUCTED, start_timestamp_ns: 1_765_000_000_123_456_789n, duration_ns: 38_000_000_000n, did_switch: true };
    expect(decode(DishOutage, encode(DishOutage, o))).toEqual(o);
  });

  it('round-trips history (packed floats) for any data', () => {
    fc.assert(
      fc.property(fc.array(fc.float({ noNaN: true }), { maxLength: 500 }), fc.bigInt({ min: 0n, max: 2n ** 63n }), (xs, current) => {
        const arr = Float32Array.from(xs);
        const back = decode(DishGetHistoryResponse, encode(DishGetHistoryResponse, { current, pop_ping_drop_rate: arr }));
        expect(back.current ?? 0n).toBe(current);
        expect(Array.from(back.pop_ping_drop_rate ?? [])).toEqual(Array.from(arr));
      }),
    );
  });

  it('skips fields it does not know (a real dish sends many more)', () => {
    const extra = new Uint8Array([0xf8, 0x3e, 0x01]); // field 1007 varint = 1, not in our schema
    const msg = concat(encode(Response, { id: 7n }), extra);
    expect(decode(Response, msg).id).toBe(7n);
  });
});

describe('grpc-web framing', () => {
  it('parses message and trailer frames', () => {
    const body = concat(frameMessage(new Uint8Array([1, 2, 3])), frameTrailers({ 'grpc-status': '0', 'grpc-message': '' }));
    const parsed = parseFrames(body);
    expect(parsed.messages.map((m) => Array.from(m))).toEqual([[1, 2, 3]]);
    expect(parsed.trailers['grpc-status']).toBe('0');
  });

  it('rejects truncated bodies', () => {
    expect(() => parseFrames(frameMessage(new Uint8Array(10)).subarray(0, 8))).toThrow();
  });
});
