// Emberwick — The Lantern Maze: hand-in program (Node 22, standard library only).
//
// The playable game is the static site in game/ beside this file: index.html
// plus ES modules under game/src/, no library, no build step, no network.
// Five seeded descents, ember keys sealing a Sun Gate, a map that fills as
// you explore, lantern oil, gloom-wisps, a flare that burns oil to chart the
// dark, spark shards in the dead ends, and every run timed and step-counted
// against par.
//
// Running this file hands the entry in:
//   1. preflight  — the source tree is checked before anything is copied, so
//      a broken reference or a stray external URL fails here, loudly, with
//      the offending path named, instead of inside the grader;
//   2. copy       — game/ and screenshots/ go to the output directory
//      (/output in the grader, MAKEFUN_OUTPUT_DIR elsewhere);
//   3. dossier    — vendor/makefun-game.ts (kit copy, unchanged) builds
//      dossier.json from the copied tree under the scorer's caps;
//   4. verify     — the written dossier is parsed back and the copied tree
//      is re-counted against the source, then a one-screen summary prints.
//
// Local use:
//   node serve.ts                                  # play at localhost:8080
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # hand-in check

import { createHash } from 'node:crypto';
import {
  closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync,
  readdirSync, readFileSync, readSync, writeFileSync,
} from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier, DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError,
  GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps,
} from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the
// dossier bytes; the rest refuse an entry the scorer would refuse anyway —
// more than 4 screenshots or one over 256 KiB, more than 993 entries in
// game/, 48 MiB of game files in all, or a path under game/ over 1000 bytes
// (game/ counts beside /output's own 1000-entry cap, its screenshots/ and
// dossier.json). Checking them here turns a silent refusal into a report.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

