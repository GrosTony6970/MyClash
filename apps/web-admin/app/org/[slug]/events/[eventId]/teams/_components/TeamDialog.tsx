'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { Button, Modal } from '@myclash/ui';
import { useState } from 'react';
import type { ApiFailure } from '@myclash/api-client';
import type { SeatWeapons } from '@myclash/types/seat-weapons';
import type { TeamRuleKind } from '@myclash/types/team-rules';
import { PageAlert, errorOutcome } from '@/components/PageAlert';
import { findingLine } from '../composition-words';
import { formAfter, formOf, type Team, type TeamForm } from '../team-form';
import { compositionRefusal } from '../team-refusal';
import { teamAfter, type TeamSave, type TeamWrite } from '../useTeams';
import { SeatList, TeamFields } from './TeamFields';
import { TeamLogoField } from './TeamLogoField';
import { TeamMembers } from './TeamMembers';

type Translate = ReturnType<typeof useI18n>['t'];

interface TeamDialogProps {
  /** The team to edit, as the list now holds it; null for a new one. */
  team: Team | null;
  /** The Tournament's teams, as the list now holds them: the picker marks another team's members. */
  teams: readonly Team[];
  /** The Tournament's default team size: a new team's size starts there. */
  defaultSize: number | null;
  /** The Tournament's weapon label per number (slice 7c): each seat shows its own. */
  seatWeapons: SeatWeapons;
  onClose: () => void;
  /**
   * Sends the form, with the team as the dialog loaded it (null for a new one) and the kinds of
   * team rule accepted as they are ("Save and accept"); the dialog closes once it is taken.
   */
  onSubmit: (form: TeamForm, loaded: Team | null, accept?: TeamRuleKind[]) => Promise<TeamSave>;
  /** An existing team's logo writes; none for a new team, which takes its logo once it exists. */
  onLogo:
    { upload: (file: File) => Promise<TeamWrite>; remove: () => Promise<TeamWrite> } | undefined;
  /** Words a refused write; `ofTeam` for a write on an existing team (its 404: the team is gone). */
  refusalOf: (write: TeamSave, ofTeam: boolean) => string | null;
}

/**
 * What a refused write says, and the kinds "Save and accept" sends (none: no such button) for the
 * form those findings judged (`form`). An edit makes a new form, so the offer goes with it (Calls
 * 15, 34): an acceptance is only ever sent for the roster whose findings the organiser saw.
 */
interface Refused {
  text: string | null;
  accept?: TeamRuleKind[] | null;
  form?: TeamForm;
}

const titleOf = (team: Team | null, t: Translate) =>
  team ? t('organizer.teams.editTitle', { name: team.name }) : t('organizer.teams.createTitle');

/**
 * A refused save in words (slice 7a, Calls 15 and 36). A roster that breaks a team rule says so,
 * then each broken rule's line (`findingLine`, its members named from the form as typed). "Save
 * and accept" is offered on a members save (`ofTeam`) only, and only when the API says each of
 * those rules may be accepted: the web never decides it. A create is never offered it: it takes no
 * `accept`, and its size, the one rule it is judged on, is changed in this dialog.
 */
function refusedSave(
  failure: ApiFailure,
  said: string | null,
  form: TeamForm,
  ofTeam: boolean,
  t: Translate,
): Refused {
  const findings = compositionRefusal(failure);
  if (!findings?.length) return { text: said, accept: null };
  const lines = findings.map((finding) => findingLine(finding, form.members, t));
  const acceptable = ofTeam && findings.every((finding) => finding.acceptable);
  return {
    text: [t('organizer.teams.composition.refused'), ...lines].join(' '),
    accept: acceptable ? findings.map((finding) => finding.kind) : null,
    form,
  };
}

/**
 * The dialog's form and its save.
 *
 * `loaded` is the team as the dialog opened it, replaced only by a refused save: by the members write
 * it had taken before the refusal, or by the team of now when another organiser changed it
 * (`teamAfter`). The form follows it (`formAfter`). A save is compared with `loaded`, never with
 * `team`: the list behind the dialog is read again while it is open (a logo upload, another write), and
 * that is not what was edited. The fields are closed while a save is on its way (`busy`): the form its
 * answer replaces is the form it sent.
 */
