'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { Button, Modal } from '@myclash/ui';
import { useState } from 'react';
import { PageAlert, errorOutcome } from '@/components/PageAlert';
import { formOf, type Team, type TeamForm } from '../team-form';
import type { TeamSave, TeamWrite } from '../useTeams';
import { SeatList, TeamFields } from './TeamFields';
import { TeamLogoField } from './TeamLogoField';
import { TeamMembers } from './TeamMembers';

interface TeamDialogProps {
  /** The team to edit, as the list now holds it; null for a new one. */
  team: Team | null;
  /** The Tournament's teams, as the list now holds them: the picker marks another team's members. */
  teams: readonly Team[];
  /** The Tournament's default team size: a new team's size starts there. */
  defaultSize: number | null;
  onClose: () => void;
  /**
   * Sends the form, with the team as the dialog loaded it (null for a new one); the dialog closes
   * once it is taken.
   */
  onSubmit: (form: TeamForm, loaded: Team | null) => Promise<TeamSave>;
  /** An existing team's logo writes; none for a new team, which takes its logo once it exists. */
  onLogo:
    { upload: (file: File) => Promise<TeamWrite>; remove: () => Promise<TeamWrite> } | undefined;
  /** Words a refused write; `ofTeam` for a write on an existing team (its 404: the team is gone). */
  refusalOf: (write: TeamSave, ofTeam: boolean) => string | null;
}

/**
 * Create or edit a team: name, size, colour, seed, its seats, and an existing team's members and
 * logo. A new team shows its numbered empty seats: it names its members once it exists, as it
 * takes its logo (call 22). A refusal stays in the dialog, in words, with the form as typed.
 *
 * `loaded` is the team as the dialog opened it, replaced only by a members write it had taken. A
 * save is compared with it, never with `team`: the list behind the dialog is read again while it is
 * open (a logo upload, another write), and that is not what was edited.
 */
export function TeamDialog(props: TeamDialogProps) {
  const { team, teams, defaultSize, onClose, onSubmit, onLogo, refusalOf } = props;
  const { t } = useI18n();
  const [form, setForm] = useState<TeamForm>(() => formOf(team, defaultSize));
  const [loaded, setLoaded] = useState<Team | null>(team);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    const done = await onSubmit(form, loaded);
    setBusy(false);
    if (!done.ok && 'membersSaved' in done) setLoaded(done.membersSaved);
    if (done.ok) onClose();
    else setRefusal(refusalOf(done, loaded !== null));
  }

  const footer = (
    <>
      <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>
        {t('actions.cancel')}
      </Button>
      <Button size="sm" onClick={() => void submit()} disabled={busy || !form.name.trim()}>
        {team ? t('actions.save') : t('actions.add')}
      </Button>
    </>
  );
  const title = team
    ? t('organizer.teams.editTitle', { name: team.name })
    : t('organizer.teams.createTitle');
  return (
    <Modal open onClose={onClose} busy={busy} title={title} footer={footer}>
      <div className="space-y-4">
        <TeamFields form={form} onChange={setForm} />
        <Seats loaded={loaded} teams={teams} form={form} onChange={setForm} />
        {team && onLogo && (
          <TeamLogoField
            name={team.name}
            logoUrl={team.logoUrl}
            readOnly={busy}
            onUpload={onLogo.upload}
            onRemove={onLogo.remove}
            onRefused={(r) => setRefusal(typeof r === 'string' ? t(r) : refusalOf(r, true))}
          />
        )}
        <PageAlert outcome={refusal ? errorOutcome(refusal) : null} />
      </div>
    </Modal>
  );
}

interface SeatsProps {
  loaded: Team | null;
  teams: readonly Team[];
  form: TeamForm;
  onChange: (form: TeamForm) => void;
}

/** An existing team's members, edited; a new team's numbered empty seats (call 22). */
function Seats({ loaded, teams, form, onChange }: SeatsProps) {
  if (!loaded) return <SeatList size={form.size} />;
  return <TeamMembers loaded={loaded} teams={teams} form={form} onChange={onChange} />;
}
