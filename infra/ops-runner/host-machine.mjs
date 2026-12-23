/**
 * The machine under the containers (ops dashboard spec, slice 9): load, processor, memory, uptime,
 * and whether Debian asks for a restart. `/proc` shows the host's own figures inside a container;
 * the restart flag needs the window on the host's `/run`.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export const HOST_ROOT = '/host';
/** How long the processor is watched: one reading of `/proc/stat` alone is an average since boot. */
export const CPU_SAMPLE_MS = 1_000;
const KIB = 1024;

const number = (text) => (/^\d+(\.\d+)?$/u.test(text ?? '') ? Number(text) : null);

/** `0.52 0.40 0.31 1/300 4242` → `[0.52, 0.4, 0.31]`, or null. */
export function parseLoad(text) {
  const loads = String(text).trim().split(/\s+/u).slice(0, 3).map(number);
  return loads.length === 3 && !loads.includes(null) ? loads : null;
}

/** The first line of `/proc/stat` as `{ busy, total }` ticks: waiting for a disk is not busy. */
export function parseCpu(text) {
  const match = /^cpu\s+(.+)$/mu.exec(String(text));
  const ticks = (match?.[1] ?? '').trim().split(/\s+/u).map(number);
  if (ticks.length < 5 || ticks.includes(null)) return null;
  // user nice system idle iowait irq softirq steal; the guest ticks after them are in user already.
  const total = ticks.slice(0, 8).reduce((sum, n) => sum + n, 0);
  return { total, busy: total - ticks[3] - ticks[4] };
}

/** The share of the processor in use between two readings, 0 to 100, or null. */
export function cpuPercent(before, after) {
  const total = before && after ? after.total - before.total : 0;
  if (total <= 0) return null;
  return Math.min(100, Math.max(0, Math.round(((after.busy - before.busy) / total) * 100)));
}

/** `MemTotal` and `MemAvailable` in bytes. Free memory alone would count the disk cache as used. */
export function parseMemory(text) {
  const field = (name) =>
    number(new RegExp(`^${name}:\\s+(\\d+) kB$`, 'mu').exec(String(text))?.[1]);
  const [total, available] = [field('MemTotal'), field('MemAvailable')];
  if (!total || available === null) return null;
  return { totalBytes: total * KIB, availableBytes: available * KIB };
}

/** Load, processor, memory and boot time; a figure that cannot be read is null on its own. */
export async function readMachine({ read = readFile, sleep, now = () => new Date() } = {}) {
  const pause = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const text = (file) => read(file, 'utf8').catch(() => '');
  const before = parseCpu(await text('/proc/stat'));
  await pause(CPU_SAMPLE_MS);
  const [stats, load, memory, uptime, info] = await Promise.all(
    ['/proc/stat', '/proc/loadavg', '/proc/meminfo', '/proc/uptime', '/proc/cpuinfo'].map(text),
  );
  const seconds = number(uptime.split(' ')[0]);
  return {
    load: parseLoad(load),
    cpuPercent: cpuPercent(before, parseCpu(stats)),
    cpuCount: info.match(/^processor\s*:/gmu)?.length ?? null,
    memory: parseMemory(memory),
    bootedAt: seconds === null ? null : new Date(now().getTime() - seconds * 1000).toISOString(),
  };
}

/**
 * Whether Debian asks for a restart, and since when at the latest: each new request touches the file
 * again. An empty `/run` is a window that shows nothing: `failed`, never "no restart".
 */
export async function readRestartFlag({ root = HOST_ROOT } = {}) {
  const run = path.posix.join(root, 'run');
  try {
    const names = await readdir(run);
    if (names.length === 0) return { read: 'failed' };
    if (!names.includes('reboot-required')) return { read: 'ok', needed: false, since: null };
    const flag = await stat(path.posix.join(run, 'reboot-required'));
    return { read: 'ok', needed: true, since: flag.mtime.toISOString() };
  } catch {
    return { read: 'failed' };
  }
}
