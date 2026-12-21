CREATE TABLE content_provenance_artifacts (
  id uuid PRIMARY KEY,
  target_kind text NOT NULL CHECK (
    target_kind IN (
      'class_learning_resources',
      'teacher_lesson_drafts',
      'teacher_assessments',
      'ai_chat_messages'
    )
  ),
  target_id uuid NOT NULL,
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'review_required', 'unknown_legacy', 'tombstoned')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_provenance_artifacts_target_key UNIQUE (target_kind, target_id),
  CONSTRAINT content_provenance_artifacts_id_owner_key UNIQUE (id, owner_user_id)
);

CREATE INDEX content_provenance_artifacts_owner_updated_idx
  ON content_provenance_artifacts (owner_user_id, updated_at DESC);

ALTER TABLE class_learning_resources
  ADD COLUMN provenance_artifact_id uuid
    REFERENCES content_provenance_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE teacher_lesson_drafts
  ADD COLUMN provenance_artifact_id uuid
    REFERENCES content_provenance_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE teacher_assessments
  ADD COLUMN provenance_artifact_id uuid
    REFERENCES content_provenance_artifacts(id) ON DELETE RESTRICT;

ALTER TABLE ai_chat_messages
  ADD COLUMN provenance_artifact_id uuid
    REFERENCES content_provenance_artifacts(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX class_learning_resources_provenance_artifact_idx
  ON class_learning_resources (provenance_artifact_id)
  WHERE provenance_artifact_id IS NOT NULL;

CREATE UNIQUE INDEX teacher_lesson_drafts_provenance_artifact_idx
  ON teacher_lesson_drafts (provenance_artifact_id)
  WHERE provenance_artifact_id IS NOT NULL;

CREATE UNIQUE INDEX teacher_assessments_provenance_artifact_idx
  ON teacher_assessments (provenance_artifact_id)
  WHERE provenance_artifact_id IS NOT NULL;

CREATE UNIQUE INDEX ai_chat_messages_provenance_artifact_idx
  ON ai_chat_messages (provenance_artifact_id)
  WHERE provenance_artifact_id IS NOT NULL;

ALTER TABLE class_learning_resource_versions
  ADD CONSTRAINT class_learning_resource_versions_id_resource_key UNIQUE (id, resource_id);

CREATE TABLE content_items (
  id uuid PRIMARY KEY,
  artifact_id uuid NOT NULL REFERENCES content_provenance_artifacts(id) ON DELETE RESTRICT,
  item_type text NOT NULL CHECK (item_type IN ('document', 'assessment', 'question', 'chat_message')),
  item_key text NOT NULL CHECK (length(trim(item_key)) BETWEEN 1 AND 200),
  legacy_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_items_artifact_key UNIQUE (artifact_id, item_type, item_key),
  CONSTRAINT content_items_id_artifact_key UNIQUE (id, artifact_id),
  CONSTRAINT content_items_id_artifact_type_key UNIQUE (id, artifact_id, item_type)
);

CREATE UNIQUE INDEX content_items_legacy_key_idx
  ON content_items (artifact_id, item_type, legacy_key)
  WHERE legacy_key IS NOT NULL;

CREATE INDEX content_items_artifact_type_idx
  ON content_items (artifact_id, item_type);

CREATE TABLE content_revisions (
  id uuid PRIMARY KEY,
  artifact_id uuid NOT NULL,
  item_id uuid NOT NULL,
  item_type text NOT NULL,
  revision_no integer NOT NULL CHECK (revision_no > 0),
  parent_revision_id uuid,
  change_kind text NOT NULL CHECK (
    change_kind IN ('migration_baseline', 'ai_generated', 'ai_edited', 'user_edited', 'copied', 'unknown_legacy')
  ),
  provenance_status text NOT NULL CHECK (
    provenance_status IN ('unknown_legacy', 'unverified', 'traced', 'review_required')
  ),
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  content_snapshot jsonb NOT NULL CHECK (jsonb_typeof(content_snapshot) IN ('object', 'array', 'string', 'number', 'boolean', 'null')),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_revisions_item_revision_key UNIQUE (item_id, revision_no),
  CONSTRAINT content_revisions_id_item_artifact_key UNIQUE (id, item_id, artifact_id),
  CONSTRAINT content_revisions_id_item_artifact_type_key UNIQUE (id, item_id, artifact_id, item_type),
  CONSTRAINT content_revisions_id_item_artifact_creator_key UNIQUE (id, item_id, artifact_id, created_by),
  CONSTRAINT content_revisions_item_artifact_type_fkey
    FOREIGN KEY (item_id, artifact_id, item_type)
    REFERENCES content_items (id, artifact_id, item_type) ON DELETE RESTRICT,
  CONSTRAINT content_revisions_parent_same_item_fkey
    FOREIGN KEY (parent_revision_id, item_id, artifact_id, item_type)
    REFERENCES content_revisions (id, item_id, artifact_id, item_type) ON DELETE RESTRICT,
  CONSTRAINT content_revisions_parent_not_self_check
    CHECK (parent_revision_id IS NULL OR parent_revision_id <> id)
);

CREATE INDEX content_revisions_artifact_created_idx
  ON content_revisions (artifact_id, created_at DESC, id);

CREATE INDEX content_revisions_parent_idx
  ON content_revisions (parent_revision_id)
  WHERE parent_revision_id IS NOT NULL;

CREATE TABLE content_revision_members (
  assessment_revision_id uuid NOT NULL,
  assessment_item_id uuid NOT NULL,
  assessment_item_type text NOT NULL DEFAULT 'assessment'
    CHECK (assessment_item_type = 'assessment'),
  question_revision_id uuid NOT NULL,
  question_item_id uuid NOT NULL,
  question_item_type text NOT NULL DEFAULT 'question'
    CHECK (question_item_type = 'question'),
  artifact_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  CONSTRAINT content_revision_members_assessment_question_key
    UNIQUE (assessment_revision_id, question_item_id),
  CONSTRAINT content_revision_members_assessment_position_key
    UNIQUE (assessment_revision_id, position),
  CONSTRAINT content_revision_members_assessment_revision_fkey
    FOREIGN KEY (assessment_revision_id, assessment_item_id, artifact_id, assessment_item_type)
    REFERENCES content_revisions (id, item_id, artifact_id, item_type) ON DELETE RESTRICT,
  CONSTRAINT content_revision_members_question_revision_fkey
    FOREIGN KEY (question_revision_id, question_item_id, artifact_id, question_item_type)
    REFERENCES content_revisions (id, item_id, artifact_id, item_type) ON DELETE RESTRICT
);

CREATE INDEX content_revision_members_question_idx
  ON content_revision_members (question_item_id, question_revision_id);

CREATE TABLE content_revision_relations (
  id uuid PRIMARY KEY,
  derived_revision_id uuid NOT NULL REFERENCES content_revisions(id) ON DELETE RESTRICT,
  source_revision_id uuid NOT NULL REFERENCES content_revisions(id) ON DELETE RESTRICT,
  relation_type text NOT NULL CHECK (relation_type IN ('copied_from', 'ai_edited_from', 'user_edited_from')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_revision_relations_not_self_check CHECK (derived_revision_id <> source_revision_id),
  CONSTRAINT content_revision_relations_unique UNIQUE (derived_revision_id, source_revision_id, relation_type)
);

CREATE INDEX content_revision_relations_derived_idx
  ON content_revision_relations (derived_revision_id, relation_type);

CREATE INDEX content_revision_relations_source_idx
  ON content_revision_relations (source_revision_id, relation_type);

CREATE TABLE provenance_source_claims (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  source_kind text NOT NULL CHECK (source_kind IN ('user_composed_claim', 'external_url_claim', 'unknown')),
  title text NOT NULL DEFAULT '',
  author text NOT NULL DEFAULT '',
  source_url text NOT NULL DEFAULT '',
  license_type text NOT NULL DEFAULT '',
  rights_notes text NOT NULL DEFAULT '',
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status = 'unverified'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provenance_source_claims_id_owner_key UNIQUE (id, owner_user_id),
  CONSTRAINT provenance_source_claims_external_url_check
    CHECK (source_kind <> 'external_url_claim' OR length(trim(source_url)) > 0)
);

CREATE INDEX provenance_source_claims_owner_created_idx
  ON provenance_source_claims (owner_user_id, created_at DESC);

CREATE TABLE content_revision_sources (
  id uuid PRIMARY KEY,
  revision_id uuid NOT NULL,
  item_id uuid NOT NULL,
  artifact_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  source_claim_id uuid NOT NULL,
  relation_type text NOT NULL DEFAULT 'direct_claim' CHECK (relation_type = 'direct_claim'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_revision_sources_unique UNIQUE (revision_id, source_claim_id),
  CONSTRAINT content_revision_sources_revision_fkey
    FOREIGN KEY (revision_id, item_id, artifact_id)
    REFERENCES content_revisions (id, item_id, artifact_id) ON DELETE RESTRICT,
  CONSTRAINT content_revision_sources_artifact_owner_fkey
    FOREIGN KEY (artifact_id, owner_user_id)
    REFERENCES content_provenance_artifacts (id, owner_user_id) ON DELETE RESTRICT,
  CONSTRAINT content_revision_sources_claim_owner_fkey
    FOREIGN KEY (source_claim_id, owner_user_id)
    REFERENCES provenance_source_claims (id, owner_user_id) ON DELETE RESTRICT
);

CREATE INDEX content_revision_sources_claim_idx
  ON content_revision_sources (source_claim_id);

CREATE TABLE content_generation_runs (
  id uuid PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  endpoint text NOT NULL CHECK (endpoint IN ('chat', 'questions', 'lesson_plan', 'generic', 'slides')),
  provider text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT '',
  policy_version text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'failed', 'review_required', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT content_generation_runs_id_actor_key UNIQUE (id, actor_user_id),
  CONSTRAINT content_generation_runs_completion_check
    CHECK (completed_at IS NULL OR completed_at >= created_at)
);

CREATE INDEX content_generation_runs_actor_created_idx
  ON content_generation_runs (actor_user_id, created_at DESC);

CREATE TABLE content_generation_attempts (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES content_generation_runs(id) ON DELETE RESTRICT,
  attempt_no integer NOT NULL CHECK (attempt_no > 0),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'provider_started', 'succeeded', 'failed', 'cancelled')),
  started_at timestamptz NOT NULL DEFAULT now(),
  provider_request_started_at timestamptz,
  completed_at timestamptz,
  manifest_hash text CHECK (manifest_hash IS NULL OR manifest_hash ~ '^[0-9a-f]{64}$'),
  error_code text,
  CONSTRAINT content_generation_attempts_run_attempt_key UNIQUE (run_id, attempt_no),
  CONSTRAINT content_generation_attempts_id_run_key UNIQUE (id, run_id),
  CONSTRAINT content_generation_attempts_time_check
    CHECK (
      (provider_request_started_at IS NULL OR provider_request_started_at >= started_at)
      AND (completed_at IS NULL OR completed_at >= started_at)
    ),
  CONSTRAINT content_generation_attempts_provider_manifest_check
    CHECK (provider_request_started_at IS NULL OR manifest_hash IS NOT NULL)
);

CREATE INDEX content_generation_attempts_run_status_idx
  ON content_generation_attempts (run_id, status, attempt_no DESC);

CREATE TABLE content_generation_outputs (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  output_key text NOT NULL CHECK (length(trim(output_key)) BETWEEN 1 AND 160),
  artifact_id uuid NOT NULL,
  item_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  output_hash text NOT NULL CHECK (output_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_generation_outputs_run_key UNIQUE (run_id, output_key),
  CONSTRAINT content_generation_outputs_id_attempt_key UNIQUE (id, attempt_id),
  CONSTRAINT content_generation_outputs_attempt_run_fkey
    FOREIGN KEY (attempt_id, run_id)
    REFERENCES content_generation_attempts (id, run_id) ON DELETE RESTRICT,
  CONSTRAINT content_generation_outputs_run_actor_fkey
    FOREIGN KEY (run_id, actor_user_id)
    REFERENCES content_generation_runs (id, actor_user_id) ON DELETE RESTRICT,
  CONSTRAINT content_generation_outputs_artifact_owner_fkey
    FOREIGN KEY (artifact_id, actor_user_id)
    REFERENCES content_provenance_artifacts (id, owner_user_id) ON DELETE RESTRICT,
  CONSTRAINT content_generation_outputs_revision_fkey
    FOREIGN KEY (revision_id, item_id, artifact_id, actor_user_id)
    REFERENCES content_revisions (id, item_id, artifact_id, created_by) ON DELETE RESTRICT
);

CREATE INDEX content_generation_outputs_revision_idx
  ON content_generation_outputs (revision_id, created_at DESC);

CREATE TABLE generation_source_resolutions (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  source_kind text NOT NULL CHECK (
    source_kind IN ('library_resource', 'source_claim', 'derived_revision', 'user_text')
  ),
  requested_resource_id uuid,
  resource_id uuid,
  resource_version_id uuid,
  source_claim_id uuid,
  source_revision_id uuid,
  resolution_status text NOT NULL
    CHECK (resolution_status IN ('authorized', 'denied', 'claim_only', 'not_a_source')),
  selection_status text NOT NULL DEFAULT 'not_selected'
    CHECK (selection_status IN ('included', 'not_selected')),
  checked_at timestamptz NOT NULL DEFAULT now(),
  policy_version text NOT NULL,
  rights_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(rights_snapshot) = 'object'),
  CONSTRAINT generation_source_resolutions_id_attempt_key UNIQUE (id, attempt_id),
  CONSTRAINT generation_source_resolutions_attempt_run_fkey
    FOREIGN KEY (attempt_id, run_id)
    REFERENCES content_generation_attempts (id, run_id) ON DELETE RESTRICT,
  CONSTRAINT generation_source_resolutions_run_actor_fkey
    FOREIGN KEY (run_id, actor_user_id)
    REFERENCES content_generation_runs (id, actor_user_id) ON DELETE RESTRICT,
  CONSTRAINT generation_source_resolutions_resource_version_fkey
    FOREIGN KEY (resource_version_id, resource_id)
    REFERENCES class_learning_resource_versions (id, resource_id) ON DELETE RESTRICT,
  CONSTRAINT generation_source_resolutions_claim_owner_fkey
    FOREIGN KEY (source_claim_id, actor_user_id)
    REFERENCES provenance_source_claims (id, owner_user_id) ON DELETE RESTRICT,
  CONSTRAINT generation_source_resolutions_source_revision_fkey
    FOREIGN KEY (source_revision_id)
    REFERENCES content_revisions (id) ON DELETE RESTRICT,
  CONSTRAINT generation_source_resolutions_kind_check CHECK (
    (
      source_kind = 'library_resource'
      AND source_claim_id IS NULL AND source_revision_id IS NULL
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
      AND resolution_status IN ('claim_only', 'denied')
    )
    OR
    (
      source_kind = 'derived_revision'
      AND source_revision_id IS NOT NULL AND source_claim_id IS NULL
      AND resource_id IS NULL AND resource_version_id IS NULL AND requested_resource_id IS NULL
      AND resolution_status IN ('authorized', 'denied')
    )
    OR
    (
      source_kind = 'user_text'
      AND source_claim_id IS NULL AND source_revision_id IS NULL
      AND resource_id IS NULL AND resource_version_id IS NULL AND requested_resource_id IS NULL
      AND resolution_status = 'not_a_source'
    )
  ),
  CONSTRAINT generation_source_resolutions_inclusion_check
    CHECK (selection_status <> 'included' OR resolution_status NOT IN ('denied', 'claim_only'))
);

CREATE INDEX generation_source_resolutions_run_status_idx
  ON generation_source_resolutions (run_id, resolution_status, selection_status, checked_at DESC);

CREATE INDEX generation_source_resolutions_resource_version_idx
  ON generation_source_resolutions (resource_version_id)
  WHERE resource_version_id IS NOT NULL;

CREATE INDEX generation_source_resolutions_claim_idx
  ON generation_source_resolutions (source_claim_id)
  WHERE source_claim_id IS NOT NULL;

CREATE TABLE generation_attempt_inputs (
  id uuid PRIMARY KEY,
  attempt_id uuid NOT NULL,
  resolution_id uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal > 0),
  input_kind text NOT NULL CHECK (
    input_kind IN ('resource_segment', 'claim_text', 'user_prompt', 'revision_content', 'chat_history', 'other')
  ),
  segment_id text,
  included_content_hash text NOT NULL CHECK (included_content_hash ~ '^[0-9a-f]{64}$'),
  content_length_bytes integer NOT NULL CHECK (content_length_bytes >= 0),
  token_count integer CHECK (token_count IS NULL OR token_count >= 0),
  extractor_version text NOT NULL DEFAULT '',
  included_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT generation_attempt_inputs_attempt_ordinal_key UNIQUE (attempt_id, ordinal),
  CONSTRAINT generation_attempt_inputs_id_attempt_key UNIQUE (id, attempt_id),
  CONSTRAINT generation_attempt_inputs_resolution_attempt_fkey
    FOREIGN KEY (resolution_id, attempt_id)
    REFERENCES generation_source_resolutions (id, attempt_id) ON DELETE RESTRICT
);

