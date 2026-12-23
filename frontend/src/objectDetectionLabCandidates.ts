import type { ObjectDetectionPrediction } from './pages/student/exams/objectDetectionGeometry';

export interface LabCandidateFilter {
  classFilterEnabled: boolean;
  selectedClasses: ReadonlySet<string>;
  confidenceThreshold: number;
}

export function isLabCandidate(
  prediction: Pick<ObjectDetectionPrediction, 'className' | 'confidence'>,
  filter: LabCandidateFilter,
) {
  return (!filter.classFilterEnabled || filter.selectedClasses.has(prediction.className))
     && prediction.confidence !== null
     && prediction.confidence >= filter.confidenceThreshold;
}
