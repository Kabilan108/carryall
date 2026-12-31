import { BunRuntime } from "@effect/platform-bun";
import { Layer } from "effect";

import { Tailscale } from "./callers.ts";
import { Server } from "./server.ts";
import { Settings } from "./settings.ts";

BunRuntime.runMain(
  Server.pipe(Layer.provide([Settings.layer, Tailscale.layer]), Layer.launch)
);