CREATE INDEX generation_attempt_inputs_resolution_idx
  ON generation_attempt_inputs (resolution_id, attempt_id);

CREATE FUNCTION content_provenance_question_item_id(p_artifact_id uuid, p_question_id text, p_ordinal bigint)
RETURNS uuid
LANGUAGE sql
STABLE
AS $content_provenance$
  SELECT item.id
    FROM content_items item
   WHERE item.artifact_id = p_artifact_id
     AND item.item_type = 'question'
     AND (
       item.legacy_key = COALESCE(NULLIF(p_question_id, ''), 'question-' || p_ordinal::text)
       OR item.id::text = p_question_id
     )
   ORDER BY (item.id::text = p_question_id) DESC
   LIMIT 1
$content_provenance$;

CREATE FUNCTION content_provenance_remap_question_array(p_questions jsonb, p_artifact_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $content_provenance$
  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN jsonb_typeof(question.value) = 'object' AND mapped.id IS NOT NULL
          THEN jsonb_set(question.value, '{id}', to_jsonb(mapped.id::text), true)
        ELSE question.value
      END
      ORDER BY question.ordinality
    ),
    '[]'::jsonb
  )
    FROM jsonb_array_elements(p_questions) WITH ORDINALITY AS question(value, ordinality)
    LEFT JOIN LATERAL (
      SELECT content_provenance_question_item_id(
        p_artifact_id,
        COALESCE(NULLIF(question.value->>'id', ''), 'question-' || question.ordinality::text),
        question.ordinality
      ) AS id
    ) mapped ON true
   WHERE jsonb_typeof(p_questions) = 'array'
