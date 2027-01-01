import { Effect } from "effect";
import type { AudioPlayer, AudioStatus } from "expo-audio";

export const follow = <Player, Status>(
  player: Player,
  read: (player: Player) => Status,
  listen: (
    player: Player,
    changed: () => void
  ) => { readonly remove: () => void },
  report: (status: Status) => void
): (() => void) => {
  const update = () => {
    report(read(player));
  };

  const subscription = listen(player, update);

  update();

  return () => {
    subscription.remove();
  };
};

export const audioPhase = ({
  duration,
  error,
  isLoaded,
  playbackState,
  playing,
}: Pick<
  AudioStatus,
  "duration" | "error" | "isLoaded" | "playbackState" | "playing"
>): "failed" | "loading" | "ready" => {
  if (error !== null || playbackState === "idle") {
    return "failed";
  }

  return isLoaded || playing || duration > 0 ? "ready" : "loading";
};

export const seekTo = (
  player: Pick<AudioPlayer, "pause" | "play" | "seekTo">,
  time: number,
  play: boolean
) =>
  Effect.tryPromise(() => player.seekTo(time)).pipe(
    Effect.andThen(
      Effect.try(() => {
        if (play) {
          player.play();
        }
      })
    ),
    Effect.tapError(() =>
      Effect.ignore(
        Effect.try(() => {
          player.pause();
        })
      )
    )
  );
