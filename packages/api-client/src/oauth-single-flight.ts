/**
 * One Google sign-in code is exchanged once. The callback page's effect can run more than once for
 * one code (React runs an effect twice in development), and the sign-in code (from Supabase Auth)
 * is good for one exchange: a later run waits for the first and gets its answer, even a refusal,
 * since nothing is ever removed. Both apps' callback pages call this one copy.
 */
const oauthCodeRuns = new Map<string, Promise<unknown>>();

export function runOAuthCodeOnce<T>(code: string, complete: () => Promise<T>): Promise<T> {
  const existing = oauthCodeRuns.get(code) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = Promise.resolve().then(complete);
  oauthCodeRuns.set(code, promise);
  return promise;
}