const fmt = (value: number): string => value.toLocaleString('en-US');
const kib = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KiB`;

interface TreeEntry {
  /** Path relative to the tree root, always with '/' separators. */
  rel: string;
  bytes: number;
  kind: 'file' | 'directory' | 'other';
}

/** Every entry under `root`, depth-first in name order. */
function walkTree(root: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  const visit = (rel: string): void => {
    const names = readdirSync(rel === '' ? root : join(root, rel)).sort();
    for (const name of names) {
      const child = rel === '' ? name : `${rel}/${name}`;
      const stat = lstatSync(join(root, child));
      if (stat.isDirectory()) {
        entries.push({ rel: child, bytes: 0, kind: 'directory' });
        visit(child);
      } else if (stat.isFile()) {
        entries.push({ rel: child, bytes: stat.size, kind: 'file' });
      } else {
        entries.push({ rel: child, bytes: stat.size, kind: 'other' });
      }
    }
  };
  visit('');
  return entries;
}

const isDirectory = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** First bytes of a file, for image magic checks; empty buffer on failure. */
function headBytes(path: string, count: number): Buffer {
  const head = Buffer.alloc(count);
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return Buffer.alloc(0);
  }
  try {
    const read = readSync(fd, head, 0, count, 0);
    return head.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const looksLikePng = (head: Buffer): boolean => head.length >= 8 && head.subarray(0, 8).equals(PNG_MAGIC);
const looksLikeJpeg = (head: Buffer): boolean =>
  head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;

// ---------------------------------------------------------------------------
// Preflight: fail before copying, with every problem named at once
// ---------------------------------------------------------------------------

/**
 * References the page and its modules make to other files in game/: the
 * stylesheet/script tags in index.html and the relative import specifiers in
 * each module. A reference that resolves outside game/, points at a missing
 * file, or reaches for the network (http:, https:, protocol-relative //)
 * breaks the offline promise, so each one is reported. Bare specifiers are
 * reported too — there is no bundler or import map to resolve them.
 */
function referenceProblems(gameDir: string, files: TreeEntry[]): string[] {
  const problems: string[] = [];
  const present = new Set(files.filter((f) => f.kind === 'file').map((f) => f.rel));

  const checkRef = (fromRel: string, ref: string): void => {
    if (/^(?:https?:)?\/\//i.test(ref) || /^[a-z][a-z0-9+.-]*:/i.test(ref)) {
      problems.push(`game/${fromRel} references ${ref} — the game must boot offline, with no network or library`);
      return;
    }
    const clean = ref.split(/[?#]/)[0] ?? '';
    if (clean === '') return;
    const base = posix.dirname(fromRel);
    const target = posix.normalize(posix.join(base === '.' ? '' : base, clean));
    if (target.startsWith('../') || target === '..') {
      problems.push(`game/${fromRel} references ${ref}, which escapes game/`);
    } else if (!present.has(target)) {
      problems.push(`game/${fromRel} references ${ref}, but game/${target} does not exist`);
    }
  };

  for (const file of files) {
    if (file.kind !== 'file') continue;
    const isPage = file.rel === 'index.html';
    const isModule = /\.(?:js|mjs)$/.test(file.rel);
    if (!isPage && !isModule) continue;
    const text = readFileSync(join(gameDir, file.rel), 'utf8');
    if (isPage) {
      for (const match of text.matchAll(/\b(?:src|href)\s*=\s*"([^"]+)"/gi)) {
        checkRef(file.rel, match[1]!);
      }
    }
    if (isModule) {
      const specifiers = [
        ...text.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g),
        ...text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
        ...text.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm),
      ];
      for (const match of specifiers) {
        const specifier = match[1]!;
        if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
          problems.push(`game/${file.rel} imports '${specifier}' — only relative module paths resolve offline`);
        } else {
          checkRef(file.rel, specifier);
        }
      }
      // A runtime fetch/XHR would be a network request the page never needs.
      if (/\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(/.test(text)) {
        problems.push(`game/${file.rel} calls fetch/XHR/WebSocket — the game must make no network requests`);
      }
    }
  }
  return problems;
}

interface Preflight {
  problems: string[];
  gameEntries: TreeEntry[];
  shotNames: string[];
}

function preflight(): Preflight {
  const problems: string[] = [];
  const gameDir = join(here, 'game');
  const shotsDir = join(here, 'screenshots');

  let gameEntries: TreeEntry[] = [];
  if (!isDirectory(gameDir)) {
    problems.push('game/ is missing or not a directory beside main.ts');
  } else {
    gameEntries = walkTree(gameDir);
    const files = gameEntries.filter((e) => e.kind === 'file');
    if (!files.some((f) => f.rel === 'index.html')) {
      problems.push('game/index.html is missing — it is the page a browser opens');
    }
    for (const entry of gameEntries) {
      if (entry.kind === 'other') {
        problems.push(`game/${entry.rel} is a link or special file — game/ holds plain files only`);
      }
      if (entry.rel.split('/').some((part) => part.startsWith('.'))) {
        problems.push(`game/${entry.rel} is hidden — remove it or rename it before handing in`);
      }
    }
    problems.push(...referenceProblems(gameDir, gameEntries));
  }

  let shotNames: string[] = [];
  if (!isDirectory(shotsDir)) {
    problems.push('screenshots/ is missing beside main.ts — the first image by name is the cover');
  } else {
    shotNames = readdirSync(shotsDir)
      .filter((name) => !name.startsWith('.'))
      .sort();
    if (shotNames.length === 0) problems.push('screenshots/ holds no image — the first by name is the cover');
    for (const name of shotNames) {
      const head = headBytes(join(shotsDir, name), 8);
      if (!looksLikePng(head) && !looksLikeJpeg(head)) {
        problems.push(`screenshots/${name} is neither PNG nor JPEG (by its first bytes)`);
      }
    }
  }
  return { problems, gameEntries, shotNames };
}

// ---------------------------------------------------------------------------
// Dossier refusals, in full: buildDossier stops at its first refusal, so when
// it refuses we re-walk the copied tree and list every reason at once, each
// path with the cap it is over. Reads only listings and screenshot heads.
// ---------------------------------------------------------------------------

function dossierRefusals(dir: string, root: 'game' | 'app', limits: DossierCaps): string[] {
  const found: string[] = [];
  const capOf = (key: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined =>
    (limits as unknown as Record<string, number | undefined>)[`${root}_${key}`];

  const listing = (path: string, shown: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      found.push(`dossier: ${shown} cannot be read`);
      return [];
    }
  };

  const treeDir = join(dir, root);
  const maxEntries = capOf('max_files') ?? Infinity;
  const maxTreeBytes = capOf('max_bytes') ?? Infinity;
  const maxPathBytes = capOf('path_max_bytes') ?? GAME_PATH_MAX_BYTES;

  if (!isDirectory(treeDir)) {
    found.push(`dossier: ${root}/ is missing or not a directory (static files, index.html at its root)`);
  } else {
    const files: { path: string; bytes: number }[] = [];
    const directories: string[] = [];
    const longPaths: string[] = [];
    // Entries under each top-level name: where an over-cap count comes from.
    const under = new Map<string, number>();
    let entries = 0;
    const stack = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      const shown = rel === '' ? `${root}/` : `${root}/${rel}/`;
      for (const entry of listing(rel === '' ? treeDir : join(treeDir, rel), shown)) {
        const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
        const pathBytes = Buffer.byteLength(path);
        if (pathBytes > maxPathBytes) {
          longPaths.push(`dossier cap: ${root}/${path} is a path of ${fmt(pathBytes)} bytes (max ${fmt(maxPathBytes)})`);
        }
        entries++;
        const stat = lstatSync(join(treeDir, path));
        if (stat.isDirectory()) {
          directories.push(path);
          stack.push(path);
        } else if (stat.isFile()) {
          files.push({ path, bytes: stat.size });
        } else {
          found.push(`dossier: ${root}/${path} is a symbolic link or special file (plain files only)`);
        }
        if (rel !== '') {
          const top = path.split('/')[0]!;
          under.set(top, (under.get(top) ?? 0) + 1);
        }
      }
    }
    found.push(...longPaths.slice(0, 5));
    if (longPaths.length > 5) {
      found.push(`dossier cap: ... and ${fmt(longPaths.length - 5)} more paths under ${root}/ over ${fmt(maxPathBytes)} bytes`);
    }
    if (entries > maxEntries) {
      const most = [...under]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([top, count]) => `${root}/${top}/ (${fmt(count)})`);
      found.push(
        `dossier cap: ${root}/ has ${fmt(entries)} files and directories (max ${fmt(maxEntries)})` +
          (most.length > 0 ? `; the most in ${most.join(', ')}` : ''),
      );
    }
    const total = files.reduce((sum, f) => sum + f.bytes, 0);
    if (total > maxTreeBytes) {
      const largest = [...files]
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 3)
        .map((f) => `${root}/${f.path} (${fmt(f.bytes)} bytes)`);
      found.push(`dossier cap: ${root}/'s files come to ${fmt(total)} bytes (max ${fmt(maxTreeBytes)}); the largest: ${largest.join(', ')}`);
    }
    const index = files.find((f) => f.path === 'index.html');
    if (directories.includes('index.html')) {
      found.push(`dossier: ${root}/index.html is a directory, not the page`);
    } else if (index === undefined) {
      found.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
    } else if (index.bytes > INDEX_HTML_MAX_BYTES) {
      found.push(`dossier cap: ${root}/index.html is ${fmt(index.bytes)} bytes (max ${fmt(INDEX_HTML_MAX_BYTES)})`);
    }
  }

  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(limits.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(limits.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDirectory(shotsDir)) {
    found.push('dossier: screenshots/ is missing or not a directory (PNG/JPEG shots, first by name the cover)');
  } else {
    const shots = listing(shotsDir, 'screenshots/')
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (shots.length > maxShots) {
      found.push(`dossier cap: screenshots/ has ${fmt(shots.length)} files (max ${fmt(maxShots)}): ${shots.join(', ')}`);
    }
    for (const name of shots) {
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) {
        found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1–128 chars, not starting with . or -`);
      }
      const bytes = lstatSync(join(shotsDir, name)).size;
      if (bytes > maxShotBytes) {
        found.push(`dossier cap: screenshots/${name} is ${fmt(bytes)} bytes (max ${fmt(maxShotBytes)})`);
      }
      const head = headBytes(join(shotsDir, name), 8);
      if (!looksLikePng(head) && !looksLikeJpeg(head)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (keep shots.json beside screenshots/, not in it)`);
      }
    }
  }
  return found;
}

