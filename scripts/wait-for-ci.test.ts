import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const suite = fileURLToPath(new URL('./wait-for-ci.test.sh', import.meta.url));
const hasJq = spawnSync('jq', ['--version']).status === 0;

// The bash suite stubs `gh` and plays wait-for-ci.sh through success, failure,
// cancelled, a run that appears late and one that never does. It needs jq, which
// GitHub's runners have.
describe('scripts/wait-for-ci.sh', () => {
  it.skipIf(!hasJq)(
    'passes its bash test suite',
    () => {
      const run = spawnSync('bash', [suite], { encoding: 'utf8' });
      expect(run.status, run.stdout + run.stderr).toBe(0);
    },
    60_000,
  );
});
