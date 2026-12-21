'use client';

/**
 * The picker as every referee board opens it: the Event's referee board and the Pools,
 * bracket and Swiss tabs. ONE owner of what a pick does there (quick win O8): it sends
 * one assignment at a time, shows a refusal INSIDE the picker (it used to land on the
 * page, behind the picker's backdrop), and closes once the assignment is saved. A new
 * picker starts with no refusal: each one is mounted when it opens.
 */

import { useRef, useState } from 'react';
import { CandidatePicker } from './CandidatePicker';
import type { AssignPick } from './assign-referee';
import { replacesOf, roleFor } from './place-holders';
import type {
  AssignAnswer,
  AssignmentBoardPool,
  AssignmentBoardRoleSlot,
  PickerCandidate,
} from './useAssignmentBoard';

export interface PickerTarget {
  pool: Pick<AssignmentBoardPool, 'id' | 'kind' | 'name' | 'tournamentName' | 'roleSlots'>;
  slot: AssignmentBoardRoleSlot;
}

interface BoardPickerProps {
  target: PickerTarget;
  manualAssign: (pick: AssignPick) => Promise<AssignAnswer>;
  /** The board itself is saving something else. */
  busy: boolean;
  /** The Event's names of its referee skills, to name the slot. */
  skillNameById: ReadonlyMap<string, string>;
  onClose: () => void;
}

export function BoardCandidatePicker({
  target,
  manualAssign,
  busy,
  skillNameById,
  onClose,
}: BoardPickerProps) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // A second click lands before the render that turns the buttons off.
  const out = useRef(false);

  async function assign(candidate: PickerCandidate, confirm: boolean, onlyEmptyBouts: boolean) {
    if (out.current) return;
    out.current = true;
    setSending(true);
    setRefusal(null);
    try {
      const { pool, slot } = target;
      const role = roleFor(slot, candidate);
      const answer = await manualAssign({
        poolId: pool.id,
        slotIndex: slot.slotIndex,
        role,
        personId: candidate.personId,
        confirm,
        ...(onlyEmptyBouts
          ? { replaces: undefined, onlyEmptyBouts }
          : { replaces: replacesOf(pool, slot, role) }),
      });
      if (answer.assigned) onClose();
      else setRefusal(answer.refusal);
    } finally {
      out.current = false;
      setSending(false);
    }
  }

  return (
    <CandidatePicker
      pool={target.pool}
      slot={target.slot}
      skillNameById={skillNameById}
      refusal={refusal}
      busy={busy || sending}
      onAssign={(...picked) => void assign(...picked)}
      onCancel={onClose}
    />
  );
}