$content_provenance$;

CREATE FUNCTION content_provenance_remap_assessment_sections(p_sections jsonb, p_artifact_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  section_row record;
  question_row record;
  section_value jsonb;
  question_ids jsonb;
  mapped_question_ids jsonb;
  mapped_questions jsonb;
  mapped_id uuid;
  question_id_text text;
  question_value jsonb;
  result jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(p_sections) IS DISTINCT FROM 'array' THEN
    RETURN p_sections;
  END IF;

  FOR section_row IN
    SELECT value, ordinality
      FROM jsonb_array_elements(p_sections) WITH ORDINALITY
  LOOP
    section_value := section_row.value;
    question_ids := section_value->'questionIds';
    mapped_question_ids := question_ids;

    IF jsonb_typeof(question_ids) = 'array' THEN
      SELECT COALESCE(
        jsonb_agg(
          CASE
            WHEN jsonb_typeof(question_id.value) = 'string' AND mapped.id IS NOT NULL
              THEN to_jsonb(mapped.id::text)
            ELSE question_id.value
          END
          ORDER BY question_id.ordinality
        ),
        '[]'::jsonb
      )
        INTO mapped_question_ids
        FROM jsonb_array_elements(question_ids) WITH ORDINALITY AS question_id(value, ordinality)
        LEFT JOIN LATERAL (
          SELECT content_provenance_question_item_id(
            p_artifact_id,
            question_id.value #>> '{}',
            question_id.ordinality
          ) AS id
        ) mapped ON true;
      section_value := jsonb_set(section_value, '{questionIds}', mapped_question_ids, true);
    END IF;

    IF jsonb_typeof(section_value->'questions') = 'array' THEN
      mapped_questions := '[]'::jsonb;
      FOR question_row IN
        SELECT value, ordinality
          FROM jsonb_array_elements(section_value->'questions') WITH ORDINALITY
      LOOP
        question_value := question_row.value;
        mapped_id := content_provenance_question_item_id(
          p_artifact_id,
          question_value->>'id',
          question_row.ordinality
        );
        IF mapped_id IS NULL
           AND jsonb_typeof(mapped_question_ids) = 'array'
           AND jsonb_typeof(mapped_question_ids->((question_row.ordinality - 1)::integer)) = 'string' THEN
          question_id_text := mapped_question_ids->>((question_row.ordinality - 1)::integer);
          IF question_id_text ~ '^[0-9a-fA-F-]{36}$' THEN
            mapped_id := question_id_text::uuid;
          END IF;
        END IF;
        IF jsonb_typeof(question_value) = 'object' AND mapped_id IS NOT NULL THEN
          question_value := jsonb_set(question_value, '{id}', to_jsonb(mapped_id::text), true);
        END IF;
        mapped_questions := mapped_questions || jsonb_build_array(question_value);
      END LOOP;
      section_value := jsonb_set(section_value, '{questions}', mapped_questions, true);
    END IF;

    result := result || jsonb_build_array(section_value);
  END LOOP;

  RETURN result;
END
$content_provenance$;

CREATE FUNCTION content_provenance_remap_assessment_payload(p_payload jsonb, p_artifact_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  result jsonb := p_payload;
BEGIN
  IF jsonb_typeof(result) IS DISTINCT FROM 'object' THEN
    RETURN result;
  END IF;
  IF jsonb_typeof(result->'questions') = 'array' THEN
    result := jsonb_set(
      result,
      '{questions}',
      content_provenance_remap_question_array(result->'questions', p_artifact_id),
      true
    );
  END IF;
  IF jsonb_typeof(result->'sections') = 'array' THEN
    result := jsonb_set(
      result,
      '{sections}',
      content_provenance_remap_assessment_sections(result->'sections', p_artifact_id),
      true
    );
  END IF;
  RETURN result;
END
$content_provenance$;

CREATE FUNCTION content_provenance_guard_artifact_target()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  expected_target_kind text;
  expected_owner_id uuid;
  artifact_target_kind text;
  artifact_target_id uuid;
  artifact_owner_id uuid;
BEGIN
  IF NEW.provenance_artifact_id IS NULL THEN
    RETURN NEW;
  END IF;

  expected_target_kind := TG_TABLE_NAME;
  IF TG_TABLE_NAME = 'ai_chat_messages' THEN
    SELECT conversation.user_id
      INTO expected_owner_id
      FROM ai_chat_conversations conversation
     WHERE conversation.id = NEW.conversation_id;
  ELSE
    expected_owner_id := NEW.teacher_user_id;
  END IF;

  SELECT artifact.target_kind, artifact.target_id, artifact.owner_user_id
    INTO artifact_target_kind, artifact_target_id, artifact_owner_id
    FROM content_provenance_artifacts artifact
   WHERE artifact.id = NEW.provenance_artifact_id;

  IF NOT FOUND
     OR artifact_target_kind <> expected_target_kind
     OR artifact_target_id <> NEW.id
     OR artifact_owner_id <> expected_owner_id THEN
    RAISE EXCEPTION 'provenance artifact does not match target identity and owner'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$content_provenance$;

CREATE FUNCTION content_provenance_guard_revision_parent()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  parent_revision_no integer;
  creates_cycle boolean;
BEGIN
  IF NEW.parent_revision_id IS NULL THEN
    IF TG_OP = 'UPDATE' AND EXISTS (
      SELECT 1
        FROM content_revisions child
       WHERE child.parent_revision_id = NEW.id
         AND child.id <> NEW.id
         AND child.revision_no <= NEW.revision_no
    ) THEN
      RAISE EXCEPTION 'parent revision number must remain lower than its children'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('eduflow-content-provenance-lineage'));

  SELECT parent.revision_no
    INTO parent_revision_no
    FROM content_revisions parent
   WHERE parent.id = NEW.parent_revision_id
     AND parent.item_id = NEW.item_id
     AND parent.artifact_id = NEW.artifact_id
     AND parent.item_type = NEW.item_type;

  IF NOT FOUND OR parent_revision_no >= NEW.revision_no THEN
    RAISE EXCEPTION 'parent revision must belong to the same item and have a lower revision number'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND EXISTS (
    SELECT 1
      FROM content_revisions child
     WHERE child.parent_revision_id = NEW.id
       AND child.id <> NEW.id
       AND child.revision_no <= NEW.revision_no
  ) THEN
    RAISE EXCEPTION 'parent revision number must remain lower than its children'
      USING ERRCODE = '23514';
  END IF;

  WITH RECURSIVE ancestors(revision_id) AS (
    SELECT NEW.parent_revision_id
    UNION
    SELECT edge.source_revision_id
      FROM ancestors current
      CROSS JOIN LATERAL (
        SELECT revision.parent_revision_id AS source_revision_id
          FROM content_revisions revision
         WHERE revision.id = current.revision_id
           AND revision.parent_revision_id IS NOT NULL
        UNION
        SELECT relation.source_revision_id
          FROM content_revision_relations relation
         WHERE relation.derived_revision_id = current.revision_id
      ) edge
  )
  SELECT EXISTS (
    SELECT 1 FROM ancestors WHERE revision_id = NEW.id
  )
  INTO creates_cycle;

  IF creates_cycle THEN
    RAISE EXCEPTION 'content revision parent would create a lineage cycle'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$content_provenance$;

CREATE FUNCTION content_provenance_guard_lineage_relation()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  creates_cycle boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('eduflow-content-provenance-lineage'));

  WITH RECURSIVE ancestors(revision_id) AS (
    SELECT NEW.source_revision_id
    UNION
    SELECT edge.source_revision_id
      FROM ancestors current
      CROSS JOIN LATERAL (
        SELECT revision.parent_revision_id AS source_revision_id
          FROM content_revisions revision
         WHERE revision.id = current.revision_id
           AND revision.parent_revision_id IS NOT NULL
        UNION
        SELECT relation.source_revision_id
          FROM content_revision_relations relation
         WHERE relation.derived_revision_id = current.revision_id
           AND NOT (TG_OP = 'UPDATE' AND relation.id = NEW.id)
      ) edge
  )
  SELECT EXISTS (
    SELECT 1 FROM ancestors WHERE revision_id = NEW.derived_revision_id
  )
  INTO creates_cycle;

  IF creates_cycle THEN
    RAISE EXCEPTION 'content revision relation would create a lineage cycle'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$content_provenance$;

