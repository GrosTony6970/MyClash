/** Small faults of the organiser app and the platform console (review of 2026-12-25). */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { MessageMarkdown } from '../../app/org/[slug]/events/[eventId]/chat/MessageMarkdown';
import { WorkspaceSwitcher } from '../components/WorkspaceSwitcher';
import { RulesetPreviewPanel } from '../components/rulesets/RulesetPreviewPanel';
import { useIdentityGate } from '../hooks/useIdentityGate';
import { I18nProvider } from '../i18n/I18nProvider';
import { pickAutoEvent } from './post-auth-destination';

vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  vi.mocked(apiRequest).mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});
const draw = (page: React.ReactNode) =>
  act(async () => root.render(<I18nProvider locale="en">{page}</I18nProvider>));

describe('the answers of the assistant', () => {
  it.each([
    ['the file my_file_name is saved', '<em>', false],
    ['this is _really_ needed', '<em>really</em>', true],
  ])('%s', (text, mark, there) => {
    expect(renderToStaticMarkup(<MessageMarkdown text={text} />).includes(mark)).toBe(there);
  });
});

describe('the Event opened after the sign-in', () => {
  const event = (id: string, over: object = {}) => ({
    ...{ id, name: id, status: 'completed', start_date: '2020-01-01', event_kind: 'standard' },
    ...over,
  });
  it('is never a dry run nor an archived one', () => {
    const dry = event('dry', { status: 'running', event_kind: 'test' });
    const old = event('old', { status: 'archived' });
    expect(pickAutoEvent([dry, old, event('last')])?.id).toBe('last');
    expect(pickAutoEvent([dry, old])).toBeNull();
  });
});

describe('the preview of a ruleset', () => {
  it('asks the API at its own address, where an expired login is renewed', async () => {
    vi.useFakeTimers();
    vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: { valid: true, errors: [] } });
    await draw(
      <RulesetPreviewPanel
        {...({
          validateUrl: 'https://api.example.test/api/v1/organizations/o-1/custom-rulesets/validate',
          ...{ scoreFormula: { type: 'const', value: 1 }, constants: {}, tiebreakers: [] },
          ...{ doublePenaltyFormula: null, targets: [] },
        } as unknown as Parameters<typeof RulesetPreviewPanel>[0])}
      />,
    );
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(vi.mocked(apiRequest).mock.calls[0]?.slice(0, 2)).toEqual([
      'https://api.example.test',
      '/api/v1/organizations/o-1/custom-rulesets/validate',
    ]);
  });
});

describe('the switch between two workspaces', () => {
  it('names the workspace she is in, and Escape gives the button back', async () => {
    const here = { kind: 'org', slug: 'lyon', name: 'Lyon', href: '/org/lyon', role: 'owner' };
    const there = { ...here, slug: 'dijon', name: 'Dijon', href: '/org/dijon' };
    await draw(
      <WorkspaceSwitcher
        {...({
          ...{ options: [here, there], current: here, onNavigate: () => undefined },
          fallbackLabelKey: 'admin.workspaceSwitcher.organiser',
        } as unknown as Parameters<typeof WorkspaceSwitcher>[0])}
      />,
    );
    const button = host.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toContain(button.textContent!.trim());
    await act(async () => button.click());
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe('"Try again" on the check of the login', () => {
  it('leaves the open page on the screen while it asks', async () => {
    vi.useFakeTimers();
    let answer: unknown = { ok: false, kind: 'network' };
    vi.mocked(apiRequest).mockImplementation((async () => answer) as never);
    let retry = () => {};
    const Gate = () => {
      const gate = useIdentityGate('https://api.example.test');
      retry = gate.retry;
      return <p>{gate.state.status}</p>;
    };
    await draw(<Gate />);
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(host.textContent).toBe('unreachable');
    answer = new Promise(() => undefined);
    await act(async () => retry());
    expect(host.textContent).toBe('unreachable');
  });
});
