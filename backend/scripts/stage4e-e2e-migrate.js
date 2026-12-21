const dotenv = require('dotenv');
const { connectVerifiedDatabase } = require('./stage4e-e2e-safety');
const { seedSyntheticLegacyFixture } = require('./stage4e-e2e-fixtures');

dotenv.config = () => ({ parsed: {} });

const { applyMigrations, migrationNames } = require('./migrate');
const BASE_BOUNDARY = '052_learning_resource_versions';
const PROVENANCE_BOUNDARY = '056_question_generation_output_payload';
const FINAL_BOUNDARY = '059_learning_resource_textbook_metadata';

async function applyBaseMigrations(client) {
  const existing = await client.query(
    `SELECT to_regclass('public.eduflow_schema_migrations')::text AS migration_table`,
  );
  if (existing.rows[0].migration_table) {
    throw new Error('Base migration phase requires a fresh public schema; refusing to reuse it.');
  }
  const boundaryIndex = migrationNames.indexOf(BASE_BOUNDARY);
  if (boundaryIndex !== 51) {
    throw new Error('Expected migrations 001-052 to be a contiguous base.');
  }
  const pending = await applyMigrations(client, { through: BASE_BOUNDARY });
  const ledger = await client.query(
    'SELECT name FROM public.eduflow_schema_migrations ORDER BY name',
  );
  const expected = migrationNames.slice(0, boundaryIndex + 1);
  if (
    pending.length !== expected.length
    || ledger.rows.length !== expected.length
    || ledger.rows.some((row, index) => row.name !== expected[index])
  ) {
    throw new Error('Migrations 001-052 did not produce the expected ordered ledger.');
  }
  return { applied: pending, ledger: ledger.rows.map((row) => row.name) };
}

async function getLegacyRevisionSnapshot(client) {
  const result = await client.query(`
    SELECT count(*)::int AS count,
           COALESCE(
             jsonb_agg(
               jsonb_build_object(
                 'content_hash', content_hash,
                 'change_kind', change_kind,
                 'provenance_status', provenance_status
               )
               ORDER BY content_hash
             ),
             '[]'::jsonb
           ) AS revisions,
           count(*) FILTER (
             WHERE change_kind = 'unknown_legacy'
               AND provenance_status = 'unknown_legacy'
           )::int AS unknown_legacy_count
      FROM content_revisions
  `);
  const snapshot = result.rows[0];
  if (snapshot.count !== 5 || snapshot.unknown_legacy_count !== 5) {
    throw new Error(`Expected five unknown_legacy revisions from the synthetic fixture; found ${snapshot.count}.`);
  }
  return { count: snapshot.count, revisions: snapshot.revisions };
}

