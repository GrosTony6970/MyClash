import { StatusBadge, type Translator } from '@myclash/ui';

/**
 * The mark of an entrant the bracket holds on the public Standings (rulings 1390, 1400), in the
 * overall table and each Pool's: words, not a colour alone. No hook, as `TeamOutBadge`. It brings
 * its own space, as `TeamOutBadge` does, for a line that is a flex box with a gap.
 */
export function InBracketMark({ t }: { t: Translator }) {
  return (
    <>
      {' '}
      <StatusBadge semantic="ready" surface="light" size="sm" className="align-middle">
        {t('publicApp.tournament.standings.inBracket')}
      </StatusBadge>
    </>
  );
}
