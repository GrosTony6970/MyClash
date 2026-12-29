-- 0372: the three Wessex League rulesets, and Points Cap's new name.
--
-- A built-in is code; its `is_system` row here is what the ruleset catalogue and the Clone button read,
-- and what lets a club name its code on a Tournament (0224). The row's formula is empty, as 0038's are:
-- the engine is packages/rulesets/src/wessex. Its targets and afterblow are TF_v1's, for the editor.
--
-- Points Cap ranks a Pool by the wins, so it is named "Wins only" (operator, 2026-12-29). Its code
-- stays: Tournaments and bouts store it. A name a platform admin gave it is kept.
--
-- No new table, so no new policy.

INSERT INTO public.custom_rulesets
  (code, version, name, description, status, score_formula, constants, tiebreakers, is_default,
   is_system, targets, has_afterblow, afterblow_mode, afterblow_valuation, afterblow_fixed_value)
SELECT
  built_in.code, '1.0.0', built_in.name, built_in.description, 'published',
  '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, FALSE, TRUE,
  '[{"name": "Deep", "value": 2}, {"name": "Shallow", "value": 1}]'::jsonb,
  TRUE, 'deductive', 'fixed', 1
FROM (VALUES
  ('Wessex_League', 'Wessex League',
   '3 points a win, 1 a draw. Then the hit difference, then the fewest doubles.'),
  ('Wessex_League_Doubles', 'Wessex League (doubles penalty)',
   'As Wessex League, less 1 point for every second double in a bout.'),
  ('Wessex_League_Wins', 'Wessex League (wins only)',
   '1 point a win, no draws. Then the points for minus against, then the fewest doubles.')
) AS built_in (code, name, description)
ON CONFLICT (code) DO NOTHING;

UPDATE public.custom_rulesets
   SET name = 'Wins only',
       description = 'Ranks by the wins, then the difference of points, then the points scored.',
       updated_at = NOW()
 WHERE code = 'Generic_PointsCap' AND is_system AND name = 'Generic points cap';
