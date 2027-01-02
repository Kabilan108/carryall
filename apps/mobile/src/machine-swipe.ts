export const swipeStep = (x: number, y: number, velocity: number) => {
  "worklet";

  if (Math.abs(x) < 24 || Math.abs(x) < Math.abs(y) * 1.5) {
    return 0;
  }

  const flick = Math.abs(velocity) > 600;

  if (flick ? x * velocity < 0 : Math.abs(x) < 64) {
    return 0;
  }

  return x < 0 ? 1 : -1;
};