CREATE FUNCTION content_provenance_guard_generation_output()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  attempt_status text;
BEGIN
  SELECT attempt.status
    INTO attempt_status
    FROM content_generation_attempts attempt
   WHERE attempt.id = NEW.attempt_id
     AND attempt.run_id = NEW.run_id;

  IF NOT FOUND OR attempt_status <> 'succeeded' THEN
    RAISE EXCEPTION 'generation output must reference the successful attempt that produced it'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$content_provenance$;

INSERT INTO content_provenance_artifacts (
  id, target_kind, target_id, owner_user_id, status, created_at, updated_at
)
SELECT gen_random_uuid(), 'class_learning_resources', resource.id, resource.teacher_user_id,
       'unknown_legacy', resource.created_at, resource.created_at
  FROM class_learning_resources resource
ON CONFLICT (target_kind, target_id) DO NOTHING;

INSERT INTO content_provenance_artifacts (
  id, target_kind, target_id, owner_user_id, status, created_at, updated_at
)
SELECT gen_random_uuid(), 'teacher_lesson_drafts', draft.id, draft.teacher_user_id,
       'unknown_legacy', draft.created_at, draft.updated_at
  FROM teacher_lesson_drafts draft
ON CONFLICT (target_kind, target_id) DO NOTHING;

