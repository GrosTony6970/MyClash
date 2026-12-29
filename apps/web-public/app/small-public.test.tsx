// @vitest-environment jsdom
/** The small screens of the public site: what each says, and what it leaves alone. */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { I18nProvider } from '../src/i18n/I18nProvider';

vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('../src/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('next/navigation', () => {
  // One object each, as Next hands them: a new one at each render runs the page's effects again.
  const router = { replace: vi.fn() };
  const search = new URLSearchParams('token=t-1');
  return {
    useParams: () => ({ eventSlug: 'open-2027' }),
    useRouter: () => router,
    useSearchParams: () => search,
  };
});
const left = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sign-in-return', async (real) => ({
  ...(await real<object>()),
  signInAgainHere: left,
}));
vi.mock('react-easy-crop', () => ({
  default: (props: { mediaProps?: { onError?: () => void } }) => (
    <button type="button" onClick={() => props.mediaProps?.onError?.()}>
      the image breaks
    </button>
  ),
}));

import { FollowOrganizerButton } from './_components/FollowOrganizerButton';
import { resetOrganizationFollowsStore } from './_components/organization-follows-store';
import { PublicFightersPreview } from './_components/PublicFightersPreview';
import EventFeedbackPage from './e/[eventSlug]/feedback/page';
import { FeedbackCard } from './e/[eventSlug]/home/_components/FeedbackCard';
import { ParticipantsTabbedView } from './e/[eventSlug]/participants/_components/ParticipantsTabbedView';
import { RatingHistorySection } from './fighters/[slug]/_components/RatingHistorySection';
import ClaimConfirmPage from './me/claim-confirm/page';
import { PrivacySettings } from './me/settings/PrivacySettings';
import { AvatarCropper } from './profile/fighter/AvatarCropper';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Answer = { status?: number; body?: unknown };
let host: HTMLDivElement;
let root: Root;
/** What the API answers, by "METHOD path"; a function may hold its answer back. */
let answers: Map<string, Answer | (() => Promise<Answer>)>;

