const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const MIGRATION_NAME = '061_shared_learning_resource_blobs_and_snapshots';
const PREVIOUS_MIGRATION = '060_question_revision_history';
const DATABASE_URL_ENV = 'DATABASE_URL';
const ENV_PATH = path.join(__dirname, '..', '.env');
const MIGRATION_PATH = path.join(
  __dirname,
  '..',
  'db',
  'migrations',
  `${MIGRATION_NAME}.sql`,
);
const EXPECTED_TABLES = [
  'learning_resource_blobs',
  'teacher_lesson_draft_content_snapshots',
  'teacher_lesson_draft_snapshot_assets',
  'class_learning_resource_content_snapshots',
  'class_learning_resource_snapshot_assets',
  'teacher_assessment_content_snapshots',
];
const EXPECTED_COLUMNS = [
  ['class_learning_resource_files', 'blob_id'],
  ['class_learning_resource_files', 'content_sha256'],
  ['class_learning_resource_assets', 'blob_id'],
  ['class_learning_resource_assets', 'content_sha256'],
  ['teacher_lesson_draft_assets', 'blob_id'],
  ['teacher_lesson_draft_assets', 'content_sha256'],
  ['class_learning_resource_versions', 'content_sha256'],
  ['teacher_lesson_draft_content_snapshots', 'editor_document'],
  ['class_learning_resource_content_snapshots', 'content'],
  ['teacher_assessment_content_snapshots', 'payload'],
  ['content_question_revision_snapshots', 'is_restorable'],
];
const EXPECTED_CONSTRAINTS = [
  'learning_resource_blobs_size_matches_content',
  'class_learning_resource_files_blob_sha256_check',
  'class_learning_resource_files_blob_fkey',
  'class_learning_resource_assets_blob_sha256_check',
  'class_learning_resource_assets_blob_fkey',
  'class_learning_resource_assets_resource_id_id_key',
  'teacher_lesson_draft_assets_blob_sha256_check',
  'teacher_lesson_draft_assets_blob_fkey',
  'teacher_lesson_draft_assets_draft_id_id_key',
  'class_learning_resource_versions_content_sha256_check',
  'teacher_lesson_drafts_id_artifact_key',
  'teacher_lesson_draft_content_snapshot_revision_key',
  'teacher_lesson_draft_content_snapshot_version_key',
  'teacher_lesson_draft_content_snapshot_id_draft_key',
  'teacher_lesson_draft_snapshot_target_fkey',
  'teacher_lesson_draft_snapshot_revision_fkey',
  'teacher_lesson_draft_snapshot_assets_key',
  'teacher_lesson_draft_snapshot_assets_snapshot_fkey',
  'teacher_lesson_draft_snapshot_assets_asset_fkey',
  'class_learning_resource_content_snapshot_version_key',
  'class_learning_resource_content_snapshot_id_resource_key',
  'class_learning_resource_content_snapshot_version_id_key',
  'class_learning_resource_content_snapshot_version_fkey',
  'class_learning_resource_content_snapshot_file_fkey',
  'class_learning_resource_snapshot_assets_key',
  'class_learning_resource_snapshot_assets_snapshot_fkey',
  'class_learning_resource_snapshot_assets_asset_fkey',
  'teacher_assessments_id_artifact_key',
  'teacher_assessment_content_snapshot_revision_key',
  'teacher_assessment_content_snapshot_version_key',
  'teacher_assessment_content_snapshot_id_assessment_key',
  'teacher_assessment_content_snapshot_target_fkey',
  'teacher_assessment_content_snapshot_revision_fkey',
];
const EXPECTED_INDEXES = [
  'class_learning_resource_files_blob_idx',
  'class_learning_resource_assets_blob_idx',
  'teacher_lesson_draft_assets_blob_idx',
  'teacher_lesson_draft_content_snapshots_history_idx',
  'class_learning_resource_content_snapshots_history_idx',
  'teacher_assessment_content_snapshots_history_idx',
  'content_question_revision_snapshots_restorable_idx',
];