INSERT INTO content_provenance_artifacts (
  id, target_kind, target_id, owner_user_id, status, created_at, updated_at
)
SELECT gen_random_uuid(), 'teacher_assessments', assessment.id, assessment.teacher_user_id,
       'unknown_legacy', assessment.created_at, assessment.updated_at
  FROM teacher_assessments assessment
ON CONFLICT (target_kind, target_id) DO NOTHING;

INSERT INTO content_provenance_artifacts (
  id, target_kind, target_id, owner_user_id, status, created_at, updated_at
)
SELECT gen_random_uuid(), 'ai_chat_messages', message.id, conversation.user_id,
       'unknown_legacy', message.created_at, message.created_at
  FROM ai_chat_messages message
  JOIN ai_chat_conversations conversation ON conversation.id = message.conversation_id
ON CONFLICT (target_kind, target_id) DO NOTHING;

UPDATE class_learning_resources target
   SET provenance_artifact_id = artifact.id
  FROM content_provenance_artifacts artifact
 WHERE artifact.target_kind = 'class_learning_resources'
   AND artifact.target_id = target.id
   AND target.provenance_artifact_id IS NULL;

UPDATE teacher_lesson_drafts target
   SET provenance_artifact_id = artifact.id
  FROM content_provenance_artifacts artifact
 WHERE artifact.target_kind = 'teacher_lesson_drafts'
   AND artifact.target_id = target.id
   AND target.provenance_artifact_id IS NULL;

