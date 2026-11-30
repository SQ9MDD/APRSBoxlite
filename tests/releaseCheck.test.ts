import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { checkForRelease } from '../src/main/releaseCheck.ts';
import packageJson from '../package.json' with { type: 'json' };

const releases = (entries: unknown[]) => async () => new Response(JSON.stringify(entries), { status: 200 });
const release = (tag_name: string, draft = false) => ({ tag_name, draft });

test('finds the highest published version including prereleases, not the first release', async () => {
  const result = await checkForRelease('0.2.7-beta', releases([
    release('v0.3.0-beta.2'), release('v0.2.9-beta'), release('v0.3.0-beta.10'),
    release('v9.0.0', true), release('invalid'),
  ]));
  assert.equal(result, '0.3.0-beta.10');
});

test('compares stable versions, prereleases, build metadata and numeric components', async () => {
  assert.equal(await checkForRelease('0.2.7-beta', releases([release('v0.2.7')])), '0.2.7');
  assert.equal(await checkForRelease('0.2.7', releases([release('v0.2.7-beta'), release('v0.2.7+build.1')])), null);
  assert.equal(await checkForRelease('0.2.9-beta', releases([release('v0.2.10-beta')])), '0.2.10-beta');
  assert.equal(await checkForRelease('1.0.0-alpha.9', releases([release('v1.0.0-alpha.10')])), '1.0.0-alpha.10');
  assert.equal(await checkForRelease('1.0.0-beta', releases([release('v1.0.0-beta.01')])), null);
});

test('does not offer the currently installed version, but offers a newer release', async () => {
  assert.equal(await checkForRelease(packageJson.version, releases([release(`v${packageJson.version}`)])), null);
  assert.equal(await checkForRelease('0.3.1-beta', releases([release('v0.3.1-beta')])), null);
  assert.equal(await checkForRelease('0.3.0-beta', releases([release('v0.3.1-beta')])), '0.3.1-beta');
});

test('rejects failed or malformed GitHub responses', async () => {
  await assert.rejects(checkForRelease('0.2.7-beta', async () => new Response('', { status: 403 })));
  await assert.rejects(checkForRelease('0.2.7-beta', async () => new Response('{}')));
  await assert.rejects(checkForRelease('0.2.7-beta', async () => new Response('x', { headers: { 'content-length': '3000000' } })));
});
