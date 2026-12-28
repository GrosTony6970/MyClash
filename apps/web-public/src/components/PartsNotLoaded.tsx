import { getServerT } from '@myclash/next-i18n/server';
import { everyReadCame } from '@/lib/page-reads';

/**
 * The line of a page that is drawn without all of its parts, so that a part left out is not read as "there
 * is none". Drawn after the page's last read (`everyReadCame`). On the server only.
 */
export async function PartsNotLoaded() {
  if (everyReadCame()) return null;
  const t = await getServerT();
  return (
    <p
      role="status"
      className="rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
    >
      {t('publicApp.partsNotLoaded')}
    </p>
  );
}