UPDATE teacher_assessments target
   SET provenance_artifact_id = artifact.id
  FROM content_provenance_artifacts artifact
 WHERE artifact.target_kind = 'teacher_assessments'
   AND artifact.target_id = target.id
   AND target.provenance_artifact_id IS NULL;

UPDATE ai_chat_messages target
   SET provenance_artifact_id = artifact.id
  FROM content_provenance_artifacts artifact
 WHERE artifact.target_kind = 'ai_chat_messages'
   AND artifact.target_id = target.id
   AND target.provenance_artifact_id IS NULL;

INSERT INTO content_items (id, artifact_id, item_type, item_key, created_at)
SELECT gen_random_uuid(), artifact.id,
       CASE artifact.target_kind
         WHEN 'class_learning_resources' THEN 'document'
         WHEN 'teacher_lesson_drafts' THEN 'document'
         WHEN 'teacher_assessments' THEN 'assessment'
         ELSE 'chat_message'
       END,
       'root',
       artifact.created_at
  FROM content_provenance_artifacts artifact
ON CONFLICT (artifact_id, item_type, item_key) DO NOTHING;

INSERT INTO content_items (id, artifact_id, item_type, item_key, legacy_key, created_at)
SELECT gen_random_uuid(),
       assessment.provenance_artifact_id,
       'question',
       'question-' || question.ordinality::text,
       COALESCE(NULLIF(question.value->>'id', ''), 'question-' || question.ordinality::text),
       assessment.created_at
  FROM teacher_assessments assessment
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(assessment.payload->'questions') = 'array' THEN assessment.payload->'questions'
      ELSE '[]'::jsonb
    END
  ) WITH ORDINALITY AS question(value, ordinality)
 WHERE assessment.provenance_artifact_id IS NOT NULL
   AND jsonb_typeof(question.value) = 'object'
ON CONFLICT (artifact_id, item_type, item_key) DO NOTHING;

UPDATE teacher_assessments assessment
   SET payload = content_provenance_remap_assessment_payload(
         assessment.payload,
         assessment.provenance_artifact_id
       ),
       sections = content_provenance_remap_assessment_sections(
         assessment.sections,
         assessment.provenance_artifact_id
       )
 WHERE assessment.provenance_artifact_id IS NOT NULL;

