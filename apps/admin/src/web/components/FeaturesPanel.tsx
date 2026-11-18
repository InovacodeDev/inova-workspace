import { useCallback, useEffect, useState } from 'react';
import { SlidersHorizontal, Users } from '@phosphor-icons/react';
import { apiFetch } from './api';
import { formatDateTime } from './theme';
import { Button, LabelChip, SegmentedControl, SelectField, Switch } from './UiPrimitives';
import type {
  AdminAccountItem,
  AppFeatureItem,
  EffectiveFeatureItem,
  FeatureOverrideItem,
  FeaturesCatalogResponse,
  ToastInput,
} from './types';

interface FeaturesPanelProps {
  onShowToast: (toast: ToastInput) => void;
  onFeaturesUpdated?: () => void;
}

type OverrideMode = 'default' | 'allow' | 'deny';

const OVERRIDE_OPTIONS: ReadonlyArray<{ value: OverrideMode; label: string }> = [
  { value: 'default', label: 'Padrão' },
  { value: 'allow', label: 'Liberado' },
  { value: 'deny', label: 'Bloqueado' },
];

function overrideToMode(override: boolean | null): OverrideMode {
  if (override === true) return 'allow';
  if (override === false) return 'deny';
  return 'default';
}

function modeToOverride(mode: OverrideMode): boolean | null {
  switch (mode) {
    case 'allow':
      return true;
    case 'deny':
      return false;
    case 'default':
      return null;
  }
}

