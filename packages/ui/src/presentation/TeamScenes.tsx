import { TeamChip } from '../components/team-chip';
import type { Translator } from '../types/translator';
import { ComparisonRow, NameUnderPhoto, type FacingProps } from './facing';
import { fitsOneLine, HERO_TYPE, TITLE_TYPE, typeThatFits, type NameSize } from './name-size';
import { MemberPhoto, Numbers, Rise } from './parts';
import type { ComparisonLine } from './presentation-lines';
import type { DrawnSide } from './sides';
import { rowsOf, type DrawnMember, type FacingMembers } from './team-members';
import { TEAM_COMPARE_DELAYS, TEAM_SOLO_DELAYS } from './timing';

/**
 * The scenes that two teams have for their own (rulings 1827, 1838): each team alone with its Fighters,
 * and the Fighters face to face. Around the VS a team is drawn as a Fighter is (`PairScene`). The logos
 * are `PresentationStage`'s.
 *
 * What the answer brings late (the bouts won, the photos) has its place from the start, so no name that
 * the hall is reading moves.
 */

const NAME: Record<NameSize, string> = {
  hero: HERO_TYPE,
  title: TITLE_TYPE,
  name: 'text-[1.2em]',
};

const BOUTS_WON = {
  row: '',
  figure: 'text-stage-title',
  tightFigure: 'text-stage-title',
  label: 'text-[0.75em]',
};

/** A row's width, and the most that one Fighter takes of it. In stage units, as every width here. */
const ROW_WIDTH = 90;
const CELL_MOST = 28;

/** Steps 1 and 2: the logo, the name and the bouts won over the whole width, the Fighters under them. */
export function TeamSoloScene({
  side,
  photoOnLeft,
  moves,
  t,
}: {
  side: DrawnSide;
  photoOnLeft: boolean;
  moves: boolean;
  t: Translator;
}) {
  const band =
    'absolute top-[calc(var(--stage-unit)*9)] flex h-[calc(var(--stage-unit)*18)] flex-col justify-center';
  return (
    <>
      <div
        className={`${band} w-[calc(var(--stage-unit)*47)] ${photoOnLeft ? 'left-[calc(var(--stage-unit)*27)]' : 'left-[calc(var(--stage-unit)*6)]'}`}
      >
        <Rise moves={moves} delay={TEAM_SOLO_DELAYS.name}>
          <p
            className={`break-words font-display font-black leading-[0.98] tracking-[-0.01em] ${NAME[side.size]}`}
          >
            <TeamChip colour={side.colour} dark />
            {side.family}
          </p>
        </Rise>
      </div>
      <div
        className={`${band} w-[calc(var(--stage-unit)*17)] ${photoOnLeft ? 'left-[calc(var(--stage-unit)*77)]' : 'left-[calc(var(--stage-unit)*56)]'}`}
      >
        <Numbers
          numbers={side.numbers}
          moves={moves}
          delay={() => TEAM_SOLO_DELAYS.boutsWon}
          look={BOUTS_WON}
          t={t}
        />
      </div>
      <Members side={side} moves={moves} />
    </>
  );
}

/** The Fighters by number, in one row or in two: the photo or the initials, and the name under it. */
function Members({ side, moves }: { side: DrawnSide; moves: boolean }) {
  const rows = rowsOf(side.members ?? []);
  const perRow = rows[0]!.length;
  // The same place for each, so that a shorter second row stands under the first.
  const width = Math.min(ROW_WIDTH / perRow, CELL_MOST);
  return (
    <div className="absolute left-[calc(var(--stage-unit)*5)] top-[calc(var(--stage-unit)*30)] flex w-[calc(var(--stage-unit)*90)] flex-col gap-[calc(var(--stage-unit)*0.9)]">
      {rows.map((row, at) => (
        <div key={at} data-testid="team-row" className="flex justify-center">
          {row.map((member, index) => (
            <Rise
              key={member.number}
              moves={moves}
              delay={TEAM_SOLO_DELAYS.member(perRow * at + index)}
              className="flex-none"
            >
              <Member member={member} tint={side.tint} width={width} small={rows.length > 1} />
            </Rise>
          ))}
        </div>
      ))}
    </div>
  );
}