INSERT INTO content_revisions (
  id, artifact_id, item_id, item_type, revision_no, parent_revision_id, change_kind,
  provenance_status, content_hash, content_snapshot, created_by, created_at
)
SELECT gen_random_uuid(), artifact.id, item.id, item.item_type, 1, NULL,
       'unknown_legacy', 'unknown_legacy',
       snapshot.value->>'contentHash',
       snapshot.value, artifact.owner_user_id,
       COALESCE(resource_version.captured_at, resource.created_at)
  FROM class_learning_resources resource
  JOIN content_provenance_artifacts artifact
    ON artifact.id = resource.provenance_artifact_id
  JOIN content_items item
    ON item.artifact_id = artifact.id AND item.item_type = 'document' AND item.item_key = 'root'
  LEFT JOIN LATERAL (
    SELECT version.id, version.resource_id, version.captured_at, version.title,
           version.file_id, version.content, version.editor_document,
           resource_file.content AS file_content
      FROM class_learning_resource_versions version
      LEFT JOIN class_learning_resource_files resource_file
        ON resource_file.resource_id = version.resource_id
       AND resource_file.id = version.file_id
     WHERE version.resource_id = resource.id
     ORDER BY version.version_no DESC
     LIMIT 1
  ) resource_version ON true
  CROSS JOIN LATERAL (
    SELECT jsonb_build_object(
      'resourceVersionId', resource_version.id,
      'title', resource_version.title,
      'fileId', resource_version.file_id,
      'contentHash', encode(sha256(convert_to(jsonb_build_object(
        'content', COALESCE(resource_version.content, ''),
        'editorDocument', resource_version.editor_document,
        'fileHash', CASE
          WHEN resource_version.file_content IS NULL THEN NULL
          ELSE encode(sha256(resource_version.file_content), 'hex')
        END
      )::text, 'UTF8')), 'hex')
    ) AS value
  ) snapshot
ON CONFLICT (item_id, revision_no) DO NOTHING;

INSERT INTO content_revisions (
  id, artifact_id, item_id, item_type, revision_no, parent_revision_id, change_kind,
  provenance_status, content_hash, content_snapshot, created_by, created_at
)
SELECT gen_random_uuid(), artifact.id, item.id, item.item_type, 1, NULL,
       'unknown_legacy', 'unknown_legacy',
       snapshot.value->>'contentHash',
       snapshot.value, artifact.owner_user_id, draft.updated_at
  FROM teacher_lesson_drafts draft
  JOIN content_provenance_artifacts artifact
    ON artifact.id = draft.provenance_artifact_id
  JOIN content_items item
    ON item.artifact_id = artifact.id AND item.item_type = 'document' AND item.item_key = 'root'
  CROSS JOIN LATERAL (
      SELECT jsonb_build_object(
        'title', draft.title,
        'editorDocumentHash', encode(
          sha256(convert_to(COALESCE(draft.editor_document, 'null'::jsonb)::text, 'UTF8')),
          'hex'
        ),
        'contentHash', encode(sha256(convert_to(jsonb_build_object(
          'title', draft.title,
          'editorDocument', draft.editor_document
        )::text, 'UTF8')), 'hex')
      ) AS value
  ) snapshot
ON CONFLICT (item_id, revision_no) DO NOTHING;

INSERT INTO content_revisions (
  id, artifact_id, item_id, item_type, revision_no, parent_revision_id, change_kind,
  provenance_status, content_hash, content_snapshot, created_by, created_at
)
SELECT gen_random_uuid(), artifact.id, item.id, item.item_type, 1, NULL,
       'unknown_legacy', 'unknown_legacy',
       snapshot.value->>'contentHash',
       snapshot.value, artifact.owner_user_id, assessment.updated_at
  FROM teacher_assessments assessment
  JOIN content_provenance_artifacts artifact
    ON artifact.id = assessment.provenance_artifact_id
  JOIN content_items item
    ON item.artifact_id = artifact.id AND item.item_type = 'assessment' AND item.item_key = 'root'
  CROSS JOIN LATERAL (
    SELECT jsonb_build_object(
      'kind', assessment.kind,
      'title', assessment.title,
      'questionIds', COALESCE((
        SELECT jsonb_agg(question_item.id::text ORDER BY question.ordinality)
          FROM jsonb_array_elements(
            CASE
              WHEN jsonb_typeof(assessment.payload->'questions') = 'array'
                THEN assessment.payload->'questions'
              ELSE '[]'::jsonb
            END
          ) WITH ORDINALITY AS question(value, ordinality)
          JOIN content_items question_item
            ON question_item.artifact_id = artifact.id
           AND question_item.item_type = 'question'
           AND question_item.item_key = 'question-' || question.ordinality::text
      ), '[]'::jsonb),
      'questionCount', CASE
        WHEN jsonb_typeof(assessment.payload->'questions') = 'array'
          THEN jsonb_array_length(assessment.payload->'questions')
        ELSE 0
      END,
      'sectionCount', jsonb_array_length(assessment.sections),
      'contentHash', encode(sha256(convert_to(jsonb_build_object(
        'kind', assessment.kind,
        'title', assessment.title,
        'payload', assessment.payload,
        'sections', assessment.sections
      )::text, 'UTF8')), 'hex')
    ) AS value
  ) snapshot
