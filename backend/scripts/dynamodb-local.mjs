// Starts DynamoDB Local for the tests (08 Dec 2026): AWS keeps only the dev and prod tables, so
// `npm test` no longer writes to ve-hrms-test-* tables in AWS. Runs the amazon/dynamodb-local image
// in Docker (in memory) as the container "ve-hrms-dynamodb-test" on port 8010, reusing it when it is
// already running, and waits until it answers.
//   DYNAMODB_TEST_PORT=8011 npm test   (another port)
import { spawnSync } from 'node:child_process';
import net from 'node:net';

const NAME = 've-hrms-dynamodb-test';
const PORT = Number(process.env.DYNAMODB_TEST_PORT || 8010);
const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8' });

const info = docker('info', '--format', '{{.ServerVersion}}');
if (info.error || info.status !== 0) {
  console.error('[dynamodb-local] Docker is not running – start Docker Desktop, then run the tests again');
  process.exit(1);
}

const state = docker('inspect', '-f', '{{.State.Running}}', NAME);
if (state.status === 0 && state.stdout.trim() === 'true') {
  // already up
} else if (state.status === 0) {
  const r = docker('start', NAME);
  if (r.status !== 0) throw new Error(r.stderr);
} else {
  const r = docker('run', '-d', '--name', NAME, '-p', `${PORT}:8000`, 'amazon/dynamodb-local', '-jar', 'DynamoDBLocal.jar', '-inMemory', '-sharedDb');
  if (r.status !== 0) throw new Error(r.stderr);
  console.log(`[dynamodb-local] started ${NAME} on port ${PORT}`);
}

const open = () =>
  new Promise((resolve) => {
    const s = net.connect(PORT, '127.0.0.1');
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });
for (let i = 0; i < 60; i++) {
  if (await open()) process.exit(0);
  await new Promise((r) => setTimeout(r, 250));
}
console.error(`[dynamodb-local] nothing answers on port ${PORT}`);
process.exit(1);