function Member({
  member,
  tint,
  width,
  small,
}: {
  member: DrawnMember;
  tint: string;
  /** Of the place, in stage units. */
  width: number;
  /** One of two rows. */
  small: boolean;
}) {
  const lines = [member.given, member.family].filter(Boolean);
  return (
    <div
      className="flex flex-col items-center px-[calc(var(--stage-unit)*0.5)]"
      style={{ width: `calc(var(--stage-unit) * ${width})` }}
    >
      <MemberPhoto
        member={member}
        tint={tint}
        className={small ? 'w-[calc(var(--stage-unit)*7.2)]' : 'w-[calc(var(--stage-unit)*15)]'}
      />
      <p
        className={`mt-[calc(var(--stage-unit)*0.6)] w-full break-words text-center font-semibold leading-[1.1] ${typeThatFits(lines, width - 1, small ? 0.85 : 1.2)}`}
      >
        {lines.map((line, at) => (
          <span key={at} className="block">
            {line}
          </span>
        ))}
      </p>
    </div>
  );
}

/** The place of one name on its side of a line, in stage units. */
const NAME_WIDTH = 22.3;

/** The columns of the two teams are narrow: the names of the Fighters have the middle. */
const NARROW_NAME: Record<NameSize, string> = {
  hero: "text-[1.7em] [font-variation-settings:'opsz'_77]",
  title: 'text-[1em]',
  name: 'text-[0.7em]',
};

interface TeamCompareProps extends FacingProps {
  /** The bouts won, or nothing. */
  lines: ComparisonLine[];
  members: FacingMembers[];
}

/** Step 4: the bouts won, then the Fighters of the two teams face to face, number by number. */
export function TeamCompareScene(props: TeamCompareProps) {
  const { left, right, lines, moves, t } = props;
  const column = (side: DrawnSide, place: string) => (
    <div
      className={`absolute top-[calc(var(--stage-unit)*30)] w-[calc(var(--stage-unit)*22.5)] text-center ${place}`}
    >
      <NameUnderPhoto
        side={side}
        twoLines
        moves={moves}
        delays={TEAM_COMPARE_DELAYS}
        types={NARROW_NAME}
      />
    </div>
  );
  return (
    <>
      {column(left, 'left-[calc(var(--stage-unit)*1.5)]')}
      {column(right, 'right-[calc(var(--stage-unit)*1.5)]')}
      <div className="absolute left-[calc(var(--stage-unit)*25)] top-[calc(var(--stage-unit)*20.4)] w-[calc(var(--stage-unit)*50)]">
        {lines.map((line) => (
          <ComparisonRow
            key={line.key}
            line={line}
            left={left}
            right={right}
            moves={moves}
            delay={TEAM_COMPARE_DELAYS.boutsWon}
            t={t}
          />
        ))}
      </div>
      <FacingLines {...props} />
    </>
  );
}

/** Up to ten lines share the room. Fewer than five are not spread over all of it. */
function FacingLines({ left, right, members, moves }: TeamCompareProps) {
  const close = members.length > 5;
  return (
    <div className="absolute left-[calc(var(--stage-unit)*25)] top-[calc(var(--stage-unit)*26.4)] flex h-[calc(var(--stage-unit)*28.4)] w-[calc(var(--stage-unit)*50)] flex-col">
      {members.map((facing, at) => (
        <Rise
          key={facing.number}
          moves={moves}
          delay={TEAM_COMPARE_DELAYS.member(at)}
          className="max-h-[calc(var(--stage-unit)*7)] flex-1"
        >
          <div
            data-testid="team-line"
            className="grid h-full grid-cols-[1fr_calc(var(--stage-unit)*5)_1fr] items-center border-t border-stage-foreground/20"
          >
            <FacingName member={facing[left.color]} close={close} className="text-right" />
            <p className="text-center text-[0.75em] tabular-nums leading-none text-stage-foreground/70">
              {facing.number}
            </p>
            <FacingName member={facing[right.color]} close={close} />
          </div>
        </Rise>
      ))}
    </div>
  );
}

/** A name on its side of the line; nobody there leaves the place empty. */
function FacingName({
  member,
  close,
  className = '',
}: {
  member: DrawnMember | null;
  /** More than five lines: each name has one line. With fewer, a long one takes two. */
  close: boolean;
  className?: string;
}) {
  if (!member) return <span />;
  const parts = [member.given, member.family].filter(Boolean);
  const name = parts.join(' ');
  const oneLine = close || fitsOneLine(name, NAME_WIDTH, 1);
  const lines = oneLine ? [name] : parts;
  // Two lines at the largest type would touch the rules above and under them.
  const most = close ? 0.85 : oneLine ? 1.2 : 1;
  return (
    <p
      className={`min-w-0 break-words font-semibold leading-[1.1] ${typeThatFits(lines, NAME_WIDTH, most)} ${className}`}
    >
      {lines.map((line, at) => (
        <span key={at} className="block">
          {line}
        </span>
      ))}
    </p>
  );
}
