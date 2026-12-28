'use client';

import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import {
  Avatar,
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  formatCountryName,
} from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { OPENING, OpensInto } from '@/components/OpensInto';
import { flagEmoji } from '@/lib/flag';
import {
  DEFAULT_DIRECTORY_FILTERS,
  directoryHref,
  toggleSort,
  type DirectoryFilters,
  type DirectorySort,
} from './directory-filters';
import {
  toFighterRowModels,
  type DirectoryApiFighter,
  type FighterRowModel,
} from './fighter-row-model';

type List = 'table' | 'cards';

/** The table shows from `md` up. */
const wide = () => matchMedia('(min-width: 48rem)');
const watchWidth = (changed: () => void) => {
  const watched = wide();
  watched.addEventListener('change', changed);
  return () => watched.removeEventListener('change', changed);
};

/**
 * Both lists are on the page and one is hidden, but one line alone may open into a fighter's page: the
 * line on screen has the pair's name, its twin has one that no page bears. When a window crosses `md` the
 * two swap names in one commit, and React's development build then logs "two <ViewTransition name=…>" by
 * mistake; production has no such check.
 */
function useOpeningId() {
  const shown = useSyncExternalStore<List | null>(
    watchWidth,
    () => (wide().matches ? 'table' : 'cards'),
    () => null,
  );
  return (list: List, slug: string) => (list === shown ? slug : `${slug}.${list}`);
}

/**
 * The directory rows: a real `<table>` at `md`+, cards below it.
 *
 * A client component because `Avatar` calls `useState`/`useEffect` and carries
 * no `'use client'` of its own, so a Server Component importing it throws
 * outright. The page above stays a server component and does the fetching.
 *
 * Both branches map over ONE row model (`fighter-row-model.ts`). `display:none`
 * removes the inactive branch from the accessibility tree, so nothing is
 * announced twice.
 */
export function FighterDirectoryTable({
  fighters,
  filters,
}: {
  fighters: DirectoryApiFighter[];
  /** `null`: the rows are a preview, in no order of the directory. */
  filters: DirectoryFilters | null;
}) {
  const { t, locale } = useI18n();
  const rows = toFighterRowModels(fighters);
  const openingId = useOpeningId();

  return (
    <>
      <div className="hidden md:block">
        <DesktopTable rows={rows} filters={filters} locale={locale} openingId={openingId} t={t} />
      </div>
      <ul className="flex flex-col gap-2 md:hidden">
        {rows.map((row) => (
          <li key={row.id}>
            <OpensInto kind="fighter" id={openingId('cards', row.slug)}>
              <FighterCard row={row} locale={locale} t={t} />
            </OpensInto>
          </li>
        ))}
      </ul>
    </>
  );
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * Sortable column header.
 *
 * `SortableHeader` from @myclash/ui is deliberately NOT used: its `onToggle`
 * drives local state and its companion `sortRows` sorts an in-memory array,
 * which on a paginated directory would reorder the 24 rows on screen and lie
 * about every other page. Sorting is server-side, so a header is a LINK — which
 * also makes a sorted view shareable and keeps it working without JavaScript.
 */
function SortLink({
  column,
  label,
  filters,
  t,
}: {
  column: DirectorySort;
  label: string;
  filters: DirectoryFilters | null;
  t: Translate;
}) {
  const active = filters?.sort === column;
  const ariaSort = active ? (filters.dir === 'asc' ? 'ascending' : 'descending') : 'none';

  return (
    <th scope="col" aria-sort={ariaSort} className="px-3 py-2 text-left">
      <Link
        href={directoryHref(
          filters ? toggleSort(filters, column) : { ...DEFAULT_DIRECTORY_FILTERS, sort: column },
        )}
        scroll={false}
        className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-muted transition-colors hover:text-foreground"
      >
        {label}
        <span aria-hidden="true" className={active ? 'text-accent' : 'opacity-0'}>
          {active && filters.dir === 'desc' ? '↓' : '↑'}
        </span>
        <span className="sr-only">
          {active && filters.dir === 'asc'
            ? t('publicApp.fighters.sortedAscending')
            : active
              ? t('publicApp.fighters.sortedDescending')
              : t('publicApp.fighters.sortBy', { column: label })}
        </span>
      </Link>
    </th>
  );
}

function CountryCell({ code, locale }: { code: string | null; locale: string }) {
  if (!code) return <span className="text-muted">{'—'}</span>;
  const flag = flagEmoji(code);
  return (
    <span className="inline-flex items-center gap-1.5">
      {flag && <span aria-hidden="true">{flag}</span>}
      <span>{formatCountryName(code, locale)}</span>
    </span>
  );
}

function WeaponList({ weapons }: { weapons: string[] }) {
  if (weapons.length === 0) return <span className="text-muted">{'—'}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {weapons.map((weapon) => (
        <span
          key={weapon}
          className="rounded border border-border px-1.5 py-0.5 text-xs text-foreground-secondary"
        >
          {weapon}
        </span>
      ))}
    </span>
  );
}

