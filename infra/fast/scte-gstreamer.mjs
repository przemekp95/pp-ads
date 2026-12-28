// Optional local interoperability test. No native dependency on the playout path.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { encodeCue, decodeCue } from "./scte.mjs";
const inputs = ["OUT", "IN"].map((direction) => ({
  direction,
  id: 123,
  pts: direction === "OUT" ? 90000 : 990000,
  duration: direction === "OUT" ? 900000 : 0,
}));
const sections = ["splice_insert", "time_signal"].flatMap((kind) =>
  inputs.map((input) => encodeCue({ ...input, kind }).toString("hex")),
);
const oracle = `
import ctypes as c
import sys
g=c.CDLL('libgstmpegts-1.0.so.0')
g.gst_init(None,None)
g.gst_mpegts_initialize()
ptr=c.c_void_p
for name,args in {
 'scte_splice_in_new':[c.c_uint32,c.c_uint64],
 'scte_splice_out_new':[c.c_uint32,c.c_uint64,c.c_uint64],
 'section_from_scte_sit':[ptr,c.c_uint16],
 'section_packetize':[ptr,c.POINTER(c.c_size_t)],
 'section_new':[c.c_uint16,ptr,c.c_size_t],
 'section_get_scte_sit':[ptr],
}.items():
 fn=getattr(g,'gst_mpegts_'+name)
 fn.restype=ptr
 fn.argtypes=args
g.g_memdup2.restype=ptr
g.g_memdup2.argtypes=[ptr,c.c_size_t]
for line in sys.stdin:
 data=bytes.fromhex(line)
 buf=g.g_memdup2(data,len(data))
 section=g.gst_mpegts_section_new(0x123,ptr(buf),len(data))
 if not section or not g.gst_mpegts_section_get_scte_sit(ptr(section)):
  raise ValueError("GStreamer rejected section")
for s in (g.gst_mpegts_scte_splice_out_new(123,c.c_uint64(90000),c.c_uint64(900000)),g.gst_mpegts_scte_splice_in_new(123,c.c_uint64(990000))):
 section=g.gst_mpegts_section_from_scte_sit(ptr(s),0x123)
 size=c.c_size_t()
 b=g.gst_mpegts_section_packetize(ptr(section),c.byref(size))
 print(c.string_at(b,size.value).hex())
`;
const encoded = execFileSync("python3", ["-I", "-B", "-c", oracle], {
  input: sections.join("\n"),
  encoding: "utf8",
  timeout: 10000,
});
assert.deepEqual(
  encoded
    .trim()
    .split("\n")
    .map((line) => decodeCue(Buffer.from(line, "hex"))),
  inputs.map((input) => ({ ...input, kind: "splice_insert" })),
);
console.log(
  "GStreamer accepted four sections. Both independent splice_insert sections decoded.",
);
