import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openCodeCommand, openCodeConfig } from '../cloud/public/opencode.js';

test('OpenCode launcher writes the exact model to a temporary project config', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agibar-opencode-test-'));
  try {
    const bin = join(root, 'bin');
    await mkdir(bin);
    const model = 'org/model-v1:tag';
    const key = 'sk-agibar-' + 'a'.repeat(43);
    const sentinel = join(root, 'opencode.json');
    await writeFile(sentinel, 'existing project config');
    await writeFile(join(bin, 'opencode'), `#!/bin/sh
if [ "$1" = "--version" ]; then printf 'opencode v2.0.20\\n'; exit; fi
[ "$1" = "--standalone" ] && [ "$AGIBAR_API_KEY" = "$TEST_AGIBAR_KEY" ] || exit 9
cat opencode.json
`, { mode: 0o700 });

    const command = openCodeCommand(model);
    assert.ok(!command.includes(key));
    const stdout = execFileSync('bash', ['-c', command], {
      cwd: root,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: root, AGIBAR_API_KEY: key, TEST_AGIBAR_KEY: key },
      encoding: 'utf8',
    });
    assert.ok(!stdout.includes(key));
    const config = JSON.parse(stdout);
    assert.equal(config.model, `agibar/${model}`);
    assert.equal(config.providers.agibar.package, '@opencode/ai/providers/openai-compatible');
    assert.deepEqual(config.providers.agibar.env, ['AGIBAR_API_KEY']);
    assert.deepEqual(Object.keys(config.providers.agibar.models), [model]);
    assert.equal(await readFile(sentinel, 'utf8'), 'existing project config');
    assert.deepEqual((await readdir(root)).sort(), ['bin', 'opencode.json']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('both OpenCode exports reject config substitution and shell syntax in model IDs', () => {
  for (const exportConfig of [openCodeConfig, openCodeCommand]) {
    for (const id of ['model-{env:TEST_VALUE}', 'model-{file:test-fixture}', "model's $(echo fixture)", 'model\n']) {
      assert.throws(() => exportConfig(id), /模型 ID/);
    }
  }
});
