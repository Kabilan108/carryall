import { ByteSize, Effect, Schema, Stream } from "effect";
import type { PlatformError } from "effect";
import { ChildProcess } from "effect/process";
import type { ChildProcessSpawner } from "effect/process";

export class ToolFailed extends Schema.TaggedError<ToolFailed>()("ToolFailed", {
  reason: Schema.String,
  tool: Schema.String,
}) {
  override get message(): string {
    return `${this.tool}: ${this.reason}`;
  }
}

const withLimits =
  'echo 1000 > /proc/self/oom_score_adj; ulimit -v 4000000 -f 2000000; exec timeout -k 5 "$0" nice -n 19 "$@"';

const longestOutput = ByteSize.mebibytes(64);

export const toolLines = (
  tool: string,
  args: readonly string[],
  seconds = 60
): Stream.Stream<
  string,
  ToolFailed,
  ChildProcessSpawner.ChildProcessSpawner
> => {
  const broken = ({ message }: PlatformError.PlatformError) =>
    new ToolFailed({ reason: message, tool });

  return Stream.unwrap(
    Effect.gen(function* startTool() {
      const child = yield* ChildProcess.make(
        "/bin/sh",
        ["-c", withLimits, `${seconds}`, tool, ...args],
        {
          env: {
            MALLOC_ARENA_MAX: "2",
            OMP_THREAD_LIMIT: "1",
            VIPS_BLOCK_UNTRUSTED: "1",
            VIPS_CONCURRENCY: "2",
          },
          extendEnv: true,
          stderr: "ignore",
          stdin: "ignore",
        }
      );

      const ending = child.exitCode.pipe(
        Effect.filterOrFail(
          (code) => code === 0,
          (code) => new ToolFailed({ reason: `exit code ${code}`, tool })
        ),
        Effect.catchTag("PlatformError", broken)
      );

      return child.stdout.pipe(
        Stream.mapError(broken),
        Stream.limitBytes(longestOutput, () =>
          Stream.fail(new ToolFailed({ reason: "too much output", tool }))
        ),
        Stream.decodeText(),
        Stream.splitLines,
        Stream.concat(Stream.fromEffectDrain(ending))
      );
    }).pipe(Effect.catchTag("PlatformError", broken))
  );
};

export const runTool = (
  tool: string,
  args: readonly string[],
  seconds?: number
): Effect.Effect<
  readonly string[],
  ToolFailed,
  ChildProcessSpawner.ChildProcessSpawner
> => Stream.runCollect(toolLines(tool, args, seconds));
