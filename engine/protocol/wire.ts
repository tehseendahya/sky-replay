/**
 * Minimal protobuf wire-format primitives (proto3).
 *
 * Zero dependencies so the same code runs in Hermes (the app), Node (the
 * simulator and eval harness) and tests. 64-bit integers are BigInt because
 * dish timestamps are nanoseconds since the epoch (> 2^53).
 */

export const WireType = { VARINT: 0, I64: 1, LEN: 2, I32: 5 } as const;

export class Writer {
  private buf = new Uint8Array(256);
  private pos = 0;
  private view = new DataView(this.buf.buffer);

  private ensure(n: number) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  tag(fieldNo: number, wireType: number) {
    return this.varint(BigInt((fieldNo << 3) | wireType));
  }

  varint(v: bigint | number) {
    let n = BigInt.asUintN(64, BigInt(v));
    this.ensure(10);
    while (n >= 0x80n) {
      this.buf[this.pos++] = Number(n & 0x7fn) | 0x80;
      n >>= 7n;
    }
    this.buf[this.pos++] = Number(n);
    return this;
  }

  /** Fast path for small non-negative ints (lengths, tags, enums). */
  uvarint32(v: number) {
    this.ensure(5);
    while (v > 0x7f) {
      this.buf[this.pos++] = (v & 0x7f) | 0x80;
      v >>>= 7;
    }
    this.buf[this.pos++] = v;
    return this;
  }

  float(v: number) {
    this.ensure(4);
    this.view.setFloat32(this.pos, v, true);
    this.pos += 4;
    return this;
  }

  bytes(b: Uint8Array) {
    this.uvarint32(b.length);
    this.ensure(b.length);
    this.buf.set(b, this.pos);
    this.pos += b.length;
    return this;
  }

  /** Packed repeated float: one LEN field holding n * 4 bytes. */
  packedFloats(fieldNo: number, values: ArrayLike<number>) {
    if (values.length === 0) return this;
    this.tag(fieldNo, WireType.LEN);
    this.uvarint32(values.length * 4);
    this.ensure(values.length * 4);
    for (let i = 0; i < values.length; i++) {
      this.view.setFloat32(this.pos, values[i], true);
      this.pos += 4;
    }
    return this;
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

export class Reader {
  pos = 0;
  private view: DataView;

  constructor(public readonly buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  get done() {
    return this.pos >= this.buf.length;
  }

  varint(): bigint {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i++) {
      if (this.pos >= this.buf.length) throw new RangeError('truncated varint');
      const b = this.buf[this.pos++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
    }
    throw new RangeError('varint too long');
  }

  uvarint32(): number {
    let result = 0;
    let shift = 0;
    for (let i = 0; i < 5; i++) {
      if (this.pos >= this.buf.length) throw new RangeError('truncated varint');
      const b = this.buf[this.pos++];
      result += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) return result;
      shift += 7;
    }
    // Longer than 5 bytes: fall back to the 64-bit path.
    this.pos -= 5;
    return Number(BigInt.asUintN(32, this.varint()));
  }

  tag(): { fieldNo: number; wireType: number } {
    const t = this.uvarint32();
    return { fieldNo: t >>> 3, wireType: t & 7 };
  }

  float(): number {
    if (this.pos + 4 > this.buf.length) throw new RangeError('truncated float');
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }

  bytes(): Uint8Array {
    const len = this.uvarint32();
    if (this.pos + len > this.buf.length) throw new RangeError('truncated bytes');
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  skip(wireType: number) {
    switch (wireType) {
      case WireType.VARINT:
        this.varint();
        return;
      case WireType.I64:
        this.pos += 8;
        return;
      case WireType.LEN:
        this.bytes();
        return;
      case WireType.I32:
        this.pos += 4;
        return;
      default:
        throw new Error(`unsupported wire type ${wireType}`);
    }
  }
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();
export const encodeUtf8 = (s: string) => utf8Encoder.encode(s);
export const decodeUtf8 = (b: Uint8Array) => utf8Decoder.decode(b);
