import { request } from "node:https";
export const service = "https://127.0.0.1:19444/callback";
export function validatedUser(body) {
  const response = body?.serviceResponse;
  if (!response || Object.keys(response).length !== 1) return null;
  const user = response.authenticationSuccess?.user;
  return user === "alice" || user === "bob" ? user : null;
}
export function localCas(ca, path, body, cookie = "") {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port: 19443,
        ca,
        path: "/cas/" + path,
        method: body ? "POST" : "GET",
        headers: body
          ? {
              Cookie: cookie,
              "User-Agent": "PP-Local-CAS-Proof/1.0",
              Origin: "https://127.0.0.1:19443",
              Referer: "https://127.0.0.1:19443/cas/" + path,
              "Content-Type": "application/x-www-form-urlencoded",
            }
          : { "User-Agent": "PP-Local-CAS-Proof/1.0" },
        signal: AbortSignal.timeout(6000),
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("error", reject);
        res.on("data", (chunk) => {
          data += chunk;
          if (data.length > 1000000) res.destroy(Error("oversize"));
        });
        res.on("end", () =>
          resolve({
            data,
            status: res.statusCode,
            location: res.headers.location,
            cookie: (res.headers["set-cookie"] ?? [])
              .map((c) => c.split(";")[0])
              .join("; "),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
export async function validate(ca, ticket, target = service) {
  if (!/^ST-[A-Za-z0-9._-]{1,2048}$/.test(ticket)) return null;
  const query = new URLSearchParams({
    service: target,
    ticket,
    format: "JSON",
  });
  const response = await localCas(ca, "p3/serviceValidate?" + query);
  if (response.status !== 200) return null;
  return validatedUser(JSON.parse(response.data));
}
