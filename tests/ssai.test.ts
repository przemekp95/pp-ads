import test from "node:test";
import assert from "node:assert/strict";
import {
  localPlaylist,
  previewPlaylist,
} from "../apps/admin/stream/HlsPlayer.js";
import * as hls from "../apps/api/stream/hls.js";
import { randomBytes } from "node:crypto";

test("master resolves only same-origin variant and subtitle playlists", () => {
  const uri = `/cmaf/${"a".repeat(64)}.m3u8`;
  const playlist = `#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Polski",LANGUAGE="pl",AUTOSELECT=YES,DEFAULT=NO,URI="${uri}"\n${uri}\n`;
  const origin = "http://127.0.0.1:4322";
  assert.equal(
    localPlaylist(playlist, origin),
    playlist.replaceAll(uri, origin + uri),
  );
  assert.ok(!previewPlaylist(playlist).includes(uri));
  for (const bad of [
    "https://example.com/a",
    "//a",
    uri + "?x=1",
    uri + '",URI="https://example.com',
  ])
    assert.throws(() => localPlaylist(playlist.replace(uri, bad), origin));
});

test("signed map binds playlist, break identity, session and offset", () => {
  process.env.ISSUER_KEY = randomBytes(32).toString("hex");
  const data = {
    session: "test",
    startedAt: 1,
    playlist: "a",
    breaks: [
      { position: "mid", start: 6, end: 16, signed: { signature: "x" } },
    ],
  };
  const signature = hls.signTimeline(data);
  assert.ok(hls.verifyTimeline({ ...data, signature }));
  for (const change of [
    { session: "other" },
    { playlist: "b" },
    { startedAt: 2 },
    { breaks: [] },
    { signature: "x" },
  ])
    assert.ok(!hls.verifyTimeline({ ...data, signature, ...change }));
});
import { SessionController } from "../apps/api/stream/session.js";
test("immediate withdrawal policy disables immutable SSAI before requesting any ad", async (t) => {
  process.env.PP_PROFILE = "local";
  process.env.PP_SSAI_IMMEDIATE_WITHDRAWAL = "1";
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 503 }),
  );
  try {
    await assert.rejects(new SessionController().assemble({}), {
      name: "ForbiddenException",
    });
    assert.equal(request.mock.callCount(), 0);
  } finally {
    delete process.env.PP_SSAI_IMMEDIATE_WITHDRAWAL;
  }
});

test("immediate withdrawal blocks verification of an already signed timeline", () => {
  const prior = process.env;
  try {
    process.env = {
      ...prior,
      PP_PROFILE: "local",
      ISSUER_KEY: randomBytes(32).toString("hex"),
      PP_SSAI_IMMEDIATE_WITHDRAWAL: "0",
    };
    const controller = new SessionController();
    const timeline = {
      session: "prior",
      startedAt: Date.now(),
      playlist: "#EXTM3U",
      breaks: [{ position: "pre", start: 0, end: 10 }],
    };
    const signed = { ...timeline, signature: hls.signTimeline(timeline) };
    assert.deepEqual(controller.verify(signed), { valid: true });
    assert.throws(() => controller.verify({ ...signed, breaks: [] }), {
      name: "BadRequestException",
    });
    process.env.PP_SSAI_IMMEDIATE_WITHDRAWAL = "1";
    assert.throws(() => controller.verify(signed), {
      name: "ForbiddenException",
    });
  } finally {
    process.env = prior;
  }
});
