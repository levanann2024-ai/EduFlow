const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const backendPackage = require('../package.json');
const {
  assertConnectedTarget,
  assertMigrationSql,
  assertProductionTarget,
  applyMigration061,
  migrationChecksum,
} = require('./migrate-061-production');

const migrationPath = path.join(
  __dirname,
  '..',
  'db',
  'migrations',
  '061_shared_learning_resource_blobs_and_snapshots.sql',
);
const migrationSql = fs.readFileSync(migrationPath, 'utf8');

test('production target guard accepts TLS Neon URLs and rejects local/test targets', () => {
  assert.deepEqual(
    assertProductionTarget(
      'postgresql://eduflow_owner:placeholder@ep-eduflow-prod.neon.tech:5432/eduflow_prod?sslmode=require',
    ),
    {
      host: 'ep-eduflow-prod.neon.tech',
      database: 'eduflow_prod',
      user: 'eduflow_owner',
    },
  );
  assert.throws(
    () => assertProductionTarget('postgresql://user:pass@127.0.0.1:5433/eduflow_test'),
    /Neon production database/,
  );
  assert.throws(
    () => assertProductionTarget('postgresql://user:pass@ep-test.neon.tech/eduflow_prod?sslmode=require'),
    /Neon production database/,
  );
  assert.throws(
    () => assertProductionTarget('postgresql://user:pass@ep-prod.neon.tech/eduflow_prod'),
    /Neon production database/,
  );
  assert.throws(
    () => assertProductionTarget(undefined),
    /DATABASE_URL/,
  );
});

test('production target guard checks connected database, role, schema, and port', async () => {
  const target = {
    host: 'ep-eduflow-prod.neon.tech',
    database: 'eduflow_prod',
    user: 'eduflow_owner',
  };
  const client = {
    async query() {
      return {
        rows: [{
          database_name: target.database,
          user_name: target.user,
          schema_name: 'public',
          server_port: 5432,
        }],
      };
    },
  };
  assert.equal((await assertConnectedTarget(client, target)).database_name, target.database);
  await assert.rejects(
    assertConnectedTarget({
      query: async () => ({
        rows: [{
          database_name: 'another_database',
          user_name: target.user,
          schema_name: 'public',
          server_port: 5432,
        }],
      }),
    }, target),
    /identity differs/,
  );
});

test('migration 061 is additive DDL only and rejects data mutation statements', () => {
  assert.doesNotThrow(() => assertMigrationSql(migrationSql));
  assert.throws(
    () => assertMigrationSql(`${migrationSql}\nDELETE FROM teacher_assessments;`),
    /no-data-mutation guard/,
  );
});

test('production command uses its isolated runner and explicit backend dotenv path', () => {
  const runnerSource = fs.readFileSync(path.join(__dirname, 'migrate-061-production.js'), 'utf8');
  assert.equal(backendPackage.scripts['migrate:061:production'], 'node scripts/migrate-061-production.js');
  assert.match(runnerSource, /dotenv\.config\(\{ path: ENV_PATH \}\)/);
  assert.match(runnerSource, /path\.join\(__dirname, '\.\.', '\.env'\)/);
  assert.doesNotMatch(runnerSource, /require\(['"]\.\/migrate\.js['"]\)/);
});

test('dedicated runner applies only migration 061 after migration 060', async () => {
  const priorMigrations = Array.from({ length: 60 }, (_, index) => ({
    name: `migration_${String(index + 1).padStart(3, '0')}`,
    checksum: 'previous-checksum',
  }));
  priorMigrations[59].name = '060_question_revision_history';
  const executed = [];
  const client = {
    async query(sql) {
      executed.push(sql);
      if (sql.includes("to_regclass('public.eduflow_schema_migrations')")) {
        return { rows: [{ ledger: 'public.eduflow_schema_migrations' }] };
      }
      if (sql.startsWith('SELECT name, checksum')) {
        return { rows: priorMigrations, rowCount: priorMigrations.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const result = await applyMigration061(client, migrationSql);

  assert.equal(result.applied, true);
  assert.equal(result.migration, '061_shared_learning_resource_blobs_and_snapshots');
  assert.equal(result.checksum, migrationChecksum(migrationSql));
  assert.equal(executed.filter((sql) => sql === migrationSql).length, 1);
  assert.ok(executed.some((sql) => sql.includes('INSERT INTO public.eduflow_schema_migrations')));
  assert.equal(executed.some((sql) => sql.includes('060_question_revision_history.sql')), false);
});

test('post-migration verification checks snapshot schema and readable legacy tables', async () => {
  const { verifySchema } = require('./migrate-061-production');
  const reads = [];
  const client = {
    async query(sql, values = []) {
      if (sql.includes('information_schema.tables')) {
        return { rows: values[0].map((table_name) => ({ table_name })), rowCount: values[0].length };
      }
      if (sql.includes('information_schema.columns')) {
        return {
          rows: JSON.parse(values[0]).map(([table_name, column_name]) => ({ table_name, column_name })),
          rowCount: JSON.parse(values[0]).length,
        };
      }
      if (sql.includes('FROM pg_constraint')) {
        return { rows: values[0].map((conname) => ({ conname })), rowCount: values[0].length };
      }
      if (sql.includes('FROM pg_indexes')) {
        return { rows: values[0].map((indexname) => ({ indexname })), rowCount: values[0].length };
      }
      reads.push(sql);
      return { rows: [] };
    },
  };

  assert.deepEqual(await verifySchema(client), {
    tables: 6,
    columns: 11,
    constraints: 33,
    indexes: 7,
    existingTablesReadable: 7,
  });
  assert.equal(reads.length, 7);
});
