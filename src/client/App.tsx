import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  AuthMeResponse,
  CatalogItem,
  CharityRecord,
  DonationRecord,
  YearDonationsResponse,
} from '../shared/types';
import {
  api,
  consumeAuthError,
  getStoredToken,
  setStoredToken,
} from './api';
import {
  computeClientSummary,
  createInitialDonationForm,
  downloadBase64Pdf,
  launchOAuthFlow,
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
  const [token, setToken] = useState<string>(() => getStoredToken());
  const [me, setMe] = useState<AuthMeResponse | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(!!getStoredToken());
  const [authError, setAuthError] = useState<string>(() => consumeAuthError());
  const [loginUrl, setLoginUrl] = useState<string>('');
  const clientNonceRef = useRef<string>(
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  );
  const yearReqIdRef = useRef<number>(0);

  const [activeTab, setActiveTab] = useState<ActiveTab>('donations');
  const [taxYear, setTaxYear] = useState<number>(new Date().getFullYear());
  const [yearData, setYearData] = useState<YearDonationsResponse | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);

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

  // Pre-fetch OAuth URL while logged out so clicking Sign In opens popup/redirect
  // synchronously inside the user gesture (required by HtmlService iframe sandbox).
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

  // Listen for OAuth popup postMessage (validated origin + per-attempt nonce)
  useEffect(() => {
    const allowedOriginRe =
      /^https:\/\/(?:script\.google\.com|[a-z0-9-]+-script\.googleusercontent\.com)$/i;
    const handler = (ev: MessageEvent) => {
      if (ev.data?.type !== 'CHARITYTRACK_AUTH') return;
      if (ev.origin !== window.location.origin && !allowedOriginRe.test(ev.origin)) return;
      const payload = ev.data.payload as { token?: string; error?: string; nonce?: string };
      if (payload?.nonce && payload.nonce !== clientNonceRef.current) return;
      if (payload?.token) {
        setStoredToken(payload.token);
        setAuthError('');
        setToken(payload.token);
      } else if (payload?.error) {
        setAuthError(payload.error);
        setAuthLoading(false);
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  // Load session + initial year + catalog when token changes
  useEffect(() => {
    if (!token) {
      setMe(null);
      setYearData(null);
      setAuthLoading(false);
      return;
    }
    let cancelled = false;
    setAuthLoading(true);

    api
      .authGetMe(token)
      .then((res) => {
        if (cancelled) return;
        setMe(res);
        setAuthLoading(false);
        loadYear(token, taxYear);
        loadCatalog(token);
      })
      .catch((err) => {
        if (cancelled) return;
        setStoredToken('');
        setToken('');
        setMe(null);
        setAuthLoading(false);
        setAuthError(err instanceof Error ? err.message : 'Session expired. Please sign in again.');
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const loadYear = async (t: string, year: number) => {
    const reqId = ++yearReqIdRef.current;
    try {
      const data = await api.donationsGetYear(t, year);
      if (reqId !== yearReqIdRef.current) return;
      setYearData(data);
      setTaxYear(data.taxYear);
    } catch (err) {
      if (reqId !== yearReqIdRef.current) return;
      showToast(err instanceof Error ? err.message : 'Failed to load donations.');
    }
  };

  const loadCatalog = async (t: string) => {
    setCatalogLoading(true);
    try {
      const items = await api.catalogGetItems(t);
      setCatalog(items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load Valuation Guide.');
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

  const handleDeleteDonation = async (d: DonationRecord) => {
    if (!confirm(`Delete this ${d.type} donation (${d.itemName || d.paymentType})?`)) return;
    try {
      await api.donationDelete(token, d.donationId);
      if (yearData) {
        const nextDonations = yearData.donations.filter((x) => x.donationId !== d.donationId);
        setYearData({
          ...yearData,
          donations: nextDonations,
          summary: computeClientSummary(nextDonations),
        });
      }
      showToast('Donation deleted.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete donation.');
    }
  };

  if (!token || !me) {
    return (
      <LoginView
        loading={authLoading}
        error={authError}
        loginUrl={loginUrl}
        onSignIn={handleSignIn}
      />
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
        onYearChange={(y) => loadYear(token, y)}
        onAddDonation={() => openAddDonation()}
        onExportPdf={handleExportPdf}
        onOpenAdmin={() => setAdminOpen(true)}
        onSignOut={handleSignOut}
      />

      <main class="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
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
                  setYearData({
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
                setCatalog((prev) =>
                  prev.map((x) =>
                    x.rowIndex === item.rowIndex ? { ...x, active: !item.active } : x
                  )
                );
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
          onSaved={(record, keepOpen) => {
            loadYear(token, record.taxYear);
            if (!keepOpen) setDonationModalForm(null);
            showToast('Donation saved.');
          }}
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
              setYearData({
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
          onAllowSignupsChanged={(allowSignups) => setMe((prev) => (prev ? { ...prev, allowSignups } : prev))}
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
