ALTER TABLE content_provenance_artifacts
  DROP CONSTRAINT content_provenance_artifacts_target_kind_check;

ALTER TABLE content_provenance_artifacts
  ADD CONSTRAINT content_provenance_artifacts_target_kind_check
  CHECK (
    target_kind IN (
      'class_learning_resources',
      'teacher_lesson_drafts',
      'teacher_assessments',
      'ai_chat_messages',
      'content_generation_runs'
    )
  );

ALTER TABLE content_generation_runs
  ADD COLUMN provenance_artifact_id uuid;

ALTER TABLE content_generation_runs
  ADD CONSTRAINT content_generation_runs_provenance_artifact_owner_fkey
  FOREIGN KEY (provenance_artifact_id, actor_user_id)
  REFERENCES content_provenance_artifacts (id, owner_user_id)
  ON DELETE RESTRICT;

ALTER TABLE content_generation_runs
  ADD CONSTRAINT content_generation_runs_id_provenance_artifact_key
  UNIQUE (id, provenance_artifact_id);

CREATE UNIQUE INDEX content_generation_runs_provenance_artifact_idx
  ON content_generation_runs (provenance_artifact_id)
  WHERE provenance_artifact_id IS NOT NULL;

ALTER TABLE content_generation_outputs
  ADD CONSTRAINT content_generation_outputs_run_artifact_fkey
  FOREIGN KEY (run_id, artifact_id)
  REFERENCES content_generation_runs (id, provenance_artifact_id)
  ON DELETE RESTRICT
  NOT VALID;

CREATE OR REPLACE FUNCTION content_provenance_guard_artifact_target()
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
  IF TG_TABLE_NAME = 'content_generation_runs'
     AND TG_OP = 'UPDATE'
     AND OLD.provenance_artifact_id IS NOT NULL
     AND NEW.provenance_artifact_id IS DISTINCT FROM OLD.provenance_artifact_id THEN
    RAISE EXCEPTION 'a generation run artifact mapping cannot be replaced or cleared'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.provenance_artifact_id IS NULL THEN
    RETURN NEW;
  END IF;

  expected_target_kind := TG_TABLE_NAME;
  IF TG_TABLE_NAME = 'ai_chat_messages' THEN
    SELECT conversation.user_id
      INTO expected_owner_id
      FROM ai_chat_conversations conversation
     WHERE conversation.id = NEW.conversation_id;
  ELSIF TG_TABLE_NAME = 'content_generation_runs' THEN
    expected_owner_id := NEW.actor_user_id;
  ELSE
    expected_owner_id := NEW.teacher_user_id;
  END IF;

  SELECT artifact.target_kind, artifact.target_id, artifact.owner_user_id
    INTO artifact_target_kind, artifact_target_id, artifact_owner_id
    FROM content_provenance_artifacts artifact
   WHERE artifact.id = NEW.provenance_artifact_id
   FOR KEY SHARE;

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

CREATE FUNCTION content_provenance_guard_generation_run_artifact()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  run_owner_id uuid;
  run_status text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (
       OLD.target_kind = 'content_generation_runs'
       OR NEW.target_kind = 'content_generation_runs'
     )
     AND (
       NEW.id IS DISTINCT FROM OLD.id
       OR NEW.target_kind IS DISTINCT FROM OLD.target_kind
       OR NEW.target_id IS DISTINCT FROM OLD.target_id
       OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     ) THEN
    RAISE EXCEPTION 'generation run artifact identity is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.target_kind = 'content_generation_runs' THEN
    SELECT run.actor_user_id, run.status
      INTO run_owner_id, run_status
      FROM content_generation_runs run
     WHERE run.id = NEW.target_id
     FOR UPDATE;

    IF NOT FOUND OR run_owner_id <> NEW.owner_user_id
       OR (TG_OP = 'INSERT' AND run_status <> 'pending') THEN
      RAISE EXCEPTION 'generation run artifact target or owner does not match'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END
$content_provenance$;

CREATE FUNCTION content_provenance_guard_generation_output_mapping()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  run_owner_id uuid;
  run_artifact_id uuid;
BEGIN
  SELECT run.actor_user_id, run.provenance_artifact_id
    INTO run_owner_id, run_artifact_id
    FROM content_generation_runs run
   WHERE run.id = NEW.run_id
   FOR UPDATE;

  IF NOT FOUND
     OR run_owner_id <> NEW.actor_user_id
     OR run_artifact_id IS NULL
     OR run_artifact_id <> NEW.artifact_id THEN
    RAISE EXCEPTION 'generation output artifact does not match its run'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$content_provenance$;

CREATE FUNCTION content_provenance_assert_generation_run_artifact()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
DECLARE
  run_artifact_id uuid;
  run_owner_id uuid;
  artifact_target_kind text;
  artifact_target_id uuid;
  artifact_owner_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'content_generation_runs' THEN
    IF NEW.provenance_artifact_id IS NULL THEN
      RETURN NEW;
    END IF;

    SELECT artifact.target_kind, artifact.target_id, artifact.owner_user_id
      INTO artifact_target_kind, artifact_target_id, artifact_owner_id
      FROM content_provenance_artifacts artifact
     WHERE artifact.id = NEW.provenance_artifact_id;

    IF NOT FOUND
       OR artifact_target_kind <> 'content_generation_runs'
       OR artifact_target_id <> NEW.id
       OR artifact_owner_id <> NEW.actor_user_id THEN
      RAISE EXCEPTION 'generation run artifact mapping is inconsistent'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.target_kind <> 'content_generation_runs' THEN
    RETURN NEW;
  END IF;

  SELECT run.provenance_artifact_id, run.actor_user_id
    INTO run_artifact_id, run_owner_id
    FROM content_generation_runs run
   WHERE run.id = NEW.target_id;

  IF NOT FOUND
     OR run_artifact_id IS DISTINCT FROM NEW.id
     OR run_owner_id IS DISTINCT FROM NEW.owner_user_id THEN
    RAISE EXCEPTION 'generation run artifact mapping is inconsistent'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$content_provenance$;

CREATE FUNCTION content_provenance_guard_generation_run_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM content_provenance_artifacts artifact
     WHERE artifact.target_kind = 'content_generation_runs'
       AND artifact.target_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'a generation run with a provenance artifact cannot be deleted'
      USING ERRCODE = '23503';
  END IF;

  RETURN OLD;
END
$content_provenance$;

CREATE TRIGGER content_provenance_generation_run_artifact_guard
  BEFORE INSERT OR UPDATE ON content_provenance_artifacts
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_generation_run_artifact();

CREATE TRIGGER content_generation_runs_provenance_target_guard
  BEFORE INSERT OR UPDATE ON content_generation_runs
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_artifact_target();

CREATE TRIGGER content_generation_runs_provenance_delete_guard
  BEFORE DELETE ON content_generation_runs
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_generation_run_delete();

CREATE TRIGGER content_generation_outputs_mapping_guard
  BEFORE INSERT OR UPDATE ON content_generation_outputs
  FOR EACH ROW EXECUTE FUNCTION content_provenance_guard_generation_output_mapping();

CREATE CONSTRAINT TRIGGER content_generation_runs_artifact_consistency_guard
  AFTER INSERT OR UPDATE ON content_generation_runs
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION content_provenance_assert_generation_run_artifact();

CREATE CONSTRAINT TRIGGER content_provenance_artifacts_generation_run_consistency_guard
  AFTER INSERT OR UPDATE ON content_provenance_artifacts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION content_provenance_assert_generation_run_artifact();
