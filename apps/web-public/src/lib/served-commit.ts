/**
 * The version of the service worker: the commit this container serves, in 8 characters, `unknown` when it
 * was not told, and `dev` in development, where the worker answers no request (`public/sw.js`).
 *
 * Read at RUN time, on the server only: `GIT_COMMIT` is no build argument on purpose (the compose file says
 * why). The staff app holds the same rule (`apps/web-staff/src/lib/served-commit.ts`).
 */
export function servedCommit(env: Record<string, string | undefined> = process.env): string {
  if (env['NODE_ENV'] === 'development') return 'dev';
  // Only what a commit is made of: this goes into an address.
  return (env['GIT_COMMIT'] ?? '').replace(/[^\w.-]/g, '').slice(0, 8) || 'unknown';
}
