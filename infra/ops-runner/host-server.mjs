/**
 * What the ops dashboard's server page is made of (spec, slice 9): `server.mjs` routes
 * `GET /server-state`, `/server-logins` and `/server-logins/recent` here. Each part says on its own
 * whether it was read. The API's door copies the answers field by field again (`mask-server.ts`).
 */
import { readLogins, readRecentStrangers } from './host-logins.mjs';
import { readMachine, readRestartFlag } from './host-machine.mjs';
import { updateSeen } from './host-seen.mjs';
import { readUpdates } from './host-updates.mjs';
import { streamLines } from './spawn-capture.mjs';

const generatedAt = (now) => now.toISOString();

export async function serverState({ rootDir, run, root, now = new Date(), machine = readMachine }) {
  // First and alone: apt's own work would read as the server's.
  const figures = await machine();
  const [flag, updates] = await Promise.all([
    readRestartFlag({ root }),
    readUpdates({ run, root }),
  ]);
  const seen = await updateSeen(
    rootDir,
    {
      restart: flag.read === 'ok' ? flag : null,
      packages: updates.read === 'ok' ? updates.packages.map((one) => one.name) : null,
      bootedAt: figures.bootedAt,
    },
    now,
  );
  return {
    generatedAt: generatedAt(now),
    machine: figures,
    restart:
      flag.read === 'ok'
        ? { read: 'ok', needed: flag.needed, since: flag.needed ? seen.restart : null }
        : flag,
    updates:
      updates.read === 'ok'
        ? {
            ...updates,
            packages: updates.packages.map((one) => ({
              ...one,
              since: seen.packages.get(one.name),
            })),
          }
        : updates,
  };
}

const knownLogins = () => process.env.HOST_KNOWN_LOGINS;

export async function serverLogins({ root, now = new Date(), stream = streamLines } = {}) {
  const logins = await readLogins({ stream, root, now, knownLogins: knownLogins() });
  return { generatedAt: generatedAt(now), ...logins };
}

export async function recentStrangers({ root, now = new Date(), stream = streamLines } = {}) {
  const recent = await readRecentStrangers({ stream, root, now, knownLogins: knownLogins() });
  return { generatedAt: generatedAt(now), ...recent };
}
