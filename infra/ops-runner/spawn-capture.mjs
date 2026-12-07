import { spawn } from 'node:child_process';

/**
 * Runs a command and captures its output, killing it after `timeoutMs` with a `timedOut: true`
 * flag, so a caller can tell "exited non-zero" from "we never heard back".
 *
 * `maxChars` bounds what is held in memory: stdout keeps only its LAST `maxChars` characters as it
 * grows, and `capped: true` says something was dropped (its first line may then be cut). The
 * runner's 512m is shared with restores; a container log can be any size.
 */
export function spawnCaptureWithTimeout(
  command,
  args,
  timeoutMs,
  { maxChars, cwd, env = process.env } = {},
) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let capped = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
      if (maxChars !== undefined && stdout.length > maxChars) {
        stdout = stdout.slice(-maxChars);
        capped = true;
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, capped });
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr: error.message, timedOut, capped });
    });
  });
}

/**
 * `spawnCaptureWithTimeout`, run again after `pauseMs` while it times out or exits non-zero, up to
 * `attempts` runs in all. Answers the last run, and `tries` says how many ran. For a READ only: a
 * write that timed out may have landed, and a second run would do it twice.
 */
export async function spawnCaptureWithRetry(
  command,
  args,
  timeoutMs,
  { attempts, pauseMs, ...options },
) {
  let result;
  for (let tries = 1; tries <= attempts; tries += 1) {
    if (tries > 1) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    result = await spawnCaptureWithTimeout(command, args, timeoutMs, options);
    if (result.code === 0) return { ...result, tries };
  }
  return { ...result, tries: attempts };
}