export function FeaturesPanel({ onShowToast, onFeaturesUpdated }: FeaturesPanelProps) {
  const [features, setFeatures] = useState<AppFeatureItem[]>([]);
  const [overrides, setOverrides] = useState<FeatureOverrideItem[]>([]);
  const [accounts, setAccounts] = useState<AdminAccountItem[]>([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [accountFeatures, setAccountFeatures] = useState<EffectiveFeatureItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingAccount, setLoadingAccount] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const loadCatalogAndAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const [featRes, accRes] = await Promise.all([
        apiFetch<FeaturesCatalogResponse>('/api/v1/features'),
        apiFetch<{ accounts: AdminAccountItem[] }>('/api/v1/accounts'),
      ]);
      setFeatures(featRes.features);
      setOverrides(featRes.overrides);
      setAccounts(accRes.accounts);
      const firstId = accRes.accounts[0]?.id ?? '';
      setSelectedUserId((prev) => prev || firstId);
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao carregar módulos.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  const loadAccountFeatures = useCallback(
    async (userId: string) => {
      if (!userId) {
        setAccountFeatures([]);
        return;
      }
      setLoadingAccount(true);
      try {
        const res = await apiFetch<{ userId: string; features: EffectiveFeatureItem[] }>(
          `/api/v1/accounts/${userId}/features`,
        );
        setAccountFeatures(res.features);
      } catch (err: unknown) {
        onShowToast({
          text: err instanceof Error ? err.message : 'Erro ao carregar permissões da conta.',
          tone: 'error',
        });
      } finally {
        setLoadingAccount(false);
      }
    },
    [onShowToast],
  );

  useEffect(() => {
    queueMicrotask(() => {
      void loadCatalogAndAccounts();
    });
  }, [loadCatalogAndAccounts]);

  useEffect(() => {
    if (!selectedUserId) return;
    queueMicrotask(() => {
      void loadAccountFeatures(selectedUserId);
    });
  }, [selectedUserId, loadAccountFeatures]);

  const handleToggleGlobal = async (feature: AppFeatureItem, nextEnabled: boolean) => {
    setSavingKey(`global:${feature.key}`);
    try {
      await apiFetch(`/api/v1/features/${feature.key}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabledGlobally: nextEnabled }),
      });
      await loadCatalogAndAccounts();
      if (selectedUserId) {
        await loadAccountFeatures(selectedUserId);
      }
      onFeaturesUpdated?.();
      onShowToast({
        text: `${feature.name} ${nextEnabled ? 'ativado' : 'desativado'} globalmente.`,
      });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar módulo.',
        tone: 'error',
      });
    } finally {
      setSavingKey(null);
    }
  };

  const handleSetOverride = async (options: {
    userId: string;
    featureKey: string;
    enabled: boolean | null;
  }) => {
    setSavingKey(`user:${options.userId}:${options.featureKey}`);
    try {
      await apiFetch(`/api/v1/accounts/${options.userId}/features/${options.featureKey}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: options.enabled }),
      });
      await loadCatalogAndAccounts();
      if (selectedUserId === options.userId) {
        await loadAccountFeatures(options.userId);
      }
      onFeaturesUpdated?.();
      onShowToast({ text: 'Permissão individual atualizada.' });
    } catch (err: unknown) {
      onShowToast({
        text: err instanceof Error ? err.message : 'Erro ao atualizar permissão.',
        tone: 'error',
      });
    } finally {
      setSavingKey(null);
    }
  };

  const accountOptions = accounts.map((acc) => ({
    value: acc.id,
    label: `${acc.name} (${acc.email})`,
  }));

  return (
    <div className="space-y-5">
      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex items-center gap-2.5">
          <SlidersHorizontal size={20} className="text-primary-fill" />
          <div>
            <h2 className="text-heading-sm text-text-primary">Módulos globais</h2>
            <p className="text-body-sm text-text-secondary">
              Controle a disponibilidade padrão de cada módulo para todo o domínio.
            </p>
          </div>
        </div>

        {loading && features.length === 0 ? (
          <p className="py-4 text-body-sm text-text-secondary">Carregando catálogo...</p>
        ) : features.length === 0 ? (
          <p className="py-4 text-body-sm text-text-tertiary">Nenhum módulo configurado.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {features.map((feat) => (
              <li
                key={feat.key}
                className="flex flex-wrap items-center justify-between gap-4 py-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-label-md text-text-primary">{feat.name}</span>
                    <span className="rounded-[6px] bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
                      {feat.key}
                    </span>
                    <LabelChip
                      name={feat.enabledGlobally ? 'Ativo globalmente' : 'Desativado globalmente'}
                      tone={feat.enabledGlobally ? 'success' : 'warning'}
                    />
                  </div>
                  <p className="text-body-sm text-text-secondary">{feat.description}</p>
                  <p className="text-body-sm text-text-tertiary">
                    Atualizado em {formatDateTime(feat.updatedAt)}
                  </p>
                </div>

                <Switch
                  checked={feat.enabledGlobally}
                  disabled={savingKey === `global:${feat.key}`}
                  label={`Alternar módulo ${feat.name}`}
                  onChange={(checked) => void handleToggleGlobal(feat, checked)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users size={20} className="text-secondary-fill" />
            <div>
              <h2 className="text-heading-sm text-text-primary">Permissões por conta</h2>
              <p className="text-body-sm text-text-secondary">
                Sobrescreva módulos para uma conta específica sem alterar o padrão global.
              </p>
            </div>
          </div>

          {accountOptions.length > 0 && (
            <div className="w-full sm:w-80">
              <SelectField
                size="sm"
                value={selectedUserId}
                options={accountOptions}
                onChange={setSelectedUserId}
              />
            </div>
          )}
        </div>

        {accountOptions.length === 0 ? (
          <p className="text-body-sm text-text-tertiary">Nenhuma conta disponível.</p>
        ) : loadingAccount ? (
          <p className="text-body-sm text-text-secondary">Carregando permissões da conta...</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {accountFeatures.map((item) => (
              <li key={item.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-label-md text-text-primary">{item.name}</span>
                    <LabelChip
                      name={item.enabled ? 'Acesso efetivo: ativo' : 'Acesso efetivo: bloqueado'}
                      tone={item.enabled ? 'success' : 'danger'}
                    />
                  </div>
                  <p className="text-body-sm text-text-tertiary">
                    Padrão global: {item.enabledGlobally ? 'ativo' : 'desativado'}
                  </p>
                </div>

                <SegmentedControl
                  value={overrideToMode(item.userOverride)}
                  options={OVERRIDE_OPTIONS}
                  disabled={savingKey === `user:${selectedUserId}:${item.key}`}
                  ariaLabel={`Permissão de ${item.name}`}
                  onChange={(mode) =>
                    void handleSetOverride({
                      userId: selectedUserId,
                      featureKey: item.key,
                      enabled: modeToOverride(mode),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[14px] border border-border-default bg-bg-surface p-5 shadow-e1 space-y-3">
        <h3 className="text-heading-sm text-text-primary">Exceções individuais ativas</h3>
        {overrides.length === 0 ? (
          <p className="text-body-sm text-text-tertiary">
            Nenhuma exceção individual cadastrada. Todas as contas seguem o padrão global.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {overrides.map((ov) => (
              <li key={ov.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-label-md text-text-primary">{ov.userName}</span>
                    <span className="text-mono-sm text-text-secondary">{ov.userEmail}</span>
                    <span className="rounded-[6px] bg-bg-sunken px-2 py-0.5 text-mono-sm text-text-secondary">
                      {ov.featureKey}
                    </span>
                    <LabelChip
                      name={ov.enabled ? 'Liberado' : 'Bloqueado'}
                      tone={ov.enabled ? 'success' : 'danger'}
                    />
                  </div>
                  <p className="text-body-sm text-text-tertiary">
                    Atualizado em {formatDateTime(ov.updatedAt)}
                  </p>
                </div>

                <Button
                  size="sm"
                  variant="ghost"
                  disabled={savingKey === `user:${ov.userId}:${ov.featureKey}`}
                  onClick={() =>
                    void handleSetOverride({
                      userId: ov.userId,
                      featureKey: ov.featureKey,
                      enabled: null,
                    })
                  }
                >
                  Restaurar padrão
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
