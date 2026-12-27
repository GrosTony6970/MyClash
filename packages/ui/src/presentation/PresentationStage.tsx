import type * as React from 'react';
import type { PresentationStep } from '@myclash/types/presentation';
import type { Translator } from '../types/translator';
import { CompareScene } from './CompareScene';
import { PairScene } from './PairScene';
import { Photo } from './parts';
import type { DrawnPresentation, SideColor } from './sides';
import { SoloScene } from './SoloScene';
import type { StepMemory } from './step-motion';
import { TeamCompareScene, TeamSoloScene } from './TeamScenes';
import { Versus } from './Versus';

export type Scene = 'solo' | 'pair' | 'compare';

/** The photo's square in each scene, on the half of the screen where this TV draws its Fighter. */
const PHOTO_BOX: Record<Scene, { left: string; right: string }> = {
  solo: {
    left: 'top-[calc(var(--stage-unit)*9.5)] left-[calc(var(--stage-unit)*6)] w-[calc(var(--stage-unit)*38)]',
    right:
      'top-[calc(var(--stage-unit)*9.5)] right-[calc(var(--stage-unit)*6)] w-[calc(var(--stage-unit)*38)]',
  },
  pair: {
    left: 'top-[calc(var(--stage-unit)*8)] left-[calc(var(--stage-unit)*7)] w-[calc(var(--stage-unit)*25)]',
    right:
      'top-[calc(var(--stage-unit)*8)] right-[calc(var(--stage-unit)*7)] w-[calc(var(--stage-unit)*25)]',
  },
  compare: {
    left: 'top-[calc(var(--stage-unit)*9)] left-[calc(var(--stage-unit)*4)] w-[calc(var(--stage-unit)*23)]',
    right:
      'top-[calc(var(--stage-unit)*9)] right-[calc(var(--stage-unit)*4)] w-[calc(var(--stage-unit)*23)]',
  },
};

/** A team's logo leaves the room to its Fighters. Around the VS it is where a Fighter's photo is. */
const LOGO_BOX: typeof PHOTO_BOX = {
  ...PHOTO_BOX,
  solo: {
    left: 'top-[calc(var(--stage-unit)*9)] left-[calc(var(--stage-unit)*6)] w-[calc(var(--stage-unit)*18)]',
    right:
      'top-[calc(var(--stage-unit)*9)] right-[calc(var(--stage-unit)*6)] w-[calc(var(--stage-unit)*18)]',
  },
  compare: {
    left: 'top-[calc(var(--stage-unit)*9)] left-[calc(var(--stage-unit)*3)] w-[calc(var(--stage-unit)*19)]',
    right:
      'top-[calc(var(--stage-unit)*9)] right-[calc(var(--stage-unit)*3)] w-[calc(var(--stage-unit)*19)]',
  },
};

/** Each class whole: the gate `quality:css-vars` reads the text. */
const PHOTO_ENTERS = { left: 'motion-present-left', right: 'motion-present-right' };

export interface PresentationStageProps extends Pick<StepMemory, 'motion' | 'from'> {
  bout: string;
  step: PresentationStep;
  drawn: DrawnPresentation;
  /** A text that comes in now is no part of the step's movement. */
  textStill?: boolean;
  /** The Tournament and the round. */
  title: string;
  mirror: boolean;
  connectionCue: React.ReactNode;
  t: Translator;
}

/**
 * The stage of the presentation: 100 stage units by 56.25, in the middle of the screen, at any size.
 *
 * It owns what goes from one step to the next: the two photos, their washes, the blades and the VS.
 * React keeps an element only under the same parent, so a photo inside a scene would be made again at
 * each step, and would never travel. The scenes draw the words.
 */
