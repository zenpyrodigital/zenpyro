// Connecting to the CRM. This computer makes its own token and opens a link
// with only the token's SHA-256; once someone signed in clicks Approve, the CRM
// accepts the token. The CRM's side: src/lib/skill-connect.ts and /connect.
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';

/** The CRM's origin from what was typed; null when it isn't a secure address. */
export function crmOrigin(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local) return null;
    if (url.username || url.password || (!local && !url.hostname.includes('.'))) return null;
    return url.origin;
  } catch { return null; }
}

export function newRequest(name = hostname()) {
  const token = `zpy_skill_${randomBytes(32).toString('base64url')}`;
  const digest = createHash('sha256').update(token).digest();
  const hex = digest.toString('hex', 0, 4).toUpperCase();
  const computer = name.replace(/\.(local|lan|home)$/i, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'Computer';
  return { token, code: `${hex.slice(0, 4)}-${hex.slice(4)}`, path: `/connect/${digest.toString('base64url')}/${computer}` };
}

/** Opens a link in the default browser; does nothing where there is none (a server over SSH). */
export function openBrowser(url) {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

export async function crmFetch({ crmUrl, token }, path, { timeout = 30_000, ...options } = {}) {
  let response;
  try {
    response = await fetch(`${crmUrl}${path}`, { ...options, redirect: 'error', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(timeout) });
  } catch {
    throw Object.assign(new Error(`Can't reach ${crmUrl}. Check the address and your internet connection.`), { offline: true });
  }
  if (response.ok) return response;
  const body = await response.json().catch(() => ({}));
  throw Object.assign(new Error(body.error || `The CRM answered with an error (${response.status}).`), { status: response.status, retryAfter: Number(response.headers.get('retry-after')) || 0 });
}

/** Who this computer is connected as, and the skill's names on this CRM. */
export async function whoAmI(connection) {
  const me = await (await crmFetch(connection, '/api/skill-runner/me')).json().catch(() => null);
  // These become folder names, so only what the CRM can really send.
  if (!me || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(me.slug ?? '') || me.skillName !== `${me.slug}-site-redesign`) throw new Error(`${connection.crmUrl} doesn't look like a Zenpyro CRM, or it needs updating.`);
  return me;
}

/** Waits for Approve: asks every `every` ms, for up to `limit` ms. */
export async function waitForApproval(connection, { every = 2000, limit = 10 * 60_000, signal } = {}) {
  const until = Date.now() + limit;
  while (Date.now() < until) {
    if (signal?.aborted) throw new Error('Cancelled.');
    let wait = every;
    try { return await whoAmI(connection); } catch (error) {
      // Not approved yet, asked too often, or a hiccup: keep waiting.
      if (error.status === 429) wait = Math.max(every, error.retryAfter * 1000);
      else if (error.status !== 401 && !error.offline && !(error.status >= 500)) throw error;
    }
    await new Promise(r => setTimeout(r, wait));
  }
  throw new Error('Nobody approved this computer within 10 minutes. Run npx github:zenpyrodigital/zenpyro again.');
}

// ── The saved connection: the same file the skill reads (scripts/skill-client.mjs) ──

const configDir = (home = homedir()) => join(home, '.config');
export const configPath = (slug, home) => join(configDir(home), slug, 'site-redesign.json');

export async function saveConnection(slug, { crmUrl, token }, home) {
  const path = configPath(slug, home);
  await mkdir(join(path, '..'), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify({ crmUrl, token }, null, 2)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
}

/** Every CRM this computer is connected to. */
export async function savedConnections(home) {
  const out = [];
  for (const slug of await readdir(configDir(home)).catch(() => [])) {
    try {
      const { crmUrl, token } = JSON.parse(await readFile(configPath(slug, home), 'utf8'));
      if (crmOrigin(crmUrl) && typeof token === 'string' && token) out.push({ slug, crmUrl: crmOrigin(crmUrl), token });
    } catch { /* another app's folder */ }
  }
  return out;
}

export const forgetConnection = (slug, home) => rm(configPath(slug, home), { force: true });
