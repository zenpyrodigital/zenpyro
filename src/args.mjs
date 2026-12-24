import { parseArgs } from 'node:util';

export const HELP = `Usage: npx github:zenpyrodigital/zenpyro [command] [options]

Commands
  (none)            Install the skill, step by step
  update            Get the latest skill
  doctor            Check the install and the connection
  remove            Uninstall and disconnect this computer

Options
  --crm <url>       Your CRM's address
  -y, --yes         Don't ask: every agent found, with the tools
  --skill-only      Skip the tools
  --with-cutouts    Also install rembg, for cutting products out of photos
  --paste-token     Paste a token from the CRM instead of approving in a browser
  -h, --help        Show this
  -v, --version     Show the version`;

export function parse(argv) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      crm: { type: 'string' }, yes: { type: 'boolean', short: 'y' }, 'skill-only': { type: 'boolean' }, 'with-cutouts': { type: 'boolean' },
      'paste-token': { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    },
  });
  const command = positionals[0] ?? 'install';
  if (!['install', 'update', 'doctor', 'remove'].includes(command) || positionals.length > 1) throw new Error(`Unknown command: ${positionals.join(' ')}`);
  return { command, ...values };
}
