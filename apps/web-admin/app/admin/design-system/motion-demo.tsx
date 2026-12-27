'use client';

import { Button, ScoreNumeral, useGlide } from '@myclash/ui';
import {
  addTransitionType,
  startTransition,
  useRef,
  useState,
  ViewTransition,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { Section, Specimen } from './parts';

/** Every shared animation with a button that plays it (DESIGN.md, "Layout and motion"). */
export function MotionDemo() {
  const { t } = useI18n();
  return (
    <Section
      eyebrow={t('admin.designSystem.sections.motionEyebrow')}
      title={t('admin.designSystem.sections.motionTitle')}
    >
      <p className="mb-4 text-xs text-muted">{t('admin.designSystem.motionDemo.usage')}</p>
      <div className="grid gap-4 md:grid-cols-3">
        <EntranceSpecimens />
        <Specimen
          label={LEAVE}
          usage={t('admin.designSystem.motionDemo.leaveUsage')}
          sample={
            <PlayedSample name={LEAVE}>
              {t('admin.designSystem.motionDemo.leaveSample')}
            </PlayedSample>
          }
        />
        <Specimen
          label={STAMP}
          usage={t('admin.designSystem.motionDemo.stampUsage')}
          sample={
            <PlayedSample name={STAMP} look={SCORE}>
              5
            </PlayedSample>
          }
        />
        <Specimen
          label={TICKS}
          usage={t('admin.designSystem.motionDemo.tickUsage')}
          sample={<TickSample />}
        />
        <Specimen
          label={t('admin.designSystem.motionDemo.glideLabel')}
          usage={t('admin.designSystem.motionDemo.glideUsage')}
          sample={<GlideSample />}
        />
        <Specimen
          label={OPEN}
          usage={t('admin.designSystem.motionDemo.openUsage')}
          sample={<OpenSample />}
        />
        <PresentationSpecimens />
      </div>
    </Section>
  );
}

/** The entrances: the shared windows, toasts and selection bar, a new row, and a name in a bracket. */
function EntranceSpecimens() {
  const { t } = useI18n();
  const entrances = [
    {
      name: 'dialog-enter',
      usage: t('admin.designSystem.motionDemo.backdropUsage'),
      sample: t('admin.designSystem.motionDemo.backdropSample'),
    },
    {
      name: 'dialog-card-enter',
      usage: t('admin.designSystem.motionDemo.windowUsage'),
      sample: t('admin.designSystem.motionDemo.windowSample'),
    },
    {
      name: 'sheet-enter',
      usage: t('admin.designSystem.motionDemo.sheetUsage'),
      sample: t('admin.designSystem.motionDemo.sheetSample'),
    },
    {
      name: 'toast-enter',
      usage: t('admin.designSystem.motionDemo.toastUsage'),
      sample: t('admin.designSystem.motionDemo.toastSample'),
    },
    {
      name: 'bulk-bar-enter',
      usage: t('admin.designSystem.motionDemo.bulkBarUsage'),
      sample: t('admin.designSystem.motionDemo.bulkBarSample'),
    },
    {
      name: 'motion-enter',
      usage: t('admin.designSystem.motionDemo.enterUsage'),
      sample: t('admin.designSystem.motionDemo.enterSample'),
    },
    {
      name: 'motion-slide-in',
      usage: t('admin.designSystem.motionDemo.slideInUsage'),
      sample: t('admin.designSystem.motionDemo.slideInSample'),
    },
  ];
  return entrances.map(({ name, usage, sample }) => (
    <Specimen
      key={name}
      label={name}
      usage={usage}
      sample={<PlayedSample name={name}>{sample}</PlayedSample>}
    />
  ));
}

const CARD = 'rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground';
const LEAVE = 'motion-leave';
const STAMP = 'motion-stamp';
/** The winner's score, as a bracket card draws it. */
const SCORE =
  'w-9 rounded bg-accent px-1 text-right font-mono text-xs font-bold tabular-nums text-accent-foreground';

/** The key counts the plays, so each one mounts the sample again. Still until the first press. */
function PlayedSample({
  name,
  look = CARD,
  children,
}: {
  name: string;
  look?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [plays, setPlays] = useState(0);
  return (
    <>
      <div className="overflow-hidden rounded-md bg-background p-4">
        <div key={plays} className={`${look} ${plays > 0 ? name : ''}`}>
          {children}
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        aria-label={t('admin.designSystem.motionDemo.playNamed', { name })}
        onClick={() => setPlays((count) => count + 1)}
      >
        {t('admin.designSystem.motionDemo.play')}
      </Button>
    </>
  );
}

const TICKS = 'motion-tick-up · motion-tick-down';

/** A live score. At 0 it restarts, so the last step down is drawn still (ruling 1819). */
function TickSample() {
  const { t } = useI18n();
  const [score, setScore] = useState(5);
  return (
    <>
      <p className="rounded-md bg-background p-4 text-center text-6xl font-bold tabular-nums text-foreground">
        <ScoreNumeral value={score} identity="demo" armed />
      </p>
      <div className="mt-3 flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setScore((points) => points + 1)}>
          {t('admin.designSystem.motionDemo.tickUp')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={score === 0}
          onClick={() => setScore((points) => points - 1)}
        >
          {t('admin.designSystem.motionDemo.tickDown')}
        </Button>
      </div>
    </>
  );
}

/** Invented Fighters. */
const FIGHTERS = ['Camille Arnaud', 'Noé Lambert', 'Sacha Vidal'];

/** Three rows that change rank; the last one takes the lead at each press. */
function GlideSample() {
  const { t } = useI18n();
  const list = useRef<HTMLOListElement>(null);
  const [order, setOrder] = useState(FIGHTERS);
  useGlide(list, order, { armed: true, onSetChange: 'still' });
  return (
    <>
      <ol ref={list} className="space-y-1 rounded-md bg-background p-2">
        {order.map((fighter) => (
          <li
            key={fighter}
            data-glide-id={fighter}
            className="rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground"
          >
            {fighter}
          </li>
        ))}
      </ol>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        onClick={() => setOrder((ranks) => [...ranks.slice(-1), ...ranks.slice(0, -1)])}
      >
        {t('admin.designSystem.motionDemo.shuffle')}
      </Button>
    </>
  );
}

const PRESENT =
  'motion-present-left · motion-present-right · motion-present-blade-left · motion-present-blade-right · motion-present-strike · motion-present-rise';

/** The presentation of a final's two Fighters on the big screen. */
function PresentationSpecimens() {
  const { t } = useI18n();
  return (
    <>
      <Specimen
        label={PRESENT}
        usage={t('admin.designSystem.motionDemo.presentUsage')}
        sample={<PresentSample />}
      />
      <Specimen
        label={TRAVEL}
        usage={t('admin.designSystem.motionDemo.travelUsage')}
        sample={<TravelSample />}
      />
    </>
  );
}

/** Small: all that one press of the table plays (ruling 1824). */
function PresentSample() {
  const { t } = useI18n();
  const [plays, setPlays] = useState(0);
  const when = (name: string) => (plays > 0 ? name : '');
  return (
    <>
      <div
        key={plays}
        className="relative h-40 overflow-hidden rounded-md bg-stage text-stage-foreground"
      >
        <div
          className={`absolute left-0 top-15 h-0.5 w-1/2 bg-corner-red ${when('motion-present-blade-left')}`}
        />
        <div
          className={`absolute right-0 top-15 h-0.5 w-1/2 bg-corner-blue ${when('motion-present-blade-right')}`}
        />
        <div
          className={`absolute left-4 top-8 size-14 bg-corner-red ${when('motion-present-left')}`}
        />
        <div
          className={`absolute right-4 top-8 size-14 bg-corner-blue ${when('motion-present-right')}`}
        />
        <p
          className={`absolute top-9 w-full text-center font-display text-5xl font-black leading-none ${when('motion-present-strike')}`}
        >
          {t('tv.presentation.versus')}
        </p>
        <p
          className={`absolute bottom-6 w-full text-center text-sm ${when('motion-present-rise')}`}
          style={{ '--present-delay': '500ms' } as CSSProperties}
        >
          {t('admin.designSystem.motionDemo.leaveSample')}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        aria-label={t('admin.designSystem.motionDemo.playNamed', { name: PRESENT })}
        onClick={() => setPlays((count) => count + 1)}
      >
        {t('admin.designSystem.motionDemo.play')}
      </Button>
    </>
  );
}

const TRAVEL = 'motion-present-travel';

/** A photo between its place alone and its place beside the VS. On the TV, "Back" is still. */
function TravelSample() {
  const { t } = useI18n();
  const [beside, setBeside] = useState(false);
  return (
    <>
      <div className="relative h-40 overflow-hidden rounded-md bg-stage">
        <div
          className={`absolute aspect-square bg-corner-red ${beside ? `left-8 top-6 w-16 ${TRAVEL}` : 'left-3 top-3 w-32'}`}
        />
      </div>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        aria-label={t('admin.designSystem.motionDemo.playNamed', { name: TRAVEL })}
        onClick={() => setBeside((was) => !was)}
      >
        {t('admin.designSystem.motionDemo.play')}
      </Button>
    </>
  );
}

const OPEN = 'motion-open';

/** A card and the page that it opens, one at a time. As on the site, the way back is still. */
function OpenSample() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const turn = () =>
    startTransition(() => {
      if (!open) addTransitionType(OPEN);
      setOpen(!open);
    });
  return (
    <>
      <div className="flex h-40 flex-col justify-end rounded-md bg-background p-4">
        <ViewTransition
          key={String(open)}
          name="motion-demo-open"
          share={{ [OPEN]: OPEN, default: 'none' }}
          default="none"
        >
          <div className={open ? `${CARD} h-full` : `${CARD} w-2/3`}>
            {t(
              open
                ? 'admin.designSystem.motionDemo.openPage'
                : 'admin.designSystem.motionDemo.openCard',
            )}
          </div>
        </ViewTransition>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        aria-label={t(
          open
            ? 'admin.designSystem.motionDemo.openBack'
            : 'admin.designSystem.motionDemo.playNamed',
          { name: OPEN },
        )}
        onClick={turn}
      >
        {t(open ? 'admin.designSystem.motionDemo.openBack' : 'admin.designSystem.motionDemo.play')}
      </Button>
    </>
  );
}