ON CONFLICT (item_id, revision_no) DO NOTHING;

INSERT INTO content_revisions (
  id, artifact_id, item_id, item_type, revision_no, parent_revision_id, change_kind,
  provenance_status, content_hash, content_snapshot, created_by, created_at
)
SELECT gen_random_uuid(), artifact.id, item.id, item.item_type, 1, NULL,
       'unknown_legacy', 'unknown_legacy',
       snapshot.value->>'contentHash',
       snapshot.value, artifact.owner_user_id, assessment.updated_at
  FROM teacher_assessments assessment
  JOIN content_provenance_artifacts artifact
    ON artifact.id = assessment.provenance_artifact_id
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(assessment.payload->'questions') = 'array' THEN assessment.payload->'questions'
      ELSE '[]'::jsonb
    END
  ) WITH ORDINALITY AS question(value, ordinality)
  JOIN content_items item
    ON item.artifact_id = artifact.id
   AND item.item_type = 'question'
   AND item.item_key = 'question-' || question.ordinality::text
  CROSS JOIN LATERAL (
    SELECT jsonb_build_object(
      'questionId', item.id::text,
      'position', question.ordinality,
      'contentHash', encode(sha256(convert_to(question.value::text, 'UTF8')), 'hex')
    ) AS value
  ) snapshot
 WHERE jsonb_typeof(question.value) = 'object'
ON CONFLICT (item_id, revision_no) DO NOTHING;

INSERT INTO content_revisions (
  id, artifact_id, item_id, item_type, revision_no, parent_revision_id, change_kind,
  provenance_status, content_hash, content_snapshot, created_by, created_at
)
SELECT gen_random_uuid(), artifact.id, item.id, item.item_type, 1, NULL,
       'unknown_legacy', 'unknown_legacy',
       snapshot.value->>'contentHash',
       snapshot.value, artifact.owner_user_id, message.created_at
  FROM ai_chat_messages message
  JOIN content_provenance_artifacts artifact
    ON artifact.id = message.provenance_artifact_id
  JOIN content_items item
    ON item.artifact_id = artifact.id AND item.item_type = 'chat_message' AND item.item_key = 'root'
  CROSS JOIN LATERAL (
    SELECT jsonb_build_object(
      'senderRole', message.sender_role,
      'subject', message.subject,
      'contentHash', encode(sha256(convert_to(message.content, 'UTF8')), 'hex'),
      'imageHash', CASE
        WHEN message.image_content IS NULL THEN NULL
        ELSE encode(sha256(message.image_content), 'hex')
      END,
      'imageMimeType', message.image_mime_type
    ) AS value
  ) snapshot
ON CONFLICT (item_id, revision_no) DO NOTHING;

INSERT INTO content_revision_members (
  assessment_revision_id, assessment_item_id, assessment_item_type,
  question_revision_id, question_item_id, question_item_type, artifact_id, position
)
SELECT assessment_revision.id, assessment_item.id, 'assessment',
       question_revision.id, question_item.id, 'question',
       artifact.id, question.ordinality::integer
  FROM teacher_assessments assessment
  JOIN content_provenance_artifacts artifact
    ON artifact.id = assessment.provenance_artifact_id
  JOIN content_items assessment_item
    ON assessment_item.artifact_id = artifact.id
   AND assessment_item.item_type = 'assessment'
   AND assessment_item.item_key = 'root'
  JOIN content_revisions assessment_revision
    ON assessment_revision.item_id = assessment_item.id
   AND assessment_revision.revision_no = 1
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(assessment.payload->'questions') = 'array' THEN assessment.payload->'questions'
      ELSE '[]'::jsonb
    END
  ) WITH ORDINALITY AS question(value, ordinality)
  JOIN content_items question_item
    ON question_item.artifact_id = artifact.id
   AND question_item.item_type = 'question'
   AND question_item.item_key = 'question-' || question.ordinality::text
  JOIN content_revisions question_revision
    ON question_revision.item_id = question_item.id
   AND question_revision.revision_no = 1
 WHERE jsonb_typeof(question.value) = 'object'
ON CONFLICT (assessment_revision_id, question_item_id) DO NOTHING;

CREATE TRIGGER class_learning_resources_provenance_target_guard
  BEFORE INSERT OR UPDATE ON class_learning_resources
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_artifact_target();

CREATE TRIGGER teacher_lesson_drafts_provenance_target_guard
  BEFORE INSERT OR UPDATE ON teacher_lesson_drafts
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_artifact_target();

CREATE TRIGGER teacher_assessments_provenance_target_guard
  BEFORE INSERT OR UPDATE ON teacher_assessments
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_artifact_target();

CREATE TRIGGER ai_chat_messages_provenance_target_guard
  BEFORE INSERT OR UPDATE ON ai_chat_messages
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_artifact_target();

CREATE TRIGGER content_revisions_parent_guard
  BEFORE INSERT OR UPDATE OF parent_revision_id, revision_no, item_id, artifact_id, item_type
  ON content_revisions
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_revision_parent();

CREATE TRIGGER content_revision_relations_dag_guard
  BEFORE INSERT OR UPDATE OF derived_revision_id, source_revision_id
  ON content_revision_relations
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_lineage_relation();

CREATE TRIGGER content_generation_outputs_attempt_guard
  BEFORE INSERT OR UPDATE OF run_id, attempt_id
  ON content_generation_outputs
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_generation_output();
