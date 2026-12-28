const wrap = 2 ** 33;
function requireCue(ok) {
  if (!ok) throw new RangeError("Invalid or unsupported SCTE-35 cue");
}
function validate({ id, kind, direction, pts, duration }) {
  requireCue(kind === "splice_insert" || kind === "time_signal");
  requireCue(Number.isInteger(id) && id >= 0 && id < 2 ** 32);
  requireCue(Number.isInteger(pts) && pts >= 0 && pts < wrap);
  requireCue(
    direction === "IN"
      ? duration === 0
      : direction === "OUT" &&
          Number.isInteger(duration) &&
          duration > 0 &&
          duration < wrap,
  );
}
function crc(section) {
  let value = 0xffffffff;
  for (const byte of section) {
    value ^= byte << 24;
    for (let bit = 0; bit < 8; bit++)
      value = (value << 1) ^ ((value >>> 31) * 0x04c11db7);
  }
  return value >>> 0;
}
function bytes(n, width) {
  const buf = Buffer.alloc(width);
  buf.writeUIntBE(n, 0, width);
  return [...buf];
}
// Provider placement opportunity. The start carries sub-segment fields.
function segmentation({ id, direction, duration }) {
  const out = direction === "OUT";
  const body = [
    ...Buffer.from("CUEI"),
    ...bytes(id, 4),
    0x7f,
    out ? 0xff : 0xbf,
    ...(out ? bytes(duration, 5) : []),
    0,
    0,
    ...(out ? [0x34, 1, 1, 0, 0] : [0x35, 1, 1]),
  ];
  return [2, body.length, ...body];
}
export function encodeCue(cue) {
  validate(cue);
  const { id, kind, direction, pts, duration } = cue;
  const out = direction === "OUT",
    insert = kind === "splice_insert";
  const time = bytes(pts, 5);
  time[0] |= 0xfe;
  const length = bytes(duration, 5);
  length[0] |= 0xfe;
  const command = insert
    ? [
        ...bytes(id, 4),
        0x7f,
        out ? 0xef : 0x4f,
        ...time,
        ...(out ? length : []),
        0,
        0,
        0,
        0,
      ]
    : time;
  const descriptor = segmentation(cue);
  const body = [
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0xff,
    0xf0,
    command.length,
    insert ? 5 : 6,
    ...command,
    0,
    descriptor.length,
    ...descriptor,
  ];
  const section = [0xfc, 0x30, body.length + 4, ...body];
  return Buffer.from([...section, ...bytes(crc(section), 4)]);
}

function readSegmentation(buf) {
  requireCue(
    buf[0] === 2 &&
      buf[1] === buf.length - 2 &&
      buf.subarray(2, 6).equals(Buffer.from("CUEI")),
  );
  requireCue(!(buf[10] & 0x80) && [0xff, 0xbf].includes(buf[11]));
  const out = buf[11] === 0xff;
  const offset = out ? 17 : 12;
  requireCue(
    buf.length === offset + (out ? 7 : 5) &&
      buf[offset] === 0 &&
      buf[offset + 1] === 0 &&
      buf[offset + 2] === (out ? 0x34 : 0x35),
  );
  return {
    id: buf.readUInt32BE(6),
    direction: out ? "OUT" : "IN",
    duration: out ? buf.readUIntBE(12, 5) : 0,
  };
}

export function decodeCue(buf) {
  requireCue(Buffer.isBuffer(buf) && buf.length >= 25 && buf.length <= 4096);
  requireCue(
    buf[0] === 0xfc &&
      !(buf[1] & 0xc0) &&
      (buf.readUInt16BE(1) & 0xfff) === buf.length - 3,
  );
  requireCue(buf[3] === 0 && !(buf[4] & 0xfe) && crc(buf) === 0);
  const adjustment = buf.readUIntBE(4, 5);
  const commandLength = buf.readUInt16BE(11) & 0xfff;
  const end = 14 + commandLength;
  requireCue(
    end + 6 <= buf.length && buf.readUInt16BE(end) === buf.length - end - 6,
  );
  const descriptor = buf.subarray(end + 2, -4);
  const info = descriptor.length ? readSegmentation(descriptor) : null;
  const cmd = buf.subarray(14, end);
  let cue, offset;
  if (buf[13] === 5) {
    const out = !!(cmd[5] & 0x80);
    requireCue(
      commandLength === (out ? 20 : 15) &&
        !(cmd[4] & 0x80) &&
        (cmd[5] & 0xf0) === (out ? 0xe0 : 0x40),
    );
    const id = cmd.readUInt32BE(0),
      direction = out ? "OUT" : "IN";
    const duration = out ? cmd.readUIntBE(11, 5) % wrap : 0;
    if (info)
      requireCue(
        id === info.id &&
          direction === info.direction &&
          duration === info.duration,
      );
    cue = { kind: "splice_insert", id, direction, duration };
    offset = 6;
  } else {
    requireCue(buf[13] === 6 && commandLength === 5 && info);
    cue = { kind: "time_signal", ...info };
    offset = 0;
  }
  requireCue(cmd[offset] & 0x80);
  cue.pts = (cmd.readUIntBE(offset, 5) + adjustment) % wrap;
  validate(cue);
  return cue;
}

function utc(ms) {
  requireCue(Number.isSafeInteger(ms) && ms >= 0 && ms <= 253402300799999);
  return new Date(ms).toISOString();
}
const hex = (buf) => "0x" + buf.toString("hex").toUpperCase();
export function dateRange({ out, inside, startMs, endMs }) {
  const first = decodeCue(out);
  requireCue(first.direction === "OUT");
  const start = utc(startMs);
  const attrs = [
    'ID="pp-' + first.id + "-" + startMs + '"',
    'START-DATE="' + start + '"',
    "PLANNED-DURATION=" +
      (first.duration / 90000).toFixed(6).replace(/(\.\d{3})000$/, "$1"),
    "SCTE35-OUT=" + hex(out),
  ];
  if (endMs != null) {
    const end = utc(endMs),
      elapsed = endMs - startMs;
    requireCue(elapsed > 0 && elapsed * 90 <= first.duration);
    attrs.push(
      'END-DATE="' + end + '"',
      "DURATION=" + (elapsed / 1000).toFixed(3),
    );
  }
  if (inside != null) {
    const last = decodeCue(inside);
    requireCue(
      endMs != null &&
        last.direction === "IN" &&
        last.kind === first.kind &&
        last.id === first.id,
    );
    requireCue((last.pts - first.pts + wrap) % wrap === (endMs - startMs) * 90);
    attrs.push("SCTE35-IN=" + hex(inside));
  }
  return "#EXT-X-DATERANGE:" + attrs.join(",");
}
