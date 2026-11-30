ALTER TABLE teacher_exam_object_checks
  ADD COLUMN processing_started_at timestamptz,
  ADD COLUMN processing_deadline_at timestamptz;

UPDATE teacher_exam_object_checks
   SET processing_started_at = created_at,
       processing_deadline_at = created_at + interval '90 seconds'
 WHERE processing_status = 'processing';

ALTER TABLE teacher_exam_object_checks
  ADD CONSTRAINT teacher_exam_object_checks_processing_deadline_check
    CHECK (
      processing_status <> 'processing'
      OR (
        processing_started_at IS NOT NULL
        AND processing_deadline_at > processing_started_at
      )
    );

CREATE INDEX teacher_exam_object_checks_processing_deadline_idx
  ON teacher_exam_object_checks (processing_deadline_at)
  WHERE processing_status = 'processing';
