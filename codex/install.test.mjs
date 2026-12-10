import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const available = spawnSync('codex', ['--version'], { encoding: 'utf8', timeout: 5_000 });

test('Codex installs the repository marketplace and portable plugin', {
  skip: available.error?.code === 'ENOENT' ? 'Codex CLI not installed' : false,
  timeout: 60_000,
}, () => {
  const scratch = mkdtempSync(join(tmpdir(), 'tinyfish-codex-'));
  const env = { ...process.env, CODEX_HOME: join(scratch, 'codex-home') };
  mkdirSync(env.CODEX_HOME);
  for (const name of ['TINYFISH_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GH_TOKEN', 'GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN']) {
    delete env[name];
  }
  const run = (args) => {
    const result = spawnSync('codex', args, { cwd: scratch, env, encoding: 'utf8', timeout: 25_000 });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
  try {
    run(['plugin', 'marketplace', 'add', root, '--json']);
    const result = run(['plugin', 'add', 'tinyfish@tinyfish-codex', '--json']);
    // Verify the actual cached package, not just the install command's exit code.
    const cached = result.installedPath;
    assert.equal(result.pluginId, 'tinyfish@tinyfish-codex');
    assert.ok(cached.includes('/plugins/cache/tinyfish-codex/tinyfish/'));
    const manifest = JSON.parse(readFileSync(join(cached, 'plugin.json'), 'utf8'));
    const mcp = JSON.parse(readFileSync(join(cached, 'mcp.json'), 'utf8'));
    assert.equal(readFileSync(join(cached, 'LICENSE'), 'utf8'), readFileSync(join(root, 'LICENSE'), 'utf8'));
    assert.equal(manifest.name, 'tinyfish');
    assert.equal(mcp.mcpServers.tinyfish.url, 'https://agent.tinyfish.ai/mcp');
    assert.equal(mcp.mcpServers.tinyfish.headers['X-TF-Client-Version'], manifest.version);
    const listed = run(['plugin', 'list', '--marketplace', 'tinyfish-codex', '--json']);
    assert.ok(listed.installed.some((p) => p.pluginId === result.pluginId && p.enabled));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
