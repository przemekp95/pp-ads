import { resumes } from "./ssai-resume.js";
import { traceHeaders } from "../../../packages/contracts/telemetry.js";
import {
  Body,
  Headers,
  Controller,
  Post,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Response } from "express";

@Controller("api/v1/decisions")
export class AdClient {
  @Post()
  decision(@Body() body: unknown, @Res() response: Response) {
    return this.forward("", body, response);
  }
  @Post("vast")
  vast(
    @Body() body: unknown,
    @Headers("origin") origin: string,
    @Res() response: Response,
  ) {
    return this.forward("/vast", body, response, origin);
  }
  @Post("events")
  events(@Body() body: unknown, @Res() response: Response) {
    return this.forward("/events", body, response);
  }
  @Post("media")
  media(@Body() body: unknown, @Res() response: Response) {
    return this.forward("/media", body, response);
  }
  @Post("confirm") confirm(@Body() body: unknown, @Res() response: Response) {
    resumes.observe(body);
    return this.forward("/confirm", body, response);
  }
  @Post("complete") complete(@Body() body: unknown, @Res() response: Response) {
    return this.forward("/complete", body, response);
  }
  @Post("release") release(@Body() body: unknown, @Res() response: Response) {
    return this.forward("/release", body, response);
  }
  @Post("report") report(@Body() body: unknown, @Res() response: Response) {
    return this.forward("/report", body, response);
  }
  private async forward(
    path: Op,
    body: unknown,
    response: Response,
    origin?: string,
  ) {
    try {
      const upstream = await callAds(path, body);
      if (!upstream.ok) {
        await upstream.body?.cancel();
        return response.sendStatus(upstream.status);
      }
      const type =
        path === "/vast"
          ? "application/xml"
          : path === "/media"
            ? "video/webm"
            : "application/json";
      if (upstream.headers.get("content-type")?.split(";")[0] !== type) {
        await upstream.body?.cancel();
        throw new ServiceUnavailableException();
      }
      if (path === "/vast") {
        // Stream validates the local Origin before dispatch. Return same-origin
        // links only. The player also checks every byte against the decision.
        if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
          throw Error();
        const xml = (await boundedBody(upstream, 8192)).toString("utf8");
        return response
          .status(upstream.status)
          .type(type)
          .send(
            xml.replaceAll(new URL(upstream.url).origin + "/", origin + "/"),
          );
      }
      return response
        .status(upstream.status)
        .type(type)
        .send(
          await boundedBody(
            upstream,
            path === "/media" ? 10 * 1024 * 1024 : 65536,
          ),
        );
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}

export async function boundedBody(
  response: globalThis.Response,
  limit: number,
) {
  if (
    !response.body ||
    Number(response.headers.get("content-length")) > limit
  ) {
    await response.body?.cancel();
    throw new ServiceUnavailableException();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw new ServiceUnavailableException();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

type Op =
  | "/events"
  | "/vast"
  | ""
  | "/media"
  | "/confirm"
  | "/complete"
  | "/release"
  | "/report";
export function callAds(path: Op, body: unknown) {
  const origin =
    process.env.PP_PROFILE === "local" && process.env.PP_BIND_POD === "1"
      ? "http://pp-ads:4321"
      : "http://127.0.0.1:4321";
  return fetch(`${origin}/api/v1/decisions${path}`, {
    method: "POST",
    headers: { ...traceHeaders(), origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(1400),
  });
}
