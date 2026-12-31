import { CarryallApi } from "@carryall/contracts/api";
import { writeHeader } from "@carryall/contracts/routes";
import type { Effect } from "effect";
import { Context, Layer } from "effect";
import type { HttpClient } from "effect/http";
import { HttpClient as Http, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";

const make = (baseUrl: string) =>
  HttpApiClient.make(CarryallApi, {
    baseUrl,
    transformClient: Http.mapRequest(
      HttpClientRequest.setHeader(writeHeader, "1")
    ),
  });

export class Carryall extends Context.Service<
  Carryall,
  Effect.Success<ReturnType<typeof make>>
>()("@carryall/client/api/Carryall") {
  static readonly layer = (
    baseUrl: string
  ): Layer.Layer<Carryall, never, HttpClient.HttpClient> =>
    Layer.effect(Carryall, make(baseUrl));
}
