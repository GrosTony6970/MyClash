'use client';

import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type { EntrantKind } from './entrant-kind';

const KINDS: readonly EntrantKind[] = ['individual', 'team'];
const LABEL_KEYS: Record<EntrantKind, string> = {
  individual: 'organizer.tournaments.kind.individual',
  team: 'organizer.tournaments.kind.team',
};

interface TeamFieldsProps {
  /** The size field's text: blank is no default size. */
  teamDefaultSize: string;
  onTeamDefaultSize: (text: string) => void;
  /** Each team's Order entered blind at the Start of a bout. */
  blindLineUp: boolean;
  onBlindLineUp: (on: boolean) => void;
  /** The page's saves are closed (an archived Event, or a reader below admin). */
  disabled?: boolean;
}

interface EntrantKindFieldProps extends TeamFieldsProps {
  kind: EntrantKind;
  onKind: (kind: EntrantKind) => void;
  /** The Tournament holds an entrant: its kind can no longer change. */
  fixed: boolean;
}

/**
 * The first choice of a Tournament: individual Fighters or teams, and a team Tournament's default
 * team size and blind line-up. Shared by the creator's first step and the settings Tournament tab. Once the
 * Tournament holds an entrant the database refuses a change of kind, so the choice is closed here
 * with the reason, and its value is not sent; the team fields stay open, and their values are still
 * sent.
 */
export function EntrantKindField(props: EntrantKindFieldProps) {
  const { kind, onKind, fixed, disabled = false } = props;
  const { t } = useI18n();
  return (
    <fieldset className="space-y-2" data-testid="entrant-kind">
      <legend className="text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.kind.legend')}
      </legend>
      <div className="flex flex-wrap gap-4">
        {KINDS.map((option) => (
          <label key={option} className="inline-flex items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name="entrant-kind"
              value={option}
              checked={kind === option}
              onChange={() => onKind(option)}
              disabled={fixed || disabled}
            />
            {t(LABEL_KEYS[option])}
          </label>
        ))}
      </div>
      {fixed && <p className="text-xs text-muted">{t('organizer.tournaments.kind.fixed')}</p>}
      {kind === 'team' && (
        <TeamFields
          teamDefaultSize={props.teamDefaultSize}
          onTeamDefaultSize={props.onTeamDefaultSize}
          blindLineUp={props.blindLineUp}
          onBlindLineUp={props.onBlindLineUp}
          disabled={disabled}
        />
      )}
    </fieldset>
  );
}

/** What a team Tournament alone has: its default team size and its blind line-up. */
function TeamFields(props: TeamFieldsProps) {
  const { teamDefaultSize, onTeamDefaultSize, blindLineUp, onBlindLineUp, disabled } = props;
  const { t } = useI18n();
  const helpId = useId();
  return (
    <>
      <label className="block">
        <span className="block text-xs font-medium text-foreground-secondary mb-1">
          {t('organizer.tournaments.kind.teamDefaultSize')}
        </span>
        <input
          type="number"
          min={1}
          max={10}
          value={teamDefaultSize}
          onChange={(e) => onTeamDefaultSize(e.target.value)}
          disabled={disabled}
          data-testid="team-default-size"
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        />
      </label>
      <p className="mt-1 text-xs text-muted">
        {t('organizer.tournaments.kind.teamDefaultSizeHelp')}
      </p>
      <div>
        <label className="inline-flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            checked={blindLineUp}
            onChange={(e) => onBlindLineUp(e.target.checked)}
            disabled={disabled}
            aria-describedby={helpId}
            data-testid="blind-line-up"
          />
          {t('organizer.tournaments.kind.blindLineUp')}
        </label>
        <p id={helpId} className="text-xs text-muted">
          {t('organizer.tournaments.kind.blindLineUpHelp')}
        </p>
      </div>
      <p className="text-xs text-muted">{t('organizer.tournaments.kind.forfeitNotForTeams')}</p>
    </>
  );
}
