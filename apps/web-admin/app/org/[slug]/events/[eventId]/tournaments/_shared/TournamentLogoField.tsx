'use client';

import { useRef, useState } from 'react';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { validateLogoFile } from '@/lib/validate-logo-file';

const apiUrl = getPublicApiUrl();

type Toast = ReturnType<typeof useToast>;

/** Uploads `file` as the Tournament's logo: its new address, or null when refused (said). */
async function uploadLogo(tournamentId: string, file: File, t: Translator, toast: Toast) {
  const check = validateLogoFile(file);
  if (!check.ok) {
    toast.error(t(check.errorKey));
    return null;
  }
  const fd = new FormData();
  fd.append('file', file);
  const r = await apiRequest<{ url: string }>(apiUrl, `/api/v1/tournaments/${tournamentId}/logo`, {
    method: 'POST',
    body: fd,
  });
  if (!r.ok) {
    const message = failureMessage(r, t, t('organizer.events.logoUploadFailed'));
    if (message) toast.error(message);
    return null;
  }
  toast.success(t('organizer.events.logoUploadSuccess'));
  return r.data.url;
}

/** Clears the Tournament's logo: whether the server took it (a refusal is said). */
async function removeLogo(tournamentId: string, t: Translator, toast: Toast) {
  const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
    method: 'PATCH',
    body: { logoUrl: null },
  });
  if (r.ok) return true;
  const message = failureMessage(r, t, t('admin.common.removeFailed'));
  if (message) toast.error(message);
  return false;
}

/**
 * A Tournament's logo, on its Tournament settings tab (wizard plan, decision 22): the ONE owner of
 * the upload and the removal. A picked file uploads at once, and a removal saves at once: neither
 * waits for the tab's Save. Closed whole on an archived Event, or for a reader below admin.
 */
export function TournamentLogoField({
  tournamentId,
  storedUrl,
  disabled,
}: {
  tournamentId: string;
  /** The logo the Tournament's read holds; null for none. */
  storedUrl: string | null;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const toast = useToast();
  // Set by an upload or a removal; until then, the read's own.
  const [newLogo, setNewLogo] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const logoUrl = newLogo === undefined ? storedUrl : newLogo;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.settings.logoLabel')}
      </legend>
      <div className="flex items-center gap-3">
        <LogoPreview url={logoUrl} />
        <LogoButtons
          hasLogo={logoUrl !== null}
          busy={busy}
          onPick={(file) =>
            run(async () => {
              const url = await uploadLogo(tournamentId, file, t, toast);
              if (url) setNewLogo(url);
            })
          }
          onRemove={() =>
            run(async () => {
              if (await removeLogo(tournamentId, t, toast)) setNewLogo(null);
            })
          }
        />
      </div>
    </fieldset>
  );
}

function LogoButtons({
  hasLogo,
  busy,
  onPick,
  onRemove,
}: {
  hasLogo: boolean;
  busy: boolean;
  onPick: (file: File) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <PickButton hasLogo={hasLogo} busy={busy} onPick={onPick} />
        {hasLogo && (
          <button
            type="button"
            onClick={() => void onRemove()}
            disabled={busy}
            className="rounded-md px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-50"
          >
            {t('organizer.tournaments.settings.logoRemove')}
          </button>
        )}
      </div>
      <p className="text-[11px] text-muted">{t('organizer.tournaments.settings.logoHelp')}</p>
    </div>
  );
}

function LogoPreview({ url }: { url: string | null }) {
  const { t } = useI18n();
  return (
    <div className="h-16 w-16 rounded-full overflow-hidden border border-border bg-background flex items-center justify-center shrink-0">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- user-uploaded logo from external API origin; next/image optimization not configured for this host
        <img
          src={url}
          alt={t('organizer.tournaments.settings.logoPreviewAlt')}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="text-[10px] text-muted">—</span>
      )}
    </div>
  );
}

/** The hidden file input and the button that opens it; the input is emptied after each pick. */
function PickButton({
  hasLogo,
  busy,
  onPick,
}: {
  hasLogo: boolean;
  busy: boolean;
  onPick: (file: File) => Promise<void>;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file)
            void onPick(file).finally(() => {
              if (input.current) input.current.value = '';
            });
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={busy}
        className="rounded-md border border-border px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
      >
        {busy
          ? t('organizer.tournaments.settings.logoUploading')
          : hasLogo
            ? t('organizer.tournaments.settings.logoReplace')
            : t('organizer.tournaments.settings.logoUpload')}
      </button>
    </>
  );
}
