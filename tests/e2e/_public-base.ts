/**
 * The public site of the stack under test: `E2E_PUBLIC_URL`, or the `app.` sibling of the `admin.`
 * address of `E2E_BASE_URL`. A suite that points elsewhere never reads the production site by default:
 * without an address to derive, it asks a host that does not exist and whose name says why.
 */
export function resolvePublicBase(env: Record<string, string | undefined>): string {
  if (env.E2E_PUBLIC_URL) return env.E2E_PUBLIC_URL.replace(/\/$/, '');
  const admin = new URL(env.E2E_BASE_URL ?? 'https://admin.myclash.fr');
  return admin.hostname.startsWith('admin.')
    ? `${admin.protocol}//${admin.host.replace(/^admin\./, 'app.')}`
    : 'http://e2e-public-url-is-not-set.invalid';
}

export const publicBase = resolvePublicBase(process.env);
