import { lengthLabel } from "@carryall/client/view/files";
import { Effect } from "effect";
import type { AudioPlayer } from "expo-audio";
import { useAudioPlayer } from "expo-audio";
import type { VideoPlayer } from "expo-video";
import { useVideoPlayer, VideoView } from "expo-video";
import { Pause, Play } from "lucide-react-native";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Loading, Unavailable } from "./preview-controls.tsx";
import { audioPhase, follow, seekTo } from "./preview-playback.ts";
import { fonts, useTheme } from "./theme.ts";

interface PlayerProps {
  readonly label: string;
  readonly retry: () => void;
  readonly uri: string;
}

const useStatus = <Player, Status>(
  player: Player,
  read: (player: Player) => Status,
  listen: Parameters<typeof follow<Player, Status>>[2]
): Status => {
  const [status, setStatus] = useState(() => read(player));

  useEffect(
    () => follow(player, read, listen, setStatus),
    [player, read, listen]
  );

  return status;
};

const readVideo = (player: VideoPlayer) => player.status;

const onVideo = (player: VideoPlayer, changed: () => void) =>
  player.addListener("statusChange", changed);

const readAudio = (player: AudioPlayer) => player.currentStatus;

const onAudio = (player: AudioPlayer, changed: () => void) =>
  player.addListener("playbackStatusUpdate", changed);

const Video = ({ label, retry, uri }: PlayerProps): ReactNode => {
  const player = useVideoPlayer({ uri, contentType: "progressive" });
  const status = useStatus(player, readVideo, onVideo);

  if (status === "error") {
    return <Unavailable message="Couldn’t play this video." retry={retry} />;
  }

  return (
    <>
      <VideoView
        accessibilityLabel={label}
        contentFit="contain"
        nativeControls
        player={player}
        style={{ flex: 1 }}
        surfaceType="textureView"
      />
      {status === "loading" && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Loading />
        </View>
      )}
    </>
  );
};

const Audio = ({ label, retry, uri }: PlayerProps): ReactNode => {
  const theme = useTheme();
  const player = useAudioPlayer(uri);
  const status = useStatus(player, readAudio, onAudio);
  const [failed, setFailed] = useState(false);
  const [width, setWidth] = useState(0);

  const phase = audioPhase(status);

  if (failed || phase === "failed") {
    return (
      <Unavailable message="Couldn’t play this recording." retry={retry} />
    );
  }

  if (phase === "loading") {
    return <Loading />;
  }

  const { currentTime, duration, playing } = status;
  const Icon = playing ? Pause : Play;
  const position = lengthLabel(Math.floor(currentTime));
  const length = lengthLabel(Math.floor(duration));

  const seek = (time: number, play = false) => {
    Effect.runFork(
      seekTo(player, Math.max(0, Math.min(duration, time)), play).pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            setFailed(true);
          })
        )
      )
    );
  };

  return (
    <View style={styles.audio}>
      <Pressable
        accessibilityLabel={`${playing ? "Pause" : "Play"} ${label}`}
        accessibilityRole="button"
        android_ripple={{ color: theme.dim }}
        onPress={() => {
          if (playing) {
            player.pause();
          } else if (status.playbackState === "ended") {
            seek(0, true);
          } else {
            player.play();
          }
        }}
        style={[styles.play, { backgroundColor: theme.ink }]}
      >
        <Icon color={theme.page} fill={theme.page} size={24} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Pressable
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          accessibilityLabel="Playback position"
          accessibilityRole="adjustable"
          accessibilityValue={{ text: `${position} of ${length}` }}
          disabled={duration <= 0}
          onAccessibilityAction={({ nativeEvent }) => {
            seek(
              currentTime + (nativeEvent.actionName === "increment" ? 10 : -10)
            );
          }}
          onLayout={({ nativeEvent }) => {
            setWidth(nativeEvent.layout.width);
          }}
          onPress={({ nativeEvent }) => {
            if (width > 0) {
              seek((nativeEvent.locationX / width) * duration);
            }
          }}
          style={styles.seek}
        >
          <View
            pointerEvents="none"
            style={[styles.track, { backgroundColor: theme.line }]}
          >
            <View
              style={[
                styles.progress,
                {
                  backgroundColor: theme.ink,
                  width:
                    duration > 0
                      ? width * Math.min(1, currentTime / duration)
                      : 0,
                },
              ]}
            />
          </View>
          <Text style={[styles.time, { color: theme.dim }]}>
            {position} / {length}
          </Text>
        </Pressable>
      </View>
    </View>
  );
};

export const Media = ({
  kind,
  uri,
  label,
}: Omit<PlayerProps, "retry"> & {
  readonly kind: "video" | "audio";
}): ReactNode => {
  const [attempt, setAttempt] = useState(0);
  const Player = kind === "audio" ? Audio : Video;

  return (
    <Player
      key={attempt}
      label={label}
      retry={() => {
        setAttempt(attempt + 1);
      }}
      uri={uri}
    />
  );
};

const styles = StyleSheet.create({
  audio: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 16,
    paddingHorizontal: 16,
  },
  play: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 28,
    width: 56,
    height: 56,
    overflow: "hidden",
  },
  seek: { justifyContent: "center", gap: 8, minHeight: 56 },
  track: { height: 5, borderRadius: 3, overflow: "hidden" },
  progress: { height: "100%" },
  time: {
    fontFamily: fonts.medium,
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
});
