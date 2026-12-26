import { presentableBoutOf, presentableInputOf } from '../presentation/presentable-bout';

type Row = Record<string, unknown>;

/**
 * What a bout's summary says of its phase (`match-summaries.ts`): its kind, and whether the bout can be
 * presented on the big screen (ruling 1823), from which the pad shows its presentation control.
 *
 * The summary reads the phase and the Tournament apart from the bout's row. A phase is read for a
 * bracket bout only: no other bout is ever presented, so it needs no config.
 */
export function summaryPhaseOf(
  view: {
    match_id: string;
    tournament_id: string;
    phase_id: string | null;
    phase_type: string | null;
  },
  context: { bouts: Map<string, Row>; tournaments: Map<string, Row>; phases: Map<string, Row> },
) {
  const phases = {
    type: view.phase_type,
    config_json: context.phases.get(view.phase_id ?? '')?.['config_json'],
    tournaments: context.tournaments.get(view.tournament_id),
  };
  const bout = { ...context.bouts.get(view.match_id), phases };
  return {
    phaseType: view.phase_type ?? null,
    presentable: presentableBoutOf(presentableInputOf(bout)).presentable,
  };
}