beforeEach(() => {
  answers = new Map();
  left.mockReset();
  resetOrganizationFollowsStore();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const said = answers.get(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
      const { status = 200, body = {} } = (typeof said === 'function' ? await said() : said) ?? {
        status: 404,
      };
      return new Response(status === 204 ? null : JSON.stringify(body), { status });
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (node: ReactNode, locale: 'en' | 'fr' = 'en') =>
  act(async () =>
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>{node}</ToastProvider>
      </I18nProvider>,
    ),
  );
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    b.textContent?.includes(label),
  )!;
const press = (label: string) => act(async () => button(label).click());
const page = () => document.body.textContent ?? '';

describe('the feedback of an Event', () => {
  it('has a door on the Event home once the Event is over, and not before', async () => {
    const door = (status: string) =>
      show(<FeedbackCard eventSlug="open-2027" status={status} tr={(key) => key} />);
    await door('running');
    expect(host.querySelector('a')).toBeNull();
    await door('completed');
    expect(host.querySelector('a')!.getAttribute('href')).toBe('/e/open-2027/feedback');
  });

  const answer = async (refusal: Answer | (() => Promise<Answer>)) => {
    answers.set('GET /api/v1/events/open-2027', { body: { id: 'e-1' } });
    answers.set('POST /api/v1/events/e-1/feedback', refusal);
    await show(<EventFeedbackPage />);
    await press('4');
    await press('Send');
  };

  it('tells somebody the Event does not know to sign in, and brings them back', async () => {
    await answer({ status: 401 });
    expect(page()).toContain('We do not find you among the participants');
    expect(page()).not.toMatch(/\[[a-z]+\./i);
    expect(host.querySelector('[role="alert"] a')!.getAttribute('href')).toBe(
      '/login?next=%2Fe%2Fopen-2027%2Ffeedback',
    );
  });

  it('says a lost connection in our words, not in those of the browser', async () => {
    await answer(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(page()).toContain('Could not send your feedback.');
    expect(page()).not.toContain('Failed to fetch');
  });
});

describe('the follow button of an organiser', () => {
  const open = async (locale: 'en' | 'fr' = 'en', followerCount = 1) => {
    answers.set('GET /api/v1/me/follows/organizations', { body: [] });
    await show(
      <FollowOrganizerButton organizationId="o-1" slug="lyon" followerCount={followerCount} />,
      locale,
    );
  };

  it('says it when the follow is refused, and counts nobody more', async () => {
    answers.set('POST /api/v1/me/follows/organizations', { status: 500 });
    await open();
    await press('Follow');
    expect(page()).toContain('Could not change the follow');
    expect(host.textContent).toContain('1 follower');
    expect(host.textContent).not.toContain('2 followers');
  });

  it('counts one follower more once it is saved', async () => {
    answers.set('POST /api/v1/me/follows/organizations', { status: 201 });
    await open();
    expect(host.textContent).not.toContain('1 followers');
    await press('Follow');
    expect(host.textContent).toContain('2 followers');
  });

  it('writes none in the singular in French', async () => {
    await open('fr', 0);
    expect(host.textContent).toContain('0 abonné');
    expect(host.textContent).not.toContain('0 abonnés');
  });
});

describe('the two privacy switches', () => {
  const PRIVACY = '/api/v1/persons/me/privacy';
  const switches = () =>
    [...host.querySelectorAll('[role="switch"]')].map((s) => s.getAttribute('aria-checked'));

  it('a refused switch goes back alone: the one saved meanwhile stays', async () => {
    answers.set(`GET ${PRIVACY}`, {
      body: { hideWorkshopsPublicly: false, allowBeingFollowed: false },
    });
    await show(<PrivacySettings apiUrl="http://api.test" />);
    let refuse!: (answer: Answer) => void;
    answers.set(`PATCH ${PRIVACY}`, () => new Promise<Answer>((done) => (refuse = done)));
    const [workshops, followed] = [...host.querySelectorAll<HTMLElement>('[role="switch"]')];
    await act(async () => workshops!.click());
    answers.set(`PATCH ${PRIVACY}`, {
      body: { hideWorkshopsPublicly: false, allowBeingFollowed: true },
    });
    await act(async () => followed!.click());
    // The answer to the second switch says nothing of the first one, still on its way.
    expect(switches()).toEqual(['true', 'true']);
    await act(async () => refuse({ status: 500 }));
    expect(switches()).toEqual(['false', 'true']);
  });
});

it('a photo that cannot be read is said in the cropper', async () => {
  await show(
    <AvatarCropper
      imageSrc="blob:x"
      busy={false}
      onCancel={() => undefined}
      onSave={() => undefined}
      t={(key) => key}
    />,
  );
  expect(page()).not.toContain('photoCropFailed');
  await press('the image breaks');
  expect(page()).toContain('publicApp.fighterProfile.photoCropFailed');
});

it('a rating history that was not read is said, and can be asked again', async () => {
  const PATH = 'GET /api/v1/fighters/ana/rating-history';
  answers.set(PATH, { status: 500 });
  await show(<RatingHistorySection slug="ana" apiUrl="http://api.test" />);
  expect(page()).toContain('The rating history could not be loaded.');
  answers.set(PATH, { body: { series: [] } });
  await act(async () => host.querySelector('button')!.click());
  expect(page()).not.toContain('could not be loaded');
});

it('a header of the Fighters preview opens the directory from A to Z', async () => {
  const fighter = { id: 'g-1', slug: 'ana', displayName: 'Ana Test', weapons: [] };
  await show(<PublicFightersPreview fighters={[fighter as never]} />);
  const heads = [...host.querySelectorAll('th a')].map((a) => a.getAttribute('href'));
  expect(heads[0]).toBe('/fighters');
  expect(heads.join()).not.toContain('dir=desc');
  expect(host.querySelector('th[aria-sort="ascending"]')).toBeNull();
});

it('the "claim your profile" link comes back after the sign-in when the login ended', async () => {
  answers.set('POST /api/v1/me/claim-confirm', { status: 401 });
  await show(<ClaimConfirmPage />);
  await vi.waitFor(() => expect(left).toHaveBeenCalledTimes(1));
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('the arrow keys move between the lists of the participants page', async () => {
  const waiting = {
    globalPersonId: 'g-2',
    displayName: 'Zoe Test',
    tournaments: [
      {
        id: 't-1',
        slug: 'sabre',
        name: 'Sabre',
        registrationState: 'waitlist',
        waitlistPosition: 1,
      },
    ],
  };
  await show(<ParticipantsTabbedView eventSlug="open-2027" participants={[waiting as never]} />);
  const tabs = [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
  expect(tabs).toHaveLength(2);
  tabs[0]!.focus();
  const key = (name: string) =>
    act(async () =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true }),
      ),
    );
  await key('ArrowRight');
  expect(document.activeElement).toBe(tabs[1]);
  expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
  await key('Home');
  expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
});
