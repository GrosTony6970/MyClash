/** What goes with a phase, or with a whole Tournament, when it is deleted or drawn again (UX U20). */
export interface RemovalCounts {
  /** Registrations and Teams of the Tournament; 0 when one phase is asked. */
  entries: number;
  pools: number;
  bouts: number;
  /** The bouts with a time on the schedule. */
  timedBouts: number;
  /** The referee duties on its Pools and its bouts. */
  duties: number;
}
