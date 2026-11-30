export interface LabCropBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const LAB_CROP_PADDING_RATIO = 0.12;

export function getPaddedLabCropBounds(
  bbox: [number, number, number, number],
  frameWidth: number,
  frameHeight: number,
  paddingRatio = LAB_CROP_PADDING_RATIO,
): LabCropBounds {
  if (
    !bbox.every(Number.isFinite)
    || !Number.isFinite(frameWidth)
    || !Number.isFinite(frameHeight)
    || frameWidth <= 0
    || frameHeight <= 0
    || !Number.isFinite(paddingRatio)
    || paddingRatio < 0
  ) {
    throw new Error('Crop bounds or frame dimensions are invalid.');
  }

  const [x, y, width, height] = bbox;
  if (width <= 0 || height <= 0) throw new Error('Detection bounding box has no area.');
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.min(frameWidth, x + width);
  const bottom = Math.min(frameHeight, y + height);
  if (right <= left || bottom <= top) throw new Error('Detection bounding box is outside the frame.');

  const paddingX = (right - left) * paddingRatio;
  const paddingY = (bottom - top) * paddingRatio;
  const cropLeft = Math.max(0, Math.floor(left - paddingX));
  const cropTop = Math.max(0, Math.floor(top - paddingY));
  const cropRight = Math.min(frameWidth, Math.ceil(right + paddingX));
  const cropBottom = Math.min(frameHeight, Math.ceil(bottom + paddingY));
  if (cropRight <= cropLeft || cropBottom <= cropTop) throw new Error('Padded crop bounds have no area.');

  return {
    x: cropLeft,
    y: cropTop,
    width: cropRight - cropLeft,
    height: cropBottom - cropTop,
  };
}
