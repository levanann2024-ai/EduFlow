import { cropPhoneEvidence } from './pages/student/exams/phoneDetectionPrototype';
import { getPaddedLabCropBounds } from './objectDetectionLabCropGeometry';

export { getPaddedLabCropBounds } from './objectDetectionLabCropGeometry';

export async function cropPaddedLabObjectEvidence(
  frame: HTMLCanvasElement,
  bbox: [number, number, number, number],
) {
  const bounds = getPaddedLabCropBounds(bbox, frame.width, frame.height);
  const result = await cropPhoneEvidence(frame, [
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height,
  ]);
  return { ...result, bounds };
}
