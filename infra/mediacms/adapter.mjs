import { openAsBlob } from "node:fs";

const endpoint = "http://10.231.115.5/api/v1/media";
const title = "PP Stream Orbita";

export async function publish(asset, password, request = fetch) {
  if (!password || !asset.size || asset.type !== "video/webm")
    throw Error("MediaCMS invalid configuration or input");
  const headers = {
    Authorization: `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`,
  };
  async function call(path, expected, body) {
    const response = await request(endpoint + path, {
      headers,
      method: body ? "POST" : "GET",
      body,
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (response.status !== expected)
      throw Error(`MediaCMS HTTP ${response.status}`);
    return response.json();
  }
  const form = new FormData();
  form.set("title", title);
  form.set("media_file", asset, "film.webm");
  const { friendly_token: id } = await call("", 201, form);
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id))
    throw Error("MediaCMS invalid identifier");
  const detail = await call(`/${id}`, 200);
  // SingleMediaSerializer exposes the token only through get_absolute_url().
  const expectedView = new URL("/view?m=" + id, endpoint).href;
  const matches =
    detail.friendly_token === undefined
      ? detail.url === expectedView
      : detail.friendly_token === id &&
        (detail.url === undefined || detail.url === expectedView);
  if (detail.title !== title || !matches)
    throw Error("MediaCMS read-back mismatch");
  return id;
}

if (import.meta.main) {
  const asset = await openAsBlob(
    new URL("../../.local/media/film.webm", import.meta.url),
    { type: "video/webm" },
  );
  await publish(asset, process.env.CMS_ADMIN);
  console.log("MediaCMS confirmed Orbita upload and metadata");
}
