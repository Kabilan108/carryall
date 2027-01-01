import { Carryall } from "@carryall/client/api";
import type { App } from "@carryall/client/state/app";
import { createApp } from "@carryall/client/state/app";
import type { LocalFile } from "@carryall/client/state/platform";
import { CopyFailed } from "@carryall/client/state/platform";
import { TransferFailed } from "@carryall/client/uploader";
import { writeHeader } from "@carryall/contracts/routes";
import { DateTime, Effect, Layer } from "effect";
import {
  FetchHttpClient,
  HttpBody,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";

const mobileHttp = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* mobileHttp() {
    const client = yield* HttpClient.HttpClient;
    const api = HttpClient.tap(client, (response) => response.arrayBuffer);
    const regular = HttpClient.timeout(api, "30 seconds");
    const finish = HttpClient.timeout(api, "5 minutes");

    return HttpClient.makeWith(
      (request: Effect.Effect<HttpClientRequest.HttpClientRequest>) =>
        request.pipe(
          Effect.flatMap((req) =>
            req.method === "POST" && req.url.endsWith("/finish")
              ? finish.execute(req)
              : regular.execute(req)
          )
        ),
      Effect.succeed
    );
  })
).pipe(Layer.provide(FetchHttpClient.layer));

export const clientLayer = (origin: string) =>
  Carryall.layer(origin).pipe(
    Layer.provide(mobileHttp),
    Layer.merge(FetchHttpClient.layer)
  );

const copy = (text: string) =>
  Effect.tryPromise(() => import("expo-clipboard")).pipe(
    Effect.flatMap((clipboard) =>
      Effect.tryPromise(() => clipboard.setStringAsync(text))
    ),
    Effect.asVoid,
    Effect.mapError((cause) => new CopyFailed({ cause }))
  );

const textFile = (
  origin: string,
  fileName: string,
  text: string
): LocalFile => {
  const bytes = HttpBody.text(text).body;

  return {
    fileName,
    mediaType: "text/plain",
    send: ({ end, path, start }) =>
      HttpClientRequest.patch(`${origin}${path}`).pipe(
        HttpClientRequest.setHeader(writeHeader, "1"),
        HttpClientRequest.bodyUint8Array(bytes.subarray(start, end)),
        HttpClient.execute,
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.mapError((cause) =>
          cause.response
            ? new TransferFailed({ cause, status: cause.response.status })
            : new TransferFailed({ cause })
        ),
        Effect.timeoutOrElse({
          duration: "20 seconds",
          orElse: () => Effect.fail(new TransferFailed({ cause: "timeout" })),
        }),
        Effect.asVoid,
        Effect.provide(FetchHttpClient.layer)
      ),
    size: bytes.byteLength,
  };
};

export const mobileApp = (origin: string): App =>
  createApp({
    active: false,
    copy,
    layer: clientLayer(origin),
    origin,
    place: { locale: "en-GB", zone: DateTime.zoneMakeLocal() },
    textFile: (fileName, text) => textFile(origin, fileName, text),
  });
