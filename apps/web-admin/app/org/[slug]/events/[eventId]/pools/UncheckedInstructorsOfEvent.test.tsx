import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { FAILED_READ, openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { UncheckedInstructorsOfEvent } from './UncheckedInstructorsOfEvent';

/**
 * CLAUDE.md rule 8 on the bouts of the Pools page, whose referees are picked with no referee board: it
 * asks the light read of the crews who teaches and cannot be checked.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({}),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

let page: OpenedPage;
afterEach(() => page.unmount());
const READ = '/api/v1/events/ev1/referee-crew-conflicts';
const open = async (answer: unknown) => {
  page = await openEventPage(<UncheckedInstructorsOfEvent eventId="ev1" />, { [READ]: answer });
  return document.body.textContent;
};

describe('the instructors nobody can check, on the bouts of the Pools', () => {
  it('names them', async () => {
    expect(await open({ uncheckedInstructors: ['Ines Vidal'] })).toContain('Ines Vidal');
  });

  it('says nothing when every instructor has a profile', async () => {
    expect(await open({ uncheckedInstructors: [] })).toBe('');
  });

  it('does not go quiet when it could not look', async () => {
    expect(await open(FAILED_READ)).toContain('Could not load referee assignments.');
  });
});
