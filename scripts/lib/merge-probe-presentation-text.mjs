/**
 * The short text for the big screen (migration 0360, ruling 1825): what a merge does with it, and what
 * its two columns take. The profile that is kept keeps its own text, or takes the other's when it has
 * none; a revert leaves it there, as it leaves the bio.
 */
import {
  P,
  PERSON,
  lastMerge,
  merge,
  refusal,
  revert,
  scenarioCheck,
} from './merge-probe-fixture.mjs';

const write = (q, profile, text) =>
  q`UPDATE global_persons SET presentation_text = ${text} WHERE id = ${profile}`;

const textOf = (q, profile) =>
  q`SELECT presentation_text AS text FROM global_persons WHERE id = ${profile}`.then(
    (rows) => rows[0].text,
  );

/** The two profiles' texts, survivor first, after a merge that found these two. */
async function merged(q, survivor, mergedAway) {
  await write(q, P.target, survivor);
  await write(q, P.source, mergedAway);
  await merge(q, P.source, P.target);
  return [await textOf(q, P.target), await textOf(q, P.source)];
}

/** What each column answers this text: null when it takes it, else the refusal's code. */
const takes = async (q, text) => [
  (await refusal(q, (sp) => write(sp, P.source, text)))?.code ?? null,
  (
    await refusal(
      q,
      (sp) => sp`UPDATE persons SET presentation_text = ${text} WHERE id = ${PERSON.s1}`,
    )
  )?.code ?? null,
];

const CHECK_VIOLATION = '23514';
const BOTH_REFUSE = [CHECK_VIOLATION, CHECK_VIOLATION];

export async function presentationTextFollowsTheMerge(tx) {
  await scenarioCheck(
    tx,
    'a survivor with no text takes the merged profile’s, and a revert leaves both',
    [
      ['from a', 'from a'],
      ['from a', 'from a'],
    ],
    async (q) => {
      const after = await merged(q, null, 'from a');
      await revert(q, (await lastMerge(q, P.source)).id);
      return [after, [await textOf(q, P.target), await textOf(q, P.source)]];
    },
  );
  await scenarioCheck(tx, 'a survivor keeps its own text', ['from b', 'from a'], (q) =>
    merged(q, 'from b', 'from a'),
  );
  await scenarioCheck(tx, 'a survivor keeps its text over none', ['from b', null], (q) =>
    merged(q, 'from b', null),
  );
  for (const [label, text, answer] of [
    ['80 characters', 'é'.repeat(80), [null, null]],
    ['81 characters', 'é'.repeat(81), BOTH_REFUSE],
    ["'': no text is null", '', BOTH_REFUSE],
    ['a new line', 'a\nb', BOTH_REFUSE],
    ['a carriage return', 'a\rb', BOTH_REFUSE],
  ]) {
    await scenarioCheck(tx, `both columns, ${label}`, answer, (q) => takes(q, text));
  }
}