function assertProductionTarget(connectionString) {
  if (typeof connectionString !== 'string' || !connectionString) {
    throw new Error(`${DATABASE_URL_ENV} is not available in the process environment.`);
  }
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error(`${DATABASE_URL_ENV} is invalid.`);
  }
  const host = url.hostname.toLowerCase();
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const user = decodeURIComponent(url.username);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !host.endsWith('.neon.tech')
    || host === 'neon.tech'
    || /(^|[-.])(test|e2e|dev|staging)([-.]|$)/i.test(host)
    || (url.port  && url.port !== '5432')
    || !database
    || /(^|[_-])(test|e2e)([_-]|$)/i.test(database)
    || !user
    || /(^|[_-])(test|e2e)([_-]|$)/i.test(user)
    || !url.password
    || !['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode'))) {
    throw new Error('Stopped: target must be a TLS-protected Neon production database, not a test target.');
  }
  return { host, database, user };
}

function migrationChecksum(sql) {
  return crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

function assertMigrationSql(sql) {
  if (typeof sql !== 'string' || sql.trim().length === 0
    || /\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+|INSERT\s+INTO)\b/i.test(sql)) {
    throw new Error('Migration 061 failed the reviewed no-data-mutation guard.');
  }
  if (!/CREATE TABLE learning_resource_blobs\b/i.test(sql)
    || !/ALTER TABLE content_question_revision_snapshots\b/i.test(sql)
    || !/CREATE INDEX content_question_revision_snapshots_restorable_idx\b/i.test(sql)) {
    throw new Error('Migration file does not match the reviewed migration 061 operations.');
  }
}

async function assertConnectedTarget(client, target) {
  const result = await client.query(
    `SELECT current_database() AS database_name,
            current_user AS user_name,
            current_schema() AS schema_name,
            inet_server_port() AS server_port`,
  );
  const identity = result.rows[0];
  if (identity.database_name !== target.database
    || identity.user_name !== target.user
    || identity.schema_name !== 'public'
    || Number(identity.server_port) !== 5432) {
    throw new Error('Stopped: connected database identity differs from the injected EduFlow production target.');
  }
  return identity;
}

async function readMigrationLedger(client) {
  const table = await client.query(`SELECT to_regclass('public.eduflow_schema_migrations') AS ledger`);
  if (!table.rows[0]?.ledger) {
    throw new Error('Stopped: public.eduflow_schema_migrations is missing.');
  }
  return client.query(
    'SELECT name, checksum FROM public.eduflow_schema_migrations ORDER BY name',
  );
}

