import type { ReactNode } from 'react';
import { AccentScope } from '@myclash/ui';
import { PublicPersonalShell } from '../../src/components/PublicPersonalShell';
import { WholePage } from '../../src/components/WholePage';

export default function PersonalSpaceLayout({ children }: { children: ReactNode }) {
  // The shell sets `data-accent="personal"` on the page; this gives it to the dialogs, which are
  // drawn outside the shell.
  return (
    <AccentScope value="personal">
      {/* Outside the shell, which draws no page on the server: it asks who is signed in first. */}
      <WholePage />
      <PublicPersonalShell>{children}</PublicPersonalShell>
    </AccentScope>
  );
}
