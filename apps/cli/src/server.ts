import { Carryall } from "@carryall/client/api";
import { Config, Effect, Layer } from "effect";

export const serverUrl = Config.URL("CARRYALL_URL").pipe(
  Config.map(({ origin }) => origin)
);

export const carryallLayer = Layer.unwrap(
  serverUrl.pipe(Effect.map((url) => Carryall.layer(url)))
);
