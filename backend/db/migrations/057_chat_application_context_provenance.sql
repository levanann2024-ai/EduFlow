ALTER TABLE generation_source_resolutions
  DROP CONSTRAINT generation_source_resolutions_source_kind_check;

ALTER TABLE generation_source_resolutions
  ADD CONSTRAINT generation_source_resolutions_source_kind_check
  CHECK (
    source_kind IN (
      'library_resource',
      'source_claim',
      'derived_revision',
      'user_text',
      'application_context',
      'user_attachment'
    )
  );

ALTER TABLE generation_source_resolutions
  ADD COLUMN application_context_type text,
  ADD COLUMN application_context_record_key_hash text,
  ADD COLUMN application_context_version text,
  ADD COLUMN application_context_updated_at timestamptz;

ALTER TABLE generation_source_resolutions
  DROP CONSTRAINT generation_source_resolutions_kind_check;

ALTER TABLE generation_source_resolutions
  ADD CONSTRAINT generation_source_resolutions_kind_check
  CHECK (
    (
      source_kind = 'library_resource'
      AND source_claim_id IS NULL AND source_revision_id IS NULL
      AND application_context_type IS NULL AND application_context_record_key_hash IS NULL
      AND application_context_version IS NULL AND application_context_updated_at IS NULL
      AND (
        (resolution_status = 'authorized' AND resource_id IS NOT NULL AND resource_version_id IS NOT NULL)
        OR
        (resolution_status = 'denied' AND resource_version_id IS NULL)
      )
    )
    OR
    (
      source_kind = 'source_claim'
      AND source_claim_id IS NOT NULL AND source_revision_id IS NULL
      AND resource_id IS NULL AND resource_version_id IS NULL AND requested_resource_id IS NULL
      AND application_context_type IS NULL AND application_context_record_key_hash IS NULL
      AND application_context_version IS NULL AND application_context_updated_at IS NULL
      AND resolution_status IN ('claim_only', 'denied')
    )
    OR
    (
      source_kind = 'derived_revision'
      AND source_revision_id IS NOT NULL AND source_claim_id IS NULL
      AND resource_id IS NULL AND resource_version_id IS NULL AND requested_resource_id IS NULL
      AND application_context_type IS NULL AND application_context_record_key_hash IS NULL
      AND application_context_version IS NULL AND application_context_updated_at IS NULL
      AND resolution_status IN ('authorized', 'denied')
    )
    OR
    (
      source_kind = 'user_text'
      AND source_claim_id IS NULL AND source_revision_id IS NULL
      AND resource_id IS NULL AND resource_version_id IS NULL AND requested_resource_id IS NULL
      AND application_context_type IS NULL AND application_context_record_key_hash IS NULL
      AND application_context_version IS NULL AND application_context_updated_at IS NULL
      AND resolution_status = 'not_a_source'
    )
    OR
    (
      source_kind = 'application_context'
      AND source_claim_id IS NULL AND source_revision_id IS NULL
      AND resource_id IS NULL AND resource_version_id IS NULL AND requested_resource_id IS NULL
      AND application_context_type IS NOT NULL
      AND length(trim(application_context_type)) BETWEEN 1 AND 120
      AND application_context_record_key_hash IS NOT NULL
      AND application_context_record_key_hash ~ '^[0-9a-f]{64}$'
      AND (application_context_version IS NULL OR length(application_context_version) <= 160)
      AND resolution_status IN ('authorized', 'denied')
    )
    OR
    (
      source_kind = 'user_attachment'
      AND source_claim_id IS NULL AND source_revision_id IS NULL
      AND resource_id IS NULL AND resource_version_id IS NULL AND requested_resource_id IS NULL
      AND application_context_type IS NULL AND application_context_record_key_hash IS NULL
      AND application_context_version IS NULL AND application_context_updated_at IS NULL
      AND resolution_status = 'not_a_source'
    )
  );

ALTER TABLE generation_attempt_inputs
  DROP CONSTRAINT generation_attempt_inputs_input_kind_check;

ALTER TABLE generation_attempt_inputs
  ADD CONSTRAINT generation_attempt_inputs_input_kind_check
  CHECK (
    input_kind IN (
      'resource_segment',
      'claim_text',
      'user_prompt',
      'revision_content',
      'chat_history',
      'other',
      'application_context',
      'image_attachment'
    )
  );

ALTER TABLE content_generation_attempts
  ADD COLUMN provider_input_hash text,
  ADD COLUMN provider_input_length_bytes integer;

ALTER TABLE content_generation_attempts
  ADD CONSTRAINT content_generation_attempts_provider_input_check
  CHECK (
    (provider_input_hash IS NULL AND provider_input_length_bytes IS NULL)
    OR (
      provider_input_hash IS NOT NULL
      AND provider_input_hash ~ '^[0-9a-f]{64}$'
      AND provider_input_length_bytes IS NOT NULL
      AND provider_input_length_bytes >= 0
    )
  );
