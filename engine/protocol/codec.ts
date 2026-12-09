/**
 * Schema-driven protobuf encode/decode.
 *
 * Each message is described once (see schema.ts) with its real field numbers;
 * encode and decode are generic over that description. Unknown fields are
 * skipped, so a real dish (which sends far more fields than we declare)
 * decodes cleanly.
 */
import { Reader, WireType, Writer, decodeUtf8, encodeUtf8 } from './wire';

export type Kind = 'uint64' | 'int64' | 'uint32' | 'int32' | 'bool' | 'float' | 'string' | 'enum' | 'message';

export interface FieldDef {
  no: number;
  name: string;
  kind: Kind;
  repeated?: boolean;
  message?: () => MessageSchema;
}

export interface MessageSchema {
  name: string;
  fields: FieldDef[];
}

// A decoded message is a plain object keyed by field name.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Msg = Record<string, any>;

const byNumber = new WeakMap<MessageSchema, Map<number, FieldDef>>();
function fieldIndex(schema: MessageSchema) {
  let idx = byNumber.get(schema);
  if (!idx) {
    idx = new Map(schema.fields.map((f) => [f.no, f]));
    byNumber.set(schema, idx);
  }
  return idx;
}

function isDefault(f: FieldDef, v: unknown) {
  if (v === undefined || v === null) return true;
  if (f.kind === 'message') return false;
  return v === 0 || v === 0n || v === false || v === '';
}

function writeScalar(w: Writer, f: FieldDef, v: unknown) {
  switch (f.kind) {
    case 'float':
      w.tag(f.no, WireType.I32).float(v as number);
      return;
    case 'bool':
      w.tag(f.no, WireType.VARINT).uvarint32(v ? 1 : 0);
      return;
    case 'string':
      w.tag(f.no, WireType.LEN).bytes(encodeUtf8(v as string));
      return;
    case 'uint64':
    case 'int64':
    case 'int32':
    case 'uint32':
    case 'enum':
      w.tag(f.no, WireType.VARINT).varint(typeof v === 'bigint' ? v : BigInt(Math.trunc(v as number)));
      return;
    case 'message':
      w.tag(f.no, WireType.LEN).bytes(encode(f.message!(), v as Msg));
      return;
  }
}

export function encode(schema: MessageSchema, msg: Msg): Uint8Array {
  const w = new Writer();
  for (const f of schema.fields) {
    const v = msg[f.name];
    if (f.repeated) {
      if (!v || v.length === 0) continue;
      if (f.kind === 'float') w.packedFloats(f.no, v);
      else for (const item of v) writeScalar(w, f, item);
      continue;
    }
    if (isDefault(f, v)) continue;
    writeScalar(w, f, v);
  }
  return w.finish();
}

function readScalar(r: Reader, f: FieldDef, wireType: number): unknown {
  switch (f.kind) {
    case 'float':
      return r.float();
    case 'bool':
      return r.varint() !== 0n;
    case 'string':
      return decodeUtf8(r.bytes());
    case 'uint64':
      return r.varint();
    case 'int64':
      return BigInt.asIntN(64, r.varint());
    case 'uint32':
    case 'enum':
      return Number(BigInt.asUintN(32, r.varint()));
    case 'int32':
      return Number(BigInt.asIntN(32, r.varint()));
    case 'message':
      if (wireType !== WireType.LEN) throw new Error(`${f.name}: expected LEN`);
      return decode(f.message!(), r.bytes());
  }
}

export function decode(schema: MessageSchema, bytes: Uint8Array): Msg {
  const out: Msg = {};
  const idx = fieldIndex(schema);
  const r = new Reader(bytes);
  // Collect repeated floats into plain arrays, convert to Float32Array at the end.
  const floatLists = new Map<string, number[] | Float32Array[]>();
  while (!r.done) {
    const { fieldNo, wireType } = r.tag();
    const f = idx.get(fieldNo);
    if (!f) {
      r.skip(wireType);
      continue;
    }
    if (f.repeated) {
      if (f.kind === 'float') {
        const parts = (floatLists.get(f.name) as Float32Array[] | undefined) ?? [];
        if (wireType === WireType.LEN) {
          const b = r.bytes();
          // Copy into an aligned buffer; the source slice may be unaligned.
          const copy = new Uint8Array(b);
          parts.push(new Float32Array(copy.buffer, 0, copy.length >> 2));
        } else {
          parts.push(Float32Array.of(r.float()));
        }
        floatLists.set(f.name, parts);
      } else if (wireType === WireType.LEN && f.kind !== 'string' && f.kind !== 'message') {
        // Packed varints.
        const sub = new Reader(r.bytes());
        const list = (out[f.name] ??= []);
        while (!sub.done) list.push(readScalar(sub, f, WireType.VARINT));
      } else {
        (out[f.name] ??= []).push(readScalar(r, f, wireType));
      }
      continue;
    }
    out[f.name] = readScalar(r, f, wireType);
  }
  for (const [name, parts] of floatLists) {
    const arrays = parts as Float32Array[];
    if (arrays.length === 1) {
      out[name] = arrays[0];
      continue;
    }
    const total = arrays.reduce((n, a) => n + a.length, 0);
    const merged = new Float32Array(total);
    let o = 0;
    for (const a of arrays) {
      merged.set(a, o);
      o += a.length;
    }
    out[name] = merged;
  }
  return out;
}
