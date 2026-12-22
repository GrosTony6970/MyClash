/**
 * The pair-lock cases of `scripts/db-fightbook-race-probe.mjs`: a block committed while a pick or a
 * scan waits on it is seen by that pick or scan, which refuses.
 *
 * `kit` is the race probe's: `check`, `race`, `pick`, `scan`, `showCode`, `codeLeft`, the profiles `F`
 * and Julie's `SECOND_CALL`.
 */
const block = (q, blocker, blocked) => q`SELECT public.fightbook_block(${blocker}, ${blocked})`;

/** Julie blocks Paul while she picks him on her second call: the pick waits, then sees the block. */
export async function pickAgainstBlock({ check, race, pick, F, SECOND_CALL }) {
  const { b, waited } = await race(
    (tx) => block(tx, F.julie, F.paul),
    (sp) => pick(sp, F.paul, SECOND_CALL),
  );
  check('a pick during a block: it waits on the pair lock', waited, true);
  check('a pick during a block', b, { refused: 'not_open' });
}

/** Marc blocks Paul while he scans Paul's code: the scan waits, then sees the block. */
export async function scanAgainstBlock({ check, race, scan, showCode, codeLeft, F }) {
  const hash = await showCode(F.paul);
  const { b, waited } = await race(
    (tx) => block(tx, F.marc, F.paul),
    (sp) => scan(sp, hash, F.marc),
  );
  check('a scan during a block: it waits on the pair lock', waited, true);
  check(
    'a scan during a block, and the code it leaves',
    [b, await codeLeft(hash)],
    [{ refused: 'you_blocked' }, 1],
  );
}
