import { HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import wasmBinaryUrl from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import wasmLoaderUrl from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import { withIsolatedMediaPipeGlobals } from './pages/student/exams/mediapipeModuleIsolation';

export const HAND_LANDMARKER_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface LoadedLabHandLandmarker {
  landmarker: HandLandmarker;
  loadMs: number;
}

export async function loadLabHandLandmarker(): Promise<LoadedLabHandLandmarker> {
  const startedAt = performance.now();
  const landmarker = await withIsolatedMediaPipeGlobals(() => (
    HandLandmarker.createFromOptions(
      {
        wasmLoaderPath: wasmLoaderUrl,
        wasmBinaryPath: wasmBinaryUrl,
      },
      {
        baseOptions: {
          modelAssetPath: HAND_LANDMARKER_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      },
    )
  ));
  return { landmarker, loadMs: performance.now() - startedAt };
}

export type LabHandLandmarkerResult = HandLandmarkerResult;
