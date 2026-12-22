'use client';

import { apiRequest, failureMessage } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { seatWeaponOf, type SeatWeapons } from '@myclash/types/seat-weapons';
import type { TeamMemberWire } from '@myclash/types/team-view';
import { Button, FormField, StatusBadge } from '@myclash/ui';
import { useParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { getPublicApiUrl } from '@/lib/api-url';
import { personName, type EventPerson } from '@/lib/event-person-search';
import {
  formUnprotected,
  memberCandidates,
  placeUnprotected,
  reserveFits,
  seatSize,
  shownSeats,
  withCaptain,
  withMember,
  withoutMember,
  type MemberCandidate,
  type Team,
  type TeamForm,
} from '../team-form';
import { SeatWeapon } from './SeatWeapon';
import { EYEBROW } from './TeamFields';

const apiUrl = getPublicApiUrl();

/** The Event's people, read when the picker first opens, and again after a failed read. */
function useEventPeople(eventId: string) {
  const { t } = useI18n();
  const [people, setPeople] = useState<EventPerson[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(false);
  function load() {
    if (asked.current) return;
    asked.current = true;
    setError(null);
    void apiRequest<EventPerson[]>(apiUrl, `/api/v1/events/${eventId}/persons`).then((r) => {
      if (r.ok) {
        setPeople(r.data);
      } else {
        asked.current = false;
        setError(failureMessage(r, t, t('organizer.workshopsPage.add.peopleFailed')));
      }
    });
  }
  return { people, error, load };
}

/**
 * The picker, open on one place at a time: a seat by its number, or the Reserves (null). A pick
 * names the Person there and closes it. Closed, it gives the focus back to the button that opened
 * it (`from`): a seat's button stays the same element, Add then Remove, so the focus lands on it.
 * It is open for the team it was opened on (`target.loaded`): once a refused save replaces that team,
 * the place may be somebody's, and a pick there would name two people on one seat.
 */
function useMemberPicker({ loaded, teams, form, onChange }: TeamMembersProps) {
  const { eventId } = useParams<{ eventId: string }>();
  const people = useEventPeople(eventId);
  const [target, setTarget] = useState<{ position: number | null; loaded: Team } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = (position: number | null, from: HTMLElement) => {
    opener.current = from;
    people.load();
    setTarget({ position, loaded });
  };
  const close = () => {
    setTarget(null);
    opener.current?.focus();
  };
  const pickerAt = (position: number | null) =>
    target?.loaded === loaded && target.position === position ? (
      <PersonPicker
        people={people.people}
        error={people.error}
        candidates={(query) => memberCandidates(people.people ?? [], form, teams, loaded.id, query)}
        onPick={(person) => {
          onChange(withMember(form, person, position));
          close();
        }}
        onClose={close}
      />
    ) : null;
  return { open, pickerAt };
}

interface TeamMembersProps {
  /** The team as the dialog loaded it: the seats are numbered by its size when none is typed. */
  loaded: Team;
  /** The Tournament's teams as the list holds them now: a member of another one is not picked. */
  teams: readonly Team[];
  form: TeamForm;
  onChange: (form: TeamForm) => void;
  /** The Tournament's weapon label per number (slice 7c): each seat shows its own. */
  weapons: SeatWeapons;
}

/**
 * An existing team's members (slice 1c-2a): a Person of the Event on each seat or none, the
 * Reserves, and one captain among them. A place rule 8 cannot see is marked "Not protected".
 * A seat above the size stays shown while it is named: the server refuses the smaller size until
 * it is emptied (ruling 1115). Seats and Reserves are at most 10 together.
 */
export function TeamMembers(props: TeamMembersProps) {
  const { loaded, form, onChange } = props;
  const { t } = useI18n();
  const size = seatSize(form.size, loaded.size);
  const { open, pickerAt } = useMemberPicker(props);
  const seats = Array.from({ length: shownSeats(form, size) }, (_, i) => i + 1);
  const holder = (n: number) => form.members.find((m) => m.position === n);
  const reserves = form.members.filter((m) => m.position === null);
  const remove = (member: TeamMemberWire) => onChange(withoutMember(form, member.personId));
  return (
    <div className="space-y-4">
      <MemberList title={t('organizer.teams.seats')} testId="team-seats" ordered>
        {seats.map((n) => (
          <MemberRow
            key={n}
            label={t('organizer.teams.seat', { n })}
            weapon={seatWeaponOf(props.weapons, n)}
            member={holder(n)}
            aboveSize={n > size}
            onAdd={(from) => open(n, from)}
            onRemove={remove}
          >
            {pickerAt(n)}
          </MemberRow>
        ))}
      </MemberList>
      <MemberList title={t('organizer.teams.reserves')} testId="team-reserves">
        {reserves.map((m) => (
          <MemberRow key={m.personId} member={m} aboveSize={false} onRemove={remove} />
        ))}
      </MemberList>
      <AddReserve fits={reserveFits(form, size)} onAdd={(from) => open(null, from)} />
      {pickerAt(null)}
      <CaptainField form={form} onChange={onChange} />
      {formUnprotected(form, size) && (
        <p className="text-xs text-foreground-secondary">{t('organizer.teams.notProtectedHelp')}</p>
      )}
    </div>
  );
}

/**
 * "Add a reserve", off once seats and Reserves make 10 (ruling 1115). Off, it stays in the tab
 * order, and says why in words beside it, which a screen reader reads with the button.
 */
function AddReserve({ fits, onAdd }: { fits: boolean; onAdd: (from: HTMLElement) => void }) {
  const { t } = useI18n();
  const why = useId();
  return (
    <div className="space-y-1">
      <Button
        variant="outline"
        size="sm"
        aria-disabled={!fits || undefined}
        aria-describedby={fits ? undefined : why}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
        onClick={(e) => fits && onAdd(e.currentTarget)}
      >
        {t('organizer.teams.addReserve')}
      </Button>
      {!fits && (
        <p id={why} className="text-xs text-foreground-secondary">
          {t('organizer.teams.refusal.membersCap')}
        </p>
      )}
    </div>
  );
}

function MemberList(props: {
  title: string;
  testId: string;
  ordered?: boolean;
  children: ReactNode;
}) {
  const List = props.ordered ? 'ol' : 'ul';
  return (
    <section className="space-y-1">
      <p className={EYEBROW}>{props.title}</p>
      <List className="space-y-1" data-testid={props.testId}>
        {props.children}
      </List>
    </section>
  );
}

interface MemberRowProps {
  /** The seat's label; none for a Reserve. */
  label?: string;
  /** The seat's weapon label; none for a Reserve: she has no number until she fights. */
  weapon?: string | null;
  member: TeamMemberWire | undefined;
  aboveSize: boolean;
  /** Opens the picker on this seat, from the button pressed. */
  onAdd?: (from: HTMLElement) => void;
  onRemove: (member: TeamMemberWire) => void;
  /** The picker, open on this seat. */
  children?: ReactNode;
}

/** The name a screen reader says for a row's button: the seat, and the Person on Remove. */
function rowButtonName(
  t: ReturnType<typeof useI18n>['t'],
  label?: string,
  member?: TeamMemberWire,
) {
  if (!member) return label ? t('organizer.teams.addToSeat', { seat: label }) : undefined;
  return label
    ? t('organizer.teams.removeFromSeat', { name: member.name, seat: label })
    : t('organizer.teams.removeReserve', { name: member.name });
}

/**
 * A seat or a Reserve: who holds it, its marks, and Remove, or Add for an empty seat. One button,
 * the same element either way: the picker gives the focus back to it after a pick.
 */
function MemberRow(props: MemberRowProps) {
  const { label, weapon, member, aboveSize, onAdd, onRemove, children } = props;
  const { t } = useI18n();
  const add = !member && !aboveSize ? onAdd : undefined;
  return (
    <li className="space-y-2 rounded-md border border-border bg-background px-3 py-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {label && <span className="text-xs text-foreground-secondary">{label}</span>}
        <SeatWeapon name={weapon ?? null} />
        {member && <span className="font-semibold text-foreground">{member.name}</span>}
        {member && aboveSize && (
          <span className="text-xs font-semibold text-warning">
            {t('organizer.teams.aboveSize')}
          </span>
        )}
        {/* The blue chip: a note, not a verdict, as UncheckedFightersNotice. */}
        {placeUnprotected(member, aboveSize) && (
          <StatusBadge semantic="ready" size="sm">
            {t('organizer.teams.notProtected')}
          </StatusBadge>
        )}
        <span className="ml-auto">
          {(member || add) && (
            <Button
              variant="outline"
              size="sm"
              aria-label={rowButtonName(t, label, member)}
              onClick={(e) => (member ? onRemove(member) : add?.(e.currentTarget))}
            >
              {member ? t('actions.remove') : t('actions.add')}
            </Button>
          )}
        </span>
      </div>
      {children}
    </li>
  );
}

interface PersonPickerProps {
  /** The Event's people; null until read. */
  people: EventPerson[] | null;
  error: string | null;
  candidates: (query: string) => MemberCandidate[];
  onPick: PickPerson;
  onClose: () => void;
}

type PickPerson = (person: EventPerson) => void;

/**
 * A search over the Event's people, which takes the focus when it opens. A member of another team
 * is listed with it, not picked: still reached by keyboard, so "Already on {team}" is read out.
 */
function PersonPicker({ people, error, candidates, onPick, onClose }: PersonPickerProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => box.current?.querySelector<HTMLInputElement>('input')?.focus(), []);
  const found = candidates(query);
  return (
    <div ref={box} className="space-y-2" data-testid="team-person-picker">
      <FormField
        type="search"
        label={t('organizer.workshopsPage.add.searchLabel')}
        data-testid="team-person-search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {query.trim() && people && found.length === 0 && (
        <p className="text-sm text-muted">{t('organizer.workshopsPage.add.noMatch')}</p>
      )}
      <ul className="space-y-1">
        {found.map((candidate) => (
          <li key={candidate.person.id}>
            <Candidate candidate={candidate} onPick={onPick} />
          </li>
        ))}
      </ul>
      <Button variant="outline" size="sm" onClick={onClose}>
        {t('actions.close')}
      </Button>
    </div>
  );
}

