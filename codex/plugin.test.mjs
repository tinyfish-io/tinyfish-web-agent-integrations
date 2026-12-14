import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const catalog = read('.agents/plugins/marketplace.json');
const entry = catalog.plugins.find((p) => p.name === 'tinyfish');
const manifest = read('codex/plugin.json');
const config = read('codex/mcp.json');

test('marketplace resolves the packaged plugin inside the repository', () => {
  assert.ok(entry);
  assert.equal(entry.source.source, 'local');
  assert.ok(entry.source.path.startsWith('./'));
  const packageRoot = realpathSync(resolve(root, entry.source.path));
  assert.ok(packageRoot.startsWith(realpathSync(root) + sep));
  const installedManifest = JSON.parse(readFileSync(resolve(packageRoot, 'plugin.json'), 'utf8'));
  assert.equal(installedManifest.name, entry.name);
  assert.equal(entry.policy.installation, 'AVAILABLE');
  assert.equal(entry.policy.authentication, 'ON_INSTALL');
});

test('MCP transport uses the fixed HTTPS service and carries version attribution', () => {
  assert.deepEqual(Object.keys(config.mcpServers), ['tinyfish']);
  const server = config.mcpServers.tinyfish;
  const url = new URL(server.url);
  assert.equal(server.type, 'streamable-http');
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'agent.tinyfish.ai');
  assert.equal(url.pathname, '/mcp');
  assert.equal(url.username + url.password + url.search + url.hash, '');
  assert.equal(server.headers['X-TF-Client-Name'], 'codex');
  assert.equal(server.headers['X-TF-Client-Version'], manifest.version);
  assert.deepEqual(Object.keys(server.headers).sort(), ['X-TF-Client-Name', 'X-TF-Client-Version']);
  assert.equal(server.command, undefined);
  assert.equal(server.env, undefined);
});

test('plugin has no executable hooks, credential mappings, or local skills', () => {
  assert.equal(manifest.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.equal(config.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  const extension = manifest.extensions['com.openai'];
  for (const field of ['hooks', 'apps', 'skills', 'onboardingSkill']) {
    assert.equal(extension[field], undefined);
  }
  assert.ok(extension.interface.capabilities.includes('Write'));
});
