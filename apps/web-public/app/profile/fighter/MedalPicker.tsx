'use client';

import { useId, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type { MedalProposal } from '@myclash/types/medal-proposals';
import { Button, Modal, StatusBadge } from '@myclash/ui';
import { medalGlyph } from '@/lib/weapon-stats';
import { alreadyOnProfile, startsTicked } from './medal-proposals';
import type { MedalFormRow } from './profile-form';

export interface Weapon {
  id: string;
  name: string;
}

const RANK_KEYS: Record<MedalProposal['rank'], string> = {
  1: 'publicApp.fighterProfile.medalRankGold',
  2: 'publicApp.fighterProfile.medalRankSilver',
  3: 'publicApp.fighterProfile.medalRankBronze',
};

/**
 * The medals read on the Fighter's HEMA Ratings page, one heading for each year. It sends nothing:
 * `onAdd` gets the ticked ones, and the profile's own Save stores them. An imported medal looks like
 * a typed one, and no word here calls it checked: the number is the Fighter's own word.
 */
export function MedalPicker({
  proposals,
  rows,
  weapons,
  onAdd,
  onClose,
  returnFocus,
}: {
  proposals: MedalProposal[];
  rows: MedalFormRow[];
  weapons: Weapon[];
  onAdd: (rows: MedalFormRow[]) => void;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useI18n();
  const { lines, chosen, toggle, pick } = useLines(proposals, rows);
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      returnFocus={returnFocus}
      title={t('publicApp.fighterProfile.look.title')}
      description={t('publicApp.fighterProfile.look.hint')}
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <AddButton count={chosen.length} onClick={() => onAdd(chosen)} />
        </>
      }
    >
      <MedalYears lines={lines} weapons={weapons} onToggle={toggle} onPick={pick} />
    </Modal>
  );
}

interface Line {
  proposal: MedalProposal;
  /** The page's weapon, else the one she picked; empty until she does. */
  weapon: string;
  already: boolean;
  ticked: boolean;
}

