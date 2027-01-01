import { Refused } from "@carryall/contracts/errors";
import { BunHttpClient } from "@effect/platform-bun";
import {
  Cache,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Result,
  Schema,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";

import { Settings } from "./settings.ts";

const socketPath = "/var/run/tailscale/tailscaled.sock";

const Whois = Schema.Struct({ Node: Schema.Struct({ Name: Schema.String }) });

export class Tailscale extends Context.Service<
  Tailscale,
  {
    readonly deviceAt: (address: string) => Effect.Effect<string, Refused>;
  }
>()("@carryall/server/callers/Tailscale") {
  static readonly layer = Layer.effect(
    Tailscale,
    Effect.gen(function* make() {
      const client = yield* HttpClient.HttpClient;

      const deviceAt = Effect.fn("Tailscale.deviceAt")(
        function* deviceAt(address: string) {
          const response = yield* client.get(
            "http://local-tailscaled.sock/localapi/v0/whois",
            { urlParams: { addr: `${address}:1` } }
          );

          const { Node } = yield* HttpClientResponse.filterStatusOk(
            response
          ).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Whois)));

          const [name = Node.Name] = Node.Name.split(".");

          return name;
        },
        Effect.timeout("5 seconds"),
        Effect.tapError((failure) =>
          Effect.logWarning("Tailscale lookup failed", failure)
        ),
        Effect.mapError(
          () => new Refused({ reason: "Tailscale doesn't know this device." })
        )
      );

      return { deviceAt };
    })
  ).pipe(Layer.provide(BunHttpClient.layerOptions({ unix: socketPath })));
}

const parseAddress = (text: string) =>
  NetAddress.ipFromString(text.trim()).pipe(
    Result.map((address) => NetAddress.toCanonical(address)),
    Result.getSuccess
  );

const make = Effect.gen(function* make() {
  const tailscale = yield* Tailscale;
  const { deviceKinds, deviceNames, self } = yield* Settings;
  const readableNames = new Map(Object.entries(deviceNames));

  const kinds = Object.fromEntries(
    Object.entries(deviceKinds).map(([name, kind]) => [
      readableNames.get(name) ?? name,
      kind,
    ])
  );

  const devices = yield* Cache.makeWith(tailscale.deviceAt, {
    capacity: 256,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? "5 minutes" : Duration.zero),
  });

  const tailscaleName = Effect.fnUntraced(function* tailscaleName(
    socketAddress: string,
    forwardedFor: string | undefined
  ) {
    const socket = parseAddress(socketAddress);

    const proxied = Option.exists(socket, (address) =>
      NetAddress.isLoopback(address)
    );

    if (proxied && forwardedFor === undefined) {
      return self;
    }

    const caller = proxied
      ? parseAddress(forwardedFor?.split(",").at(-1) ?? "")
      : socket;

    return Option.isSome(caller)
      ? yield* Cache.get(devices, NetAddress.formatUrlHost(caller.value))
      : yield* new Refused({ reason: "The caller's address is unreadable." });
  });

  const identify = Effect.fn("Callers.identify")(function* identify(
    socketAddress: string,
    forwardedFor: string | undefined
  ) {
    const name = yield* tailscaleName(socketAddress, forwardedFor);

    return readableNames.get(name) ?? name;
  });

  return { identify, kinds };
});

export class Callers extends Context.Service<
  Callers,
  Effect.Success<typeof make>
>()("@carryall/server/callers") {
  static readonly layer = Layer.effect(Callers, make);
}
