// The pinned tools the skill runs, shared by every agent, in
// ~/.local/share/<slug>-site-tools. The same steps as the skill's install.sh,
// without needing bash, unzip or curl.
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { unzip } from './unzip.mjs';

const WINDOWS = process.platform === 'win32';

// Real-ESRGAN (MIT), release v0.2.5.0, checked by SHA-256.
const ESRGAN = 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-';
const ESRGAN_BUILDS = {
  darwin: ['macos.zip', 'e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a'],
  linux: ['ubuntu.zip', 'e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96'],
  win32: ['windows.zip', 'abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d'],
};

export const toolsDir = (slug, home = homedir()) => process.env.SITE_TOOLS_DIR || join(home, '.local', 'share', `${slug}-site-tools`);

/** Runs a command quietly; its last lines come back in the error when it fails. */
export function run(command, args, { cwd, env, shell = false } = {}) {
  return new Promise((resolve, reject) => {
    // With a shell (npm.cmd and .cmd files on Windows need one), quote what may hold spaces.
    const quote = text => shell && /[\s&()]/.test(text) ? `"${text}"` : text;
    const child = spawn(quote(command), args.map(quote), { cwd, env: { ...process.env, ...env }, shell, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const keep = chunk => { output = (output + chunk).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve(output) : reject(new Error(output.trim().split('\n').slice(-6).join('\n') || `${basename(command)} stopped with code ${code}`)));
  });
}

const read = path => readFile(path, 'utf8').catch(() => null);

/** The browser Playwright would start, when it's installed. */
async function chromium(dir) {
  try {
    const path = (await run(process.execPath, ['-e', 'process.stdout.write(require("playwright").chromium.executablePath())'], { cwd: dir })).trim();
    return existsSync(path) ? path : null;
  } catch { return null; }
}

/** What's in place, for `doctor` and to skip what's already done. */
export async function toolsStatus(dir, skillDir) {
  const lock = await read(join(dir, 'package-lock.json'));
  const installed = !!lock && existsSync(join(dir, 'node_modules', '.package-lock.json'));
  return {
    packages: installed,
    current: installed && (!skillDir || lock === await read(join(skillDir, 'tools', 'package-lock.json'))),
    chromium: installed && !!(await chromium(dir)),
    upscaler: existsSync(join(dir, 'realesrgan', 'models')),
  };
}

async function installPackages(dir, skillDir) {
  await mkdir(dir, { recursive: true });
  for (const name of ['package.json', 'package-lock.json']) await writeFile(join(dir, name), await readFile(join(skillDir, 'tools', name)));
  await run(WINDOWS ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir, shell: WINDOWS });
}

async function installUpscaler(dir) {
  const build = ESRGAN_BUILDS[process.platform];
  if (!build) throw new Error('there is no version for this system');
  const response = await fetch(ESRGAN + build[0], { signal: AbortSignal.timeout(5 * 60_000) });
  if (!response.ok) throw new Error(`the download failed (${response.status})`);
  const zip = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(zip).digest('hex') !== build[1]) throw new Error('the download did not match its checksum');
  const final = join(dir, 'realesrgan'), staging = `${final}.new-${randomBytes(4).toString('hex')}`;
  try {
    for (const file of unzip(zip)) {
      const program = /^realesrgan-ncnn-vulkan[^/]*$/.test(file.name);
      if (!program && !/^models\/realesrgan-x4plus\.[^/]+$/.test(file.name) && !/^vcomp[^/]*\.dll$/.test(file.name)) continue;
      const path = join(staging, file.name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, file.read());
      if (program) await chmod(path, 0o755);
    }
    await rm(final, { recursive: true, force: true });
    await rename(staging, final);
  } finally { await rm(staging, { recursive: true, force: true }); }
}

async function prepareImpeccable(skillDir) {
  const launcher = join(skillDir, 'companions', 'impeccable', 'scripts', WINDOWS ? 'impeccable.cmd' : 'impeccable');
  await run(launcher, ['--version'], { shell: WINDOWS, env: { DO_NOT_TRACK: '1', IMPECCABLE_NO_TELEMETRY: '1' } });
}

async function installCutouts(dir) {
  const python = WINDOWS ? 'python' : 'python3';
  try { await run(python, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)']); } catch { throw new Error('it needs Python 3.10 or newer'); }
  await run(python, ['-m', 'venv', join(dir, 'rembg')]);
  await run(join(dir, 'rembg', WINDOWS ? 'Scripts' : 'bin', 'pip'), ['install', '--quiet', '--disable-pip-version-check', 'rembg[cpu,cli]==2.0.91']);
}

/**
 * The steps still needed. `required` ones stop the install; without the others
 * the skill still works, a bit less well (`without` says how).
 */
export async function toolSteps(dir, skillDir, { cutouts = false } = {}) {
  const has = await toolsStatus(dir, skillDir);
  const steps = [];
  if (!has.current) steps.push({ label: 'Design and browser tools', required: true, run: () => installPackages(dir, skillDir) });
  if (!has.current || !has.chromium) steps.push({ label: 'Chromium', required: true, run: () => run(process.execPath, [join(dir, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium'], { cwd: dir }) });
  if (!has.upscaler) steps.push({ label: 'Photo upscaler', without: 'photos are resized without it', run: () => installUpscaler(dir) });
  steps.push({ label: 'Impeccable design checks', without: 'the skill tries again when it needs them', run: () => prepareImpeccable(skillDir) });
  if (cutouts && !existsSync(join(dir, 'rembg'))) steps.push({ label: 'Photo cut-outs', without: 'cut-outs are skipped', run: () => installCutouts(dir) });
  return steps;
}