/** What prints on stderr when buildDossier refuses: every reason, then its own words. */
function refusalReport(dir: string, root: 'game' | 'app', limits: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = dossierRefusals(dir, root, limits);
  } catch {
    // A file vanished mid-walk; buildDossier's own words below still name it.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  const reasons = found.length === 1 ? '1 reason' : `${found.length} reasons`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${reasons}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Hand-in: preflight, copy, dossier, verify, summarise
// ---------------------------------------------------------------------------

function digestTree(root: string, entries: TreeEntry[]): string {
  // A short fingerprint of names + content, so the summary shows the copied
  // tree is the tree that was checked — and two runs compare at a glance
  // when a screenshot or a module has just been regenerated.
  const hash = createHash('sha256');
  for (const entry of entries) {
    if (entry.kind !== 'file') continue;
    hash.update(entry.rel);
    hash.update('\0');
    hash.update(readFileSync(join(root, entry.rel)));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

function main(): number {
  const check = preflight();
  if (check.problems.length > 0) {
    console.error(`main.ts: preflight failed (${check.problems.length} problem(s)); nothing copied:`);
    for (const problem of check.problems) console.error(`  ${problem}`);
    return 1;
  }

  mkdirSync(out, { recursive: true });
  cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  if (existsSync(join(here, 'screenshots'))) {
    cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
  }

  let dossierBytes: Uint8Array;
  try {
    dossierBytes = buildDossier(out, caps);
  } catch (err) {
    if (!(err instanceof DossierError)) throw err;
    // The grader keeps a run's output from you, so a local run is where this
    // report gets read — before submitting, not after.
    console.error(refusalReport(out, 'game', caps, err));
    return 1;
  }
  writeFileSync(join(out, 'dossier.json'), dossierBytes);
  const dossierText = new TextDecoder().decode(dossierBytes);

  // Verify what was actually written: the dossier parses back, and the
  // copied game/ matches the source file for file — a partial copy must
  // never pass quietly behind a dossier that describes other files.
  const dossier = JSON.parse(dossierText) as Record<string, unknown>;
  const copiedFiles = walkTree(join(out, 'game')).filter((e) => e.kind === 'file');
  const sourceFiles = check.gameEntries.filter((e) => e.kind === 'file');
  const sameShape =
    sourceFiles.length === copiedFiles.length &&
    sourceFiles.every((f, i) => copiedFiles[i]?.rel === f.rel && copiedFiles[i]?.bytes === f.bytes);
  if (!sameShape) {
    console.error('main.ts: copied game/ does not match the source tree; dossier.json may describe the wrong files');
    return 1;
  }

  const gameBytes = sourceFiles.reduce((sum, f) => sum + f.bytes, 0);
  const shotBytes = check.shotNames.reduce(
    (sum, name) => sum + lstatSync(join(here, 'screenshots', name)).size,
    0,
  );
  const title = typeof dossier.title === 'string' ? dossier.title : 'Emberwick — The Lantern Maze';
  console.log(`handed in: ${title}`);
  console.log(`  output       ${out}`);
  console.log(`  game/        ${fmt(sourceFiles.length)} files, ${kib(gameBytes)}, fingerprint ${digestTree(join(here, 'game'), check.gameEntries)}`);
  console.log(`  screenshots/ ${fmt(check.shotNames.length)} images, ${kib(shotBytes)} (cover: ${check.shotNames[0] ?? 'none'})`);
  console.log(`  dossier.json ${kib(Buffer.byteLength(dossierText))}, written and re-parsed OK`);
  return 0;
}

process.exitCode = main();
