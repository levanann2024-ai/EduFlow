ALTER TABLE teacher_exam_sessions
  DROP CONSTRAINT teacher_exam_sessions_status_check,
  ADD CONSTRAINT teacher_exam_sessions_status_check
    CHECK (status IN ('in-progress', 'review', 'submitted', 'terminated')),
  ADD COLUMN terminated_at timestamptz,
  ADD COLUMN terminated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN termination_reason text,
  ADD CONSTRAINT teacher_exam_sessions_termination_reason_check
    CHECK (termination_reason IS NULL OR termination_reason = 'PHONE_REVIEW_REJECTED'),
  ADD CONSTRAINT teacher_exam_sessions_termination_metadata_check
    CHECK (
      (status = 'terminated' AND terminated_at IS NOT NULL AND termination_reason IS NOT NULL)
      OR (status <> 'terminated' AND terminated_at IS NULL AND termination_reason IS NULL)
    );