/** The lines as they stand now. A tick counts only on a line that has a weapon and is not on the profile. */
function useLines(proposals: MedalProposal[], rows: MedalFormRow[]) {
  const [ticks, setTicks] = useState<ReadonlySet<string>>(
    () => new Set(proposals.filter(startsTicked).map((proposal) => proposal.key)),
  );
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({});
  const onProfile = alreadyOnProfile(proposals, rows, picked);

  const lines = proposals.map((proposal): Line => {
    const weapon = proposal.weapon ?? picked[proposal.key] ?? '';
    const already = onProfile.has(proposal.key);
    return { proposal, weapon, already, ticked: ticks.has(proposal.key) && !!weapon && !already };
  });
  const chosen = lines
    .filter((line) => line.ticked)
    .map(({ proposal: { competition, year, rank }, weapon }): MedalFormRow => {
      return { competition, year: String(year), rank, weapon };
    });
  const toggle = (key: string) =>
    setTicks((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const pick = (key: string, weapon: string) =>
    setPicked((current) => ({ ...current, [key]: weapon }));
  return { lines, chosen, toggle, pick };
}

function MedalYears({
  lines,
  weapons,
  onToggle,
  onPick,
}: {
  lines: Line[];
  weapons: Weapon[];
  onToggle: (key: string) => void;
  onPick: (key: string, weapon: string) => void;
}) {
  const years = [...new Set(lines.map((line) => line.proposal.year))];
  return years.map((year) => (
    <section key={year} className="mb-4 last:mb-0">
      <h3 className="text-base font-semibold text-foreground">{year}</h3>
      <ul className="divide-y divide-border">
        {lines
          .filter((line) => line.proposal.year === year)
          .map((line) => (
            <MedalLine
              key={line.proposal.key}
              {...line}
              weapons={weapons}
              onToggle={() => onToggle(line.proposal.key)}
              onPick={(weapon) => onPick(line.proposal.key, weapon)}
            />
          ))}
      </ul>
    </section>
  ));
}

function AddButton({ count, onClick }: { count: number; onClick: () => void }) {
  const { t, locale } = useI18n();
  // French says "0 médaille" where English says "0 medals".
  const singular = new Intl.PluralRules(locale).select(count) === 'one';
  return (
    <Button size="sm" disabled={count === 0} onClick={onClick}>
      {singular
        ? t('publicApp.fighterProfile.look.addSingular', { count })
        : t('publicApp.fighterProfile.look.addPlural', { count })}
    </Button>
  );
}

function MedalLine({
  proposal,
  weapon,
  already,
  ticked,
  weapons,
  onToggle,
  onPick,
}: Line & { weapons: Weapon[]; onToggle: () => void; onPick: (weapon: string) => void }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <li className="flex items-start gap-3 py-3">
      <input
        id={id}
        type="checkbox"
        checked={ticked}
        disabled={!weapon || already}
        onChange={onToggle}
        aria-describedby={`${id}-why`}
        className="h-5 w-5 shrink-0 accent-accent"
      />
      <div className="min-w-0 flex-1">
        {/* The label is the name of the box: it holds the year and the picked weapon for those who
            cannot see the heading and the select. */}
        <label id={`${id}-name`} htmlFor={id} className="block break-words text-sm text-foreground">
          <span aria-hidden="true">{medalGlyph(proposal.rank)} </span>
          {t(RANK_KEYS[proposal.rank])}
          {' · '}
          <span className="font-semibold">{proposal.competition}</span>
          <span className="sr-only">{` · ${proposal.year}`}</span>
          {weapon && <span className={proposal.weapon ? '' : 'sr-only'}>{` · ${weapon}`}</span>}
        </label>
        <WhyProposed id={`${id}-why`} proposal={proposal} already={already} />
        {proposal.weapon === null && (
          <WeaponPick
            id={id}
            division={proposal.division}
            value={weapon}
            weapons={weapons}
            onPick={onPick}
          />
        )}
      </div>
    </li>
  );
}

/** The bout the medal is read from, as the organiser wrote it, and what she must know before a tick. */
function WhyProposed({
  id,
  proposal,
  already,
}: {
  id: string;
  proposal: MedalProposal;
  already: boolean;
}) {
  const { t } = useI18n();
  const { stage, outcome, rank, sure, mayCountFromMyClash } = proposal;
  const bout = `${stage} — ${outcome}`;
  // A bronze can also rest on a won "Final": only a lost bout says that no bronze match was listed.
  const noBronzeMatch = rank === 3 && outcome === 'LOSS';
  return (
    <div id={id} className="mt-0.5">
      <p className="break-words text-xs text-muted">
        {noBronzeMatch ? `${bout}. ${t('publicApp.fighterProfile.look.noBronzeMatch')}` : bout}
      </p>
      <div className="flex flex-wrap gap-1.5 pt-1 empty:hidden">
        {already && (
          <StatusBadge semantic="pending" size="sm">
            {t('publicApp.fighterProfile.look.already')}
          </StatusBadge>
        )}
        {!already && !sure && (
          <StatusBadge semantic="paused" size="sm">
            {t('publicApp.fighterProfile.look.check')}
          </StatusBadge>
        )}
        {!already && mayCountFromMyClash && (
          <StatusBadge semantic="pending" size="sm">
            {t('publicApp.fighterProfile.look.mayCount')}
          </StatusBadge>
        )}
      </div>
    </div>
  );
}

/** No weapon of the catalogue is linked to this Division: she reads its name and picks one. */
function WeaponPick({
  id,
  division,
  value,
  weapons,
  onPick,
}: {
  id: string;
  division: string;
  value: string;
  weapons: Weapon[];
  onPick: (weapon: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-2 text-xs">
      <span id={`${id}-weapon`} className="block break-words text-foreground-secondary">
        {`${t('publicApp.fighterProfile.medalWeaponLabel')} · ${division}`}
      </span>
      <select
        aria-labelledby={`${id}-weapon ${id}-name`}
        className="mt-1 w-full max-w-xs rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
        value={value}
        onChange={(event) => onPick(event.target.value)}
      >
        <option value="">{t('publicApp.fighterProfile.statsForWeapon')}</option>
        {weapons.map((weapon) => (
          <option key={weapon.id} value={weapon.name}>
            {weapon.name}
          </option>
        ))}
      </select>
    </div>
  );
}
