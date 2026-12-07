/** Zero-dependency encoder/decoder for Feishu WebSocket `pbbp2.Frame` wire format. */

export interface FeishuFrameHeader {
  readonly key: string;
  readonly value: string;
}

export interface FeishuWsFrame {
  readonly seqId: bigint;
  readonly logId: bigint;
  readonly service: number;
  readonly method: number;
  readonly headers: ReadonlyArray<FeishuFrameHeader>;
  readonly payloadEncoding?: string;
  readonly payloadType?: string;
  readonly payload?: Uint8Array;
}

function writeVarint(buf: number[], value: bigint): void {
  let v = value;
  while (v >= 0x80n) {
    buf.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  buf.push(Number(v));
}

function writeTag(buf: number[], fieldNumber: number, wireType: number): void {
  writeVarint(buf, BigInt((fieldNumber << 3) | wireType));
}

function writeBytes(buf: number[], fieldNumber: number, bytes: Uint8Array): void {
  writeTag(buf, fieldNumber, 2);
  writeVarint(buf, BigInt(bytes.length));
  for (let i = 0; i < bytes.length; i++) {
    buf.push(bytes[i]!);
  }
}

function writeString(buf: number[], fieldNumber: number, value: string): void {
  writeBytes(buf, fieldNumber, new TextEncoder().encode(value));
}

export function encodeFeishuFrame(frame: FeishuWsFrame): Uint8Array {
  const buf: number[] = [];
  if (frame.seqId !== 0n) {
    writeTag(buf, 1, 0);
    writeVarint(buf, frame.seqId);
  }
  if (frame.logId !== 0n) {
    writeTag(buf, 2, 0);
    writeVarint(buf, frame.logId);
  }
  if (frame.service !== 0) {
    writeTag(buf, 3, 0);
    writeVarint(buf, BigInt(frame.service));
  }
  if (frame.method !== 0) {
    writeTag(buf, 4, 0);
    writeVarint(buf, BigInt(frame.method));
  }
  for (const h of frame.headers) {
    const hBuf: number[] = [];
    writeString(hBuf, 1, h.key);
    writeString(hBuf, 2, h.value);
    writeBytes(buf, 5, new Uint8Array(hBuf));
  }
  if (frame.payloadEncoding) writeString(buf, 6, frame.payloadEncoding);
  if (frame.payloadType) writeString(buf, 7, frame.payloadType);
  if (frame.payload && frame.payload.length > 0) writeBytes(buf, 8, frame.payload);
  return new Uint8Array(buf);
}

function readVarint(data: Uint8Array, offset: number): { value: bigint; next: number } {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < data.length) {
    const byte = data[pos++]!;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, next: pos };
    }
    shift += 7n;
  }
  return { value: result, next: pos };
}

function decodeHeader(data: Uint8Array): FeishuFrameHeader {
  let key = "";
  let value = "";
  let pos = 0;
  const decoder = new TextDecoder();
  while (pos < data.length) {
    const { value: tag, next } = readVarint(data, pos);
    pos = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 2) {
      const lenRes = readVarint(data, pos);
      pos = lenRes.next;
      const len = Number(lenRes.value);
      const slice = data.subarray(pos, pos + len);
      pos += len;
      if (field === 1) key = decoder.decode(slice);
      else if (field === 2) value = decoder.decode(slice);
    } else if (wire === 0) {
      pos = readVarint(data, pos).next;
    }
  }
  return { key, value };
}

export function decodeFeishuFrame(data: Uint8Array): FeishuWsFrame {
  let seqId = 0n;
  let logId = 0n;
  let service = 0;
  let method = 0;
  const headers: FeishuFrameHeader[] = [];
  let payloadEncoding: string | undefined;
  let payloadType: string | undefined;
  let payload: Uint8Array | undefined;

  let pos = 0;
  const decoder = new TextDecoder();
  while (pos < data.length) {
    const { value: tag, next } = readVarint(data, pos);
    pos = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) {
      const valRes = readVarint(data, pos);
      pos = valRes.next;
      if (field === 1) seqId = valRes.value;
      else if (field === 2) logId = valRes.value;
      else if (field === 3) service = Number(valRes.value);
      else if (field === 4) method = Number(valRes.value);
    } else if (wire === 2) {
      const lenRes = readVarint(data, pos);
      pos = lenRes.next;
      const len = Number(lenRes.value);
      const slice = data.subarray(pos, pos + len);
      pos += len;
      if (field === 5) headers.push(decodeHeader(slice));
      else if (field === 6) payloadEncoding = decoder.decode(slice);
      else if (field === 7) payloadType = decoder.decode(slice);
      else if (field === 8) payload = slice;
    }
  }

  return {
    seqId,
    logId,
    service,
    method,
    headers,
    ...(payloadEncoding !== undefined ? { payloadEncoding } : {}),
    ...(payloadType !== undefined ? { payloadType } : {}),
    ...(payload !== undefined ? { payload } : {}),
  };
}
