'use client';

import { useMemo } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { Button } from '@myclash/ui';
import type { ArmouryView } from '@myclash/types/armoury';
import { PageAlert, errorOutcome } from '@/components/PageAlert';
import { ReadFailed } from '@/components/ReadFailed';
import { armouryCallRefusal } from '../armoury-refusal';
import type { Translate } from '../armoury-words';
import { pickerBoutsOf } from '../proposed-bouts';
import { useArmoury } from '../useArmoury';
import { useCallBouts } from '../useCallBouts';
import { CallBoard } from './CallBoard';
import { CallPicker } from './CallPicker';
import { PressBusy } from './press-busy';

/**
 * One team Tournament's Armoury (spec "An Armoury call"): its calls, newest first, and "New call";
 * the call shown, or the picker. On a read-only Event, or after the server refused the editor bar
 * (403), every control that writes sits in a disabled `fieldset`; the call tabs stay open, as
 * switching calls is reading (spec "Access": a read-only member reads the page).
 */
export function ArmouryPanel({
  tournamentId,
  readOnly,
}: {
  tournamentId: string;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const armoury = useArmoury(tournamentId);
  const { bouts, reload } = useCallBouts(tournamentId);
  const { view, call, shown } = armoury;
  const inCall = useMemo(() => new Set(view?.calls.flatMap((c) => c.matchIds)), [view]);
  const calls = view?.calls ?? [];
  const numberOf = (callId: string) => calls.length - calls.findIndex((c) => c.id === callId);
  const locked = readOnly || armoury.forbidden;
  const onNew = () => {
    void reload();
    armoury.show(null);
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <CallTabs {...{ calls, shown, locked, onNew, t }} onShow={armoury.show} />
      <fieldset disabled={locked} className="flex min-w-0 flex-col gap-4">
        <PressNotices armoury={armoury} t={t} />
        {shown === null && view && bouts && (
          <PickerStep
            view={view}
            bouts={bouts}
            inCall={inCall}
            onStart={armoury.start}
            onReload={() => void reload()}
            t={t}
          />
        )}
        {call && (
          <PressBusy.Provider value={armoury.busy}>
            <CallBoard
              call={call}
              number={numberOf(call.id)}
              onRoll={(action) => void armoury.roll(action)}
              onClose={() => void armoury.close()}
              notices={<PressNotices armoury={armoury} t={t} />}
              t={t}
            />
          </PressBusy.Provider>
        )}
      </fieldset>
    </div>
  );
}

/** The last refusal in words; "the call has moved"; "Try again" while a press waits to resend. */
function PressNotices({ armoury, t }: { armoury: ReturnType<typeof useArmoury>; t: Translate }) {
  const refused = armoury.failure
    ? armouryCallRefusal(armoury.failure, t, t('organizer.armoury.page.loadError'))
    : null;
  return (
    <>
      <PageAlert outcome={refused ? errorOutcome(refused) : null} />
      {armoury.moved && (
        <p role="status" className="text-sm text-warning">
          {t('organizer.armoury.refusal.callMoved')}
        </p>
      )}
      {armoury.pending && (
        <Button variant="secondary" className="self-start" onClick={() => void armoury.retry()}>
          {t('organizer.armoury.page.retry')}
        </Button>
      )}
    </>
  );
}

/** "Call 3 · Call 2 · Call 1", the one shown pressed, and "New call" (off while `locked`). */
function CallTabs(props: {
  calls: ArmouryView['calls'];
  shown: string | null | undefined;
  locked: boolean;
  onShow: (callId: string) => void;
  onNew: () => void;
  t: Translate;
}) {
  const { calls, t } = props;
  return (
    <nav aria-label={t('organizer.armoury.page.calls')} className="flex flex-wrap gap-2">
      {calls.map((c, at) => (
        <Button
          key={c.id}
          size="sm"
          variant={c.id === props.shown ? 'primary' : 'secondary'}
          aria-pressed={c.id === props.shown}
          onClick={() => props.onShow(c.id)}
        >
          {t('organizer.armoury.page.callN', { n: calls.length - at })}
        </Button>
      ))}
      <Button size="sm" variant="outline" disabled={props.locked} onClick={props.onNew}>
        {t('organizer.armoury.page.newCall')}
      </Button>
    </nav>
  );
}

/** The picker over the bouts read, the teams of the view and the stock's weapons. */
function PickerStep({
  view,
  bouts,
  inCall,
  onStart,
  onReload,
  t,
}: {
  view: ArmouryView;
  bouts: NonNullable<ReturnType<typeof useCallBouts>['bouts']>;
  inCall: ReadonlySet<string>;
  onStart: (matchIds: string[], replace: boolean) => Promise<void>;
  onReload: () => void;
  t: Translate;
}) {
  const teams = new Map(view.teams.map((team) => [team.id, team]));
  const list = pickerBoutsOf(bouts.pools, bouts.bracket, inCall, teams);
  const weapons = (view.stock ?? []).reduce((sum, w) => sum + w.count, 0);
  return (
    <>
      {bouts.partial && (
        <ReadFailed message={t('organizer.armoury.page.boutsLoadError')} onRetry={onReload} />
      )}
      <CallPicker
        // The ticks start from the list: a list read again starts them again.
        key={list.map((b) => `${b.matchId}${b.ticked ? '+' : ''}`).join()}
        bouts={list}
        partial={bouts.partial}
        weapons={weapons}
        inCall={inCall}
        onStart={(ids, replace) => void onStart(ids, replace)}
        t={t}
      />
    </>
  );
}
