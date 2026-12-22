import type { ReactNode } from 'react';
import { AccentScope } from '@myclash/ui';
import { PublicPersonalShell } from '../../src/components/PublicPersonalShell';

export default function PersonalSpaceLayout({ children }: { children: ReactNode }) {
  // The shell sets `data-accent="personal"` on the page; this gives it to the dialogs, which are
  // drawn outside the shell.
  return (
    <AccentScope value="personal">
      <PublicPersonalShell>{children}</PublicPersonalShell>
    </AccentScope>
  );
}
