CREATE TABLE content_question_revision_snapshots (
  revision_id uuid PRIMARY KEY,
  item_id uuid NOT NULL,
  artifact_id uuid NOT NULL,
  item_type text NOT NULL DEFAULT 'question' CHECK (item_type = 'question'),
  ready_version_no integer NOT NULL CHECK (ready_version_no > 0),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  ready_at timestamptz NOT NULL DEFAULT now(),
  question_payload jsonb NOT NULL CHECK (jsonb_typeof(question_payload) = 'object'),
  CONSTRAINT content_question_revision_snapshots_item_version_key
    UNIQUE (item_id, ready_version_no),
  CONSTRAINT content_question_revision_snapshots_revision_fkey
    FOREIGN KEY (revision_id, item_id, artifact_id, item_type)
    REFERENCES content_revisions (id, item_id, artifact_id, item_type)
    ON DELETE RESTRICT,
  CONSTRAINT content_question_revision_snapshots_creator_fkey
    FOREIGN KEY (revision_id, item_id, artifact_id, created_by)
    REFERENCES content_revisions (id, item_id, artifact_id, created_by)
    ON DELETE RESTRICT
);
