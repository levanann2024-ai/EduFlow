const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { Client } = require('pg');

const TEST_CONTAINER = 'eduflow-stage4e-e2e-postgres';
const TEST_CONTAINER_ID = '855f5748887b3cc063efbf44c5e170dc473ccec18cf7eed67114974dd834a305';
const TEST_VOLUME = 'eduflow-stage4e-e2e-data';
const OLD_CONTAINER = 'eduflow-rights-test-postgres';
const OLD_CONTAINER_ID = 'fee3580c4adb0d51142a984c349bd0c762880eced114a750f165edcaa3270819';
const OLD_VOLUME = 'eduflow-rights-test-data';
const IMAGE = 'postgres:16-alpine';
const IMAGE_ID = 'sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d';
const DATABASE = 'eduflow_test';
const DB_USER = 'eduflow_e2e';
const HOST_PORT = '5433';
const CONTAINER_PORT = 5432;
const MOCK_PATH = path.resolve(__dirname, '..', 'test-support', 'gemini-provider-mock.js');

function assertTestProcess() {
  if (process.env.NODE_ENV !== 'test' || process.env.EDUFLOW_AI_PROVIDER_MOCK !== 'true') {
    throw new Error('Stage 4E processes require NODE_ENV=test and EDUFLOW_AI_PROVIDER_MOCK=true.');
  }
  const normalizePath = (value) => value.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
  const options = normalizePath(process.env.NODE_OPTIONS || '');
  const mockPath = normalizePath(MOCK_PATH);
  if (!options.includes(mockPath)) {
    throw new Error('Stage 4E process must preload the fail-closed Gemini provider mock.');
  }
  if (!require(MOCK_PATH).active) {
    throw new Error('Stage 4E provider mock did not activate.');
  }
}

function validateDatabaseUrl(connectionString = process.env.DATABASE_URL) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL is missing or invalid; refusing Stage 4E database access.');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== HOST_PORT
    || decodeURIComponent(url.pathname.slice(1)) !== DATABASE
    || decodeURIComponent(url.username) !== DB_USER
    || !url.password
    || url.search
    || url.hash
  ) {
    throw new Error('Refusing database URL; only 127.0.0.1:5433/eduflow_test with the dedicated user is allowed.');
  }
  return url;
}

function inspectContainer(name) {
  const template = '{{.Id}}|{{.Config.Image}}|{{.Image}}|{{.State.Status}}|{{json .NetworkSettings.Ports}}|{{range .Mounts}}{{.Name}}={{.Destination}};{{end}}';
  let result;
  try {
    result = execFileSync('docker', ['inspect', '--format', template, name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    throw new Error(`Required PostgreSQL container ${name} is unavailable.`);
  }
  const [id, image, imageId, status, portsJson, mounts] = result.split('|');
  let ports;
  try {
    ports = JSON.parse(portsJson);
  } catch {
    throw new Error(`Could not verify port mapping for ${name}.`);
  }
  return { id, image, imageId, status, ports, mounts };
}

function assertPortMapping(container, expectedHostPort) {
  const bindings = container.ports[`${CONTAINER_PORT}/tcp`];
  if (
    !Array.isArray(bindings)
    || bindings.length !== 1
    || bindings[0].HostIp !== '127.0.0.1'
    || bindings[0].HostPort !== expectedHostPort
  ) {
    throw new Error('PostgreSQL port mapping does not match the approved loopback target.');
  }
}

function verifyDockerTarget() {
  const test = inspectContainer(TEST_CONTAINER);
  if (
    test.id !== TEST_CONTAINER_ID
    || test.image !== IMAGE
    || test.imageId !== IMAGE_ID
    || test.status !== 'running'
    || test.mounts !== `${TEST_VOLUME}=/var/lib/postgresql/data;`
  ) {
    throw new Error('Stage 4E PostgreSQL container identity, image, state, or volume is unexpected.');
  }
  assertPortMapping(test, HOST_PORT);

  const old = inspectContainer(OLD_CONTAINER);
  if (
    old.id !== OLD_CONTAINER_ID
    || old.image !== IMAGE
    || old.imageId !== IMAGE_ID
    || old.status !== 'running'
    || old.mounts !== `${OLD_VOLUME}=/var/lib/postgresql/data;`
  ) {
    throw new Error('The existing PostgreSQL container or volume no longer matches its audited identity.');
  }
  assertPortMapping(old, '5432');
  return { test, old };
}

async function verifyDatabaseIdentity(client) {
  const result = await client.query(`
    SELECT current_database() AS database_name,
           current_user AS database_user,
           current_schema() AS schema_name,
           inet_server_port() AS server_port,
           pg_is_in_recovery() AS in_recovery
  `);
  const identity = result.rows[0];
  if (
    identity.database_name !== DATABASE
    || identity.database_user !== DB_USER
    || identity.schema_name !== 'public'
    || identity.server_port !== CONTAINER_PORT
    || identity.in_recovery
  ) {
    throw new Error('Connected PostgreSQL identity does not match the isolated Stage 4E target.');
  }
  return identity;
}

async function connectVerifiedDatabase() {
  assertTestProcess();
  validateDatabaseUrl();
  const containers = verifyDockerTarget();
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: false,
    connectionTimeoutMillis: 5000,
  });
  await client.connect();
  try {
    const identity = await verifyDatabaseIdentity(client);
    return { client, identity, containers };
  } catch (error) {
    await client.end();
    throw error;
  }
}

module.exports = {
  connectVerifiedDatabase,
  validateDatabaseUrl,
  verifyDatabaseIdentity,
  verifyDockerTarget,
};
