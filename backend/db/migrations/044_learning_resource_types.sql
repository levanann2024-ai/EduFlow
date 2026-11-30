ALTER TABLE class_learning_resources
  ADD COLUMN resource_type text NOT NULL DEFAULT 'lesson'
    CHECK (resource_type IN ('lesson', 'video', 'image', 'document', 'link', 'custom')),
  ADD COLUMN resource_type_custom text NOT NULL DEFAULT ''
    CHECK (length(resource_type_custom) <= 60),
  ADD COLUMN link_url text NOT NULL DEFAULT ''
    CHECK (length(link_url) <= 2048);