/** One Person offered; a member of another team is off (`aria-disabled`), never disabled. */
function Candidate({ candidate, onPick }: { candidate: MemberCandidate; onPick: PickPerson }) {
  const { t } = useI18n();
  const { person, team } = candidate;
  return (
    <button
      type="button"
      aria-disabled={team !== null || undefined}
      onClick={() => team === null && onPick(person)}
      className="w-full rounded-md border border-border bg-surface px-3 py-1.5 text-left text-sm text-foreground hover:bg-background aria-disabled:cursor-not-allowed aria-disabled:bg-background"
    >
      {personName(person)}
      {person.clubLabel && (
        <span className="ml-2 text-xs text-foreground-secondary">{person.clubLabel}</span>
      )}
      {team && (
        <span className="ml-2 text-xs text-foreground-secondary">
          {t('organizer.teams.onTeam', { team })}
        </span>
      )}
    </button>
  );
}

/** The one captain, among the named members, or none (call 6). */
function CaptainField({ form, onChange }: { form: TeamForm; onChange: (form: TeamForm) => void }) {
  const { t } = useI18n();
  return (
    <FormField label={t('organizer.teams.captain')}>
      {(control) => (
        <select
          {...control}
          data-testid="team-captain"
          value={form.members.find((m) => m.captain)?.personId ?? ''}
          onChange={(e) => onChange(withCaptain(form, e.target.value || null))}
          className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
        >
          <option value="">{t('organizer.teams.captainNone')}</option>
          {form.members.map((m) => (
            <option key={m.personId} value={m.personId}>
              {m.name}
            </option>
          ))}
        </select>
      )}
    </FormField>
  );
}
