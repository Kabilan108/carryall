import { BunHttpClient, BunRuntime, BunServices } from "@effect/platform-bun";
import { Console, Effect, Layer, Predicate } from "effect";
import { CliConfig, CliOutput, Command, GlobalFlag } from "effect/cli";

import packageJson from "../package.json" with { type: "json" };
import { carry } from "./commands.ts";
import { printable } from "./output.ts";
import type { Failure } from "./problem.ts";
import { explain } from "./problem.ts";

const args = Bun.argv.slice(2);

const namesCommand = args.some((arg) => !arg.startsWith("-"));

const wantsJson = args.includes("--json");

const report = (problem: { readonly code: string; readonly message: string }) =>
  problem.message === ""
    ? Effect.void
    : Console.error(
        wantsJson
          ? JSON.stringify({ error: problem })
          : `carry: ${printable(problem.message)}`
      );

const presenter = CliOutput.layerPresenter({
  present: (event) =>
    Predicate.isTagged(event, "InvalidInvocation")
      ? Effect.void
      : CliOutput.defaultPresenter.present(event),
});

Command.runWith(carry, { version: packageJson.version })(
  args.length === 0 ? ["--help"] : args
).pipe(
  Effect.tapError((failure: Failure) => report(explain(failure))),
  Effect.tapDefect((defect) =>
    report({ code: "Unexpected", message: String(defect) })
  ),
  Effect.provide(
    Layer.mergeAll(
      BunHttpClient.layer,
      BunServices.layer,
      CliConfig.layer({
        builtIns: namesCommand
          ? [GlobalFlag.Help]
          : [GlobalFlag.Help, GlobalFlag.Version],
      }),
      presenter
    )
  ),
  BunRuntime.runMain({ disableErrorReporting: true })
);
