export interface Size {
  readonly height: number;
  readonly width: number;
}

export interface Region extends Size {
  readonly x: number;
  readonly y: number;
}

export interface Crop {
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

export const closeCrop = 0.18;

export const wideCrop = 0.06;

const hitWidthInFrame = 0.6;

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

const centered = (center: number, picture: number, frame: number): number =>
  clamp(frame / 2 - center * picture, frame - picture, 0);

export const cropAround = (
  picture: Size,
  frame: Size,
  box: Region,
  hitHeight: number
): Crop => {
  const cover = Math.max(
    frame.width / picture.width,
    frame.height / picture.height
  );

  const byHeight = (frame.height * hitHeight) / (box.height * picture.height);

  const byWidth = (frame.width * hitWidthInFrame) / (box.width * picture.width);
  const scale = Math.max(cover, Math.min(byHeight, byWidth, 2));
  const width = picture.width * scale;
  const height = picture.height * scale;

  return {
    height,
    left: centered(box.x + box.width / 2, width, frame.width),
    top: centered(box.y + box.height / 2, height, frame.height),
    width,
  };
};
