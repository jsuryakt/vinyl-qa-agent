/**
 * Tiny ANSI logger. Keeps the agent's console output readable and greppable:
 * every line is prefixed with a stable tag so `evidence/*.log` files are easy
 * to skim and to assert on in CI.
 */
const useColor =
  process.env.NO_COLOR === undefined &&
  process.env.TERM !== 'dumb' &&
  process.stdout.isTTY !== false;

const paint = (code: string) => (text: string) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);

export const c = {
  dim: paint('2'),
  bold: paint('1'),
  red: paint('31'),
  green: paint('32'),
  yellow: paint('33'),
  blue: paint('34'),
  magenta: paint('35'),
  cyan: paint('36'),
  gray: paint('90'),
};

function write(line: string): void {
  process.stdout.write(line + '\n');
}

export const log = {
  run(msg: string): void {
    write(`${c.magenta('▶ run')} ${msg}`);
  },
  phase(msg: string): void {
    write(`\n${c.bold(c.blue('◆'))} ${c.bold(msg)}`);
  },
  info(msg: string): void {
    write(`${c.blue('ℹ')} ${msg}`);
  },
  dim(msg: string): void {
    write(c.gray(msg));
  },
  warn(msg: string): void {
    write(`${c.yellow('⚠')} ${msg}`);
  },
  error(msg: string): void {
    write(`${c.red('✖')} ${msg}`);
  },
  step(msg: string): void {
    write(`${c.cyan('·')} ${msg}`);
  },
  tool(name: string, args: unknown): void {
    write(`${c.cyan('→')} ${c.bold(name)} ${c.gray(shortArgs(args))}`);
  },
  observation(msg: string): void {
    write(`${c.green('←')} ${c.gray(msg)}`);
  },
  success(msg: string): void {
    write(`${c.green('✔')} ${msg}`);
  },
  fail(msg: string): void {
    write(`${c.red('✖')} ${msg}`);
  },
  raw(msg: string): void {
    write(msg);
  },
};

function shortArgs(args: unknown): string {
  if (args === undefined || args === null) return '';
  try {
    const json = JSON.stringify(args);
    return json.length > 160 ? json.slice(0, 157) + '...' : json;
  } catch {
    return String(args);
  }
}
