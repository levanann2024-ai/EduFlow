ALTER TABLE class_learning_resources
  ADD COLUMN source_type text NOT NULL DEFAULT 'unknown'
    CHECK (source_type IN ('unknown', 'self_authored', 'open_license', 'licensed', 'third_party_basis', 'external_link')),
  ADD COLUMN author text NOT NULL DEFAULT '' CHECK (length(author) <= 200),
  ADD COLUMN source_url text NOT NULL DEFAULT '' CHECK (length(source_url) <= 2048),
  ADD COLUMN license_type text NOT NULL DEFAULT '' CHECK (length(license_type) <= 160),
  ADD COLUMN copyright_status text NOT NULL DEFAULT 'unknown'
    CHECK (copyright_status IN ('unknown', 'teacher_declared')),
  ADD COLUMN access_scope text NOT NULL DEFAULT 'class'
    CHECK (access_scope IN ('personal', 'class')),
  ADD COLUMN ai_processing_allowed boolean NOT NULL DEFAULT false,
  ADD COLUMN rights_notes text NOT NULL DEFAULT '' CHECK (length(rights_notes) <= 1000);
