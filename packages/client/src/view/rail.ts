const edge = 36;

const fastest = 8;

export const edgeScroll = (y: number, height: number): number => {
  const past = Math.max(edge - y, y - (height - edge), 0);
  const step = Math.min(fastest, Math.ceil((past / edge) * fastest));

  return y < height / 2 ? -step : step;
};