function useTeamForm(props: TeamDialogProps) {
  const { team, defaultSize, onClose, onSubmit, refusalOf } = props;
  const { t } = useI18n();
  const [form, setForm] = useState<TeamForm>(() => formOf(team, defaultSize));
  const [loaded, setLoaded] = useState<Team | null>(team);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Refused | null>(null);

  async function submit(accept?: TeamRuleKind[]) {
    setBusy(true);
    const done = await onSubmit(form, loaded, accept);
    setBusy(false);
    if (done.ok) return onClose();
    const now = teamAfter(done);
    if (loaded && now) {
      setLoaded(now);
      setForm(formAfter(form, loaded, now));
    }
    const ofTeam = loaded !== null;
    setRefused(refusedSave(done.failure, refusalOf(done, ofTeam), form, ofTeam, t));
  }
  return { form, setForm, loaded, busy, refused, setRefused, submit };
}

/**
 * Create or edit a team: name, size, colour, seed, its seats, and an existing team's members and
 * logo. A new team shows its numbered empty seats: it names its members once it exists, as it
 * takes its logo (call 22). A refusal stays in the dialog, in words, with the form as typed.
 */
export function TeamDialog(props: TeamDialogProps) {
  const { team, teams, seatWeapons, onClose, onLogo, refusalOf } = props;
  const { t } = useI18n();
  const { form, setForm, loaded, busy, refused, setRefused, submit } = useTeamForm(props);

  const footer = (
    <DialogFooter
      busy={busy}
      isNew={!team}
      canSave={Boolean(form.name.trim())}
      accept={refused?.form === form ? (refused.accept ?? null) : null}
      onCancel={onClose}
      onSave={(accept) => void submit(accept)}
    />
  );
  return (
    <Modal open onClose={onClose} busy={busy} title={titleOf(team, t)} footer={footer}>
      <div className="space-y-4">
        <fieldset disabled={busy} className="min-w-0 space-y-4" data-testid="team-form">
          <TeamFields form={form} onChange={setForm} />
          <Seats
            loaded={loaded}
            teams={teams}
            form={form}
            onChange={setForm}
            weapons={seatWeapons}
          />
        </fieldset>
        {team && onLogo && (
          <TeamLogoField
            name={team.name}
            logoUrl={team.logoUrl}
            readOnly={busy}
            onUpload={onLogo.upload}
            onRemove={onLogo.remove}
            onRefused={(r) =>
              setRefused({ text: typeof r === 'string' ? t(r) : refusalOf(r, true) })
            }
          />
        )}
        <PageAlert outcome={refused?.text ? errorOutcome(refused.text) : null} />
      </div>
    </Modal>
  );
}

/** Cancel, "Save and accept" after a refusal that offers it (`accept`), and Save. */
function DialogFooter(props: {
  busy: boolean;
  isNew: boolean;
  canSave: boolean;
  accept: TeamRuleKind[] | null;
  onCancel: () => void;
  onSave: (accept?: TeamRuleKind[]) => void;
}) {
  const { busy, accept, onSave } = props;
  const { t } = useI18n();
  return (
    <>
      <Button variant="outline" size="sm" onClick={props.onCancel} disabled={busy}>
        {t('actions.cancel')}
      </Button>
      {accept && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => onSave(accept)}
          disabled={busy || !props.canSave}
        >
          {t('organizer.teams.composition.saveAndAccept')}
        </Button>
      )}
      <Button size="sm" onClick={() => onSave()} disabled={busy || !props.canSave}>
        {props.isNew ? t('actions.add') : t('actions.save')}
      </Button>
    </>
  );
}

interface SeatsProps {
  loaded: Team | null;
  teams: readonly Team[];
  form: TeamForm;
  onChange: (form: TeamForm) => void;
  weapons: SeatWeapons;
}

/**
 * An existing team's members, edited; a new team's numbered empty seats (call 22). Each seat with
 * its number's weapon label (slice 7c).
 */
function Seats({ loaded, teams, form, onChange, weapons }: SeatsProps) {
  if (!loaded) return <SeatList size={form.size} weapons={weapons} />;
  return (
    <TeamMembers loaded={loaded} teams={teams} form={form} onChange={onChange} weapons={weapons} />
  );
}
