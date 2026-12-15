'use client';

import { useRealtimeWithFallback } from '@/lib/supabase-browser';

/**
 * The bouts of the round before the one shown (S2 part 2, Task 16). The race named: round 1's last
 * bout ends while round 2 is open; each of its bout events reads the rounds again, and so does a
 * poll every 30 s (the channel is anonymous: RLS keeps a draft Event's rows off it), so "Draw
 * round 2" opens without a reload. Mounted only while a later round is shown.
 */
export function RoundBeforeWatch({ phaseId, onChange }: { phaseId: string; onChange: () => void }) {
  useRealtimeWithFallback({
    channelName: `pool-round-before-${phaseId}`,
    table: 'matches',
    filter: `phase_id=eq.${phaseId}`,
    event: '*',
    onEvent: onChange,
    onFallbackPoll: onChange,
  });
  return null;
}
