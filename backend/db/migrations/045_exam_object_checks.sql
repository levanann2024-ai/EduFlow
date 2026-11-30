CREATE TABLE teacher_exam_object_checks (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES teacher_exam_sessions(id) ON DELETE CASCADE,
  student_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  detected_at timestamptz NOT NULL,
  detector_label text NOT NULL CHECK (detector_label = 'cell phone'),
  detector_score numeric(5, 4) NOT NULL CHECK (detector_score BETWEEN 0 AND 1),
  bbox jsonb NOT NULL CHECK (jsonb_typeof(bbox) = 'object'),
  duration_ms integer NOT NULL CHECK (duration_ms BETWEEN 1500 AND 36000000),
  processing_status text NOT NULL DEFAULT 'queued'
    CHECK (processing_status IN ('queued', 'processing', 'complete', 'failed')),
  classification text CHECK (classification IN ('PHONE', 'CALCULATOR', 'UNCERTAIN')),
  confidence numeric(5, 4) CHECK (confidence BETWEEN 0 AND 1),
  reason text CHECK (reason IS NULL OR length(reason) <= 300),
  review_status text NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK (review_status IN ('PENDING_REVIEW', 'REVIEWED', 'NOT_REQUIRED')),
  error_code text CHECK (error_code IS NULL OR length(error_code) <= 80),
  request_image bytea CHECK (request_image IS NULL OR octet_length(request_image) <= 524288),
  evidence bytea CHECK (evidence IS NULL OR octet_length(evidence) <= 524288),
  evidence_reference uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, event_id),
  CHECK (
    (processing_status = 'complete' AND classification IS NOT NULL AND confidence IS NOT NULL)
    OR processing_status <> 'complete'
  ),
  CHECK (
    classification <> 'CALCULATOR'
    OR (evidence IS NULL AND evidence_reference IS NULL)
  )
);

CREATE INDEX teacher_exam_object_checks_queue_idx
  ON teacher_exam_object_checks (created_at, id)
  WHERE processing_status = 'queued';

CREATE INDEX teacher_exam_object_checks_session_idx
  ON teacher_exam_object_checks (session_id, created_at DESC);

CREATE INDEX teacher_exam_object_checks_evidence_idx
  ON teacher_exam_object_checks (session_id, id)
  WHERE evidence IS NOT NULL;
