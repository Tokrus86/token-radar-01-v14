// Token Radar v14 (Node 22, standard library only).
//
// Reads the sealed snapshot, fits the two models in lib/v14.ts (a size-curve
// value model and a ridge-logit odds model), writes the ranked board to
// /output/board.json, writes the dashboard's data into /output/data.js, copies
// dashboard/ and screenshots/ to /output, and writes /output/dossier.json with
// the vendored make.fun library.
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts <snapshot.json>
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/v14.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** A positional argument (the snapshot path when no --input flag is given). */
function positional(): string | null {
  const rest = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  return rest.length > 0 ? rest[0]! : null;
}

const inputArg = arg('input', positional() ?? '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar v14: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or a positional path, or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar v14: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot.
    Files already in `to` that are not in the source are removed first, so a
    re-run into a reused output directory cannot leave stale screenshots
    (or dashboard files) behind for the dossier to pick up. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const wanted = new Set(readdirSync(from).filter((n) => !n.startsWith('.')));
  for (const name of readdirSync(to)) {
    if (name.startsWith('.')) continue;
    const path = join(to, name);
    if (statSync(path).isFile() && !wanted.has(name)) unlinkSync(path);
  }
  const copied: string[] = [];
  for (const name of wanted) {
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar v14: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar v14: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const v = radar.validation;
process.stdout.write(
  `token radar v14: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored\n` +
    `token radar v14: value LOO x${v.value.loo.toFixed(2)} expWF x${v.value.expWf.toFixed(2)} (flat x${v.value.flatExpWf.toFixed(2)}); odds LOO Brier ${v.odds.looBrier.toFixed(4)} AUC ${v.odds.looAuc.toFixed(3)}; expWF Brier ${v.odds.expWfBrier.toFixed(4)} AUC ${v.odds.expWfAuc.toFixed(3)}\n` +
    `token radar v14: range honesty P25-P75 ${(v.value.p25_75 * 100).toFixed(1)}% P10-P90 ${(v.value.p10_90 * 100).toFixed(1)}%; verdicts FARM ${v.counts.farm} WATCH ${v.counts.watch} PASS ${v.counts.pass}\n` +
    `token radar v14: board checksum ${v.boardChecksum.slice(0, 16)}...\n` +
    `token radar v14: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
