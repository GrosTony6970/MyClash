/**
 * Since when an update or a restart waits (ops dashboard spec, slice 9). Debian does not say it, so
 * the runner keeps the first day it saw each one, in `data/server-seen.json` beside its other files.
 * By a package's name alone: a newer version of an update nobody installed does not start its wait
 * again. What is gone is forgotten.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const seenPath = (rootDir) => path.join(rootDir, 'data', 'server-seen.json');

const isDate = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** The file, or an empty memory when it is missing or was cut: the waits then start today. */
async function readSeen(rootDir) {
  try {
    const seen = JSON.parse(await readFile(seenPath(rootDir), 'utf8'));
    const packages = Object.entries(seen.packages ?? {}).filter(([, at]) => isDate(at));
    return { restart: isDate(seen.restart) ? seen.restart : null, packages: new Map(packages) };
  } catch {
    return { restart: null, packages: new Map() };
  }
}

const earliest = (...dates) => dates.filter(isDate).sort()[0] ?? null;

/**
 * What waits now, with its first day; `null` for a part that was not read keeps what is known. A
 * restart asked for before `bootedAt` was done: a new request starts a new wait.
 */
export function remember(known, { restart, packages, bootedAt = null }, now) {
  const today = now.toISOString();
  const done = bootedAt !== null && known.restart !== null && known.restart < bootedAt;
  const seen = done ? { ...known, restart: null } : known;
  return {
    restart:
      restart === null
        ? seen.restart
        : restart.needed
          ? earliest(seen.restart, restart.since, today)
          : null,
    packages:
      packages === null
        ? seen.packages
        : new Map(packages.map((name) => [name, seen.packages.get(name) ?? today])),
  };
}

let writing = Promise.resolve();

/**
 * Reads, updates and saves the memory; one call at a time, so two reads never lose a day. A save
 * that fails costs the days, never the answer.
 */
export function updateSeen(rootDir, current, now = new Date()) {
  const turn = writing.then(async () => {
    const next = remember(await readSeen(rootDir), current, now);
    const text = JSON.stringify(
      { restart: next.restart, packages: Object.fromEntries(next.packages) },
      null,
      2,
    );
    const file = seenPath(rootDir);
    const draft = `${file}.${process.pid}.tmp`;
    await mkdir(path.dirname(file), { recursive: true })
      .then(() => writeFile(draft, `${text}\n`, 'utf8'))
      .then(() => rename(draft, file))
      .catch(() => console.warn('[server] the first days of what waits were not saved'));
    return next;
  });
  writing = turn.catch(() => undefined);
  return turn;
}
