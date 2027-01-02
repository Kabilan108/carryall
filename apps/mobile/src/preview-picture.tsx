import type { App } from "@carryall/client/state/app";
import type { Region, Size } from "@carryall/client/view/crop";
import { cropAround, wideCrop } from "@carryall/client/view/crop";
import { nameOf, pictureOf } from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { useAtomValue } from "@effect/atom-react";
import { Image } from "expo-image";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import type { ReactNode } from "react";
import { use, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import { PicturePull } from "./drawer-pull.ts";
import { Action, Loading, Unavailable } from "./preview-controls.tsx";
import { isVisible, isZoomed, pageMatch, resized } from "./preview-layout.ts";
import { fonts, useTheme } from "./theme.ts";

const offset = (position: number, image: number, frame: number): number => {
  "worklet";
  const limit = Math.max(0, (image - frame) / 2);

  return Math.min(limit, Math.max(-limit, position));
};

interface ImageProps {
  readonly box: Region | null;
  readonly label: string;
  readonly pdf: boolean;
  readonly uri: string;
}

const Zoomable = ({ box, label, pdf, uri }: ImageProps): ReactNode => {
  const theme = useTheme();
  const [picture, setPicture] = useState<Size | null>(null);
  const [frame, setFrame] = useState<Size>({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);

  const fit = picture
    ? Math.min(frame.width / picture.width, frame.height / picture.height)
    : 1;

  const width = picture ? picture.width * fit : frame.width;
  const height = picture ? picture.height * fit : frame.height;
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);

  useEffect(() => {
    if (!picture || fit === 0) {
      return;
    }

    if (box) {
      const crop = cropAround(picture, frame, box, wideCrop);

      scale.value = crop.width / width;
      x.value = crop.left + (crop.width - frame.width) / 2;
      y.value = crop.top + (crop.height - frame.height) / 2;
    } else {
      scale.value = 1;
      x.value = 0;
      y.value = 0;
    }
  }, [box, fit, frame, picture, scale, width, x, y]);

  const zoom = (next: number, focusX: number, focusY: number) => {
    "worklet";
    const ratio = next / scale.value;

    x.value = offset(
      x.value * ratio + (focusX - frame.width / 2) * (1 - ratio),
      width * next,
      frame.width
    );
    y.value = offset(
      y.value * ratio + (focusY - frame.height / 2) * (1 - ratio),
      height * next,
      frame.height
    );
    scale.value = next;
  };

  const pinch = usePinchGesture({
    onUpdate: ({ focalX, focalY, scaleChange }) => {
      "worklet";
      zoom(
        Math.min(
          Math.max(8, scale.value),
          Math.max(1, scale.value * scaleChange)
        ),
        focalX,
        focalY
      );
    },
  });

  const fingers = useSharedValue(2);
  const pull = use(PicturePull);
  const zoomed = pull?.zoomed;

  useAnimatedReaction(
    () => (isZoomed(scale.value) ? 1 : 2),
    (next) => {
      fingers.value = next;
      zoomed?.set(next === 1);
    }
  );

  const pan = usePanGesture({
    averageTouches: true,
    minPointers: fingers,
    onUpdate: ({ changeX, changeY }) => {
      "worklet";
      x.value = offset(x.value + changeX, width * scale.value, frame.width);
      y.value = offset(y.value + changeY, height * scale.value, frame.height);
    },
  });

  const tap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (event) => {
      "worklet";
      zoom(isZoomed(scale.value) ? 1 : 2.5, event.x, event.y);
    },
  });

  const gesture = useSimultaneousGestures(
    pinch,
    pan,
    tap,
    ...(pull ? [pull.pan] : [])
  );

  const transform = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value },
      { translateY: y.value },
      { scale: scale.value },
    ],
  }));

  const hit = box ? { ...box } : null;

  const outline = useAnimatedStyle(() => {
    if (!hit) {
      return {};
    }

    return {
      left: frame.width / 2 + x.value + (hit.x - 0.5) * width * scale.value - 2,
      top:
        frame.height / 2 + y.value + (hit.y - 0.5) * height * scale.value - 2,
      width: hit.width * width * scale.value + 4,
      height: hit.height * height * scale.value + 4,
    };
  });

  if (failed) {
    return (
      <Unavailable
        retry={() => {
          setPicture(null);
          setFailed(false);
        }}
      />
    );
  }

  return (
    <GestureDetector gesture={gesture}>
      <View
        onLayout={({ nativeEvent: { layout } }) => {
          setFrame((current) => resized(current, layout));
        }}
        style={styles.canvas}
      >
        <Animated.View style={[{ width, height }, transform]}>
          <Image
            accessible
            accessibilityLabel={label}
            allowDownscaling={!pdf}
            contentFit="contain"
            onError={() => {
              setFailed(true);
            }}
            onLoad={({ source }) => {
              if (isVisible(source)) {
                setPicture((current) => resized(current, source));
              } else {
                setFailed(true);
              }
            }}
            source={uri}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        {box && picture && (
          <Animated.View
            pointerEvents="none"
            style={[styles.outline, { borderColor: theme.amber }, outline]}
          />
        )}
        {!picture && <Loading />}
      </View>
    </GestureDetector>
  );
};

export const Picture = ({
  app,
  entry,
}: {
  readonly app: App;
  readonly entry: Entry;
}): ReactNode => {
  const theme = useTheme();
  const { item, version, match } = entry;
  const [page, setPage] = useState(match?.page ?? 1);
  const pages = version.pageCount ?? 1;
  const path = pictureOf(item, version, page);
  const name = nameOf(item, version);

  const spot = useAtomValue(app.contents, ({ places }) =>
    pageMatch(entry, places, page)
  );

  const label = pages > 1 ? `${name}, page ${page}` : name;

  if (path === null) {
    return <Unavailable message="This file has no preview." />;
  }

  return (
    <>
      <Zoomable
        box={spot?.box ?? null}
        key={path}
        label={spot ? `${label}, match: ${spot.hit}` : label}
        pdf={version.pageCount !== null}
        uri={app.origin + path}
      />
      {pages > 1 && (
        <View style={styles.pages}>
          <Action
            disabled={page <= 1}
            icon={ChevronLeft}
            label="Previous page"
            onPress={() => {
              setPage(page - 1);
            }}
          />
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.count, { color: theme.ink }]}
          >
            {page} of {pages}
          </Text>
          <Action
            disabled={page >= pages}
            icon={ChevronRight}
            label="Next page"
            onPress={() => {
              setPage(page + 1);
            }}
          />
        </View>
      )}
    </>
  );
};

const styles = StyleSheet.create({
  canvas: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  outline: { position: "absolute", borderRadius: 3, borderWidth: 2 },
  count: {
    fontFamily: fonts.medium,
    fontSize: 15,
    fontVariant: ["tabular-nums"],
  },
  pages: {
    flexDirection: "row",
    gap: 12,
    justifyContent: "center",
    alignItems: "center",
  },
});
