'use client';

import { useState } from 'react';
import type { ApiResult } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import type { DrawCandidates, TeamDrawAnswer } from '@myclash/types/team-view';
import { Button, Modal } from '@myclash/ui';
import { successOutcome, type Outcome } from '@/components/PageAlert';
import { useWeaponOptions } from '@/hooks/useWeaponOptions';
import { previewOf, type DrawForm } from '../team-draw-form';
import { teamRefusal } from '../team-refusal';
import { useDrawCandidates, useDrawForm, useDrawPress, type DrawPress } from '../useTeamDraw';
import { DrawList, DrawNotice, DrawPreview } from './TeamDrawList';

type Translate = ReturnType<typeof useI18n>['t'];
type Mode = DrawForm['mode'];

/**
 * The weapon the list is sorted by. Another weapon reads the list again in its rating order: when
 * the organiser had moved someone, the dialog asks first, in itself (no dialog over a dialog).
 */
function WeaponPicker(props: {
  list: DrawCandidates;
  movedByHand: boolean;
  onPick: (weapon: string) => void;
  t: Translate;
}) {
  const { list, t } = props;
  const options = useWeaponOptions();
  const [asking, setAsking] = useState<string | null>(null);
  const pick = (weapon: string) => (props.movedByHand ? setAsking(weapon) : props.onPick(weapon));
  return (
    <div className="space-y-2">
      <label className="flex flex-wrap items-center gap-2 text-sm text-foreground">
        {t('organizer.teams.draw.weapon')}
        <select
          className="rounded-md border border-border bg-surface px-2 py-1 text-sm"
          value={list.weapon ?? ''}
          onChange={(e) => pick(e.target.value)}
        >
          {list.weapon === null && (
            <option value="" disabled>
              {t('organizer.teams.draw.noWeaponOption')}
            </option>
          )}
          {options.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {asking !== null && (
        <ResetQuestion
          weapon={asking}
          t={t}
          onAnswer={(yes) => {
            if (yes) props.onPick(asking);
            setAsking(null);
          }}
        />
      )}
    </div>
  );
}

/** "Sorting by Rapier puts the list back in rating order": yes, or keep the order moved by hand. */
function ResetQuestion(props: { weapon: string; t: Translate; onAnswer: (yes: boolean) => void }) {
  const { t } = props;
  return (
    <div role="alert" className="space-y-2 rounded-md border border-warning p-3 text-sm">
      <p>{t('organizer.teams.draw.resetBody', { weapon: props.weapon })}</p>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => props.onAnswer(true)}>
          {t('organizer.teams.draw.resetYes')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => props.onAnswer(false)}>
          {t('organizer.teams.draw.resetNo')}
        </Button>
      </div>
    </div>
  );
}

/** "At random" or "By order". */
function ModeChoice(props: { mode: Mode; onMode: (mode: Mode) => void; t: Translate }) {
  const { mode, t } = props;
  return (
    <fieldset className="flex flex-wrap gap-4 text-sm text-foreground">
      <legend className="sr-only">{t('organizer.teams.draw.modeLegend')}</legend>
      {(['random', 'order'] as const).map((value) => (
        <label key={value} className="flex items-center gap-2">
          <input
            type="radio"
            name="team-draw-mode"
            value={value}
            checked={mode === value}
            onChange={() => props.onMode(value)}
          />
          {t(value === 'random' ? 'organizer.teams.draw.random' : 'organizer.teams.draw.byOrder')}
        </label>
      ))}
    </fieldset>
  );
}

/** A refused read or draw, said in the reader's words. */
function Refusals(props: { lines: Array<string | null> }) {
  return (
    <>
      {props.lines.flatMap((line, at) =>
        line
          ? [
              <p key={at} role="alert" className="text-sm font-medium text-danger">
                {line}
              </p>,
            ]
          : [],
      )}
    </>
  );
}

/** A failed read of the list, in words. */
function readRefusal(answer: ApiResult<DrawCandidates> | null, t: Translate): string | null {
  if (answer === null || answer.ok) return null;
  return teamRefusal(answer, t, t('organizer.teams.draw.loadError'));
}

export interface TeamDrawDialogProps {
  tournamentId: string;
  draw: DrawPress;
  onClose: () => void;
  /** The draw taken: its answer, and the names of the people left out, in order. */
  onDrawn: (answer: TeamDrawAnswer, leftOut: string[]) => void;
}

/**
 * "Draw teams" (slice 5, D15, D16): the Persons of the Event on no team, ticked, sorted by rating in
 * a weapon and moved by hand, then dealt into teams of the Tournament's size, at random or in the
 * order shown. "Draw" waits for one whole team. A drawn team that breaks a team rule is made, and
 * the Teams list marks it.
 */
export function TeamDrawDialog(props: TeamDrawDialogProps) {
  const { t } = useI18n();
  const [weapon, setWeapon] = useState<string | null>(null);
  const answer = useDrawCandidates(props.tournamentId, weapon);
  const list = answer?.ok ? answer.data : null;
  const draft = useDrawForm(list);
  const press = useDrawPress(props.draw, props.onDrawn, list, draft.form);
  const teams = list ? previewOf(draft.form, list.size).teams : 0;
  return (
    <Modal
      open
      onClose={props.onClose}
      busy={press.busy}
      size="xl"
      title={t('organizer.teams.draw.title')}
      description={list?.size ? t('organizer.teams.draw.intro', { size: list.size }) : undefined}
      footer={
        <>
          <Button variant="outline" onClick={props.onClose} disabled={press.busy}>
            {t('actions.cancel')}
          </Button>
          <Button
            onClick={() => void press.send()}
            disabled={teams < 1 || press.busy}
            loading={press.busy}
          >
            {t('organizer.teams.draw.draw')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Refusals lines={[readRefusal(answer, t), press.refused]} />
        {list && (
          <>
            <DrawNotice list={list} t={t} />
            <div className="flex flex-wrap items-start justify-between gap-4">
              <ModeChoice mode={draft.form.mode} onMode={draft.setMode} t={t} />
              <WeaponPicker list={list} movedByHand={draft.movedByHand} onPick={setWeapon} t={t} />
            </div>
            <DrawPreview form={draft.form} size={list.size} t={t} />
            <DrawList list={list} draft={draft} t={t} />
          </>
        )}
      </div>
    </Modal>
  );
}

/**
 * "Draw teams" on the Teams panel: the dialog, open or not. A taken draw closes it and says how many
 * teams were made and who stays out, by name (the press read the list again).
 */
export function useDrawTeams(
  tournamentId: string,
  teams: { draw: DrawPress },
  say: (outcome: Outcome) => void,
) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const onDrawn = (answer: TeamDrawAnswer, leftOut: string[]) => {
    setOpen(false);
    const done = t('organizer.teams.draw.done', { count: answer.teamIds.length });
    const names = leftOut.join(', ');
    const out = leftOut.length ? ` ${t('organizer.teams.draw.leftOut', { names })}` : '';
    say(successOutcome(`${done}${out}`));
  };
  const dialog = open ? (
    <TeamDrawDialog
      tournamentId={tournamentId}
      draw={teams.draw}
      onClose={() => setOpen(false)}
      onDrawn={onDrawn}
    />
  ) : null;
  return { open: () => setOpen(true), dialog };
}
