import { DeviceKind } from "@carryall/contracts/domain";
import { Config, Context, Layer, Schema } from "effect";

const settings = Config.all({
  data: Config.NonEmptyString("CARRYALL_DATA"),
  deviceKinds: Config.schema(
    Schema.fromJsonString(Schema.Record(Schema.String, DeviceKind)),
    "CARRYALL_DEVICE_KINDS"
  ).pipe(Config.withDefault({})),
  deviceNames: Config.schema(
    Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
    "CARRYALL_DEVICE_NAMES"
  ).pipe(Config.withDefault({})),
  hosts: Config.Array(Schema.String, "CARRYALL_HOSTS").pipe(
    Config.withDefault(["localhost", "127.0.0.1"])
  ),
  listen: Config.NonEmptyString("CARRYALL_LISTEN").pipe(
    Config.withDefault("127.0.0.1")
  ),
  minFreeBytes: Config.Int("CARRYALL_MIN_FREE_BYTES").pipe(
    Config.withDefault(100_000_000_000)
  ),
  port: Config.Port("CARRYALL_PORT").pipe(Config.withDefault(8347)),
  self: Config.NonEmptyString("CARRYALL_SELF"),
  webDir: Config.option(Config.NonEmptyString("CARRYALL_WEB_DIR")),
});

export class Settings extends Context.Service<
  Settings,
  Config.Success<typeof settings>
>()("@carryall/server/settings") {
  static readonly layer = Layer.effect(Settings, settings);
}
