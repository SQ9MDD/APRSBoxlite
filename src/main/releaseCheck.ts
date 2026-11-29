const RELEASES_API = 'https://api.github.com/repos/SQ9MDD/APRSBoxlite/releases?per_page=100';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

interface Version {
  core: bigint[];
  prerelease: string[];
}

function parseVersion(value: string): Version | undefined {
  if (value.length > 100) return undefined;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match) return undefined;
  const prerelease = match[4]?.split('.') ?? [];
  if (prerelease.some((part) => /^0\d+$/.test(part))) return undefined;
  return { core: [BigInt(match[1]), BigInt(match[2]), BigInt(match[3])], prerelease };
}

function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i] ? 1 : -1;
  }
  if (!a.prerelease.length || !b.prerelease.length)
    return Number(!a.prerelease.length) - Number(!b.prerelease.length);
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const left = a.prerelease[i];
    const right = b.prerelease[i];
    if (left === undefined || right === undefined) return left === undefined ? -1 : 1;
    if (left === right) continue;
    const leftNumber = /^\d+$/.test(left);
    const rightNumber = /^\d+$/.test(right);
    if (leftNumber && rightNumber) return BigInt(left) > BigInt(right) ? 1 : -1;
    if (leftNumber !== rightNumber) return leftNumber ? -1 : 1;
    return left > right ? 1 : -1;
  }
  return 0;
}

export async function checkForRelease(
  currentVersion: string,
  fetcher: (url: string, options: RequestInit) => Promise<Response>,
): Promise<string | null> {
  const current = parseVersion(currentVersion);
  if (!current) throw new Error('Invalid application version.');
  const response = await fetcher(RELEASES_API, {
    signal: AbortSignal.timeout(15_000),
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': `APRSBoxLite/${currentVersion}` },
  });
  if (!response.ok) throw new Error(`Release check failed (HTTP ${response.status}).`);
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES || !response.body)
    throw new Error('Invalid release response size.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new Error('Release response is too large.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const data: unknown = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  if (!Array.isArray(data)) throw new Error('Invalid release response.');
  let newest = current;
  let newestTag: string | null = null;
  for (const entry of data) {
    if (!entry || typeof entry !== 'object' || entry.draft !== false || typeof entry.tag_name !== 'string') continue;
    const version = parseVersion(entry.tag_name);
    if (version && compareVersions(version, newest) > 0) {
      newest = version;
      newestTag = entry.tag_name.replace(/^v/, '');
    }
  }
  return newestTag;
}
