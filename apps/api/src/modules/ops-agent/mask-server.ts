import { accountHash, type SignInState } from '../admin/runtime-health/sign-in-state';
import { isoTime, whole } from './mask';

type NotRead = { read: 'failed' };

export interface AgentServerStateDto {
  read: 'ok';
  machine: {
    load: number[] | null;
    cpuPercent: number | null;
    cpuCount: number | null;
    memoryTotalBytes: number | null;
    memoryAvailableBytes: number | null;
    bootedAt: string | null;
  };
  restart: NotRead | { read: 'ok'; needed: boolean; since: string | null };
  updates:
    | NotRead
    | {
        read: 'ok';
        packages: { name: string; kind: 'security' | 'docker' | 'other'; since: string | null }[];
        refreshedAt: string | null;
        installerRanAt: string | null;
      };
}

export interface AgentSignInDto {
  /** Null: a name of an odd shape. It is still a sign-in. */
  account: string | null;
  /** `listed key`, `key`, `password`, or sshd's own word. */
  how: string;
  /** On the operator's list (ruling 1631); null when there is no list. */
  known: boolean | null;
  /** Whether the operator was woken for this account in the last 26 hours (ruling 1632). */
  told: boolean;
  count: number | null;
  last: string | null;
  /** Half an address. */
  from: string | null;
}

export interface AgentServerLoginsDto {
  read: 'ok' | 'failed';
  listSet: boolean;
  listUnreadable: number;
  since: string | null;
  rows: AgentSignInDto[];
  failures: number | null;
  bans: number | null;
}

/** The server under the containers (ops dashboard slice 9). Each part says if it was read. */
export interface AgentServerDto {
  generatedAt: string;
  state: NotRead | AgentServerStateDto;
  logins: AgentServerLoginsDto;
}

type Fields = Record<string, unknown>;
const FAILED: NotRead = { read: 'failed' };
const TOLD_MS = 26 * 60 * 60 * 1000;
const PACKAGE = /^[a-z0-9][a-z0-9+.-]{0,100}$/;
const ACCOUNT = /^[a-z_][a-z0-9_.-]{0,31}\$?$/i;
const HOW = /^[a-z][a-z /-]{0,40}$/;
const HALF_ADDRESS = /^(\d{1,3}\.\d{1,3}\.x\.x|[0-9a-f]{1,4}:[0-9a-f]{1,4}:x)$/i;
const KINDS = ['security', 'docker', 'other'] as const;

const fieldsOf = (value: unknown): Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {};
const matching = (value: unknown, shape: RegExp): string | null =>
  typeof value === 'string' && shape.test(value) ? value : null;
const share = (value: unknown): number | null =>
  typeof value === 'number' && value >= 0 && value <= 100 ? value : null;

function machineOf(value: unknown): AgentServerStateDto['machine'] {
  const machine = fieldsOf(value);
  const memory = fieldsOf(machine['memory']);
  const load = machine['load'];
  const loads = Array.isArray(load) && load.length === 3 ? (load as unknown[]) : [];
  return {
    load: loads.length && loads.every((n) => Number.isFinite(n)) ? (loads as number[]) : null,
    cpuPercent: share(machine['cpuPercent']),
    cpuCount: whole(machine['cpuCount']),
    memoryTotalBytes: whole(memory['totalBytes']),
    memoryAvailableBytes: whole(memory['availableBytes']),
    bootedAt: isoTime(machine['bootedAt']),
  };
}

function restartOf(value: unknown): AgentServerStateDto['restart'] {
  const restart = fieldsOf(value);
  if (restart['read'] !== 'ok' || typeof restart['needed'] !== 'boolean') return FAILED;
  return { read: 'ok', needed: restart['needed'], since: isoTime(restart['since']) };
}

/** One package it cannot name makes the whole list unread: a shorter list would hide an update. */
function updatesOf(value: unknown): AgentServerStateDto['updates'] {
  const updates = fieldsOf(value);
  const given = updates['packages'];
  if (updates['read'] !== 'ok' || !Array.isArray(given)) return FAILED;
  const packages = given.map(fieldsOf).map((one) => ({
    name: matching(one['name'], PACKAGE),
    kind: KINDS.find((kind) => kind === one['kind']),
    since: isoTime(one['since']),
  }));
  if (packages.some((one) => one.name === null || !one.kind)) return FAILED;
  return {
    read: 'ok',
    packages: packages as Extract<AgentServerStateDto['updates'], { read: 'ok' }>['packages'],
    refreshedAt: isoTime(updates['refreshedAt']),
    installerRanAt: isoTime(updates['installerRanAt']),
  };
}

export function maskServerState(answer: unknown): NotRead | AgentServerStateDto {
  const state = fieldsOf(answer);
  if (!('machine' in state)) return FAILED;
  return {
    read: 'ok',
    machine: machineOf(state['machine']),
    restart: restartOf(state['restart']),
    updates: updatesOf(state['updates']),
  };
}

/**
 * The sign-ins, field by field. A row of an odd shape is kept: the mask must not hide the stranger.
 * Only an explicit `true` is known, and null passes only when there is no list.
 */
export function maskServerLogins(
  answer: unknown,
  told: SignInState,
  now: Date,
): AgentServerLoginsDto {
  const logins = fieldsOf(answer);
  const listSet = logins['listSet'] === true;
  const rows = logins['read'] === 'ok' && Array.isArray(logins['rows']) ? logins['rows'] : null;
  const wasTold = (account: string | null) => {
    const at = Date.parse(told[accountHash(account)]?.toldAt ?? '');
    return now.getTime() - at < TOLD_MS;
  };
  return {
    read: rows ? 'ok' : 'failed',
    listSet,
    listUnreadable: whole(logins['listUnreadable']) ?? 0,
    since: rows ? isoTime(logins['since']) : null,
    rows: (rows ?? []).map(fieldsOf).map((row) => {
      const account = matching(row['account'], ACCOUNT);
      const known = row['known'] === true ? true : listSet ? false : null;
      return {
        account,
        how: matching(row['how'], HOW) ?? 'unknown',
        known,
        told: known === false && wasTold(account),
        count: whole(row['count']),
        last: isoTime(row['last']),
        from: matching(row['from'], HALF_ADDRESS),
      };
    }),
    failures: rows ? whole(logins['failures']) : null,
    bans: rows ? whole(logins['bans']) : null,
  };
}
