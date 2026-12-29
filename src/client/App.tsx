import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  AuthMeResponse,
  CatalogItem,
  CharityInput,
  CharityRecord,
  DonationInput,
  DonationRecord,
  DonationType,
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
import { applyTheme, getStoredTheme, type ThemeMode } from './theme';
import { ui } from './ui';
import { DonationWriteQueue } from './writeQueue';
import {
  computeClientSummary,
  createInitialDonationForm,
  downloadBase64Pdf,
  normalizeYmdDate,
  sortCharitiesAlpha,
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
import { BulkUploadModal } from './components/BulkUploadModal';
import { ConfirmDeleteModal } from './components/ConfirmDeleteModal';
import { AdminPanel } from './components/AdminPanel';
import { ReceiptViewerModal } from './components/ReceiptViewerModal';
import { SpeedDialFab } from './components/SpeedDialFab';
import { IconCharities, IconDonations, IconGuide } from './components/Icons';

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

  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());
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
  const [typeFilter, setTypeFilter] = useState<'all' | DonationType>('all');
  const [taxYear, setTaxYear] = useState<number>(cachedWs?.lastSelectedYear ?? currentYear);
  const [catalog, setCatalog] = useState<CatalogItem[]>(cachedCat?.items ?? []);
  const [catalogHash, setCatalogHash] = useState<string>(cachedCat?.hash ?? '');
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);
  const [queuePendingWrites, setQueuePendingWrites] = useState<number>(0);
  const [manualPendingWrites, setManualPendingWrites] = useState<number>(0);
  const pendingWrites = queuePendingWrites + manualPendingWrites;
  const pendingCharityIdsRef = useRef<Map<string, Promise<CharityRecord>>>(new Map());

  const [donationModalForm, setDonationModalForm] = useState<DonationFormState | null>(null);
  const [charityModalTarget, setCharityModalTarget] = useState<CharityRecord | null | undefined>(
    undefined
  );
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkCharityId, setBulkCharityId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DonationRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewerDonation, setViewerDonation] = useState<DonationRecord | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [toast, setToast] = useState('');

  // Keep Light / Dark / Follow System synchronized with OS media query
  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [theme]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3500);
  };

  const saveWorkspace = (next: CachedWorkspace) => {
    setWorkspace(next);
    clientCache.setWorkspace(next);
  };

  const writeQueue = useMemo(
    () =>
      new DonationWriteQueue(
        async (inputs) => {
          const res = await api.donationSaveBatch(token, inputs);
          return res.saved;
        },
        50,
        (count) => setQueuePendingWrites(count)
      ),
    [token]
  );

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

  useEffect(() => {
    if (token || exchangingOAuth) return;
    let cancelled = false;
    const fetchUrl = () => {
      api
        .authGetLoginUrl(clientNonceRef.current)
        .then((res) => {
          if (!cancelled) setLoginUrl(res.url);
        })
        .catch(() => {});
    };
    fetchUrl();
    const timer = window.setInterval(fetchUrl, 8 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, exchangingOAuth]);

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
      showToast(`Exported ${pdf.filename}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to export PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const sortedCharities = useMemo(
    () => (workspace ? sortCharitiesAlpha(workspace.charities) : []),
    [workspace?.charities]
  );

  const openAddDonation = (prefill?: Partial<DonationFormState>) => {
    const defaultCharityId =
      sortedCharities.find((c) => !c.archived)?.charityId || '';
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
      donationDate: normalizeYmdDate(d.donationDate),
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

    const existingDonation = payload.donationId
      ? workspace.donations.find((d) => d.donationId === payload.donationId)
      : undefined;
    setWorkspace((cur) => {
      if (!cur) return cur;
      const exists = cur.donations.some((d) => d.donationId === tempId);
      const nextDonations = exists
        ? cur.donations.map((d) => (d.donationId === tempId ? optimisticRecord : d))
        : [optimisticRecord, ...cur.donations];
      nextDonations.sort((a, b) => b.donationDate.localeCompare(a.donationDate));
      const updated: CachedWorkspace = {
        ...cur,
        availableYears: computeAvailableYears(nextDonations),
        donations: nextDonations,
      };
      clientCache.setWorkspace(updated);
      return updated;
    });

    if (!keepOpen) setDonationModalForm(null);

    try {
      let resolvedPayload = payload;
      const pendingCharity = pendingCharityIdsRef.current.get(payload.charityId);
      if (pendingCharity) {
        const realCharity = await pendingCharity;
        resolvedPayload = { ...payload, charityId: realCharity.charityId };
      }
      const saved = await writeQueue.enqueue(resolvedPayload);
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
      setWorkspace((cur) => {
        if (!cur) return cur;
        const rolledBackDonations = existingDonation
          ? cur.donations.map((d) => (d.donationId === tempId ? existingDonation : d))
          : cur.donations.filter((d) => d.donationId !== tempId);
        const rolledBack: CachedWorkspace = {
          ...cur,
          availableYears: computeAvailableYears(rolledBackDonations),
          donations: rolledBackDonations,
        };
        clientCache.setWorkspace(rolledBack);
        return rolledBack;
      });
      const msg = err instanceof Error ? err.message : 'Failed to save donation.';
      showToast(msg);
      if (msg.includes('CONFLICT')) {
        void refreshAll(token, catalogHash);
      }
      if (keepOpen) throw err;
    }
  };

  // All hooks MUST run unconditionally before any early return (Rules of Hooks)
  const availableYears = workspace?.availableYears ?? [currentYear];
  const activeYear = availableYears.includes(taxYear) ? taxYear : availableYears[0];
  const yearDonations = useMemo(
    () => (workspace ? workspace.donations.filter((d) => d.taxYear === activeYear) : []),
    [workspace, activeYear]
  );
  const summary = useMemo(() => computeClientSummary(yearDonations), [yearDonations]);

  const handleSaveBulk = async (inputs: DonationInput[]) => {
    if (!workspace || inputs.length === 0) return;
    const savedAll: DonationRecord[] = [];
    setManualPendingWrites((c) => c + 1);
    try {
      const resolvedInputs: DonationInput[] = [];
      for (const inp of inputs) {
        const pendingCharity = pendingCharityIdsRef.current.get(inp.charityId);
        if (pendingCharity) {
          const realCharity = await pendingCharity;
          resolvedInputs.push({ ...inp, charityId: realCharity.charityId });
        } else {
          resolvedInputs.push(inp);
        }
      }
      for (let i = 0; i < resolvedInputs.length; i += 50) {
        const chunk = resolvedInputs.slice(i, i + 50);
        const res = await api.donationSaveBatch(token, chunk);
        savedAll.push(...res.saved);
      }
    } finally {
      setManualPendingWrites((c) => Math.max(0, c - 1));
      if (savedAll.length > 0) {
        setWorkspace((cur) => {
          if (!cur) return cur;
          const merged = [...savedAll, ...cur.donations].sort((a, b) =>
            b.donationDate.localeCompare(a.donationDate)
          );
          const updated: CachedWorkspace = {
            ...cur,
            availableYears: computeAvailableYears(merged),
            donations: merged,
          };
          clientCache.setWorkspace(updated);
          return updated;
        });
      }
    }
    showToast(`Added ${savedAll.length} donations.`);
  };

  const handleConfirmDelete = async () => {
    if (!workspace || !deleteTarget) return;
    const d = deleteTarget;
    if (d.donationId.startsWith('temp-')) {
      showToast('Still syncing this item—try again in a moment.');
      setDeleteTarget(null);
      return;
    }
    setDeleting(true);
    const prev = workspace;
    const nextDonations = workspace.donations.filter((x) => x.donationId !== d.donationId);
    saveWorkspace({
      ...workspace,
      availableYears: computeAvailableYears(nextDonations),
      donations: nextDonations,
    });
    try {
      await api.donationDelete(token, d.donationId);
      setDeleteTarget(null);
      showToast('Donation deleted.');
    } catch (err) {
      saveWorkspace(prev);
      showToast(err instanceof Error ? err.message : 'Failed to delete donation.');
    } finally {
      setDeleting(false);
    }
  };

  const handleSubmitCharity = (payload: CharityInput) => {
    if (!workspace) return;
    if (payload.charityId && payload.charityId.startsWith('temp-charity-')) {
      showToast('Still saving this charity—try again in a moment.');
      return;
    }
    setCharityModalTarget(undefined);
    const isEdit = Boolean(payload.charityId);
    const tempId =
      payload.charityId || `temp-charity-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const existing = workspace.charities.find((c) => c.charityId === tempId);
    const optimisticCharity: CharityRecord = {
      charityId: tempId,
      userId: workspace.me.user.userId,
      name: payload.name,
      address: payload.address || '',
      ein: payload.ein || '',
      defaultType: payload.defaultType || 'both',
      archived: existing?.archived ?? false,
      createdAt: existing?.createdAt || new Date().toISOString(),
    };

    setWorkspace((cur) => {
      if (!cur) return cur;
      const nextCharities = isEdit
        ? cur.charities.map((c) => (c.charityId === tempId ? optimisticCharity : c))
        : [...cur.charities, optimisticCharity];
      const updated: CachedWorkspace = { ...cur, charities: nextCharities };
      clientCache.setWorkspace(updated);
      return updated;
    });

    if (donationModalForm) {
      setDonationModalForm((prev) => (prev ? { ...prev, charityId: tempId } : prev));
    }
    if (bulkOpen) {
      setBulkCharityId(tempId);
    }
    showToast(`Saved ${optimisticCharity.name}.`);

    setManualPendingWrites((c) => c + 1);
    const reqPromise = api.charitySave(token, payload);
    if (!isEdit) {
      pendingCharityIdsRef.current.set(tempId, reqPromise);
    }

    reqPromise
      .then((saved) => {
        setWorkspace((cur) => {
          if (!cur) return cur;
          const seen = new Set<string>();
          const dedupedCharities: CharityRecord[] = [];
          for (const c of cur.charities) {
            const next =
              c.charityId === tempId || c.charityId === saved.charityId ? saved : c;
            if (!seen.has(next.charityId)) {
              seen.add(next.charityId);
              dedupedCharities.push(next);
            }
          }
          const reconciled: CachedWorkspace = {
            ...cur,
            charities: dedupedCharities,
            donations: cur.donations.map((d) =>
              d.charityId === tempId ? { ...d, charityId: saved.charityId } : d
            ),
          };
          clientCache.setWorkspace(reconciled);
          return reconciled;
        });
        setDonationModalForm((prev) =>
          prev && prev.charityId === tempId ? { ...prev, charityId: saved.charityId } : prev
        );
        setBulkCharityId((prev) => (prev === tempId ? saved.charityId : prev));
      })
      .catch((err) => {
        setWorkspace((cur) => {
          if (!cur) return cur;
          const rolledBackCharities = isEdit
            ? cur.charities.map((c) => (c.charityId === tempId && existing ? existing : c))
            : cur.charities.filter((c) => c.charityId !== tempId);
          const rolledBack: CachedWorkspace = { ...cur, charities: rolledBackCharities };
          clientCache.setWorkspace(rolledBack);
          return rolledBack;
        });
        if (!isEdit) {
          setDonationModalForm((prev) =>
            prev && prev.charityId === tempId ? { ...prev, charityId: '' } : prev
          );
          setBulkCharityId((prev) => (prev === tempId ? '' : prev));
        }
        showToast(err instanceof Error ? err.message : 'Failed to save charity.');
      })
      .finally(() => {
        pendingCharityIdsRef.current.delete(tempId);
        setManualPendingWrites((c) => Math.max(0, c - 1));
      });
  };

  if (exchangingOAuth) {
    return (
      <div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-emerald-50/40 to-slate-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 p-4">
        <div class={`${ui.card} px-8 py-7 flex flex-col items-center gap-3.5 text-center max-w-xs w-full`}>
          <BrandLogo size="md" />
          <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Signing you in to CharityTrack…
          </div>
          <div
            role="status"
            aria-label="Signing in"
            class="w-7 h-7 rounded-full border-2 border-emerald-200 dark:border-emerald-900 border-t-emerald-600 dark:border-t-emerald-400 animate-spin"
          />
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
      <div class={`${ui.page} flex items-center justify-center p-6`}>
        <div class="w-full max-w-4xl space-y-6 animate-pulse">
          <div class={`h-14 ${ui.card}`} />
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div class={`h-28 ${ui.card}`} />
            <div class={`h-28 ${ui.card}`} />
            <div class={`h-28 ${ui.card}`} />
          </div>
          <div class={`h-64 ${ui.card}`} />
        </div>
      </div>
    );
  }

  const me: AuthMeResponse = workspace.me;
  const charities = sortedCharities;

  const navItems = [
    { id: 'donations' as const, label: 'Donations', icon: IconDonations },
    { id: 'charities' as const, label: 'Charities', icon: IconCharities },
    { id: 'valuation' as const, label: 'Guide', fullLabel: 'Valuation Guide', icon: IconGuide },
  ];

  return (
    <div class={`${ui.page} pb-28 sm:pb-24`}>
      <TopBar
        me={me}
        taxYear={activeYear}
        availableYears={availableYears}
        exportingPdf={exportingPdf}
        syncing={syncing || pendingWrites > 0}
        theme={theme}
        onThemeChange={setTheme}
        onYearChange={handleYearChange}
        onExportPdf={handleExportPdf}
        onOpenAdmin={() => setAdminOpen(true)}
        onSignOut={handleSignOut}
      />

      <main class="max-w-6xl mx-auto px-3.5 sm:px-6 pt-4 sm:pt-6">
        {pendingWrites > 0 && (
          <div class="mb-4 inline-flex items-center gap-2 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-3 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-300">
            <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Syncing {pendingWrites} update{pendingWrites > 1 ? 's' : ''} to Google Sheets…
          </div>
        )}

        <KpiStrip
          taxYear={activeYear}
          summary={summary}
          typeFilter={typeFilter}
          isOnDonationsTab={activeTab === 'donations'}
          onSelectTypeFilter={(next) => {
            setTypeFilter(next);
            if (activeTab !== 'donations') setActiveTab('donations');
          }}
        />

        {/* Desktop top tabs (hidden on mobile where bottom tab bar owns nav) */}
        <div class="hidden sm:flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 mb-6">
          {navItems.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              class={`px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px transition ${
                activeTab === t.id
                  ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t.fullLabel || t.label}
            </button>
          ))}
        </div>

        {activeTab === 'donations' && (
          <DonationsTab
            charities={charities}
            donations={yearDonations}
            typeFilter={typeFilter}
            onTypeFilterChange={setTypeFilter}
            onEdit={handleEditDonation}
            onDelete={(d) => setDeleteTarget(d)}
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
            onDonateCharity={(c) => {
              if (
                c.charityId.startsWith('temp-charity-') &&
                !pendingCharityIdsRef.current.has(c.charityId)
              ) {
                showToast('Still saving this charity—try again in a moment.');
                return;
              }
              openAddDonation({
                charityId: c.charityId,
                type: c.defaultType === 'cash' ? 'cash' : 'goods',
              });
            }}
            onEditCharity={(c) => {
              if (c.charityId.startsWith('temp-charity-')) {
                showToast('Still saving this charity—try again in a moment.');
                return;
              }
              setCharityModalTarget(c);
            }}
            onToggleArchive={async (c) => {
              if (c.charityId.startsWith('temp-charity-')) {
                showToast('Still saving this charity—try again in a moment.');
                return;
              }
              const prevArchived = c.archived;
              const nextArchived = !prevArchived;
              setWorkspace((cur) => {
                if (!cur) return cur;
                const nextWs: CachedWorkspace = {
                  ...cur,
                  charities: cur.charities.map((x) =>
                    x.charityId === c.charityId ? { ...x, archived: nextArchived } : x
                  ),
                };
                clientCache.setWorkspace(nextWs);
                return nextWs;
              });
              showToast(nextArchived ? 'Charity archived.' : 'Charity restored.');
              setManualPendingWrites((n) => n + 1);
              try {
                const updated = await api.charityArchive(token, c.charityId, nextArchived);
                setWorkspace((cur) => {
                  if (!cur) return cur;
                  const nextWs: CachedWorkspace = {
                    ...cur,
                    charities: cur.charities.map((x) =>
                      x.charityId === updated.charityId ? updated : x
                    ),
                  };
                  clientCache.setWorkspace(nextWs);
                  return nextWs;
                });
              } catch (err) {
                setWorkspace((cur) => {
                  if (!cur) return cur;
                  const rolledBack: CachedWorkspace = {
                    ...cur,
                    charities: cur.charities.map((x) =>
                      x.charityId === c.charityId ? { ...x, archived: prevArchived } : x
                    ),
                  };
                  clientCache.setWorkspace(rolledBack);
                  return rolledBack;
                });
                showToast(err instanceof Error ? err.message : 'Failed to update charity.');
              } finally {
                setManualPendingWrites((n) => Math.max(0, n - 1));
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
              const prevActive = item.active;
              const nextActive = !prevActive;
              setCatalog((cur) => {
                const next = cur.map((x) =>
                  x.rowIndex === item.rowIndex ? { ...x, active: nextActive } : x
                );
                clientCache.setCatalog({ hash: '', items: next });
                return next;
              });
              setCatalogHash('');
              showToast(nextActive ? `Restored "${item.item}".` : `Hidden "${item.item}".`);
              setManualPendingWrites((n) => n + 1);
              try {
                await api.adminToggleCatalogItemActive(token, item.rowIndex, nextActive);
              } catch (err) {
                setCatalog((cur) => {
                  const rolledBack = cur.map((x) =>
                    x.rowIndex === item.rowIndex ? { ...x, active: prevActive } : x
                  );
                  clientCache.setCatalog({ hash: '', items: rolledBack });
                  return rolledBack;
                });
                showToast(err instanceof Error ? err.message : 'Failed to update catalog item.');
              } finally {
                setManualPendingWrites((n) => Math.max(0, n - 1));
              }
            }}
          />
        )}
      </main>

      {/* Expandable Speed-Dial FAB across all tabs */}
      <SpeedDialFab
        onAddDonation={() => openAddDonation()}
        onAddCharity={() => setCharityModalTarget(null)}
        onBulkAdd={() => setBulkOpen(true)}
      />

      {/* Mobile 3-tab bottom navigation bar (< sm) */}
      <nav
        aria-label="Primary navigation"
        class="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 py-1.5"
      >
        {navItems.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              class={`flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-semibold transition ${
                active
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon class="w-5 h-5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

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

      {bulkOpen && (
        <BulkUploadModal
          charities={charities}
          catalog={catalog}
          selectedCharityId={bulkCharityId}
          onClose={() => setBulkOpen(false)}
          onRequestNewCharity={() => setCharityModalTarget(null)}
          onSaveBulk={handleSaveBulk}
        />
      )}

      {charityModalTarget !== undefined && (
        <CharityModal
          token={token}
          initial={charityModalTarget}
          nested={Boolean(donationModalForm || bulkOpen)}
          onClose={() => setCharityModalTarget(undefined)}
          onSubmitCharity={handleSubmitCharity}
        />
      )}

      {deleteTarget && (
        <ConfirmDeleteModal
          donation={deleteTarget}
          deleting={deleting}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      {adminOpen && me.user.role === 'admin' && (
        <AdminPanel
          token={token}
          allowSignups={me.allowSignups ?? true}
          onClose={() => setAdminOpen(false)}
          onAllowSignupsChanged={(allowSignups) =>
            setWorkspace((cur) => {
              if (!cur) return cur;
              const nextWs: CachedWorkspace = { ...cur, me: { ...cur.me, allowSignups } };
              clientCache.setWorkspace(nextWs);
              return nextWs;
            })
          }
          onCatalogMutated={() => reloadCatalog(token)}
          onSuggestionsCountChanged={(pendingSuggestionsCount) =>
            setWorkspace((cur) => {
              if (!cur) return cur;
              const nextWs: CachedWorkspace = {
                ...cur,
                me: { ...cur.me, pendingSuggestionsCount },
              };
              clientCache.setWorkspace(nextWs);
              return nextWs;
            })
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
        <div class="fixed bottom-20 sm:bottom-5 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-24 z-[70] rounded-xl bg-slate-900 dark:bg-slate-800 text-white px-4 py-2.5 text-xs font-medium shadow-lg border border-slate-700/60">
          {toast}
        </div>
      )}
    </div>
  );
}
