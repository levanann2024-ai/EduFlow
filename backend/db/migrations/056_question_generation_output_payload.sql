ALTER TABLE content_generation_outputs
  ADD COLUMN output_payload jsonb;

ALTER TABLE content_generation_outputs
  ADD CONSTRAINT content_generation_outputs_payload_object_check
  CHECK (
    output_payload IS NULL
    OR (
      jsonb_typeof(output_payload) = 'object'
      AND octet_length(output_payload::text) <= 16777216
    )
  );

ALTER TABLE content_generation_runs
  ADD COLUMN response_metadata jsonb;

ALTER TABLE content_generation_runs
  ADD CONSTRAINT content_generation_runs_response_metadata_check
  CHECK (
    response_metadata IS NULL
    OR (
      jsonb_typeof(response_metadata) = 'object'
      AND octet_length(response_metadata::text) <= 262144
    )
  );

ALTER TABLE content_generation_runs
  ADD COLUMN request_hash text;

ALTER TABLE content_generation_runs
  ADD CONSTRAINT content_generation_runs_request_hash_check
  CHECK (request_hash IS NULL OR request_hash ~ '^[0-9a-f]{64}$');
