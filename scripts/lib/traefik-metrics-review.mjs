/**
 * Traefik counts its own requests for the ops dashboard's Web traffic page (spec, slice 8, ruling
 * 1637): the ops runner reads the counts from Traefik's internal entrypoint (`:8080`, the one
 * `--ping` opens) on the stack's network. The text names every router, so that port is never
 * published, and `--api.insecure` would open Traefik's whole configuration on it.
 */

/** Without one of these the page counts nothing, or cannot tell a site or a slow answer. */
export const METRICS_FLAGS = [
  '--metrics.prometheus=true',
  '--metrics.prometheus.addrouterslabels=true',
  '--metrics.prometheus.addserviceslabels=false',
  // The one limit of a slow answer: 1 second (ruling 1639).
  '--metrics.prometheus.buckets=1',
];
const PUBLISHED = ["'80:80'", "'443:443'"];

/**
 * @param {string} service the traefik service block of the prod compose file
 * @returns {string[]}
 */
export function traefikMetricsFindings(service) {
  const lines = service.split(/\r?\n/u).map((line) => line.trim());
  const findings = METRICS_FLAGS.filter(
    (flag) => lines.filter((line) => line === `- ${flag}`).length !== 1,
  ).map((flag) => `the command must hold \`${flag}\` once`);
  if (lines.some((line) => /^- --api\.insecure/iu.test(line)))
    findings.push('`--api.insecure` must not be set');
  const ports = /^ {4}ports:\n((?: {5,}.*\n|\n)*)/mu.exec(service.replaceAll('\r', ''))?.[1] ?? '';
  const published = [...ports.matchAll(/^ {6}- (.*)$/gmu)].map((match) => match[1].trim());
  if (published.join() !== PUBLISHED.join())
    findings.push(`the published ports must be ${PUBLISHED.join(' and ')}, no other`);
  return findings.map((what) => `traefik: ${what} (ruling 1637, traefik-metrics-review.mjs).`);
}
