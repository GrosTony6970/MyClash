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
        {clean.map((btn) => (
          <CleanHit key={btn.label} btn={btn} {...props} />
        ))}
        {afterblows.length > 0 && (
          <p className={CAPTION_CLASS}>{t('scoring.lice.afterblowHeader')}</p>
        )}
        {afterblows.map((btn) => (
          <AfterblowHit key={btn.label} btn={btn} {...props} />
        ))}
      </div>
    </div>
  );
}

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
      className="rounded-xl border-2 text-2xl font-black leading-tight transition-colors pad-lg:text-5xl pad-xl:text-6xl disabled:opacity-40 touch-manipulation"
      // The border is the button's edge: clamped, so a black corner's
      // button shows on the dark pad (1.13:1 raw) and a white one on light (D41).
      style={{
        backgroundColor: style.panel,
        borderColor: legibleOn(style.border, padScope),
        color: style.text,
      }}
    >
      {btn.label}
      <span className="block text-xs font-semibold opacity-70 pad-lg:text-base">
        {t('scoring.lice.pointsLabel')}
      </span>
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
      className="flex flex-col items-center justify-center gap-1 rounded-xl border-2 bg-transparent text-xl font-bold leading-tight transition-colors pad-lg:text-4xl pad-xl:text-5xl disabled:opacity-40 touch-manipulation"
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
        <AfterblowPills side={side} config={config} own={d.attackerDelta} other={d.defenderDelta} />
      ) : (
        // Deductive mode: the label and the net points the striker keeps.
        <>
          {btn.label}
          <span className="block text-xs font-normal opacity-70 pad-lg:text-base">
            {`${d.attackerDelta} ${t(d.pointsKey)}`}
          </span>
        </>
      )}
    </button>
  );
}

/** Full mode: no numeric label; two side-coloured pills show who scores. */
function AfterblowPills({
  side,
  config,
  own,
  other,
}: Pick<HitButtonsProps, 'side' | 'config'> & {
  own: number | string;
  other: number | string;
}) {
  const pills = [
    { points: own, style: sideStyle(config, side) },
    { points: other, style: sideStyle(config, side === 'red' ? 'blue' : 'red') },
  ];
  return (
    <span className="flex items-center gap-1.5">
      {pills.map(({ points, style }, at) => (
        <span
          key={at}
          className="inline-block min-w-[34px] rounded-md px-2 py-0.5 text-lg font-extrabold tabular-nums pad-lg:text-3xl"
          style={{ backgroundColor: style.panel, color: style.text }}
        >
          +{points}
        </span>
      ))}
    </span>
  );
}