function BodyRow({ row, locale }: { row: FighterRowModel; locale: string }) {
  return (
    <DataTableRow>
      <DataTableCell>
        <Link
          href={row.href}
          transitionTypes={OPENING}
          className="inline-flex items-center gap-2 font-semibold text-foreground hover:text-accent hover:underline"
        >
          <Avatar name={row.initialsSource} src={row.photoUrl ?? undefined} size="sm" />
          <span className="min-w-0 truncate">{row.name}</span>
        </Link>
      </DataTableCell>
      <DataTableCell>
        {row.clubName === null ? (
          <span className="text-muted">{'—'}</span>
        ) : row.clubHref ? (
          <Link href={row.clubHref} className="text-foreground hover:text-accent hover:underline">
            {row.clubName}
          </Link>
        ) : (
          <span className="text-foreground">{row.clubName}</span>
        )}
      </DataTableCell>
      <DataTableCell>
        <CountryCell code={row.countryCode} locale={locale} />
      </DataTableCell>
      <DataTableCell>
        <WeaponList weapons={row.weapons} />
      </DataTableCell>
    </DataTableRow>
  );
}

/** Name, Club and Country sort; Weapons does not (it is a list, not a key). */
function HeaderRow({ filters, t }: { filters: DirectoryFilters | null; t: Translate }) {
  return (
    <DataTableHead>
      {(
        [
          ['name', 'publicApp.fighters.colName'],
          ['club', 'publicApp.fighters.colClub'],
          ['country', 'publicApp.fighters.colCountry'],
        ] as const
      ).map(([column, key]) => (
        <SortLink key={column} column={column} label={t(key)} filters={filters} t={t} />
      ))}
      <th
        scope="col"
        className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-muted"
      >
        {t('publicApp.fighters.colWeapons')}
      </th>
    </DataTableHead>
  );
}

function DesktopTable({
  rows,
  filters,
  locale,
  openingId,
  t,
}: {
  rows: FighterRowModel[];
  filters: DirectoryFilters | null;
  locale: string;
  openingId: (list: List, slug: string) => string;
  t: Translate;
}) {
  return (
    <div className="overflow-x-auto">
      <DataTable>
        <HeaderRow filters={filters} t={t} />
        <tbody>
          {rows.map((row) => (
            <OpensInto key={row.id} kind="fighter" id={openingId('table', row.slug)}>
              <BodyRow row={row} locale={locale} />
            </OpensInto>
          ))}
        </tbody>
      </DataTable>
    </div>
  );
}

function FighterCard({ row, locale, t }: { row: FighterRowModel; locale: string; t: Translate }) {
  return (
    <Link
      href={row.href}
      transitionTypes={OPENING}
      className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3 transition-colors hover:border-accent/60"
    >
      <Avatar name={row.initialsSource} src={row.photoUrl ?? undefined} size="md" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-semibold text-foreground">{row.name}</span>
        <span className="truncate text-xs text-foreground-secondary">
          {row.clubName ?? t('publicApp.fighters.noClub')}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          <CountryCell code={row.countryCode} locale={locale} />
          {row.weapons.length > 0 && <span className="truncate">{row.weapons.join(' · ')}</span>}
        </span>
      </span>
    </Link>
  );
}
