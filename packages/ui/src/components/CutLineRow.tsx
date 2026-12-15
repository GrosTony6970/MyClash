import * as React from 'react';

export interface CutLineRowProps {
  /** The table's number of columns: the line spans them all. */
  span: number;
  /** What the line says, translated by the caller: "Above the line: go on to round 2". */
  label: string;
  /** The note after it while the round is not over ("not final"); null once it is final. */
  note: string | null;
  /** The public table's tighter cells (`px-3`); the admin's are `px-4`. */
  dense?: boolean;
}

/**
 * The line under who goes on, in a standings table (S2 part 2, Task 17; DESIGN.md "The cut line"):
 * one row across every column, an accent rule above it, its words beneath. Where it goes is
 * `cutMarks`'s. The ONE row for the admin's Standings tab and the public standings: it takes its
 * words as props, so the package translates nothing.
 */
export function CutLineRow({ span, label, note, dense = false }: CutLineRowProps) {
  return (
    <tr>
      <td
        colSpan={span}
        className={`border-t-2 border-accent ${dense ? 'px-3' : 'px-4'} py-1 text-xs font-semibold text-accent`}
      >
        {label}
        {note !== null && <span className="font-normal text-muted"> · {note}</span>}
      </td>
    </tr>
  );
}
