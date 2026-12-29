import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@myclash/i18n';
import { I18nProvider } from '@/i18n/I18nProvider';
import { AuthPage } from './AuthPage';

/**
 * "Create account" looks like creating an account (operator, 2026-12-29). The two tabs shared one
 * left half, so nothing but the fields said which one was open.
 */

vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));

const signup = en.auth.signup;
let container: HTMLDivElement;
let root: Root;

async function press(label: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === label,
  );
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}

/** Types as a person does: React reads the value through the element's own setter. */
async function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const lit = () => container.querySelector('[aria-current="step"]')?.textContent ?? null;
const card = () => container.querySelector('[data-testid="org-card"]')?.textContent ?? null;
const shown = () => container.textContent ?? '';

async function acceptTerms() {
  await act(async () => container.querySelector<HTMLInputElement>('#legal-consent')!.click());
}

async function toTheOrganization() {
  await press(en.auth.login.tabSignUp);
  await type('signup-email', 'lea@example.test');
  await type('displayName', 'Léa Martin');
  await acceptTerms();
  await press(signup.continue);
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://app.myclash.test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        String(url).endsWith('/settings')
          ? { external: { email: true, google: true } }
          : { available: true },
      ),
    ),
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <AuthPage initialTab="signin" />
      </I18nProvider>,
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the left half of the organizer sign-in page', () => {
  it('shows the app on "Sign in", and the steps on "Create account"', async () => {
    expect(container.querySelector('h1')?.textContent).toBe(en.auth.login.title);
    expect(lit()).toBeNull();

    await press(en.auth.login.tabSignUp);
    expect(container.querySelector('h1')?.textContent).toBe(signup.sideTitle);
    expect(lit()).toContain(signup.stepAccount);
    expect(shown()).toContain(signup.step1Label);
    expect(card()).toBeNull();

    await press(en.auth.login.tabSignIn);
    expect(lit()).toBeNull();
  });

  it('fills the card in as the organization is named', async () => {
    await toTheOrganization();
    expect(lit()).toContain(signup.stepOrg);
    expect(shown()).toContain(signup.step2Label);
    expect(card()).toContain(signup.cardName);

    await type('orgName', 'Lyon AMHE');
    expect(card()).toContain('LA');
    expect(card()).toContain('Lyon AMHE');
    expect(card()).toContain('admin.myclash.fr/org/lyon-amhe');
  });

  it('promises no mail when Google proves the address', async () => {
    await press(en.auth.login.tabSignUp);
    expect(shown()).toContain(signup.stepMailDetail);
    await acceptTerms();
    await press(en.auth.oauth.continueWithGoogle);
    expect(shown()).toContain(signup.stepGoogle);
    expect(shown()).not.toContain(signup.stepMailDetail);

    // Back on the first step the mail is the way again: "Continue" sends one.
    await press(signup.back);
    expect(shown()).toContain(signup.stepMailDetail);
  });

  it('lights the last step once the mail is sent, and starts again with the address kept', async () => {
    await toTheOrganization();
    await type('orgName', 'Lyon AMHE');
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(lit()).toContain(signup.stepMail);
    expect(shown()).toContain(signup.step3Label);
    expect(shown()).toContain('lea@example.test');
    expect(card()).toContain('Lyon AMHE');

    await press(signup.startAgain);
    expect(lit()).toContain(signup.stepAccount);
    expect(container.querySelector<HTMLInputElement>('#signup-email')!.value).toBe(
      'lea@example.test',
    );
  });
});
