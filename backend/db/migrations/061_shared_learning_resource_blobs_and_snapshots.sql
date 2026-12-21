CREATE TABLE learning_resource_blobs (
  id uuid PRIMARY KEY,
  content_sha256 text NOT NULL UNIQUE CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 52428800),
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT learning_resource_blobs_size_matches_content
    CHECK (octet_length(content) = size_bytes)
);

ALTER TABLE class_learning_resource_files
  ADD COLUMN blob_id uuid,
  ADD COLUMN content_sha256 text,
  ALTER COLUMN content DROP NOT NULL,
  ADD CONSTRAINT class_learning_resource_files_blob_sha256_check
    CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT class_learning_resource_files_blob_fkey
    FOREIGN KEY (blob_id) REFERENCES learning_resource_blobs (id) ON DELETE RESTRICT;

ALTER TABLE class_learning_resource_assets
  ADD COLUMN blob_id uuid,
  ADD COLUMN content_sha256 text,
  ALTER COLUMN content DROP NOT NULL,
  ADD CONSTRAINT class_learning_resource_assets_blob_sha256_check
    CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT class_learning_resource_assets_blob_fkey
    FOREIGN KEY (blob_id) REFERENCES learning_resource_blobs (id) ON DELETE RESTRICT,
  ADD CONSTRAINT class_learning_resource_assets_resource_id_id_key
    UNIQUE (resource_id, id);

ALTER TABLE teacher_lesson_draft_assets
  ADD COLUMN blob_id uuid,
  ADD COLUMN content_sha256 text,
  ALTER COLUMN content DROP NOT NULL,
  ADD CONSTRAINT teacher_lesson_draft_assets_blob_sha256_check
    CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT teacher_lesson_draft_assets_blob_fkey
    FOREIGN KEY (blob_id) REFERENCES learning_resource_blobs (id) ON DELETE RESTRICT,
  ADD CONSTRAINT teacher_lesson_draft_assets_draft_id_id_key
    UNIQUE (draft_id, id);

CREATE INDEX class_learning_resource_files_blob_idx
  ON class_learning_resource_files (blob_id)
  WHERE blob_id IS NOT NULL;

CREATE INDEX class_learning_resource_assets_blob_idx
  ON class_learning_resource_assets (blob_id)
  WHERE blob_id IS NOT NULL;

CREATE INDEX teacher_lesson_draft_assets_blob_idx
  ON teacher_lesson_draft_assets (blob_id)
  WHERE blob_id IS NOT NULL;

ALTER TABLE class_learning_resource_versions
  ADD COLUMN content_sha256 text,
  ALTER COLUMN content DROP NOT NULL,
  ADD CONSTRAINT class_learning_resource_versions_content_sha256_check
    CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$');

ALTER TABLE teacher_lesson_drafts
  ADD CONSTRAINT teacher_lesson_drafts_id_artifact_key
    UNIQUE (id, provenance_artifact_id);

CREATE TABLE teacher_lesson_draft_content_snapshots (
  id uuid PRIMARY KEY,
  draft_id uuid NOT NULL,
  artifact_id uuid NOT NULL,
  item_id uuid NOT NULL,
  item_type text NOT NULL DEFAULT 'document' CHECK (item_type = 'document'),
  revision_id uuid NOT NULL,
  revision_no integer NOT NULL CHECK (revision_no > 0),
  title text NOT NULL,
  editor_document jsonb NOT NULL CHECK (jsonb_typeof(editor_document) = 'object'),
  is_restorable boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT teacher_lesson_draft_content_snapshot_revision_key
    UNIQUE (draft_id, revision_id),
  CONSTRAINT teacher_lesson_draft_content_snapshot_version_key
    UNIQUE (draft_id, revision_no),
  CONSTRAINT teacher_lesson_draft_content_snapshot_id_draft_key
    UNIQUE (id, draft_id),
  CONSTRAINT teacher_lesson_draft_snapshot_target_fkey
    FOREIGN KEY (draft_id, artifact_id)
    REFERENCES teacher_lesson_drafts (id, provenance_artifact_id) ON DELETE RESTRICT,
  CONSTRAINT teacher_lesson_draft_snapshot_revision_fkey
    FOREIGN KEY (revision_id, item_id, artifact_id, item_type)
    REFERENCES content_revisions (id, item_id, artifact_id, item_type) ON DELETE RESTRICT
);

CREATE INDEX teacher_lesson_draft_content_snapshots_history_idx
  ON teacher_lesson_draft_content_snapshots (draft_id, revision_no DESC);

