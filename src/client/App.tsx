import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  AuthMeResponse,
  CatalogItem,
  CharityRecord,
  DonationInput,
  DonationRecord,
} from '../shared/types';
import { validateDonationInput } from '../shared/validation';
import {
  api,
  consumeAuthError,
  getStoredToken,
  initialOAuthQuery,
  setStoredToken,
} from './api';
import { clientCache, type CachedWorkspace } from './cache';
import { DonationWriteQueue } from './writeQueue';
import {
  computeClientSummary,
  createInitialDonationForm,
  downloadBase64Pdf,
  type DonationFormState,
} from './state';
import { BrandLogo } from './components/BrandLogo';
import { LoginView } from './components/LoginView';
import { TopBar } from './components/TopBar';
import { KpiStrip } from './components/KpiStrip';
import { DonationsTab } from './components/DonationsTab';
import { CharitiesTab } from './components/CharitiesTab';
import { ValuationTab } from './components/ValuationTab';
import { DonationModal } from './components/DonationModal';
import { CharityModal } from './components/CharityModal';
import { AdminPanel } from './components/AdminPanel';
import { ReceiptViewerModal } from './components/ReceiptViewerModal';

type ActiveTab = 'donations' | 'charities' | 'valuation';

function computeAvailableYears(donations: DonationRecord[]): number[] {
  const set = new Set<number>([new Date().getFullYear()]);
  for (const d of donations) {
    if (d.taxYear > 0) set.add(d.taxYear);
  }
  return Array.from(set).sort((a, b) => b - a);
}

