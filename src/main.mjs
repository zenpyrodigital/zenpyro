import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import * as p from '@clack/prompts';
import { HELP, parse } from './args.mjs';
import { brandPrompts, painter, showBanner } from './brand.mjs';
import { crmFetch, crmOrigin, forgetConnection, newRequest, openBrowser, savedConnections, saveConnection, waitForApproval, whoAmI } from './connect.mjs';
import { agents, inspectTarget, installSkill, removeSkill, skillFilesFrom } from './skill.mjs';
import { toolsDir, toolsStatus, toolSteps } from './tools.mjs';
import { unzip } from './unzip.mjs';

const paint = painter();
const interactive = () => !!process.stdin.isTTY && !!process.stdout.isTTY;

class Cancelled extends Error {}
/** An answer, or a clean stop when they press Ctrl+C. */
const ask = async prompt => {
  const value = await prompt;
  if (p.isCancel(value)) throw new Cancelled();
  return value;
};

const spin = () => p.spinner({ styleFrame: paint.orange, cancelMessage: 'Stopped.' });

export async function main(argv) {
  let options;
  try { options = parse(argv); } catch (error) {
    console.error(`${error.message}\n\n${HELP}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) return console.log(HELP);
  if (options.version) return console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version);

  brandPrompts();
  await showBanner({ animate: !options.yes });
  try {
    await { install, update, doctor, remove }[options.command](options);
  } catch (error) {
    if (error instanceof Cancelled) p.cancel('Stopped. Run npx github:zenpyrodigital/zenpyro to start again.');
    else p.cancel(error.message);
    process.exitCode = 1;
  }
}

// ── Connecting ──

/** The saved connection to use: the one for --crm, the only one, or the one they pick. */
async function pickSaved(options) {
  let saved = await savedConnections();
  if (options.crm) {
    const crmUrl = crmOrigin(options.crm);
    if (!crmUrl) throw new Error(`${options.crm} isn't a secure web address (https://…).`);
    saved = saved.filter(c => c.crmUrl === crmUrl);
  }
  if (saved.length < 2) return saved[0];
  if (options.yes || !interactive()) throw new Error('This computer is connected to more than one CRM. Say which with --crm <url>.');
  return ask(p.select({ message: 'Which CRM?', options: saved.map(c => ({ value: c, label: c.crmUrl })) }));
}

async function connect(options) {
  const saved = await pickSaved(options);
  if (saved) {
    try {
      const me = await whoAmI(saved);
      p.log.success(`Connected to ${saved.crmUrl} as ${me.name}`);
      return { ...saved, me };
    } catch (error) {
      if (error.status !== 401) throw error;
      p.log.warn('This computer was disconnected in the CRM. Connect it again.');
    }
  }

  let crmUrl = crmOrigin(options.crm) ?? saved?.crmUrl;
  if (!interactive() && !process.env.ZENPYRO_TOKEN && !crmUrl) throw new Error('Say which CRM to connect to: npx github:zenpyrodigital/zenpyro --crm https://your-crm');
  crmUrl ??= crmOrigin(await ask(p.text({
    message: 'What is your CRM\'s address?', placeholder: 'https://crm.example.com',
    validate: value => crmOrigin(value) ? undefined : 'Enter the address you open the CRM at, like https://crm.example.com',
  })));

  let connection, me;
  const pasted = process.env.ZENPYRO_TOKEN?.trim() || (options['paste-token'] && await ask(p.password({
    message: 'Paste the token from the CRM', validate: value => value?.trim().startsWith('zpy_skill_') ? undefined : 'It starts with zpy_skill_',
  })));
  if (pasted) {
    connection = { crmUrl, token: pasted.trim() };
    try { me = await whoAmI(connection); } catch (error) {
      throw error.status === 401 ? new Error('The CRM didn\'t accept that token. Create a new one and try again.') : error;
    }
  } else {
    const request = newRequest();
    connection = { crmUrl, token: request.token };
    // Fails now, before asking anyone to approve, when this isn't a CRM with this feature.
    try { await whoAmI(connection); } catch (error) { if (error.status !== 401) throw error; }
    const url = crmUrl + request.path;
    p.note(`Your browser is opening the CRM. Click Approve if it shows\nthis code:\n\n${paint.orange(paint.bold(`   ${request.code}`))}`, 'Approve this computer');
    // Outside the box: it must stay in one piece to be copied or clicked.
    p.log.message(`${paint.dim('No browser here? Open this on any device:')}\n${url}`);
    if (interactive()) openBrowser(url);
    const spinner = spin();
    spinner.start('Waiting for you to approve');
    try { me = await waitForApproval(connection); } catch (error) { spinner.error('Not approved'); throw error; }
    spinner.stop('Approved');
  }
  await saveConnection(me.slug, connection);
  p.log.success(`Connected to ${crmUrl} as ${me.name}`);
  return { ...connection, slug: me.slug, me };
}

// ── Installing ──

async function download(connection) {
  const spinner = spin();
  spinner.start('Downloading the skill');
  try {
    const response = await crmFetch(connection, '/api/skill-runner/package', { timeout: 120_000 });
    const files = skillFilesFrom(unzip(Buffer.from(await response.arrayBuffer())), connection.me.skillName);
    spinner.stop('Skill downloaded');
    return files;
  } catch (error) { spinner.error('Couldn\'t download the skill'); throw error; }
}

async function putInPlace(chosen, files, me) {
  const results = await installSkill(chosen, files, me);
  const ok = results.filter(r => r.ok);
  for (const r of results) if (r.ok) p.log.success(`${r.agent.name}  ${paint.dim(r.path)}`); else p.log.warn(`${r.agent.name}: ${r.reason}`);
  if (!ok.length) throw new Error('The skill wasn\'t installed anywhere.');
  return ok;
}

async function installTools(dir, skillDir, options) {
  const steps = await toolSteps(dir, skillDir, { cutouts: options['with-cutouts'] });
  for (const [i, step] of steps.entries()) {
    const spinner = spin();
    spinner.start(`${step.label}  ${paint.dim(`${i + 1} of ${steps.length}`)}`);
    try {
      await step.run();
      spinner.stop(step.label);
    } catch (error) {
      if (step.required) {
        spinner.error(`${step.label} didn't install`);
        throw new Error(`${error.message}\n\nThe skill itself is installed. Run npx github:zenpyrodigital/zenpyro doctor to finish the tools.`);
      }
      spinner.error(`${step.label} skipped: ${step.without} (${error.message.split('\n')[0]})`);
    }
  }
}

function finish(installed, skillName) {
  const first = installed.find(r => r.agent.use);
  p.outro(first
    ? `Ready. Open ${first.agent.name} and type ${paint.orange(paint.bold(first.agent.use(skillName)))}`
    : `Ready. Ask ${installed[0].agent.name} to run the ${skillName} skill`);
  console.log(paint.dim(`   © ${new Date().getFullYear()} Zenpyro Technologies Inc.\n`));
}

async function install(options) {
  p.intro(paint.bold('Install the Website Redesign skill'));
  const connection = await connect(options);
  const { me } = connection;

  const all = agents();
  const found = all.filter(a => a.found);
  let chosen = found;
  if (!options.yes && interactive()) {
    const ids = await ask(p.multiselect({
      message: `Install for ${paint.dim('(space to choose, enter to continue)')}`, required: true,
      options: all.map(a => ({ value: a.id, label: a.name, hint: a.found ? 'found' : 'not found' })), initialValues: found.map(a => a.id),
    }));
    chosen = all.filter(a => ids.includes(a.id));
  }
  if (!chosen.length) throw new Error('No agent found on this computer. Install Claude Code or Codex first, then run npx github:zenpyrodigital/zenpyro again.');

  const dir = toolsDir(me.slug);
  let tools = !options['skill-only'];
  if (tools && !options.yes && interactive() && !(await toolsStatus(dir)).packages) {
    tools = await ask(p.confirm({ message: 'Install the design tools too? About 650 MB, once.', initialValue: true }));
  }
  const files = await download(connection);
  const installed = await putInPlace(chosen, files, me);
  if (tools) await installTools(dir, installed[0].path, options);
  finish(installed, me.skillName);
}

/** The agents that already have our copy. */
async function installedAgents(names) {
  const out = [];
  for (const agent of agents()) {
    const target = await inspectTarget(agent, names);
    if (target.state === 'managed') out.push({ agent, path: target.real });
  }
  return out;
}

async function update(options) {
  p.intro(paint.bold('Update the Website Redesign skill'));
  const connection = await connect(options);
  const { me } = connection;
  const current = await installedAgents(me);
  if (!current.length) throw new Error('The skill isn\'t installed yet. Run npx github:zenpyrodigital/zenpyro to install it.');
  const files = await download(connection);
  const installed = await putInPlace(current.map(c => c.agent), files, me);
  const dir = toolsDir(me.slug);
  // Only for people who have the tools: --skill-only stays that way.
  if (!options['skill-only'] && existsSync(dir)) await installTools(dir, installed[0].path, options);
  finish(installed, me.skillName);
}

async function doctor(options) {
  p.intro(paint.bold('Check the install'));
  p.log.success(`Node.js ${process.versions.node}`);
  let problems = 0;
  const bad = message => { problems++; p.log.error(message); };

  const saved = await pickSaved(options);
  if (!saved) {
    bad('Not connected to a CRM. Fix: npx github:zenpyrodigital/zenpyro');
    process.exitCode = 1;
    p.outro('1 problem found');
    return;
  }
  const names = { slug: saved.slug, skillName: `${saved.slug}-site-redesign` };
  try { p.log.success(`Connected to ${saved.crmUrl} as ${(await whoAmI(saved)).name}`); } catch (error) {
    bad(error.status === 401 ? 'This computer was disconnected in the CRM. Fix: npx github:zenpyrodigital/zenpyro' : error.message);
  }

  const installed = await installedAgents(names);
  if (installed.length) for (const i of installed) p.log.success(`${i.agent.name}  ${paint.dim(i.path)}`);
  else bad('The skill isn\'t installed for any agent. Fix: npx github:zenpyrodigital/zenpyro');

  if (installed.length) {
    const dir = toolsDir(saved.slug);
    const status = await toolsStatus(dir, installed[0].path);
    const missing = [!status.current && 'design and browser tools', !status.chromium && 'Chromium', !status.upscaler && 'photo upscaler'].filter(Boolean);
    if (!missing.length) p.log.success(`Tools  ${paint.dim(dir)}`);
    else {
      p.log.error(`Tools missing or out of date: ${missing.join(', ')}`);
      if (options.yes || (interactive() && await ask(p.confirm({ message: 'Install them now?' })))) await installTools(dir, installed[0].path, options);
      else problems++;
    }
  }
  p.outro(problems ? `${problems} problem${problems === 1 ? '' : 's'} found` : 'Everything works');
  if (problems) process.exitCode = 1;
}

async function remove(options) {
  p.intro(paint.bold('Remove the Website Redesign skill'));
  const saved = await pickSaved(options);
  if (!saved) throw new Error('This computer isn\'t connected to a CRM, so there is nothing of Zenpyro\'s to remove.');
  const names = { slug: saved.slug, skillName: `${saved.slug}-site-redesign` };
  if (!options.yes) {
    if (!interactive()) throw new Error('Add --yes to remove without being asked.');
    if (!(await ask(p.confirm({ message: `Remove ${names.skillName} from this computer and disconnect it from ${saved.crmUrl}?`, initialValue: false })))) throw new Cancelled();
  }
  for (const agent of agents()) {
    const result = await removeSkill(agent, names);
    if (result.state === 'removed') p.log.success(`Removed from ${agent.name}`);
    if (result.state === 'unlinked') p.log.success(`Removed the link from ${agent.name}. The folder it pointed to is still there: ${result.kept}`);
  }
  const dir = toolsDir(saved.slug);
  // Only a folder that is clearly ours: SITE_TOOLS_DIR can point anywhere.
  if (existsSync(dir) && !process.env.SITE_TOOLS_DIR && !options.yes && await ask(p.confirm({ message: 'Remove the design tools too? About 650 MB.', initialValue: true }))) {
    await rm(dir, { recursive: true, force: true });
    p.log.success('Removed the design tools');
  }
  try { await crmFetch(saved, '/api/skill-runner/me', { method: 'DELETE' }); } catch (error) {
    if (error.status !== 401) p.log.warn(`Couldn't tell the CRM. Disconnect this computer there too: Demo stage → Computers.`);
  }
  await forgetConnection(saved.slug);
  p.outro(`Removed. Your redesigns are untouched.`);
}

