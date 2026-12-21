CREATE OR REPLACE FUNCTION content_provenance_reject_revision_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $content_provenance$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '55000',
    MESSAGE = format('content_revisions are append-only; %s is not allowed', TG_OP),
    HINT = 'Create a new revision instead of changing or deleting an existing revision.';
END
$content_provenance$;

DROP TRIGGER IF EXISTS content_revisions_immutable_guard ON content_revisions;

CREATE TRIGGER content_revisions_immutable_guard
  BEFORE UPDATE OR DELETE ON content_revisions
  FOR EACH ROW EXECUTE FUNCTION content_provenance_reject_revision_mutation();
