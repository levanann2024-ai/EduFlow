CREATE TABLE class_learning_resource_textbook_metadata (
  resource_id uuid NOT NULL,
  file_id uuid NOT NULL,
  metadata jsonb NOT NULL CHECK (
    jsonb_typeof(metadata) = 'object'
    AND metadata ? 'fields'
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (resource_id, file_id),
  CONSTRAINT class_learning_resource_textbook_metadata_file_fkey
    FOREIGN KEY (resource_id, file_id)
    REFERENCES class_learning_resource_files (resource_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX class_learning_resource_textbook_metadata_resource_idx
  ON class_learning_resource_textbook_metadata (resource_id, created_at DESC);
