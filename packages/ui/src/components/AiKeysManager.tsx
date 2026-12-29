'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { useConfirm } from './useConfirm';
import { Button } from './Button';
import { DataTable, DataTableCell, DataTableHead, DataTableRow } from './DataTable';
import { NameButton } from './NameButton';
import { RowActionButton } from './RowActionButton';
import { AiKeysUnread } from './AiKeysUnread';
import {
  AiKeyFormDialog,
  type AiKeyFormValues,
  type AiKeyModelOption,
  type AiKeyProvider,
} from './AiKeyFormDialog';

interface AiKeyItem {
  id: string;
  label: string;
  provider: AiKeyProvider;
  model: string | null;
  keyLast4: string | null;
  monthlyBudgetEur: number | null;
  spentMtdEur: number;
  isActive: boolean;
  updatedAt: string;
}

type ModelsMap = Record<AiKeyProvider, AiKeyModelOption[]>;

/** Registry-vs-live model drift for a single key's provider. */
interface ModelSyncReport {
  provider: string;
  registered: string[];
  live: string[];
  newAtProvider: string[];
  missingAtProvider: string[];
}

export interface AiKeysManagerProps {
  /** Absolute URL of the keys collection (e.g. `${apiUrl}/api/v1/admin/ai-keys`). */
  apiBase: string;
  /** Absolute URL of `GET /ai/models`. */
  modelsUrl: string;
  t: (key: string, vars?: Record<string, string | number>) => string;
  /** i18n namespace prefix; leaves live under `<ns>.keys.*`. */
  ns: string;
  /** Called after any successful mutation (so a parent can refresh usage/budget). */
  onChanged?: () => void;
  /**
   * When true, each row gets a "Sync models" action that POSTs
   * `${apiBase}/${id}/model-sync` and expands an inline registry-vs-live diff.
   * Platform-admin only — that endpoint does not exist for org/fighter scopes,
   * so leave this off (default) everywhere else. Requires the
   * `<ns>.keys.sync*` leaves to exist for the given namespace.
   */
  perKeyModelSync?: boolean;
}

const PROVIDER_LABELS: Record<AiKeyProvider, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  mistral: 'Mistral',
  google: 'Google',
};

const EMPTY_MODELS: ModelsMap = { anthropic: [], openai: [], mistral: [], google: [] };

function eur(n: number): string {
  return `€${n.toFixed(2)}`;
}

/**
 * Self-contained multi-key manager: lists a scope's AI keys in one table
 * (masked key, per-key budget + month-to-date spend, active badge), with add /
 * edit / delete / set-active. Reused by the platform, org, and fighter pages —
 * they differ only by `apiBase` + i18n `ns`.
 */
