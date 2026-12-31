import { plural } from "./days.ts";
import { sentLabel, speedLabel } from "./sizes.ts";

export interface Sample {
  readonly at: number;
  readonly sent: number;
}

const windowMillis = 5000;

export const addSample = (
  samples: readonly Sample[],
  next: Sample
): readonly Sample[] => {
  const last = samples.at(-1);

  if (last !== undefined && next.sent < last.sent) {
    return [next];
  }

  return [
    ...samples.filter(
      ({ at }, index) =>
        next.at - at <= windowMillis || index === samples.length - 1
    ),
    next,
  ];
};

const bytesPerSecond = (samples: readonly Sample[]): number | null => {
  const [first] = samples;
  const last = samples.at(-1);

  return first === undefined || last === undefined || last.at - first.at < 500
    ? null
    : ((last.sent - first.sent) * 1000) / (last.at - first.at);
};

const timeLeft = (seconds: number): string => {
  const whole = Math.max(1, Math.ceil(seconds));

  if (whole < 60) {
    return `${plural(whole, "second")} left`;
  }

  const minutes = Math.ceil(whole / 60);

  return minutes < 60
    ? `${plural(minutes, "minute")} left`
    : `${plural(Math.ceil(minutes / 60), "hour")} left`;
};

export interface TransferLabels {
  readonly fraction: number;
  readonly left: string;
  readonly sent: string;
  readonly speed: string;
}

export const transferLabels = (
  samples: readonly Sample[],
  size: number
): TransferLabels => {
  const sent = samples.at(-1)?.sent ?? 0;
  const speed = bytesPerSecond(samples);

  const labels = {
    fraction: size === 0 ? 1 : sent / size,
    sent: sentLabel(sent, size),
  };

  if (sent >= size) {
    return { ...labels, left: "Checking", speed: "" };
  }

  return speed === null || speed <= 0
    ? { ...labels, left: "", speed: "" }
    : {
        ...labels,
        left: timeLeft((size - sent) / speed),
        speed: speedLabel(speed),
      };
};
