ALTER TABLE class_learning_resources
  ADD COLUMN deleted_at timestamptz;

ALTER TABLE class_learning_resource_files
  DROP CONSTRAINT class_learning_resource_files_resource_id_key;

ALTER TABLE class_learning_resource_files
  ADD COLUMN version_no integer NOT NULL DEFAULT 1 CHECK (version_no > 0),
  ADD COLUMN is_current boolean NOT NULL DEFAULT true,
  ADD COLUMN replaces_file_id uuid,
  ADD COLUMN history_origin text NOT NULL DEFAULT 'migration_baseline'
    CHECK (history_origin IN ('migration_baseline', 'uploaded'));

ALTER TABLE class_learning_resource_files
  ALTER COLUMN history_origin SET DEFAULT 'uploaded',
  ADD CONSTRAINT class_learning_resource_files_resource_id_id_key UNIQUE (resource_id, id),
  ADD CONSTRAINT class_learning_resource_files_resource_version_key UNIQUE (resource_id, version_no),
  ADD CONSTRAINT class_learning_resource_files_replaces_same_resource_fkey
    FOREIGN KEY (resource_id, replaces_file_id)
    REFERENCES class_learning_resource_files (resource_id, id)
    ON DELETE RESTRICT;

CREATE UNIQUE INDEX class_learning_resource_files_one_current_idx
  ON class_learning_resource_files (resource_id)
  WHERE is_current;

CREATE INDEX class_learning_resource_files_history_idx
  ON class_learning_resource_files (resource_id, version_no DESC);

CREATE TABLE class_learning_resource_versions (
  id uuid PRIMARY KEY,
  resource_id uuid NOT NULL REFERENCES class_learning_resources(id) ON DELETE RESTRICT,
  version_no integer NOT NULL CHECK (version_no > 0),
  created_by uuid NOT NULL REFERENCES teacher_profiles(user_id) ON DELETE RESTRICT,
  change_kind text NOT NULL
    CHECK (change_kind IN ('migration_baseline', 'created', 'updated', 'file_replaced', 'metadata_updated')),
  history_origin text NOT NULL
    CHECK (history_origin IN ('migration_baseline', 'application')),
  captured_at timestamptz NOT NULL DEFAULT now(),
  subject text NOT NULL,
  academic_year text NOT NULL,
  semester text NOT NULL,
  chapter text NOT NULL,
  lesson text NOT NULL,
  period text,
  title text NOT NULL,
  resource_type text NOT NULL,
  resource_type_custom text NOT NULL DEFAULT '',
  link_url text NOT NULL DEFAULT '',
  content text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  editor_document jsonb,
  source_type text NOT NULL CHECK (
    source_type IN ('unknown', 'self_authored', 'open_license', 'licensed', 'third_party_basis', 'external_link')
  ),
  author text NOT NULL DEFAULT '',
  source_url text NOT NULL DEFAULT '',
  license_type text NOT NULL DEFAULT '',
  copyright_status text NOT NULL CHECK (copyright_status IN ('unknown', 'teacher_declared')),
  access_scope text NOT NULL CHECK (access_scope IN ('personal', 'class')),
  ai_processing_allowed boolean NOT NULL,
  rights_notes text NOT NULL DEFAULT '',
  file_id uuid,
  file_name text,
  file_media_type text,
  file_size_bytes integer,
  CONSTRAINT class_learning_resource_versions_resource_version_key UNIQUE (resource_id, version_no),
  CONSTRAINT class_learning_resource_versions_resource_file_fkey
    FOREIGN KEY (resource_id, file_id)
    REFERENCES class_learning_resource_files (resource_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT class_learning_resource_versions_file_snapshot_check CHECK (
    (file_id IS NULL AND file_name IS NULL AND file_media_type IS NULL AND file_size_bytes IS NULL)
    OR
    (file_id IS NOT NULL AND file_name IS NOT NULL AND file_media_type IS NOT NULL
      AND file_size_bytes BETWEEN 1 AND 52428800)
  )
);

CREATE INDEX class_learning_resource_versions_history_idx
  ON class_learning_resource_versions (resource_id, version_no DESC);

INSERT INTO class_learning_resource_versions (
  id, resource_id, version_no, created_by, change_kind, history_origin, captured_at,
  subject, academic_year, semester, chapter, lesson, period, title, resource_type,
  resource_type_custom, link_url, content, note, editor_document,
  source_type, author, source_url, license_type, copyright_status, access_scope,
  ai_processing_allowed, rights_notes, file_id, file_name, file_media_type, file_size_bytes
)
SELECT gen_random_uuid(), r.id, 1, r.teacher_user_id, 'migration_baseline', 'migration_baseline', now(),
       r.subject, r.academic_year, r.semester, r.chapter, r.lesson, r.period, r.title, r.resource_type,
       r.resource_type_custom, r.link_url, r.content, r.note, r.editor_document,
       r.source_type, r.author, r.source_url, r.license_type, r.copyright_status, r.access_scope,
       r.ai_processing_allowed, r.rights_notes, f.id, f.original_name, f.media_type, f.size_bytes
  FROM class_learning_resources r
  LEFT JOIN class_learning_resource_files f
    ON f.resource_id = r.id AND f.is_current
ON CONFLICT (resource_id, version_no) DO NOTHING;