export function AiKeysManager({
  apiBase,
  modelsUrl,
  t,
  ns,
  onChanged,
  perKeyModelSync = false,
}: AiKeysManagerProps) {
  // Null until read: "no key yet" over keys that exist invites a second one.
  const [keys, setKeys] = useState<AiKeyItem[] | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [models, setModels] = useState<ModelsMap>(EMPTY_MODELS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; editing: AiKeyItem | null }>({
    open: false,
    editing: null,
  });
  // Per-key model-sync state (only used when perKeyModelSync). One key's diff
  // is shown at a time; clicking Sync on another key replaces it.
  const [sync, setSync] = useState<{
    keyId: string;
    loading: boolean;
    report: ModelSyncReport | null;
    error: string | null;
  } | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  const key = useCallback(
    (leaf: string, vars?: Record<string, string | number>) => t(`${ns}.keys.${leaf}`, vars),
    [t, ns],
  );

  const loadKeys = useCallback(async () => {
    const res = await fetch(apiBase, { credentials: 'include' });
    if (!res.ok) throw new Error(key('loadError'));
    setKeys((await res.json()) as AiKeyItem[]);
  }, [apiBase, key]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setKeys(null);
    Promise.all([
      fetch(modelsUrl, { credentials: 'include' })
        .then((r) => (r.ok ? (r.json() as Promise<ModelsMap>) : null))
        .catch(() => null),
      fetch(apiBase, { credentials: 'include' }).then((r) =>
        r.ok ? (r.json() as Promise<AiKeyItem[]>) : Promise.reject(new Error(key('loadError'))),
      ),
    ])
      .then(([modelData, keyData]) => {
        if (cancelled) return;
        if (modelData) setModels(modelData);
        setKeys(keyData);
        setError(null);
      })
      .catch(() => {
        // The keys stay null: the line below the title says so.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBase, modelsUrl, key, refreshKey]);

  async function submitKey(values: AiKeyFormValues) {
    setBusy(true);
    setError(null);
    try {
      const editing = dialog.editing;
      const url = editing ? `${apiBase}/${editing.id}` : apiBase;
      const method = editing ? 'PATCH' : 'POST';
      const body: Record<string, unknown> = {
        label: values.label,
        provider: values.provider,
        model: values.model,
        monthlyBudgetEur: values.monthlyBudgetEur,
      };
      // Only send apiKey when set (blank in edit mode keeps the stored key).
      if (values.apiKey) body['apiKey'] = values.apiKey;
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const refusal = (await res.json().catch(() => null)) as { code?: string } | null;
        if (refusal?.code !== 'ai_key_new_provider_needs_key') throw new Error(key('saveError'));
        // Somebody moved this key to another provider since the list was read: show the new list.
        setDialog({ open: false, editing: null });
        await loadKeys();
        throw new Error(key('providerMoved'));
      }
      setDialog({ open: false, editing: null });
      await loadKeys();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : key('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function activate(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/${id}/activate`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) throw new Error(key('saveError'));
      setKeys((await res.json()) as AiKeyItem[]);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : key('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: AiKeyItem) {
    const sure = await confirm({
      title: key('deleteConfirm', { label: item.label }),
      confirmLabel: t('actions.delete'),
      cancelLabel: t('actions.cancel'),
      danger: true,
    });
    if (!sure) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/${item.id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!res.ok && res.status !== 204) throw new Error(key('saveError'));
      await loadKeys();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : key('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function syncKey(id: string) {
    setSync({ keyId: id, loading: true, report: null, error: null });
    try {
      // No request body → the endpoint diffs this key's provider registry
      // against its live models. Returns a ModelSyncReport.
      const res = await fetch(`${apiBase}/${id}/model-sync`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) throw new Error(key('syncError'));
      setSync({
        keyId: id,
        loading: false,
        report: (await res.json()) as ModelSyncReport,
        error: null,
      });
    } catch (e) {
      setSync({
        keyId: id,
        loading: false,
        report: null,
        error: e instanceof Error ? e.message : key('syncError'),
      });
    }
  }

  function modelLabel(item: AiKeyItem): string {
    if (!item.model) return key('defaultModel');
    const opt = (models[item.provider] ?? []).find((m) => m.id === item.model);
    return opt?.label ?? item.model;
  }

  return (
    <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold text-foreground">{key('title')}</h2>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={busy || keys === null}
          onClick={() => setDialog({ open: true, editing: null })}
        >
          {key('addKey')}
        </Button>
      </div>

      {error && (
        <div className="mb-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted">{t('common.loading')}</p>
      ) : keys === null ? (
        <AiKeysUnread
          message={key('loadError')}
          retryLabel={t('actions.retry')}
          onRetry={() => setRefreshKey((n) => n + 1)}
        />
      ) : keys.length === 0 ? (
        <p className="rounded-md border border-border bg-background px-4 py-6 text-center text-sm text-muted">
          {key('empty')}
        </p>
      ) : (
        <DataTable>
          <DataTableHead>
            <DataTableCell as="th">{key('colLabel')}</DataTableCell>
            <DataTableCell as="th">{key('colProvider')}</DataTableCell>
            <DataTableCell as="th">{key('colModel')}</DataTableCell>
            <DataTableCell as="th">{key('colKey')}</DataTableCell>
            <DataTableCell as="th">{key('colBudget')}</DataTableCell>
            <DataTableCell as="th">{key('colSpent')}</DataTableCell>
            <DataTableCell as="th">{key('colActive')}</DataTableCell>
            <DataTableCell as="th" className="text-right">
              {key('colActions')}
            </DataTableCell>
          </DataTableHead>
          <tbody>
            {keys.map((item) => {
              const syncing = perKeyModelSync && sync?.keyId === item.id && sync.loading;
              const showDiff = perKeyModelSync && sync?.keyId === item.id && !sync.loading;
              return (
                <Fragment key={item.id}>
                  <DataTableRow>
                    <DataTableCell className="font-medium text-foreground">
                      <NameButton
                        disabled={busy}
                        onClick={() => setDialog({ open: true, editing: item })}
                      >
                        {item.label}
                      </NameButton>
                    </DataTableCell>
                    <DataTableCell>{PROVIDER_LABELS[item.provider]}</DataTableCell>
                    <DataTableCell>{modelLabel(item)}</DataTableCell>
                    <DataTableCell mono>{`••••${item.keyLast4 ?? '••••'}`}</DataTableCell>
                    <DataTableCell>
                      {item.monthlyBudgetEur == null
                        ? key('unlimited')
                        : eur(item.monthlyBudgetEur)}
                    </DataTableCell>
                    <DataTableCell>{eur(item.spentMtdEur)}</DataTableCell>
                    <DataTableCell>
                      {item.isActive ? (
                        <span className="inline-flex items-center rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
                          {key('active')}
                        </span>
                      ) : (
                        <RowActionButton
                          variant="neutral"
                          disabled={busy}
                          onClick={() => void activate(item.id)}
                        >
                          {key('setActive')}
                        </RowActionButton>
                      )}
                    </DataTableCell>
                    <DataTableCell className="text-right">
                      <div className="inline-flex gap-1.5">
                        {perKeyModelSync && (
                          <RowActionButton
                            variant="neutral"
                            disabled={busy || syncing}
                            onClick={() => void syncKey(item.id)}
                          >
                            {syncing ? key('syncing') : key('syncModels')}
                          </RowActionButton>
                        )}
                        <RowActionButton
                          variant="edit"
                          disabled={busy}
                          onClick={() => setDialog({ open: true, editing: item })}
                        >
                          {key('edit')}
                        </RowActionButton>
                        <RowActionButton
                          variant="danger"
                          disabled={busy}
                          onClick={() => void remove(item)}
                        >
                          {key('delete')}
                        </RowActionButton>
                      </div>
                    </DataTableCell>
                  </DataTableRow>
                  {showDiff && (
                    <tr className="border-t border-border">
                      <td colSpan={8} className="bg-background px-3 py-3 text-sm">
                        {sync?.error ? (
                          <p className="text-danger">{sync.error}</p>
                        ) : sync?.report ? (
                          sync.report.missingAtProvider.length === 0 &&
                          sync.report.newAtProvider.length === 0 ? (
                            <p className="text-success">{key('syncUpToDate')}</p>
                          ) : (
                            <div className="space-y-3">
                              {sync.report.missingAtProvider.length > 0 && (
                                <div>
                                  <p className="font-medium text-danger">{key('syncRetired')}</p>
                                  <ul className="mt-1 list-disc pl-5 text-foreground-secondary">
                                    {sync.report.missingAtProvider.map((id) => (
                                      <li key={id}>{id}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {sync.report.newAtProvider.length > 0 && (
                                <div>
                                  <p className="font-medium text-foreground">{key('syncNew')}</p>
                                  <ul className="mt-1 list-disc pl-5 text-foreground-secondary">
                                    {sync.report.newAtProvider.map((id) => (
                                      <li key={id}>{id}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          )
                        ) : null}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </DataTable>
      )}

      <AiKeyFormDialog
        open={dialog.open}
        mode={dialog.editing ? 'edit' : 'create'}
        models={models}
        t={t}
        ns={ns}
        busy={busy}
        initial={
          dialog.editing
            ? {
                label: dialog.editing.label,
                provider: dialog.editing.provider,
                model: dialog.editing.model,
                monthlyBudgetEur: dialog.editing.monthlyBudgetEur,
                keyLast4: dialog.editing.keyLast4,
              }
            : undefined
        }
        onSubmit={(values) => void submitKey(values)}
        onCancel={() => setDialog({ open: false, editing: null })}
      />
      {confirmDialog}
    </section>
  );
}
