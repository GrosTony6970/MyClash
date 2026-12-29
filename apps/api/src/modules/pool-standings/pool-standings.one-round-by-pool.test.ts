/**
 * A Tournament of one pool round gives the standings it gave before 0313 (spec, Done when 1): the
 * inline snapshots were taken on the code of before, and the new code answers the same, but for
 * the `round` and the `started` each Pool now carries.
 */
import { describe, expect, it } from 'vitest';
import { standings } from './pool-rounds.fixtures';

/** An answer without the `round` each Pool now carries: what the code of before answered. */
const withoutRound = (answer: unknown) =>
  JSON.parse(
    JSON.stringify(answer, (key, value: unknown) => (key === 'round' ? undefined : value)),
  );

describe('one pool round: the answers of before, by Pool', () => {
  // Round 1 alone. The snapshots were taken on the code of before 0313.
  const oneRound = () => standings('none');

  it('by Pool', async () => {
    const answer = await oneRound().getPoolStandings('t-1', 'by-pool', 1);
    expect(withoutRound(answer)).toMatchInlineSnapshot(`
      {
        "columns": [
          {
            "decimals": 4,
            "key": "score",
            "label": "Score",
            "sortDesc": true,
            "type": "number",
          },
          {
            "key": "W",
            "label": "Wins",
            "sortDesc": true,
            "type": "number",
          },
          {
            "key": "L",
            "label": "Losses",
            "sortDesc": false,
            "type": "number",
          },
          {
            "key": "D",
            "label": "Draws",
            "sortDesc": true,
            "type": "number",
          },
          {
            "key": "F",
            "label": "Forfeits",
            "sortDesc": false,
            "type": "number",
          },
          {
            "key": "ptsScored",
            "label": "Points scored",
            "sortDesc": true,
            "type": "number",
          },
          {
            "key": "ptsConceded",
            "label": "Points conceded",
            "sortDesc": false,
            "type": "number",
          },
          {
            "key": "diff",
            "label": "Differential",
            "sortDesc": true,
            "type": "number",
          },
          {
            "key": "doubles",
            "label": "Doubles",
            "sortDesc": false,
            "type": "number",
          },
          {
            "key": "hitsGiven",
            "label": "Hits given",
            "sortDesc": true,
            "type": "number",
          },
          {
            "key": "hitsReceived",
            "label": "Hits received",
            "sortDesc": false,
            "type": "number",
          },
        ],
        "pools": [
          {
            "poolId": "pool-1",
            "poolName": "Pool 1",
            "rows": [
              {
                "club": null,
                "colour": null,
                "decidingTiebreak": null,
                "displayName": "anna",
                "entrantId": "anna",
                "kind": "individual",
                "logoUrl": null,
                "outStatus": null,
                "rank": 1,
                "stats": {
                  "D": 0,
                  "F": 0,
                  "L": 0,
                  "W": 1,
                  "diff": 3,
                  "doubles": 0,
                  "hitsGiven": 0,
                  "hitsReceived": 0,
                  "ptsConceded": 2,
                  "ptsScored": 5,
                  "score": 3,
                },
                "status": "completed",
              },
              {
                "club": null,
                "colour": null,
                "decidingTiebreak": {
                  "direction": "desc",
                  "key": "score",
                  "mine": 0,
                  "theirs": 3,
                },
                "displayName": "ben",
                "entrantId": "ben",
                "kind": "individual",
                "logoUrl": null,
                "outStatus": null,
                "rank": 2,
                "stats": {
                  "D": 0,
                  "F": 0,
                  "L": 1,
                  "W": 0,
                  "diff": -3,
                  "doubles": 0,
                  "hitsGiven": 0,
                  "hitsReceived": 0,
                  "ptsConceded": 5,
                  "ptsScored": 2,
                  "score": 0,
                },
                "status": "completed",
              },
            ],
            "started": true,
            "status": "completed",
          },
          {
            "poolId": "pool-2",
            "poolName": "Pool 2",
            "rows": [
              {
                "club": null,
                "colour": null,
                "decidingTiebreak": null,
                "displayName": "chloe",
                "entrantId": "chloe",
                "kind": "individual",
                "logoUrl": null,
                "outStatus": null,
                "rank": 1,
                "stats": {
                  "D": 0,
                  "F": 0,
                  "L": 0,
                  "W": 1,
                  "diff": 3,
                  "doubles": 0,
                  "hitsGiven": 0,
                  "hitsReceived": 0,
                  "ptsConceded": 2,
                  "ptsScored": 5,
                  "score": 3,
                },
                "status": "completed",
              },
              {
                "club": null,
                "colour": null,
                "decidingTiebreak": {
                  "direction": "desc",
                  "key": "score",
                  "mine": 0,
                  "theirs": 3,
                },
                "displayName": "dan",
                "entrantId": "dan",
                "kind": "individual",
                "logoUrl": null,
                "outStatus": null,
                "rank": 2,
                "stats": {
                  "D": 0,
                  "F": 0,
                  "L": 1,
                  "W": 0,
                  "diff": -3,
                  "doubles": 0,
                  "hitsGiven": 0,
                  "hitsReceived": 0,
                  "ptsConceded": 5,
                  "ptsScored": 2,
                  "score": 0,
                },
                "status": "completed",
              },
            ],
            "started": true,
            "status": "completed",
          },
        ],
        "ruleset": {
          "contentFingerprint": null,
          "label": "TF_v1",
          "scoreFormula": "score = (wins × winBonus + targetPoints) / max(timesHit + doublePenalty(doubles), 1)",
        },
        "rulesetCode": "TF_v1",
        "rulesetVersion": "1.0.0",
      }
    `);
  });
});