async function verifyFinalSchema(client) {
  const expectedLedger = migrationNames;
  const ledger = await client.query(
    'SELECT name FROM public.eduflow_schema_migrations ORDER BY name',
  );
  if (
    ledger.rows.length !== expectedLedger.length
    || ledger.rows.some((row, index) => row.name !== expectedLedger[index])
  ) {
    throw new Error('Final migration ledger is incomplete or out of sequence.');
  }
  const textbookMetadataTable = await client.query(
    `SELECT to_regclass('public.class_learning_resource_textbook_metadata')::text AS table_name`,
  );
  if (!textbookMetadataTable.rows[0].table_name) {
    throw new Error('Textbook metadata migration did not create its versioned metadata table.');
  }

  const constraints = await client.query(`
    SELECT conname, contype, convalidated
      FROM pg_constraint
     WHERE connamespace = 'public'::regnamespace
       AND conname = ANY($1::text[])
  `, [[
    'generation_source_resolutions_source_kind_check',
    'generation_source_resolutions_kind_check',
    'generation_attempt_inputs_input_kind_check',
    'content_generation_attempts_provider_input_check',
    'ai_chat_conversations_id_user_key',
    'content_generation_runs_chat_conversation_owner_fkey',
    'content_generation_runs_id_conversation_key',
    'content_generation_outputs_id_run_key',
    'ai_chat_messages_generation_link_check',
    'ai_chat_messages_generation_conversation_fkey',
    'ai_chat_messages_generation_output_run_fkey',
    'content_generation_outputs_run_artifact_fkey',
  ]]);
  const actualConstraints = new Map(constraints.rows.map((row) => [row.conname, row]));
  const expectedConstraints = [
    'generation_source_resolutions_source_kind_check',
    'generation_source_resolutions_kind_check',
    'generation_attempt_inputs_input_kind_check',
    'content_generation_attempts_provider_input_check',
    'ai_chat_conversations_id_user_key',
    'content_generation_runs_chat_conversation_owner_fkey',
    'content_generation_runs_id_conversation_key',
    'content_generation_outputs_id_run_key',
    'ai_chat_messages_generation_link_check',
    'ai_chat_messages_generation_conversation_fkey',
    'ai_chat_messages_generation_output_run_fkey',
    'content_generation_outputs_run_artifact_fkey',
  ];
  if (expectedConstraints.some((name) => !actualConstraints.has(name))) {
    throw new Error('One or more Stage 4E provenance constraints/FKs are missing.');
  }
  if (actualConstraints.get('content_generation_outputs_run_artifact_fkey').convalidated) {
    throw new Error('Expected the generation output/run artifact FK to remain NOT VALID per migration design.');
  }

  const indexes = await client.query(`
    SELECT indexname
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname = ANY($1::text[])
  `, [[
    'content_generation_runs_chat_conversation_idx',
    'ai_chat_messages_generation_role_idx',
    'content_generation_runs_provenance_artifact_idx',
  ]]);
  if (indexes.rows.length !== 3) {
    throw new Error('One or more Stage 4E provenance indexes are missing.');
  }

  const triggers = await client.query(`
    SELECT tgname
      FROM pg_trigger
     WHERE tgrelid IN (
       'public.content_revisions'::regclass,
       'public.ai_chat_messages'::regclass,
       'public.content_generation_runs'::regclass,
       'public.content_generation_outputs'::regclass,
       'public.content_provenance_artifacts'::regclass
     )
       AND NOT tgisinternal
  `);
  const actualTriggers = new Set(triggers.rows.map((row) => row.tgname));
  const expectedTriggers = [
    'content_revisions_immutable_guard',
    'ai_chat_messages_provenance_target_guard',
    'content_generation_runs_provenance_target_guard',
    'content_generation_runs_provenance_delete_guard',
    'content_generation_outputs_mapping_guard',
    'content_generation_runs_artifact_consistency_guard',
    'content_provenance_artifacts_generation_run_consistency_guard',
  ];
  if (expectedTriggers.some((name) => !actualTriggers.has(name))) {
    throw new Error('One or more Stage 4E lifecycle/provenance triggers are missing.');
  }
  return {
    ledgerCount: ledger.rows.length,
    constraints: expectedConstraints.length,
    indexes: indexes.rows.map((row) => row.indexname).sort(),
    triggers: Array.from(actualTriggers).sort(),
    expectedNotValidForeignKey: 'content_generation_outputs_run_artifact_fkey',
  };
}

async function applyFinishMigrations(client) {
  const ledgerResult = await client.query(
    'SELECT name FROM public.eduflow_schema_migrations ORDER BY name',
  );
  if (
    ledgerResult.rows.length !== 52
    || ledgerResult.rows.some((row, index) => row.name !== migrationNames[index])
  ) {
    throw new Error('Finish phase requires exactly migrations 001-052 to be applied first.');
  }
  const fixture = await seedSyntheticLegacyFixture(client);
  const appliedProvenance = await applyMigrations(client, { through: PROVENANCE_BOUNDARY });
  const before = await getLegacyRevisionSnapshot(client);
  const appliedLifecycle = await applyMigrations(client, { through: FINAL_BOUNDARY });
  const after = await getLegacyRevisionSnapshot(client);
  if (JSON.stringify(before.revisions) !== JSON.stringify(after.revisions)) {
    throw new Error('Legacy revision hashes or statuses changed while applying migrations 057-059.');
  }
  const schema = await verifyFinalSchema(client);
  const rerun = await applyMigrations(client, { through: FINAL_BOUNDARY });
  if (rerun.length !== 0) {
    throw new Error('Final migration runner rerun unexpectedly applied migrations.');
  }
  return {
    fixture: { syntheticUsers: fixture.syntheticUsers, legacyTargets: fixture.legacyTargets },
    appliedProvenance: appliedProvenance.length,
    appliedLifecycle: appliedLifecycle.length,
    revisionSnapshot: after,
    schema,
    rerunApplied: rerun.length,
  };
}

async function main() {
  const phase = process.argv[2];
  if (!['base', 'finish'].includes(phase)) {
    throw new Error('Usage: stage4e-e2e-migrate.js <base|finish>');
  }
  const { client, identity, containers } = await connectVerifiedDatabase();
  try {
    const result = phase === 'base'
      ? await applyBaseMigrations(client)
      : await applyFinishMigrations(client);
    process.stdout.write(`${JSON.stringify({
      target: {
        containerId: containers.test.id,
        database: identity.database_name,
        databaseUser: identity.database_user,
        serverPort: identity.server_port,
      },
      ...result,
      ...(phase === 'base' ? {
        appliedCount: result.applied.length,
        firstMigration: result.ledger[0],
        lastMigration: result.ledger[result.ledger.length - 1],
      } : {}),
    }, null, 2)}\n`);
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Stage 4E base migration failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { applyBaseMigrations, applyFinishMigrations, getLegacyRevisionSnapshot, verifyFinalSchema };
