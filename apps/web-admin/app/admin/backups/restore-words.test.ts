import { describe, expect, it } from 'vitest';
import { backupRefusal, lastBackupReason, uploadProgressWords } from './restore-words';

const t = (key: string) => key;
const size = (bytes: number) => `${bytes} B`;

describe('the backups screen during a deploy on the server', () => {
  it('words a refused backup, restore or delete as the deploy, not as another operation', () => {
    expect(backupRefusal({ code: 'deploy_running' }, t, size)).toBe(
      'admin.systemVersions.actions.deployRunning',
    );
    expect(backupRefusal({ code: 'ops_busy' }, t, size)).toBe('admin.backups.opsBusy');
  });

  it('words a night missed for a deploy as the deploy, not as another operation', () => {
    expect(lastBackupReason({ code: 'scheduled_backup_missed_deploy', error: 'x' }, t)).toBe(
      'admin.backups.scheduledBackupMissedDeploy',
    );
    expect(lastBackupReason({ code: 'scheduled_backup_missed', error: 'x' }, t)).toBe(
      'admin.backups.scheduledBackupMissed',
    );
  });

  it("words an upload's wait by what it waits for", () => {
    expect(uploadProgressWords({ phase: 'waiting', for: 'deploy' }, t, size)).toBe(
      'admin.backups.uploadWaitingDeploy',
    );
    expect(uploadProgressWords({ phase: 'waiting', for: 'ops' }, t, size)).toBe(
      'admin.backups.uploadWaiting',
    );
  });
});
