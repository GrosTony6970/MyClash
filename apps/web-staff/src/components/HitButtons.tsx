'use client';

import type { AfterblowButton, CleanButton, TournamentScoringConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { legibleOn, outlineInkOn, sideStyle } from '@myclash/ui';
import type { useStepGuard } from '../hooks/use-step-guard';
import type { ExchangeSide, UseScoringSubmitResult } from '../hooks/useScoringSubmit';
import { useScoringTheme } from '../theme/ThemeProvider';
import { afterblowButtonPoints } from './afterblow-button';

interface HitButtonsProps {
  side: ExchangeSide;
  fighterName: string;
  config: TournamentScoringConfig;
  disabled: boolean;
  submit: Pick<UseScoringSubmitResult, 'submitClean' | 'submitAfterblow'>;
  /** The handlers of a button: its column decides when a tap counts. */
  press: ReturnType<typeof useStepGuard>;
}

/** The pad's smallest hit button, and the room of a caption and of a gap, in px. */
const HIT = 56;
const CAPTION = 20;
const GAP = 6;

/** One group is a caption over rows of two buttons. */
const rowsOf = (buttons: readonly unknown[]) => Math.ceil(buttons.length / 2);

/**
 * The rows of the grid, and the least height it takes. The buttons share the height that the
 * column has left, up to `--pad-hit-max` each; the least height keeps each one at 56px, and the
 * page scrolls when a ruleset has more buttons than the screen has room.
 */
export function hitGrid(groups: number[]): { gridTemplateRows: string; minHeight: number } {
  const shown = groups.filter((rows) => rows > 0);
  const lines = shown.reduce((sum, rows) => sum + 1 + rows, 0);
  return {
    gridTemplateRows: shown
      .map((rows) => `auto repeat(${rows}, minmax(${HIT}px, var(--pad-hit-max)))`)
      .join(' '),
    minHeight:
      shown.reduce((sum, rows) => sum + CAPTION + rows * HIT, 0) + Math.max(0, lines - 1) * GAP,
  };
}

const CAPTION_CLASS =
  'col-span-2 text-xs font-bold uppercase tracking-wide text-muted pad-lg:text-sm';

/** One side's hits: the ruleset's clean hits, then its afterblows. */
export function HitButtons(props: HitButtonsProps) {
  const { config } = props;
  const { t } = useI18n();
  const clean = config.buttons.clean.filter((b) => b.visible);
  const afterblows = config.buttons.afterblow.filter((b) => b.visible);
  const { gridTemplateRows, minHeight } = hitGrid([rowsOf(clean), rowsOf(afterblows)]);

  return (
    // The grid is laid over a box that grows: a grid in the flow would ask for its largest rows,
    // and push the page past the screen, instead of taking the height that is left.
    <div className="relative flex-1" style={{ minHeight }}>
      <div
        className="absolute inset-0 grid grid-cols-2 content-start gap-1.5"
        style={{ gridTemplateRows }}
      >
        {clean.length > 0 && <p className={CAPTION_CLASS}>{t('scoring.lice.cleanHitsHeader')}</p>}
        {clean.map((btn, at) => (
          // By place: two targets may share a name, or have none.
          <CleanHit key={at} btn={btn} {...props} />
        ))}
        {afterblows.length > 0 && (
          <p className={CAPTION_CLASS}>{t('scoring.lice.afterblowHeader')}</p>
        )}
        {afterblows.map((btn, at) => (
          <AfterblowHit key={at} btn={btn} {...props} />
        ))}
      </div>
    </div>
  );
}

/** The small line of a button: a target's name, or the unit of its points. Cut on one line. */
const SMALL_CLASS = 'block max-w-full truncate text-xs font-semibold opacity-70 pad-lg:text-base';

/** The points of a clean hit, under its target's name; with no name, over the word "Points". */
function CleanHit({
  btn,
  side,
  config,
  disabled,
  submit,
  press,
}: HitButtonsProps & { btn: CleanButton }) {
  const { t } = useI18n();
  const { padScope } = useScoringTheme();
  const style = sideStyle(config, side);
  return (
    <button
      type="button"
      data-testid="clean-hit-button"
      data-side={side}
      {...press(() => submit.submitClean(side, btn))}
      disabled={disabled}
      className="min-w-0 rounded-xl border-2 px-1 text-2xl font-black leading-tight transition-colors pad-lg:text-5xl pad-xl:text-6xl disabled:opacity-40 touch-manipulation"
      // The border is the button's edge: clamped, so a black corner's
      // button shows on the dark pad (1.13:1 raw) and a white one on light (D41).
      style={{
        backgroundColor: style.panel,
        borderColor: legibleOn(style.border, padScope),
        color: style.text,
      }}
    >
      {btn.label && <span className={SMALL_CLASS}>{btn.label}</span>}
      {`+${btn.value}`}
      {!btn.label && <span className={SMALL_CLASS}>{t('scoring.lice.pointsLabel')}</span>}
    </button>
  );
}

function AfterblowHit({
  btn,
  side,
  fighterName,
  config,
  disabled,
  submit,
  press,
}: HitButtonsProps & { btn: AfterblowButton }) {
  const { t } = useI18n();
  const { padScope } = useScoringTheme();
  const style = sideStyle(config, side);
  const d = afterblowButtonPoints(config.afterblowMode, btn);
  const isFull = d.layout === 'pills';
  const who = { attacker: fighterName, defender: '—', attackerPts: d.attackerDelta };
  return (
    <button
      type="button"
      data-testid="afterblow-button"
      data-side={side}
      {...press(() => submit.submitAfterblow(side, btn))}
      disabled={disabled}
      className="flex min-w-0 flex-col items-center justify-center rounded-xl border-2 bg-transparent px-1 text-xl font-bold leading-tight transition-colors pad-lg:text-4xl pad-xl:text-5xl disabled:opacity-40 touch-manipulation"
      // `bg-transparent`, so the ink lands on the PAGE, not on
      // style.panel — style.text would be near-white on a light pad.
      style={{ borderColor: style.border, color: outlineInkOn(style, padScope) }}
      title={
        isFull
          ? t('scoring.pad.afterblowTitleFull', { ...who, defenderPts: d.defenderDelta })
          : t('scoring.pad.afterblowTitleDeductive', who)
      }
    >
      {isFull ? (
        <AfterblowPills
          side={side}
          config={config}
          own={{ points: d.attackerDelta, name: btn.label }}
          other={{ points: d.defenderDelta, name: btn.defenderLabel }}
        />
      ) : (
        <DeductiveAfterblow btn={btn} net={`${d.attackerDelta} ${t(d.pointsKey)}`} />
      )}
    </button>
  );
}

/**
 * Deductive mode: the two values, and the net points the striker keeps. With a name over them the
 * net points stand beside the values, so the button is no taller.
 */
function DeductiveAfterblow({ btn, net }: { btn: AfterblowButton; net: string }) {
  const values = `${btn.attackerPts}-${btn.defenderPts}`;
  if (!btn.label && !btn.defenderLabel) {
    return (
      <>
        {values}
        <span className={SMALL_CLASS}>{net}</span>
      </>
    );
  }
  return (
    <>
      {/* A long first name is cut before the second: two buttons may differ by the second alone. */}
      <span className="flex max-w-full gap-1">
        <span className={`${SMALL_CLASS} min-w-0`}>{btn.label}</span>
        {btn.defenderLabel && (
          <span className={`${SMALL_CLASS} max-w-[50%] shrink-0`}>/ {btn.defenderLabel}</span>
        )}
      </span>
      <span className="flex max-w-full items-baseline gap-1.5">
        {values}
        <span className={SMALL_CLASS}>{net}</span>
      </span>
    </>
  );
}

/** Full mode: two side-coloured pills show who scores, each under the name of its target. */
function AfterblowPills({
  side,
  config,
  own,
  other,
}: Pick<HitButtonsProps, 'side' | 'config'> & {
  own: { points: number; name: string };
  other: { points: number; name: string };
}) {
  const pills = [
    { ...own, style: sideStyle(config, side) },
    { ...other, style: sideStyle(config, side === 'red' ? 'blue' : 'red') },
  ];
  const named = own.name !== '' || other.name !== '';
  return (
    // Equal halves under two names: a long one is cut, and never pushes the other score out.
    <span className={named ? 'grid w-full grid-cols-2 gap-1.5' : 'flex gap-1.5'}>
      {pills.map(({ points, name, style }, at) => (
        <span key={at} className="flex min-w-0 flex-col items-center">
          {/* The space is kept under one name alone, so the two scores stand level. */}
          {named && <span className={SMALL_CLASS}>{name || '\u00a0'}</span>}
          <span
            className="inline-block min-w-[34px] rounded-md px-2 py-0.5 text-lg font-extrabold tabular-nums pad-lg:text-3xl"
            style={{ backgroundColor: style.panel, color: style.text }}
          >
            +{points}
          </span>
        </span>
      ))}
    </span>
  );
}
