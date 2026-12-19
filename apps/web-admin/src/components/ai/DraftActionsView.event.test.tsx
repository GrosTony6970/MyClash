import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's Event drafts (slice S3): Marie asked Claude to move the Lyon Open a week and make it a
 * club Event, then to publish it. The history shows each draft in her language, each setting as it
 * was when the draft was made and as the draft sets it.
 */
const lines = (locale: 'en' | 'fr', actions: ReadableDraftAction[]) =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={actions} />
    </I18nProvider>,
  );

const SETTINGS: ReadableDraftAction[] = [
  {
    kind: 'update_event',
    changes: [
      { field: 'startDate', before: '2027-02-13', after: '2027-02-20' },
      { field: 'city', before: 'Lyon', after: null },
      { field: 'eventKind', before: 'standard', after: 'club' },
      { field: 'photoMode', before: 'off', after: 'live' },
    ],
    recomputesLeagues: true,
  },
];

describe("DraftActionsView, Claude's Event drafts", () => {
  it('words each setting before and after, and the league recompute, in EN', () => {
    const html = lines('en', SETTINGS);
    expect(html).toContain('Change the Event&#x27;s settings');
    expect(html).toContain('first day: 13 Feb 2027 → 20 Feb 2027');
    expect(html).toContain('city: Lyon → —');
    expect(html).toContain('kind: Standard event → Club event');
    expect(html).toContain('photos: Off → Live');
    expect(html).toContain('league rankings will be recomputed');
  });

  it('words them in FR', () => {
    const html = lines('fr', SETTINGS);
    expect(html).toContain('premier jour : 13 févr. 2027 → 20 févr. 2027');
    expect(html).toContain('ville : Lyon → —');
    expect(html).toContain('type : Événement standard → Événement de club');
    expect(html).toContain('les classements de ligue seront recalculés');
  });

  it('words a value the API could not word as unknown, never as no value', () => {
    const unknown: ReadableDraftAction[] = [
      {
        kind: 'update_event',
        changes: [
          { field: 'country', before: { unknown: true }, after: null },
          { field: 'photoMode', before: 'off', after: { unknown: true } },
        ],
        recomputesLeagues: false,
      },
    ];
    expect(lines('en', unknown)).toContain('country: (unknown) → —');
    expect(lines('en', unknown)).toContain('photos: Off → (unknown)');
    expect(lines('fr', unknown)).toContain('pays : (inconnu) → —');
  });

  it('says nothing of leagues when the kind stays rated or unrated', () => {
    const html = lines('en', [
      { ...SETTINGS[0]!, recomputesLeagues: false } as ReadableDraftAction,
    ]);
    expect(html).not.toContain('league');
  });

  it('says who a publish tells, and that a return to draft hides the public pages', () => {
    const publish = (announces: boolean): ReadableDraftAction[] => [
      { kind: 'set_event_status', status: 'published', announces },
    ];
    expect(lines('en', publish(true))).toContain(
      'Publish the Event: its public pages appear — the club&#x27;s followers are told',
    );
    expect(lines('en', publish(false))).toContain('— nobody is told');
    expect(lines('fr', publish(true))).toContain('les abonnés du club sont prévenus');
    expect(
      lines('en', [{ kind: 'set_event_status', status: 'draft', announces: false }]),
    ).toContain('Put the Event back to draft: its public pages disappear');
  });
});
