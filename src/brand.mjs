// The Zenpyro look in a terminal: the two-piece orange Z from zenpyro.com
// (viewBox 24×24: "M24 0H0v12h12z" and "M24 12H12L0 24h24z"), in half blocks.

const HEX = [0xff, 0x6b, 0x35]; // #FF6B35
const TOP = ['███████████▀', '█████████▀', '███████▀'];
const BOTTOM = ['    ▄███████', '  ▄█████████', '▄███████████'];
const WIDTH = 12;

/** How many colours to use: 0 (none), 256 or 16 million. */
export function colourDepth(env = process.env, stream = process.stdout) {
  if (env.NO_COLOR || env.TERM === 'dumb') return 0;
  if (!stream.isTTY && !env.FORCE_COLOR) return 0;
  // macOS's own Terminal showed 24-bit colours wrongly for years; it handles 256.
  if (/truecolor|24bit/i.test(env.COLORTERM ?? '') || env.WT_SESSION) return 16_777_216;
  return 256;
}

export function painter(depth = colourDepth()) {
  const wrap = (open, close) => text => depth ? `\x1b[${open}m${text}\x1b[${close}m` : String(text);
  return {
    orange: wrap(depth > 256 ? `38;2;${HEX.join(';')}` : '38;5;209', 39),
    bold: wrap(1, 22),
    dim: wrap(2, 22),
  };
}

const slide = (line, by) => by >= 0 ? ' '.repeat(by) + line : line.slice(-by);

/** The mark with the name beside it. `offset`: how far apart its halves still are. */
export function banner({ paint = painter(), subtitle = 'Website Redesign skill', columns = 80, offset = 0 } = {}) {
  if (columns < 44) return [paint.orange(paint.bold('ZENPYRO')), subtitle];
  const rows = [...TOP.map(l => slide(l, offset)), ...BOTTOM.map(l => slide(l, -offset))];
  const beside = { 2: paint.bold('Z E N P Y R O'), 3: paint.dim(subtitle) };
  return rows.map((row, i) => `   ${paint.orange(row)}${beside[i] && !offset ? ' '.repeat(Math.max(0, WIDTH - row.length) + 4) + beside[i] : ''}`);
}

/** Prints the mark; its halves slide together in under half a second when someone is watching. */
export async function showBanner({ animate = true, stream = process.stdout } = {}) {
  const columns = stream.columns ?? 80;
  const paint = painter(colourDepth(process.env, stream));
  stream.write('\n');
  if (animate && stream.isTTY && columns >= 44 && !process.env.CI) {
    for (const offset of [8, 5, 3, 2, 1]) {
      const frame = banner({ paint, columns, offset });
      stream.write(frame.map(l => `\x1b[2K${l}\n`).join(''));
      await new Promise(r => setTimeout(r, 65));
      stream.write(`\x1b[${frame.length}A`);
    }
  }
  stream.write(`${banner({ paint, columns }).map(l => (stream.isTTY ? '\x1b[2K' : '') + l).join('\n')}\n\n`);
}

/**
 * The prompts' highlight (cyan) and ticked boxes (green) in Zenpyro orange.
 * The prompt library has no colour setting, so it's done on the way out.
 */
export function brandPrompts(stream = process.stdout) {
  const depth = colourDepth(process.env, stream);
  if (!depth) return;
  const orange = depth > 256 ? `\x1b[38;2;${HEX.join(';')}m` : '\x1b[38;5;209m';
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => write(typeof chunk === 'string' ? chunk.replaceAll('\x1b[36m', orange).replaceAll('\x1b[32m◼', `${orange}◼`) : chunk, ...rest);
}
