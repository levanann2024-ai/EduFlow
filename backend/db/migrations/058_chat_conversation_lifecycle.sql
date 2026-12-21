ALTER TABLE ai_chat_conversations
  ADD COLUMN deleted_at timestamptz;

ALTER TABLE ai_chat_conversations
  ADD CONSTRAINT ai_chat_conversations_id_user_key UNIQUE (id, user_id);

ALTER TABLE content_generation_runs
  ADD COLUMN chat_conversation_id uuid;

ALTER TABLE content_generation_runs
  ADD CONSTRAINT content_generation_runs_chat_conversation_owner_fkey
  FOREIGN KEY (chat_conversation_id, actor_user_id)
  REFERENCES ai_chat_conversations (id, user_id)
  ON DELETE RESTRICT;

ALTER TABLE content_generation_runs
  ADD CONSTRAINT content_generation_runs_id_conversation_key
  UNIQUE (id, chat_conversation_id);

ALTER TABLE content_generation_outputs
  ADD CONSTRAINT content_generation_outputs_id_run_key
  UNIQUE (id, run_id);

CREATE INDEX content_generation_runs_chat_conversation_idx
  ON content_generation_runs (chat_conversation_id)
  WHERE chat_conversation_id IS NOT NULL;

ALTER TABLE ai_chat_messages
  ADD COLUMN generation_run_id uuid
    REFERENCES content_generation_runs(id) ON DELETE RESTRICT,
  ADD COLUMN generation_output_id uuid
    REFERENCES content_generation_outputs(id) ON DELETE RESTRICT;

ALTER TABLE ai_chat_messages
  ADD CONSTRAINT ai_chat_messages_generation_link_check
  CHECK (
    (generation_output_id IS NULL OR (sender_role = 'assistant' AND generation_run_id IS NOT NULL))
  );

ALTER TABLE ai_chat_messages
  ADD CONSTRAINT ai_chat_messages_generation_conversation_fkey
  FOREIGN KEY (generation_run_id, conversation_id)
  REFERENCES content_generation_runs (id, chat_conversation_id)
  DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ai_chat_messages
  ADD CONSTRAINT ai_chat_messages_generation_output_run_fkey
  FOREIGN KEY (generation_output_id, generation_run_id)
  REFERENCES content_generation_outputs (id, run_id)
  ON DELETE RESTRICT;

CREATE UNIQUE INDEX ai_chat_messages_generation_role_idx
  ON ai_chat_messages (generation_run_id, sender_role)
  WHERE generation_run_id IS NOT NULL;

ALTER TABLE content_revision_relations
  DROP CONSTRAINT content_revision_relations_relation_type_check;

ALTER TABLE content_revision_relations
  ADD CONSTRAINT content_revision_relations_relation_type_check
  CHECK (relation_type IN (
    'copied_from',
    'ai_edited_from',
    'user_edited_from',
    'generated_from'
  ));
