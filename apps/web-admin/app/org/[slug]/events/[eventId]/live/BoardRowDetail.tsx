'use client';
import Link from 'next/link';
import { asColorToken, statusLabel, tintBgClassFor, tintTextClassFor } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { FighterNotHere } from '@/components/FighterNotHere';
import { pisteInSchedule } from '../schedule/asked-piste';
import { BoardRowActions } from './BoardRowActions';
import { BoardRowScorer } from './BoardRowScorer';
import { BoardRowTimeline } from './BoardRowTimeline';
import { BoardScorerPicker } from './BoardScorerPicker';
import { ChangeReferee } from './ChangeReferee';
import { timingReadout } from '@/lib/live-board/board-timing-labels';
import type { BoardReferee, BoardRow, LiveBoardAccount } from '@/lib/live-board/types';

type T = ReturnType<typeof useI18n>['t'];

/**
 * The in-place expansion for one piste.
 *
 * Everything here comes off the row the board already polled — no fetch. The
 * point of expanding is to answer "what is actually happening on piste 4"
 * WITHOUT leaving the board, so the organizer keeps sight of the other
 * nineteen.
 */
interface DetailProps {
  row: BoardRow;
  nowMs: number;
  serverNowMs: number;
  eventSlug: string | null;
  accounts: LiveBoardAccount[];
  onAssignScorer: (liceId: string, staffAccountId: string | null) => Promise<string[]>;
  /** The bout changed under the board: read it again now, not at the next poll. */
  onBoutChanged: () => void;
  readOnly: boolean;
  slug: string;
  eventId: string;
  t: T;
}

export function BoardRowDetail(props: DetailProps) {
  const { row, t } = props;
  const cm = row.currentMatch;
  return (
    <div className="mt-2 grid gap-4 rounded-md border border-border bg-surface p-3 text-sm md:grid-cols-3">
      <BoutSection {...props} />
      <RefereeSection {...props} />
      <ScorerSection {...props} />
      {cm && (
        <section className="flex flex-col gap-1 md:col-span-3">
          <h3 className="text-xs uppercase text-muted">{t('organizer.live.detail.timeline')}</h3>
          <BoardRowTimeline matchId={cm.id} t={t} />
        </section>
      )}
    </div>
  );
}

/** Past this, "the next bout on the piste" is after a night: nobody means to fight that much later. */
const SWAP_WITHIN_MS = 6 * 60 * 60_000;

/** The bout "fight later" changes places with: the next one with a time, on the same day. */
export function nextToSwap(scheduledAt: string | null, queue: BoardRow['queue']) {
  if (!scheduledAt) return null;
  const from = Date.parse(scheduledAt);
  const later = queue.filter(({ scheduledAt: at }) => {
    const wait = at ? Date.parse(at) - from : -1;
    return wait > 0 && wait <= SWAP_WITHIN_MS;
  });
  return later[0] ?? null;
}

/** Who scores the piste, and what an organiser can do about its bout. */
function ScorerSection(props: DetailProps) {
  const { row, serverNowMs, eventSlug, accounts, readOnly, slug, eventId, t } = props;
  const cm = row.currentMatch;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs uppercase text-muted">{t('organizer.live.detail.scorer')}</h3>
      <BoardRowScorer row={row} serverNowMs={serverNowMs} t={t} />
      <fieldset disabled={readOnly} className="contents">
        <BoardScorerPicker
          liceId={row.lice.id}
          currentAccountId={row.scorer?.accountId ?? null}
          accounts={accounts}
          onAssign={props.onAssignScorer}
          t={t}
        />
      </fieldset>
      {cm && (
        <BoardRowActions
          matchId={cm.id}
          liceName={row.lice.name}
          eventSlug={eventSlug}
          slug={slug}
          eventId={eventId}
          t={t}
        />
      )}
      {cm?.status === 'scheduled' && (
        <FighterNotHere
          // The window is this bout's: another bout on the piste closes it.
          key={cm.id}
          matchId={cm.id}
          eventId={eventId}
          next={nextToSwap(cm.scheduledAt, row.queue)}
          readOnly={readOnly}
          onDone={props.onBoutChanged}
        />
      )}
    </section>
  );
}

/** What is being fought, how far in, and what came before. */
function BoutSection({ row, nowMs, slug, eventId, readOnly, t }: DetailProps) {
  const { locale } = useI18n();
  const cm = row.currentMatch;
  const timing = timingReadout(row, nowMs, locale, t);
  const context = cm
    ? [cm.tournamentName, cm.poolName ?? (cm.round ? `R${cm.round}` : null), cm.roundCode]
        .filter(Boolean)
        .join(' · ')
    : null;

  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs uppercase text-muted">{t('organizer.live.detail.bout')}</h3>
      {cm ? (
        <>
          {context && <p className="text-foreground">{context}</p>}
          <p className="text-muted">{statusLabel('match', cm.status, t)}</p>
          {(timing.clock || timing.behind) && (
            <p className={timing.warn ? 'text-warning' : 'text-muted'}>
              <span className="tabular-nums">{timing.clock}</span>
              {timing.clock && timing.behind ? ' · ' : ''}
              {timing.behind}
            </p>
          )}
        </>
      ) : (
        <p className="text-muted">{t('organizer.live.state.idle')}</p>
      )}
      {timing.warn && !readOnly && (
        <Link
          href={pisteInSchedule(slug, eventId, row.lice.id)}
          className="self-start text-xs font-semibold text-accent hover:underline"
        >
          {t('organizer.live.detail.moveTheRest')}
        </Link>
      )}
      {row.lastCompleted && (
        <p className="text-muted">
          {t('organizer.live.detail.lastBout', { label: row.lastCompleted.label || '—' })}
        </p>
      )}
    </section>
  );
}

/** Who is officiating, and what this piste runs next. */
function RefereeSection({ row, eventId, readOnly, onBoutChanged, t }: DetailProps) {
  const cm = row.currentMatch;
  const referees = cm?.referees ?? [];
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs uppercase text-muted">{t('organizer.live.detail.referees')}</h3>
      {referees.length > 0 ? (
        <ul className="flex flex-wrap gap-1">
          {referees.map((ref) => (
            <RefereeChip key={`${ref.name}-${ref.roleLabel ?? ''}`} referee={ref} />
          ))}
        </ul>
      ) : (
        <p className="text-muted">{t('organizer.live.detail.noReferees')}</p>
      )}
      {cm && (
        <ChangeReferee
          key={cm.id}
          matchId={cm.id}
          eventId={eventId}
          readOnly={readOnly}
          onChanged={onBoutChanged}
        />
      )}
      {row.queue.length > 0 && (
        <>
          <h3 className="mt-2 text-xs uppercase text-muted">{t('organizer.live.detail.queue')}</h3>
          <p className="text-muted">{row.queue.map((q) => q.label || '—').join(' · ')}</p>
        </>
      )}
    </section>
  );
}

/**
 * `roleColor` is a design ColorToken ('amber', 'slate'), never a hex value —
 * so it goes through the shared token→class table rather than into a style
 * attribute.
 */
function RefereeChip({ referee }: { referee: BoardReferee }) {
  const token = asColorToken(referee.roleColor);
  return (
    <li
      className={`rounded-full px-2 py-0.5 text-xs ${tintBgClassFor(token)} ${tintTextClassFor(token)}`}
    >
      {referee.name}
      {referee.roleLabel && <span> · {referee.roleLabel}</span>}
    </li>
  );
}
