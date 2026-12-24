// Test-only transport. No HTTP client, endpoint override or credential chain.
import { Readable } from "node:stream";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
const Bucket = "pp-media-synthetic";

function validate(key) {
  if (
    typeof key !== "string" ||
    !/^(incoming|published)\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(key)
  )
    throw Error("invalid key");
}
function permitted(template, role, action, key) {
  const policies = template.Resources[role + "Role"]?.Properties.Policies ?? [];
  return policies.some((p) =>
    p.PolicyDocument.Statement.some((s) => {
      const join = s.Resource?.["Fn::Join"];
      if (
        s.Effect !== "Allow" ||
        s.Action !== action ||
        join?.[0] !== "" ||
        join[1]?.length !== 2
      )
        return false;
      const [ref, suffix] = join[1];
      return (
        JSON.stringify(ref) === '{"Fn::GetAtt":["Media","Arn"]}' &&
        suffix === "/" + key.split("/")[0] + "/*"
      );
    }),
  );
}
function reply(statusCode, body = "", headers = {}) {
  const data = Buffer.from(body);
  return {
    response: {
      statusCode,
      headers: { "content-length": String(data.length), ...headers },
      body: Readable.from([data]),
    },
  };
}
function failure(status, code) {
  return reply(
    status,
    "<Error><Code>" + code + "</Code><Message>" + code + "</Message></Error>",
    { "content-type": "application/xml" },
  );
}
export function localMedia(template, region) {
  const entries = new Map();
  let calls = 0;
  function client(role, loseAck = false) {
    if (!["ads", "stream", "hub"].includes(role)) throw Error("unknown role");
    return new S3Client({
      region,
      endpoint: "https://pp-media.invalid",
      forcePathStyle: true,
      maxAttempts: 1,
      credentials: { accessKeyId: "synthetic", secretAccessKey: "synthetic" },
      requestHandler: {
        async handle(req) {
          calls++;
          if (
            req.hostname !== "pp-media.invalid" ||
            req.protocol !== "https:" ||
            !req.path.startsWith("/" + Bucket + "/")
          )
            throw Error("unexpected target");
          const key = req.path.slice(Bucket.length + 2);
          validate(key);
          if (req.method === "GET") {
            if (!permitted(template, role, "s3:GetObject", key))
              return failure(403, "AccessDenied");
            if (!entries.has(key)) return failure(404, "NoSuchKey");
            return reply(200, entries.get(key), {
              "content-type": "video/webm",
            });
          }
          if (req.method !== "PUT" || req.headers["if-none-match"] !== "*")
            throw Error("unexpected request");
          if (!permitted(template, role, "s3:PutObject", key))
            return failure(403, "AccessDenied");
          if (entries.has(key)) return failure(412, "PreconditionFailed");
          entries.set(key, Buffer.from(req.body));
          if (loseAck) throw Error("lost ACK");
          return reply(200);
        },
      },
    });
  }
  return {
    calls: () => calls,
    versions: (key) => Number(entries.has(key)),
    fixture(key, bytes) {
      validate(key);
      entries.set(key, Buffer.from(bytes));
    },
    async read(role, Key) {
      validate(Key);
      const result = await client(role).send(
        new GetObjectCommand({ Bucket, Key }),
      );
      return Buffer.from(await result.Body.transformToByteArray());
    },
    async write(role, Key, Body, { loseAck = false } = {}) {
      validate(Key);
      try {
        await client(role, loseAck).send(
          new PutObjectCommand({ Bucket, Key, Body, IfNoneMatch: "*" }),
        );
        return "stored";
      } catch (error) {
        if (error.name !== "PreconditionFailed") throw error;
        // Only the test oracle sees both buffers. Hub has no GET permission.
        if (!entries.get(Key)?.equals(Body)) throw Error("conflict");
        return "duplicate";
      }
    },
  };
}
