UPDATE teacher_exam_object_checks
   SET processing_status = 'failed',
       error_code = 'OBJECT_CHECK_REPROCESS_REQUIRED',
       request_image = NULL,
       updated_at = now()
 WHERE processing_status IN ('queued', 'processing');

UPDATE teacher_exam_object_checks
   SET bbox = jsonb_set(bbox, '{coordinateSpace}', '"normalized"'::jsonb, true)
 WHERE bbox ? 'x' AND NOT (bbox ? 'frameWidth');

ALTER TABLE teacher_exam_object_checks
  DROP CONSTRAINT teacher_exam_object_checks_detector_label_check,
  DROP CONSTRAINT teacher_exam_object_checks_detector_score_check,
  DROP CONSTRAINT teacher_exam_object_checks_duration_ms_check,
  DROP CONSTRAINT teacher_exam_object_checks_classification_check,
  ALTER COLUMN detector_score DROP NOT NULL,
  ADD CONSTRAINT teacher_exam_object_checks_detector_label_check
    CHECK (length(trim(detector_label)) BETWEEN 1 AND 80),
  ADD CONSTRAINT teacher_exam_object_checks_detector_score_check
    CHECK (detector_score IS NULL OR detector_score BETWEEN 0 AND 1),
  ADD CONSTRAINT teacher_exam_object_checks_duration_ms_check
    CHECK (duration_ms BETWEEN 0 AND 36000000),
  ADD CONSTRAINT teacher_exam_object_checks_classification_check
    CHECK (classification IN ('PHONE', 'CALCULATOR', 'OTHER', 'UNCERTAIN')),
  ADD COLUMN detection_ms numeric(10, 2) CHECK (detection_ms IS NULL OR detection_ms BETWEEN 0 AND 60000),
  ADD COLUMN crop_ms numeric(10, 2) CHECK (crop_ms IS NULL OR crop_ms BETWEEN 0 AND 60000),
  ADD COLUMN gemini_ms numeric(10, 2) CHECK (gemini_ms IS NULL OR gemini_ms BETWEEN 0 AND 60000);

ALTER TABLE teacher_exam_object_checks
  ADD CONSTRAINT teacher_exam_object_checks_nonreviewable_evidence_check
    CHECK (
      classification NOT IN ('CALCULATOR', 'OTHER')
      OR (evidence IS NULL AND evidence_reference IS NULL)
    ),
  DROP COLUMN request_image;
