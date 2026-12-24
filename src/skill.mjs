// Putting the skill where each agent looks for it. Never touches a skill this
// didn't install, follows links (a skills folder kept in sync elsewhere), and
// swaps folders only once the new copy is complete.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, lstat, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const onPath = command => (process.env.PATH ?? '').split(delimiter).some(dir => dir && ['', '.exe', '.cmd'].some(ext => existsSync(join(dir, command + ext))));

export function agents(home = homedir(), has = onPath) {
  const list = [
    { id: 'claude', name: 'Claude Code', home: '.claude', skills: '.claude/skills', command: 'claude', use: skill => `/${skill}` },
    { id: 'codex', name: 'Codex', home: '.codex', skills: '.codex/skills', command: 'codex', use: skill => `$${skill}` },
    { id: 'antigravity', name: 'Antigravity', home: '.gemini/antigravity', skills: '.gemini/antigravity/skills', command: 'antigravity' },
    { id: 'hermes', name: 'Hermes', home: '.hermes', skills: '.hermes/skills', command: 'hermes' },
  ];
  return list.map(a => ({ ...a, skills: join(home, a.skills), found: existsSync(join(home, a.home)) || has(a.command) }));
}

const marker = slug => `.${slug}-managed`;

/** What is at an agent's skill path: nothing, our copy, or something to leave alone. */
export async function inspectTarget(agent, { slug, skillName }) {
  const path = join(agent.skills, skillName);
  const link = await lstat(path).catch(() => null);
  if (!link) return { path, state: 'absent' };
  const real = await realpath(path).catch(() => null);
  if (!real) return { path, state: 'foreign', linked: true }; // a link to nowhere
  return { path, real, linked: link.isSymbolicLink(), state: existsSync(join(real, marker(slug))) ? 'managed' : 'foreign' };
}

async function writeCopy(folder, files, slug) {
  for (const file of files) {
    const path = join(folder, file.name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.data);
    if (file.executable) await chmod(path, 0o755);
  }
  await writeFile(join(folder, marker(slug)), '');
}

/** The skill's own files from the CRM's ZIP (install.sh, at its top, is for installing by hand). */
export function skillFilesFrom(entries, skillName) {
  const prefix = `${skillName}/`;
  const files = entries.filter(e => e.name.startsWith(prefix)).map(e => ({ name: e.name.slice(prefix.length), data: e.read(), executable: e.executable }));
  if (!files.some(f => f.name === 'SKILL.md') || !files.some(f => f.name === 'scripts/skill-client.mjs')) throw new Error('The skill the CRM sent is incomplete. Try again, or ask your admin.');
  return files;
}

/**
 * Installs the files for each agent. Agents whose folders are links to one
 * place get one copy. Returns one result per agent; a failed one keeps its old copy.
 */
export async function installSkill(targets, files, names) {
  const done = new Set();
  const results = [];
  for (const agent of targets) {
    const target = await inspectTarget(agent, names);
    if (target.state === 'foreign') {
      results.push({ agent, ok: false, reason: `left alone: ${target.path} wasn't installed by Zenpyro` });
      continue;
    }
    let staging;
    try {
      await mkdir(agent.skills, { recursive: true });
      const final = target.real ?? join(await realpath(agent.skills), names.skillName);
      if (!done.has(final)) {
        const suffix = randomBytes(4).toString('hex');
        // Beside it, so the swap is a rename; the leading dot keeps agents from loading it.
        staging = join(dirname(final), `.${names.skillName}.new-${suffix}`);
        const old = join(dirname(final), `.${names.skillName}.old-${suffix}`);
        await writeCopy(staging, files, names.slug);
        const replaces = existsSync(final);
        if (replaces) await rename(final, old);
        try { await rename(staging, final); } catch (error) {
          if (replaces) await rename(old, final);
          throw error;
        }
        done.add(final);
        await rm(old, { recursive: true, force: true }).catch(() => {});
      }
      results.push({ agent, ok: true, path: final });
    } catch (error) {
      if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {});
      results.push({ agent, ok: false, reason: error.message });
    }
  }
  return results;
}

/** Removes our copy. A link is removed as a link: the folder it points to may serve other computers. */
export async function removeSkill(agent, names) {
  const target = await inspectTarget(agent, names);
  if (target.state !== 'managed') return { agent, state: target.state };
  if (target.linked) {
    await rm(target.path);
    return { agent, state: 'unlinked', kept: target.real };
  }
  await rm(target.path, { recursive: true, force: true });
  return { agent, state: 'removed' };
}
