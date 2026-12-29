// @vitest-environment jsdom
/** Small promises of the console and of the shared rows of links. */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PlatformRole } from '@myclash/types';
import { ToastProvider } from '@myclash/ui';
import { I18nProvider } from '@/i18n/I18nProvider';
import AdminAIModelsPage from '../../app/admin/ai/models/page';
import AdminUsersPage from '../../app/admin/users/page';
import { CompensationTopNav } from './CompensationTopNav';
import { PlatformRoleContext } from './platform-role-context';
import { RulesetPreviewPanel } from './rulesets/RulesetPreviewPanel';
import { RulesetsTopNav } from './rulesets/RulesetsTopNav';
import { StandingsHeaderCell } from './standings/StandingsHeaderCell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A column of the standings, as a ruleset names it. */
const COLUMN = 'Score';

let host: HTMLDivElement;
let root: Root;
let answer: unknown;
beforeEach(() => {
  answer = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 })),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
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
const as = (role: PlatformRole, node: ReactNode) =>
  show(<PlatformRoleContext value={role}>{node}</PlatformRoleContext>);

it('offers the new account and the check of the models to a super admin alone', async () => {
  answer = { users: [], total: 0 };
  const users = <AdminUsersPage />;
  await as('platform_admin', users);
  expect(host.querySelector('input[type="email"]')).toBeNull();
  await as('super_admin', users);
  expect(host.querySelector('input[type="email"]')).not.toBeNull();

  const models = <AdminAIModelsPage />;
  await as('platform_admin', models);
  const buttons = () => host.querySelectorAll('button').length;
  const without = buttons();
  await as('super_admin', models);
  expect(buttons()).toBe(without + 1);
});

it.each([
  ['en', 'No scoring target yet: the scoring pad would be empty.'],
  ['fr', "Aucune cible pour l'instant : le pad de score serait vide."],
] as const)(
  "names what is wrong with a ruleset in the reader's language (%s)",
  async (locale, said) => {
    vi.useFakeTimers();
    answer = { ok: false, errors: ['no_targets'], preview: null };
    await show(
      <RulesetPreviewPanel
        validateUrl="http://api.test/api/v1/admin/custom-rulesets/validate"
        scoreFormula={{ type: 'number', value: 1 } as never}
        constants={{} as never}
        tiebreakers={[]}
        doublePenaltyFormula={null}
        targets={[]}
      />,
      locale,
    );
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(host.querySelector('li')!.textContent).toBe(said);
  },
);

it('names each row of pills, and marks the open page', async () => {
  await show(
    <>
      <RulesetsTopNav active="penalty" />
      <CompensationTopNav active="plan" basePath="/x" />
    </>,
  );
  const navs = [...host.querySelectorAll('nav')];
  expect(navs.map((nav) => nav.getAttribute('aria-label'))).toEqual([
    'Kinds of ruleset',
    'Compensation pages',
  ]);
  expect(navs.map((nav) => nav.querySelectorAll('[aria-current="page"]').length)).toEqual([1, 1]);
});

it('reads the explanation of a standings column with its header', async () => {
  const cell = (help: string | null) => (
    <StandingsHeaderCell
      label={COLUMN}
      columnKey="score"
      currentKey={null}
      direction={null}
      onToggle={() => undefined}
      ariaSortAsc="a"
      ariaSortDesc="d"
      help={help}
    />
  );
  await show(cell('Points per bout'));
  const id = host.querySelector('button')!.getAttribute('aria-describedby');
  expect(document.getElementById(id!)!.textContent).toBe('Points per bout');
  await show(cell(null));
  expect(host.querySelector('button')!.hasAttribute('aria-describedby')).toBe(false);
});