async function applyMigration061(client, sql) {
  const checksum = migrationChecksum(sql);
  let ledger = await readMigrationLedger(client);
  let existing = ledger.rows.find((row) => row.name === MIGRATION_NAME);
  if (existing) {
    if (existing.checksum !== checksum) {
      throw new Error('Stopped: migration 061 is recorded with a different checksum.');
    }
    return { applied: false, migration: MIGRATION_NAME, checksum };
  }
  if (ledger.rowCount !== 60
    || ledger.rows[ledger.rows.length - 1]?.name !== PREVIOUS_MIGRATION) {
    throw new Error(`Stopped: expected ${PREVIOUS_MIGRATION} immediately before migration 061.`);
  }

  await client.query('BEGIN');
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('eduflow-schema-migrations'))");
    await client.query('SET LOCAL search_path TO public');
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '180s'");

    ledger = await readMigrationLedger(client);
    existing = ledger.rows.find((row) => row.name === MIGRATION_NAME);
    if (existing) {
      if (existing.checksum !== checksum) {
        throw new Error('Stopped: migration 061 is recorded with a different checksum.');
      }
      await client.query('COMMIT');
      return { applied: false, migration: MIGRATION_NAME, checksum };
    }
    if (ledger.rowCount !== 60
      || ledger.rows[ledger.rows.length - 1]?.name !== PREVIOUS_MIGRATION) {
      throw new Error(`Stopped: expected ${PREVIOUS_MIGRATION} immediately before migration 061.`);
    }

    await client.query(sql);
    await client.query(
      'INSERT INTO public.eduflow_schema_migrations (name, checksum) VALUES ($1, $2)',
      [MIGRATION_NAME, checksum],
    );
    await client.query('COMMIT');
    return { applied: true, migration: MIGRATION_NAME, checksum };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function verifySchema(client) {
  const tables = await client.query(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        AND table_name = ANY($1::text[])`,
    [EXPECTED_TABLES],
  );
  if (tables.rowCount !== EXPECTED_TABLES.length) {
    throw new Error('Post-migration verification failed: one or more migration 061 tables are missing.');
  }

  const columns = await client.query(
    `SELECT table_name, column_name
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (table_name, column_name) IN (
          SELECT entry->>0, entry->>1
            FROM jsonb_array_elements($1::jsonb) AS expected(entry)
        )`,
    [JSON.stringify(EXPECTED_COLUMNS)],
  );
  if (columns.rowCount !== EXPECTED_COLUMNS.length) {
    throw new Error('Post-migration verification failed: one or more migration 061 columns are missing.');
  }

  const constraints = await client.query(
    `SELECT conname
       FROM pg_constraint constraint_row
       JOIN pg_namespace namespace ON namespace.oid = constraint_row.connamespace
      WHERE namespace.nspname = 'public' AND conname = ANY($1::text[])`,
    [EXPECTED_CONSTRAINTS],
  );
  if (constraints.rowCount !== EXPECTED_CONSTRAINTS.length) {
    throw new Error('Post-migration verification failed: one or more migration 061 constraints are missing.');
  }

  const indexes = await client.query(
    `SELECT indexname
       FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
    [EXPECTED_INDEXES],
  );
  if (indexes.rowCount !== EXPECTED_INDEXES.length) {
    throw new Error('Post-migration verification failed: one or more migration 061 indexes are missing.');
  }

  const readableTables = [
    ['class_learning_resource_files', 'id'],
    ['class_learning_resource_assets', 'id'],
    ['class_learning_resource_versions', 'id'],
    ['teacher_lesson_draft_assets', 'id'],
    ['teacher_lesson_drafts', 'id'],
    ['teacher_assessments', 'id'],
    ['content_question_revision_snapshots', 'revision_id'],
  ];
  for (const [table, primaryKey] of readableTables) {
    if (!/^[a-z_]+$/.test(table) || !/^[a-z_]+$/.test(primaryKey)) {
      throw new Error('Invalid verification table.');
    }
    await client.query(`SELECT ${primaryKey} FROM public.${table} LIMIT 1`);
  }
  return {
    tables: tables.rowCount,
    columns: columns.rowCount,
    constraints: constraints.rowCount,
    indexes: indexes.rowCount,
    existingTablesReadable: readableTables.length,
  };
}

async function run() {
  const dotenv = require('dotenv');
  const dotenvResult = dotenv.config({ path: ENV_PATH });
  if (dotenvResult.error) {
    throw new Error('backend/.env could not be loaded for migration 061.');
  }
  const connectionString = process.env[DATABASE_URL_ENV];
  const target = assertProductionTarget(connectionString);
  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  assertMigrationSql(sql);
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 8_000,
    idleTimeoutMillis: 1_000,
    application_name: 'eduflow-migration-061',
  });
  let client;
  try {
    client = await pool.connect();
    const identity = await assertConnectedTarget(client, target);
    const migration = await applyMigration061(client, sql);
    const schema = await verifySchema(client);
    console.log(JSON.stringify({
      migration: migration.migration,
      applied: migration.applied,
      target: { host: target.host, database: identity.database_name },
      schema,
    }, null, 2));
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((error) => {
    const code = typeof error?.code === 'string' ? ` (${error.code})` : '';
    const message = error instanceof Error  && error.message.startsWith('Stopped:')
      ? error.message
      : `Migration 061 failed${code}; no connection string or credentials were logged.`;
    console.error(message);
    process.exitCode = 1;
  });
}

module.exports = {
  assertConnectedTarget,
  assertMigrationSql,
  assertProductionTarget,
  applyMigration061,
  migrationChecksum,
  verifySchema,
};
