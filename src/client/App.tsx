import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  AuthMeResponse,
  CatalogItem,
  CharityRecord,
  DonationInput,
  DonationRecord,
  YearDonationsResponse,
} from '../shared/types';
import { validateDonationInput } from '../shared/validation';
import {
  api,
  consumeAuthError,
  getStoredToken,
  initialOAuthQuery,
  setStoredToken,
} from './api';
import { clientCache } from './cache';
import { DonationWriteQueue } from './writeQueue';
import {
  computeClientSummary,
  createInitialDonationForm,
  downloadBase64Pdf,
  type DonationFormState,
} from './state';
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

export function App() {
  const initialToken = getStoredToken();
  const cachedMe = initialToken ? clientCache.getMe() : null;
  const currentYear = new Date().getFullYear();
  const cachedYear =
    cachedMe ? clientCache.getYear(cachedMe.user.userId, currentYear) : null;
  const cachedCatalog = initialToken ? clientCache.getCatalog() : null;

  const [token, setToken] = useState<string>(initialToken);
  const [me, setMe] = useState<AuthMeResponse | null>(cachedMe);
  const [authLoading, setAuthLoading] = useState<boolean>(
    Boolean((initialToken && !cachedMe) || (initialOAuthQuery.code && initialOAuthQuery.state))
  );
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
  const yearReqIdRef = useRef<number>(0);

  const [activeTab, setActiveTab] = useState<ActiveTab>('donations');
  const [taxYear, setTaxYear] = useState<number>(cachedYear?.taxYear ?? currentYear);
  const [yearData, setYearData] = useState<YearDonationsResponse | null>(cachedYear);
  const [yearLoading, setYearLoading] = useState<boolean>(Boolean(initialToken && !cachedYear));
  const [catalog, setCatalog] = useState<CatalogItem[]>(cachedCatalog ?? []);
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
    setAuthLoading(true);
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
          setAuthLoading(false);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
        setAuthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Pre-fetch OAuth URL while logged out
  useEffect(() => {
    if (token) return;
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
  }, [token]);

  const applyYearData = (userId: string, data: YearDonationsResponse) => {
    setYearData(data);
    setTaxYear(data.taxYear);
    clientCache.setYear(userId, data);
  };

  const loadYear = async (t: string, year: number, userId?: string) => {
    const reqId = ++yearReqIdRef.current;
    const uid = userId || me?.user.userId;
    if (uid) {
      const cached = clientCache.getYear(uid, year);
      if (cached) {
        setYearData(cached);
        setTaxYear(cached.taxYear);
      } else {
        setYearLoading(true);
      }
    }
    try {
      const data = await api.donationsGetYear(t, year);
      if (reqId !== yearReqIdRef.current) return;
      if (uid) {
        applyYearData(uid, data);
      } else {
        setYearData(data);
        setTaxYear(data.taxYear);
      }
    } catch (err) {
      if (reqId !== yearReqIdRef.current) return;
      showToast(err instanceof Error ? err.message : 'Failed to load donations.');
    } finally {
      if (reqId === yearReqIdRef.current) setYearLoading(false);
    }
  };

  const loadCatalog = async (t: string) => {
    if (catalog.length === 0) setCatalogLoading(true);
    try {
      const items = await api.catalogGetItems(t);
      setCatalog(items);
      clientCache.setCatalog(items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load Valuation Guide.');
    } finally {
      setCatalogLoading(false);
    }
  };

  // Parallel stale-while-revalidate boot when token changes
  useEffect(() => {
    if (!token) {
      setMe(null);
      setYearData(null);
      setAuthLoading(false);
      return;
    }
    let cancelled = false;
    if (!me) setAuthLoading(true);

    // Fire all 3 RPCs in parallel so cold load takes 1 round-trip instead of 2
    const mePromise = api.authGetMe(token);
    const yearPromise = api.donationsGetYear(token, taxYear);
    const catalogPromise = api.catalogGetItems(token);

    mePromise
      .then((res) => {
        if (cancelled) return;
        setMe(res);
        clientCache.setMe(res);
        setAuthLoading(false);

        yearPromise
          .then((data) => {
            if (cancelled) return;
            applyYearData(res.user.userId, data);
            setYearLoading(false);
          })
          .catch((err) => {
            if (cancelled) return;
            setYearLoading(false);
            showToast(err instanceof Error ? err.message : 'Failed to load donations.');
          });

        catalogPromise
          .then((items) => {
            if (cancelled) return;
            setCatalog(items);
            clientCache.setCatalog(items);
            setCatalogLoading(false);
          })
          .catch(() => {
            if (!cancelled) setCatalogLoading(false);
          });
      })
      .catch((err) => {
        if (cancelled) return;
        setStoredToken('');
        clientCache.clearAll();
        setToken('');
        setMe(null);
        setYearData(null);
        setAuthLoading(false);
        setAuthError(err instanceof Error ? err.message : 'Session expired. Please sign in again.');
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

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
    setMe(null);
    setYearData(null);
    setCatalog([]);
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
      yearData?.charities.find((c) => !c.archived)?.charityId || '';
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

  // Optimistic batched save via serialized FIFO write queue
  const handleSubmitDonation = async (payload: DonationInput, keepOpen: boolean) => {
    const validated = validateDonationInput(payload);
    if (!validated.valid) {
      throw new Error(validated.errors.join(' '));
    }

    const uid = me!.user.userId;
    const tempId = payload.donationId || `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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

    const previousYearData = yearData;
    if (yearData && validated.taxYear === yearData.taxYear) {
      const exists = yearData.donations.some((d) => d.donationId === tempId);
      const nextDonations = exists
        ? yearData.donations.map((d) => (d.donationId === tempId ? optimisticRecord : d))
        : [optimisticRecord, ...yearData.donations];
      nextDonations.sort((a, b) => b.donationDate.localeCompare(a.donationDate));
      applyYearData(uid, {
        ...yearData,
        donations: nextDonations,
        summary: computeClientSummary(nextDonations),
      });
    } else if (yearData && payload.donationId && validated.taxYear !== yearData.taxYear) {
      // Moved out of current tax year
      const nextDonations = yearData.donations.filter((d) => d.donationId !== payload.donationId);
      const years = Array.from(new Set([...yearData.availableYears, validated.taxYear])).sort(
        (a, b) => b - a
      );
      applyYearData(uid, {
        ...yearData,
        availableYears: years,
        donations: nextDonations,
        summary: computeClientSummary(nextDonations),
      });
    }

    if (!keepOpen) setDonationModalForm(null);

    try {
      const saved = await writeQueue.enqueue(payload);
      setYearData((cur) => {
        if (!cur || saved.taxYear !== cur.taxYear) return cur;
        const nextDonations = cur.donations.map((d) =>
          d.donationId === tempId || d.donationId === saved.donationId ? saved : d
        );
        const updated: YearDonationsResponse = {
          ...cur,
          donations: nextDonations,
          summary: computeClientSummary(nextDonations),
        };
        clientCache.setYear(uid, updated);
        return updated;
      });
      if (saved.taxYear !== taxYear) {
        void loadYear(token, saved.taxYear, uid);
      }
      showToast('Donation saved.');
    } catch (err) {
      // Roll back optimistic state on server failure or conflict
      if (previousYearData) {
        applyYearData(uid, previousYearData);
      }
      const msg = err instanceof Error ? err.message : 'Failed to save donation.';
      showToast(msg);
      if (msg.includes('CONFLICT')) {
        void loadYear(token, taxYear, uid);
      }
      if (keepOpen) throw err;
    }
  };

  const handleDeleteDonation = async (d: DonationRecord) => {
    if (d.donationId.startsWith('temp-')) {
      showToast('Still syncing this item—try again in a moment.');
      return;
    }
    if (!confirm(`Delete this ${d.type} donation (${d.itemName || d.paymentType})?`)) return;
    const prev = yearData;
    const uid = me!.user.userId;
    if (yearData) {
      const nextDonations = yearData.donations.filter((x) => x.donationId !== d.donationId);
      applyYearData(uid, {
        ...yearData,
        donations: nextDonations,
        summary: computeClientSummary(nextDonations),
      });
    }
    try {
      await api.donationDelete(token, d.donationId);
      showToast('Donation deleted.');
    } catch (err) {
      if (prev) applyYearData(uid, prev);
      showToast(err instanceof Error ? err.message : 'Failed to delete donation.');
    }
  };

  if (!token || (!me && !authLoading)) {
    return (
      <LoginView
        loading={authLoading}
        error={authError}
        loginUrl={loginUrl}
        onSignIn={handleSignIn}
      />
    );
  }

  if (!me) {
    return (
      <div class="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div class="w-full max-w-4xl space-y-6 animate-pulse">
          <div class="h-12 bg-white rounded-2xl border border-slate-200" />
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

  const charities = yearData?.charities ?? [];
  const donations = yearData?.donations ?? [];
  const summary = yearData?.summary ?? computeClientSummary(donations);
  const availableYears = yearData?.availableYears ?? [taxYear];

  return (
    <div class="min-h-screen bg-slate-50 pb-16">
      <TopBar
        me={me}
        taxYear={taxYear}
        availableYears={availableYears}
        exportingPdf={exportingPdf}
        onYearChange={(y) => loadYear(token, y, me.user.userId)}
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

        <KpiStrip taxYear={taxYear} summary={summary} />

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

        {yearLoading && !yearData ? (
          <div class="space-y-3 animate-pulse">
            <div class="h-14 bg-white rounded-2xl border border-slate-200" />
            <div class="h-44 bg-white rounded-2xl border border-slate-200" />
          </div>
        ) : (
          <>
            {activeTab === 'donations' && (
              <DonationsTab
                charities={charities}
                donations={donations}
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
                donations={donations}
                onAddCharity={() => setCharityModalTarget(null)}
                onEditCharity={(c) => setCharityModalTarget(c)}
                onToggleArchive={async (c) => {
                  try {
                    const updated = await api.charityArchive(token, c.charityId, !c.archived);
                    if (yearData) {
                      applyYearData(me.user.userId, {
                        ...yearData,
                        charities: yearData.charities.map((x) =>
                          x.charityId === updated.charityId ? updated : x
                        ),
                      });
                    }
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
                loading={catalogLoading}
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
                    clientCache.setCatalog(next);
                    showToast(item.active ? `Hidden "${item.item}".` : `Restored "${item.item}".`);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Failed to update catalog item.');
                  }
                }}
              />
            )}
          </>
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
            if (yearData) {
              const exists = yearData.charities.some((c) => c.charityId === saved.charityId);
              applyYearData(me.user.userId, {
                ...yearData,
                charities: exists
                  ? yearData.charities.map((c) => (c.charityId === saved.charityId ? saved : c))
                  : [...yearData.charities, saved],
              });
            }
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
            setMe((prev) => (prev ? { ...prev, allowSignups } : prev))
          }
          onCatalogMutated={() => loadCatalog(token)}
          onSuggestionsCountChanged={(pendingSuggestionsCount) =>
            setMe((prev) => (prev ? { ...prev, pendingSuggestionsCount } : prev))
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