export function PresentationStage(props: PresentationStageProps) {
  const { step, motion, from, drawn, title, mirror, connectionCue, t } = props;
  const presented = step === 1 ? 'red' : step === 2 ? 'blue' : null;
  // A comparison with no line keeps the picture of step 3 (ruling 1833).
  const compares = step === 4 && drawn.lines.length + drawn.members.length > 0;
  const scene = presented ? 'solo' : compares ? 'compare' : 'pair';
  const moves = motion === 'moves';
  const [left, right] = mirror ? [drawn.blue, drawn.red] : [drawn.red, drawn.blue];

  return (
    <div
      data-testid="presentation"
      data-step={step}
      className="relative h-screen w-full overflow-hidden bg-stage font-body text-stage-lead text-stage-foreground"
    >
      <Wash tint={left.tint} at="left" shown={presented === left.color} moves={moves} />
      <Wash tint={right.tint} at="right" shown={presented === right.color} moves={moves} />
      <div className="absolute left-1/2 top-1/2 h-[calc(var(--stage-unit)*56.25)] w-[calc(var(--stage-unit)*100)] -translate-x-1/2 -translate-y-1/2">
        <p className="absolute left-[calc(var(--stage-unit)*20)] top-[calc(var(--stage-unit)*2.8)] w-[calc(var(--stage-unit)*60)] text-balance text-center text-[0.75em] font-semibold leading-tight text-stage-foreground/70">
          {title}
        </p>
        {scene !== 'solo' && (
          <Versus
            scene={scene}
            left={left.tint}
            right={right.tint}
            moves={moves}
            from={from}
            t={t}
          />
        )}
        <Photos drawn={drawn} scene={scene} presented={presented} mirror={mirror} moves={moves} />
        <Words {...props} key={`${props.bout} ${scene} ${presented}`} scene={scene} moves={moves} />
      </div>
      {/* On the dark scope: the chip's inks are those of a page. */}
      <div
        data-theme="dark"
        className="absolute right-[calc(var(--stage-unit)*2)] top-[calc(var(--stage-unit)*2)]"
      >
        {connectionCue}
      </div>
    </div>
  );
}

/** The two photos, at every step: the one that a step does not show is hidden, in its place. */
function Photos({
  drawn,
  scene,
  presented,
  mirror,
  moves,
}: Pick<PresentationStageProps, 'drawn' | 'mirror'> & {
  scene: Scene;
  presented: SideColor | null;
  moves: boolean;
}) {
  return (['red', 'blue'] as const).map((color) => {
    const at = (color === 'red') === mirror ? 'right' : 'left';
    const shown = scene !== 'solo' || presented === color;
    const move = scene === 'solo' ? PHOTO_ENTERS[at] : 'motion-present-travel';
    return (
      <Photo
        key={color}
        side={drawn[color]}
        shown={shown}
        className={`${(drawn[color].members ? LOGO_BOX : PHOTO_BOX)[scene][at]} ${moves && shown ? move : ''}`}
      />
    );
  });
}

/** The words of the scene. A new key for each scene, so its lines rise again. */
function Words({
  scene,
  step,
  drawn,
  textStill = false,
  mirror,
  moves,
  t,
}: PresentationStageProps & { scene: Scene; moves: boolean }) {
  if (scene === 'solo') {
    const side = step === 1 ? drawn.red : drawn.blue;
    const photoOnLeft = (side.color === 'red') !== mirror;
    const solo = { side, photoOnLeft, moves, t };
    return side.members ? (
      <TeamSoloScene {...solo} />
    ) : (
      <SoloScene {...solo} textMoves={moves && !textStill} />
    );
  }
  const [left, right] = mirror ? [drawn.blue, drawn.red] : [drawn.red, drawn.blue];
  const facing = { left, right, met: drawn.met, moves, t };
  if (scene === 'pair') return <PairScene {...facing} />;
  return left.members ? (
    <TeamCompareScene {...facing} lines={drawn.lines} members={drawn.members} />
  ) : (
    <CompareScene {...facing} lines={drawn.lines} />
  );
}

/** The side's colour on the stage, from the photo's edge to nothing at the middle. */
function Wash({
  tint,
  at,
  shown,
  moves,
}: {
  tint: string;
  at: 'left' | 'right';
  shown: boolean;
  moves: boolean;
}) {
  return (
    <div
      className={`absolute inset-0 ${shown ? '' : 'opacity-0'} ${moves ? 'motion-present-travel' : ''}`}
      style={{
        background: `linear-gradient(to ${at === 'left' ? 'right' : 'left'}, color-mix(in srgb, ${tint} 26%, transparent), transparent 60%)`,
      }}
    />
  );
}
