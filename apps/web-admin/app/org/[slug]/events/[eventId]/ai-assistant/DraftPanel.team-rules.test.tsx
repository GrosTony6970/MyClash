import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/admin';
import { I18nProvider } from '@/i18n/I18nProvider';
import { ProposalCard } from '../chat/ProposalCard';
import { DraftPanel } from './DraftPanel';
import { POOLS, draftOf } from './draft.fixtures';

/**
 * A Pools or bracket draft of a team Tournament names the teams that break a team rule or miss
 * data (slice 7a T14, Call 25), on the assistant page and on the chat's proposal card. The API
 * decides the names (`teamsBreakingRules`); null says "Team rules could not be checked", never silence;
 * `[]` (a Tournament with no rule, or no team breaking one) and no flag say nothing. It blocks
 * nothing: Apply and Confirm stay.
 */
const t = createTranslator(messages.en);
const noop = () => undefined;
const LINE = 'Teams that break a team rule or miss data: Lyon, Rennes.';
const NOT_CHECKED = 'Team rules could not be checked.';

type Flag = string[] | null | undefined;
const draft = (teamsBreakingRules: Flag) =>
  draftOf([POOLS], teamsBreakingRules === undefined ? {} : { teamsBreakingRules });

/** The status lines of a rendered tree, as the organiser reads them. */
function statusLines(tree: React.ReactElement): string[] {
  const html = renderToStaticMarkup(<I18nProvider locale="en">{tree}</I18nProvider>);
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  return [...body.querySelectorAll('[role="status"]')].map((line) => line.textContent ?? '');
}

const panel = (flag: Flag) => (
  <DraftPanel
    draft={draft(flag)}
    busy={false}
    isReadOnly={false}
    onApply={noop}
    onReject={noop}
    t={t}
  />
);
const card = (flag: Flag) => (
  <ProposalCard proposal={draft(flag)} busy={false} onConfirm={noop} onReject={noop} t={t} />
);

describe.each([
  ['the assistant page', panel],
  ["the chat's proposal card", card],
])('a team Pools draft on %s', (_where, render) => {
  it('names the teams that break a team rule or miss data', () => {
    expect(statusLines(render(['Lyon', 'Rennes']))).toEqual([LINE]);
  });

  it('says the team rules were not checked when the API could not read them', () => {
    expect(statusLines(render(null))).toEqual([NOT_CHECKED]);
  });

  // Call 17 (pass 1): a Tournament with no rule looks as today.
  it.each([
    ['no team breaks a rule, or the Tournament holds none', []],
    ['the draft is not a team Tournament’s', undefined],
  ] as const)('says nothing when %s', (_story, flag) => {
    expect(statusLines(render(flag === undefined ? undefined : [...flag]))).toEqual([]);
  });
});
