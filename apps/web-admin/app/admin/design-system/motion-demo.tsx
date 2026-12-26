'use client';

import { Button, ScoreNumeral, useGlide } from '@myclash/ui';
import { useRef, useState } from 'react';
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
          label={TICKS}
          usage={t('admin.designSystem.motionDemo.tickUsage')}
          sample={<TickSample />}
        />
        <Specimen
          label={t('admin.designSystem.motionDemo.glideLabel')}
          usage={t('admin.designSystem.motionDemo.glideUsage')}
          sample={<GlideSample />}
        />
      </div>
    </Section>
  );
}

/** The entrances: the shared windows, toasts and selection bar, and a new row. */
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
  ];
  return entrances.map(({ name, usage, sample }) => (
    <Specimen
      key={name}
      label={name}
      usage={usage}
      sample={<PlayedSample name={name} text={sample} />}
    />
  ));
}

/** The key counts the plays, so each one mounts the sample again. Still until the first press. */
function PlayedSample({ name, text }: { name: string; text: string }) {
  const { t } = useI18n();
  const [plays, setPlays] = useState(0);
  return (
    <>
      <div className="overflow-hidden rounded-md bg-background p-4">
        <div
          key={plays}
          className={`rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground ${plays > 0 ? name : ''}`}
        >
          {text}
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