CREATE TABLE teacher_lesson_draft_snapshot_assets (
  draft_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  CONSTRAINT teacher_lesson_draft_snapshot_assets_key
    PRIMARY KEY (snapshot_id, asset_id),
  CONSTRAINT teacher_lesson_draft_snapshot_assets_snapshot_fkey
    FOREIGN KEY (snapshot_id, draft_id)
    REFERENCES teacher_lesson_draft_content_snapshots (id, draft_id) ON DELETE CASCADE,
  CONSTRAINT teacher_lesson_draft_snapshot_assets_asset_fkey
    FOREIGN KEY (draft_id, asset_id)
    REFERENCES teacher_lesson_draft_assets (draft_id, id) ON DELETE RESTRICT
);

CREATE TABLE class_learning_resource_content_snapshots (
  id uuid PRIMARY KEY,
  resource_id uuid NOT NULL,
  version_id uuid NOT NULL,
  version_no integer NOT NULL CHECK (version_no > 0),
  content text NOT NULL,
  editor_document jsonb,
  file_id uuid,
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  is_restorable boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT class_learning_resource_content_snapshot_version_key
    UNIQUE (resource_id, version_no),
  CONSTRAINT class_learning_resource_content_snapshot_id_resource_key
    UNIQUE (id, resource_id),
  CONSTRAINT class_learning_resource_content_snapshot_version_id_key
    UNIQUE (version_id),
  CONSTRAINT class_learning_resource_content_snapshot_version_fkey
    FOREIGN KEY (version_id, resource_id)
    REFERENCES class_learning_resource_versions (id, resource_id) ON DELETE RESTRICT,
  CONSTRAINT class_learning_resource_content_snapshot_file_fkey
    FOREIGN KEY (resource_id, file_id)
    REFERENCES class_learning_resource_files (resource_id, id) ON DELETE RESTRICT
);

CREATE INDEX class_learning_resource_content_snapshots_history_idx
  ON class_learning_resource_content_snapshots (resource_id, version_no DESC);

CREATE TABLE class_learning_resource_snapshot_assets (
  resource_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  CONSTRAINT class_learning_resource_snapshot_assets_key
    PRIMARY KEY (snapshot_id, asset_id),
  CONSTRAINT class_learning_resource_snapshot_assets_snapshot_fkey
    FOREIGN KEY (snapshot_id, resource_id)
    REFERENCES class_learning_resource_content_snapshots (id, resource_id) ON DELETE CASCADE,
  CONSTRAINT class_learning_resource_snapshot_assets_asset_fkey
    FOREIGN KEY (resource_id, asset_id)
    REFERENCES class_learning_resource_assets (resource_id, id) ON DELETE RESTRICT
);

ALTER TABLE teacher_assessments
  ADD CONSTRAINT teacher_assessments_id_artifact_key
    UNIQUE (id, provenance_artifact_id);

CREATE TABLE teacher_assessment_content_snapshots (
  id uuid PRIMARY KEY,
  assessment_id uuid NOT NULL,
  artifact_id uuid NOT NULL,
  item_id uuid NOT NULL,
  item_type text NOT NULL DEFAULT 'assessment' CHECK (item_type = 'assessment'),
  revision_id uuid NOT NULL,
  revision_no integer NOT NULL CHECK (revision_no > 0),
  title text NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  sections jsonb NOT NULL CHECK (jsonb_typeof(sections) = 'array'),
  is_restorable boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT teacher_assessment_content_snapshot_revision_key
    UNIQUE (assessment_id, revision_id),
  CONSTRAINT teacher_assessment_content_snapshot_version_key
    UNIQUE (assessment_id, revision_no),
  CONSTRAINT teacher_assessment_content_snapshot_id_assessment_key
    UNIQUE (id, assessment_id),
  CONSTRAINT teacher_assessment_content_snapshot_target_fkey
    FOREIGN KEY (assessment_id, artifact_id)
    REFERENCES teacher_assessments (id, provenance_artifact_id) ON DELETE RESTRICT,
  CONSTRAINT teacher_assessment_content_snapshot_revision_fkey
    FOREIGN KEY (revision_id, item_id, artifact_id, item_type)
    REFERENCES content_revisions (id, item_id, artifact_id, item_type) ON DELETE RESTRICT
);

CREATE INDEX teacher_assessment_content_snapshots_history_idx
  ON teacher_assessment_content_snapshots (assessment_id, revision_no DESC);

ALTER TABLE content_question_revision_snapshots
  ADD COLUMN is_restorable boolean NOT NULL DEFAULT true;

CREATE INDEX content_question_revision_snapshots_restorable_idx
  ON content_question_revision_snapshots (item_id, ready_version_no DESC)
  WHERE is_restorable;
