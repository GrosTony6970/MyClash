import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { PostEventReport } from './PostEventReport';

/**
 * One Fighter answered, and did not sign. The average of one answer is that answer: the page says
 * there are too few to show a rating, and shows none.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({}),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/debrief',
  useSearchParams: () => new URLSearchParams(),
}));

let page: OpenedPage;
afterEach(() => page.unmount());

const open = async (
  averageRating: number | null,
  totalResponses: number,
  locale: 'en' | 'fr' = 'en',
  comments: object[] = [],
) => {
  page = await openEventPage(
    <PostEventReport slug="club" eventId={EVENT_ID} />,
    {
      [`/api/v1/events/${EVENT_ID}/post-event-report`]: { sections: [], needsAttention: false },
      [`/api/v1/events/${EVENT_ID}/feedback`]: {
        ...{ totalResponses, averageRating, segments: [], comments },
      },
    },
    {},
    { locale },
  );
  return document.body.textContent;
};

describe('what people said, with too few answers', () => {
  it.each([
    ['en', 'Too few anonymous answers to show a rating · responses: 1'],
    ['fr', 'Trop peu de réponses anonymes pour afficher une note · réponses : 1'],
  ] as const)('says so in %s, and shows no rating', async (locale, words) => {
    const text = await open(null, 1, locale);
    expect(text).toContain(words);
    expect(text).not.toMatch(/out of 5|sur 5/);
  });

  it('shows a comment without the rating the server held back', async () => {
    const lone = { rating: null, comment: 'Ran late', attributedTo: null };
    const text = await open(null, 1, 'en', [lone]);
    expect(text).toContain('Anonymous — Ran late');
  });

  it('shows the average once there is one', async () => {
    expect(await open(4.2, 5)).toContain('4.2 out of 5 · responses: 5');
  });
});