export function App() {
  const initialToken = getStoredToken();
  const cachedWs = initialToken ? clientCache.getWorkspace() : null;
  const cachedCat = initialToken ? clientCache.getCatalog() : null;
  const currentYear = new Date().getFullYear();

  const [token, setToken] = useState<string>(initialToken);
  const [exchangingOAuth, setExchangingOAuth] = useState<boolean>(
    Boolean(initialOAuthQuery.code && initialOAuthQuery.state)
  );
  const [workspace, setWorkspace] = useState<CachedWorkspace | null>(cachedWs);
  const [authLoading, setAuthLoading] = useState<boolean>(Boolean(initialToken && !cachedWs));
  const [syncing, setSyncing] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>(() =>
    initialOAuthQuery.error
      ? initialOAuthQuery.error === 'access_denied'
        ? 'Google Sign-In was cancelled.'
        : `Sign-in failed (${initialOAuthQuery.error}).`
      : consumeAuthError()
  );
  const [loginUrl, setLoginUrl] = useState<string>('');
  const clientNonceRef = useRef<string>(
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  );

  const [activeTab, setActiveTab] = useState<ActiveTab>('donations');
  const [taxYear, setTaxYear] = useState<number>(cachedWs?.lastSelectedYear ?? currentYear);
  const [catalog, setCatalog] = useState<CatalogItem[]>(cachedCat?.items ?? []);
  const [catalogHash, setCatalogHash] = useState<string>(cachedCat?.hash ?? '');
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);
  const [pendingWrites, setPendingWrites] = useState<number>(0);

  const [donationModalForm, setDonationModalForm] = useState<DonationFormState | null>(null);
  const [charityModalTarget, setCharityModalTarget] = useState<CharityRecord | null | undefined>(
    undefined
  );
  const [viewerDonation, setViewerDonation] = useState<DonationRecord | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [toast, setToast] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3500);
  };

  const saveWorkspace = (next: CachedWorkspace) => {
    setWorkspace(next);
    clientCache.setWorkspace(next);
  };

  // Serialized FIFO batching write queue per session token
  const writeQueue = useMemo(
    () =>
      new DonationWriteQueue(
        async (inputs) => {
          const res = await api.donationSaveBatch(token, inputs);
          return res.saved;
        },
        50,
        (count) => setPendingWrites(count)
      ),
    [token]
  );

  // Complete direct OAuth callback on custom domain (charitytrack.hughesplex.uk/?code=...&state=...)
  useEffect(() => {
    if (!initialOAuthQuery.code || !initialOAuthQuery.state) return;
    let cancelled = false;
    setExchangingOAuth(true);
    api
      .authExchangeCode(initialOAuthQuery.code, initialOAuthQuery.state)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.token) {
          setStoredToken(res.token);
          setAuthError('');
          setToken(res.token);
        } else {
          setAuthError(res.errorMessage || 'Google Sign-In failed.');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      })
      .finally(() => {
        if (!cancelled) setExchangingOAuth(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Pre-fetch OAuth URL while logged out
  useEffect(() => {
    if (token || exchangingOAuth) return;
    let cancelled = false;
    const fetchUrl = () => {
      api
        .authGetLoginUrl(clientNonceRef.current)
        .then((res) => {
          if (!cancelled) setLoginUrl(res.url);
        })
        .catch(() => {
          // Will surface if user clicks Sign In
        });
    };
    fetchUrl();
    const timer = window.setInterval(fetchUrl, 8 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, exchangingOAuth]);

  // Single-RPC bootstrap (loads me + ALL years of donations/charities + delta catalog in 1 call!)
  const refreshAll = async (t: string, knownHash: string) => {
    setSyncing(true);
    try {
      const boot = await api.appBootstrap(t, knownHash);
      const nextWs: CachedWorkspace = {
        me: boot.me,
        availableYears: boot.availableYears,
        charities: boot.charities,
        donations: boot.donations,
        lastSelectedYear: taxYear,
      };
      saveWorkspace(nextWs);
      if (boot.catalog) {
        setCatalog(boot.catalog);
        setCatalogHash(boot.catalogHash);
        clientCache.setCatalog({ hash: boot.catalogHash, items: boot.catalog });
      } else if (boot.catalogHash) {
        setCatalogHash(boot.catalogHash);
      }
      setAuthLoading(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Session expired. Please sign in again.';
      if (msg.includes('UNAUTHORIZED')) {
        setStoredToken('');
        clientCache.clearAll();
        setToken('');
        setWorkspace(null);
        setAuthError(msg);
      } else {
        showToast(msg);
      }
      setAuthLoading(false);
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (!token) {
      setWorkspace(null);
      setAuthLoading(false);
      return;
    }
    if (!workspace) setAuthLoading(true);
    void refreshAll(token, catalogHash);
  }, [token]);

  const reloadCatalog = async (t: string) => {
    setCatalogLoading(true);
    try {
      const items = await api.catalogGetItems(t);
      setCatalog(items);
      setCatalogHash('');
      clientCache.setCatalog({ hash: '', items });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reload Valuation Guide.');
    } finally {
      setCatalogLoading(false);
    }
  };

  const handleSignIn = async () => {
    setAuthError('');
    setAuthLoading(true);
    try {
      const { url } = await api.authGetLoginUrl(clientNonceRef.current);
      setLoginUrl(url);
      try {
        if (window.top) window.top.location.href = url;
        else window.location.href = url;
      } catch {
        window.location.href = url;
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to start Google Sign-In.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = () => {
    setStoredToken('');
    clientCache.clearAll();
    setToken('');
    setWorkspace(null);
    setCatalog([]);
    setCatalogHash('');
  };

  const handleYearChange = (year: number) => {
    setTaxYear(year);
    if (workspace) {
      saveWorkspace({ ...workspace, lastSelectedYear: year });
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const pdf = await api.receiptGeneratePdf(token, taxYear);
      downloadBase64Pdf(pdf.filename, pdf.base64Pdf);
      showToast(`Downloaded ${pdf.filename}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const openAddDonation = (prefill?: Partial<DonationFormState>) => {
    const defaultCharityId =
      workspace?.charities.find((c) => !c.archived)?.charityId || '';
    setDonationModalForm({
      ...createInitialDonationForm(defaultCharityId),
      ...prefill,
    });
  };

  const handleEditDonation = (d: DonationRecord) => {
    setDonationModalForm({
      donationId: d.donationId,
      expectedUpdatedAt: d.updatedAt,
      type: d.type,
      charityId: d.charityId,
      donationDate: d.donationDate,
      itemName: d.itemName,
      category: d.category,
      quality: d.quality || 'High',
      quantity: d.quantity !== null ? String(d.quantity) : '1',
      unitFmv: d.unitFmv !== null ? String(d.unitFmv) : '',
      isCustomItem: false,
      paymentType: d.paymentType || 'Cash',
      amount: d.type === 'cash' ? String(d.totalValue) : '',
      receiptRef: d.receiptRef,
      notes: d.notes,
    });
  };

  const handleSubmitDonation = async (payload: DonationInput, keepOpen: boolean) => {
    if (!workspace) return;
    const validated = validateDonationInput(payload);
    if (!validated.valid) {
      throw new Error(validated.errors.join(' '));
    }

    const uid = workspace.me.user.userId;
    const tempId =
      payload.donationId || `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const s = validated.sanitized;
    const optimisticRecord: DonationRecord = {
      donationId: tempId,
      userId: uid,
      taxYear: validated.taxYear,
      charityId: s.charityId,
      donationDate: s.donationDate,
      type: s.type,
      itemName: s.type === 'goods' ? String(s.itemName || '') : '',
      category: s.type === 'goods' ? String(s.category || '') : '',
      quality: s.type === 'goods' ? (s.quality ?? 'High') : '',
      quantity: s.type === 'goods' ? Number(s.quantity) : null,
      unitFmv: s.type === 'goods' ? Number(s.unitFmv) : null,
      paymentType: s.type === 'cash' ? (s.paymentType ?? 'Cash') : '',
      receiptRef: String(s.receiptRef || ''),
      totalValue: validated.totalValue,
      notes: String(s.notes || ''),
      sourceKey: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const previousWs = workspace;
    const exists = workspace.donations.some((d) => d.donationId === tempId);
    const nextDonations = exists
      ? workspace.donations.map((d) => (d.donationId === tempId ? optimisticRecord : d))
      : [optimisticRecord, ...workspace.donations];
    nextDonations.sort((a, b) => b.donationDate.localeCompare(a.donationDate));
    saveWorkspace({
      ...workspace,
      availableYears: computeAvailableYears(nextDonations),
      donations: nextDonations,
    });

    if (!keepOpen) setDonationModalForm(null);

    try {
      const saved = await writeQueue.enqueue(payload);
      setWorkspace((cur) => {
        if (!cur) return cur;
        const reconciled = cur.donations.map((d) =>
          d.donationId === tempId || d.donationId === saved.donationId ? saved : d
        );
        const updated: CachedWorkspace = {
          ...cur,
          availableYears: computeAvailableYears(reconciled),
          donations: reconciled,
        };
        clientCache.setWorkspace(updated);
        return updated;
      });
      showToast('Donation saved.');
    } catch (err) {
      saveWorkspace(previousWs);
      const msg = err instanceof Error ? err.message : 'Failed to save donation.';
      showToast(msg);
      if (msg.includes('CONFLICT')) {
        void refreshAll(token, catalogHash);
      }
      if (keepOpen) throw err;
    }
  };

  const handleDeleteDonation = async (d: DonationRecord) => {
    if (!workspace) return;
    if (d.donationId.startsWith('temp-')) {
      showToast('Still syncing this item—try again in a moment.');
      return;
    }
    if (!confirm(`Delete this ${d.type} donation (${d.itemName || d.paymentType})?`)) return;
    const prev = workspace;
    const nextDonations = workspace.donations.filter((x) => x.donationId !== d.donationId);
    saveWorkspace({
      ...workspace,
      availableYears: computeAvailableYears(nextDonations),
      donations: nextDonations,
    });
    try {
      await api.donationDelete(token, d.donationId);
      showToast('Donation deleted.');
    } catch (err) {
      saveWorkspace(prev);
      showToast(err instanceof Error ? err.message : 'Failed to delete donation.');
    }
  };

  // Clean signing-in transition screen while exchanging OAuth code
  if (exchangingOAuth) {
    return (
      <div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-emerald-50/40 to-slate-100 p-4">
        <div class="bg-white rounded-2xl shadow-sm border border-slate-200 px-8 py-7 flex flex-col items-center gap-3 text-center max-w-xs w-full">
          <BrandLogo size="md" />
          <div class="text-sm font-semibold text-slate-900">Signing you in to CharityTrack…</div>
          <div class="w-36 h-1.5 rounded-full bg-emerald-100 overflow-hidden">
            <div class="w-1/2 h-full bg-emerald-600 rounded-full animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (!token || (!workspace && !authLoading)) {
    return (
      <LoginView
        loading={authLoading}
        error={authError}
        loginUrl={loginUrl}
        onSignIn={handleSignIn}
      />
    );
  }

  if (!workspace) {
    return (
      <div class="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div class="w-full max-w-4xl space-y-6 animate-pulse">
          <div class="h-14 bg-white rounded-2xl border border-slate-200" />
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div class="h-28 bg-white rounded-2xl border border-slate-200" />
            <div class="h-28 bg-white rounded-2xl border border-slate-200" />
            <div class="h-28 bg-white rounded-2xl border border-slate-200" />
          </div>
          <div class="h-64 bg-white rounded-2xl border border-slate-200" />
        </div>
      </div>
    );
  }

  const me: AuthMeResponse = workspace.me;
  const charities = workspace.charities;
  const availableYears = workspace.availableYears;
  const activeYear = availableYears.includes(taxYear) ? taxYear : availableYears[0];
  const yearDonations = useMemo(
    () => workspace.donations.filter((d) => d.taxYear === activeYear),
    [workspace.donations, activeYear]
  );
  const summary = useMemo(() => computeClientSummary(yearDonations), [yearDonations]);

  return (
    <div class="min-h-screen bg-slate-50 pb-16">
      <TopBar
        me={me}
        taxYear={activeYear}
        availableYears={availableYears}
        exportingPdf={exportingPdf}
        syncing={syncing || pendingWrites > 0}
        onYearChange={handleYearChange}
        onAddDonation={() => openAddDonation()}
        onExportPdf={handleExportPdf}
        onOpenAdmin={() => setAdminOpen(true)}
        onSignOut={handleSignOut}
      />

      <main class="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
        {pendingWrites > 0 && (
          <div class="mb-4 inline-flex items-center gap-2 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-medium text-emerald-800">
            <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Syncing {pendingWrites} update{pendingWrites > 1 ? 's' : ''} to Google Sheets…
          </div>
        )}

        <KpiStrip taxYear={activeYear} summary={summary} />

        {/* Navigation tabs */}
        <div class="flex items-center gap-1 border-b border-slate-200 mb-6">
          {(
            [
              ['donations', 'Donations'],
              ['charities', 'Charities'],
              ['valuation', 'Valuation Guide'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              class={`px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px transition ${
                activeTab === id
                  ? 'border-emerald-600 text-emerald-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTab === 'donations' && (
          <DonationsTab
            charities={charities}
            donations={yearDonations}
            onEdit={handleEditDonation}
            onDelete={handleDeleteDonation}
            onViewReceipt={(d) => setViewerDonation(d)}
            onAddFirst={() => openAddDonation()}
            onCopyToast={showToast}
          />
        )}

        {activeTab === 'charities' && (
          <CharitiesTab
            charities={charities}
            donations={yearDonations}
            onAddCharity={() => setCharityModalTarget(null)}
            onEditCharity={(c) => setCharityModalTarget(c)}
            onToggleArchive={async (c) => {
              try {
                const updated = await api.charityArchive(token, c.charityId, !c.archived);
                saveWorkspace({
                  ...workspace,
                  charities: workspace.charities.map((x) =>
                    x.charityId === updated.charityId ? updated : x
                  ),
                });
                showToast(updated.archived ? 'Charity archived.' : 'Charity restored.');
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Failed to update charity.');
              }
            }}
          />
        )}

        {activeTab === 'valuation' && (
          <ValuationTab
            items={catalog}
            loading={catalogLoading && catalog.length === 0}
            isAdmin={me.user.role === 'admin'}
            onDonateItem={(item) =>
              openAddDonation({
                type: 'goods',
                itemName: item.item,
                category: item.category,
                quality: 'High',
                unitFmv: String(item.effectiveHigh),
                isCustomItem: false,
              })
            }
            onToggleActive={async (item) => {
              try {
                await api.adminToggleCatalogItemActive(token, item.rowIndex, !item.active);
                const next = catalog.map((x) =>
                  x.rowIndex === item.rowIndex ? { ...x, active: !item.active } : x
                );
                setCatalog(next);
                clientCache.setCatalog({ hash: '', items: next });
                showToast(item.active ? `Hidden "${item.item}".` : `Restored "${item.item}".`);
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Failed to update catalog item.');
              }
            }}
          />
        )}
      </main>

      {donationModalForm && (
        <DonationModal
          token={token}
          initialForm={donationModalForm}
          charities={charities}
          catalog={catalog}
          onClose={() => setDonationModalForm(null)}
          onRequestNewCharity={() => setCharityModalTarget(null)}
          onSubmitDonation={handleSubmitDonation}
        />
      )}

      {charityModalTarget !== undefined && (
        <CharityModal
          token={token}
          initial={charityModalTarget}
          onClose={() => setCharityModalTarget(undefined)}
          onSaved={(saved) => {
            setCharityModalTarget(undefined);
            const exists = workspace.charities.some((c) => c.charityId === saved.charityId);
            saveWorkspace({
              ...workspace,
              charities: exists
                ? workspace.charities.map((c) => (c.charityId === saved.charityId ? saved : c))
                : [...workspace.charities, saved],
            });
            if (donationModalForm) {
              setDonationModalForm((prev) => (prev ? { ...prev, charityId: saved.charityId } : prev));
            }
            showToast(`Saved ${saved.name}.`);
          }}
        />
      )}

      {adminOpen && me.user.role === 'admin' && (
        <AdminPanel
          token={token}
          allowSignups={me.allowSignups ?? true}
          onClose={() => setAdminOpen(false)}
          onAllowSignupsChanged={(allowSignups) =>
            saveWorkspace({ ...workspace, me: { ...workspace.me, allowSignups } })
          }
          onCatalogMutated={() => reloadCatalog(token)}
          onSuggestionsCountChanged={(pendingSuggestionsCount) =>
            saveWorkspace({ ...workspace, me: { ...workspace.me, pendingSuggestionsCount } })
          }
        />
      )}

      {viewerDonation && (
        <ReceiptViewerModal
          token={token}
          donation={viewerDonation}
          onClose={() => setViewerDonation(null)}
        />
      )}

      {toast && (
        <div class="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 text-white px-4 py-2.5 text-xs font-medium shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
