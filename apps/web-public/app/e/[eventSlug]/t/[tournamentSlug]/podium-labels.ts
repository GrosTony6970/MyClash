import type { MedalPodiumProps, Translator } from '@myclash/ui';

/**
 * The podium's words on the public site, in the reader's language (hard rule 6): `MedalPodium`
 * has no words of its own. One owner for the Podium tab, the bracket tab and a Swiss podium.
 */
export function podiumLabels(t: Translator): MedalPodiumProps['labels'] {
  return {
    title: t('publicApp.tournament.tabs.podium'),
    gold: t('publicApp.tournament.finalRanking.champion'),
    silver: t('publicApp.tournament.finalRanking.runnerUp'),
    bronze: t('publicApp.tournament.finalRanking.third'),
    fourth: t('publicApp.tournament.finalRanking.fourth'),
    tbd: t('publicApp.tournament.podiumTbd'),
  };
}
