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
import {
  buildCatalogMatchIndex,
  findCatalogMatchForDonation,
} from '../shared/catalogTree';
import { validateDonationInput } from '../shared/validation';
import {
  api,
  consumeAuthError,
  getStoredToken,
  initialOAuthQuery,
  setStoredToken,
} from './api';
import { clientCache, type CachedWorkspace } from './cache';
import {
  getGoodsBasketKey,
  resolveUnfilteredBasketRows,
  type GoodsBasketEntry,
} from './donationGroups';
import {
  addCustomItemToBasket,
  appendBulkRowsToBasket,
  computeBasketTotals,
  createEmptyBasket,
  generateClientBatchId,
  hasBasketConflict,
  loadBasketFromExistingDropOff,
  stepGuideCatalogTier,
  type BasketState,
  type BulkBasketRowInput,
} from './guideBasket';
import { applyTheme, getStoredTheme, type ThemeMode } from './theme';
import { ui } from './ui';
import { BatchWriteError, DonationWriteQueue } from './writeQueue';
import {
  computeClientSummary,
  createInitialDonationForm,
  downloadBase64Pdf,
  formatCurrency,
  mergeAndPruneDonations,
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
import { BasketCheckoutModal } from './components/BasketCheckoutModal';
import { BasketSwitchModal } from './components/BasketSwitchModal';
import { CharityModal } from './components/CharityModal';
import { BulkUploadModal } from './components/BulkUploadModal';
import { ConfirmDeleteModal, type DeleteBasketTarget } from './components/ConfirmDeleteModal';
import { LogDonationModal } from './components/LogDonationModal';
import { AdminPanel } from './components/AdminPanel';
import { ReceiptViewerModal } from './components/ReceiptViewerModal';
import { SpeedDialFab } from './components/SpeedDialFab';
import { IconCharities, IconDonations, IconGuide } from './components/Icons';

type ActiveTab = 'donations' | 'charities' | 'valuation';

interface DonationModalState {
  mode: 'add-cash' | 'edit';
  form: DonationFormState;
  sourceDonation?: DonationRecord;
}

interface BasketSwitchPromptState {
  currentSummary: string;
  nextTitle: string;
  switchLabel: string;
  onConfirm: () => void;
}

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
  const manualPendingRef = useRef<number>(0);
  const pendingCharityIdsRef = useRef<Map<string, Promise<CharityRecord>>>(new Map());
  const resolvedCharityIdsRef = useRef<Map<string, string>>(new Map());
  const pendingMutationIdsRef = useRef<Map<string, number>>(new Map());
  const sessionEpochRef = useRef<number>(0);
  const refreshSeqRef = useRef<number>(0);
  const mutationVersionRef = useRef<number>(0);
  const pendingRefreshAfterIdleRef = useRef<boolean>(false);
  const activeQueueRef = useRef<DonationWriteQueue | null>(null);
  const tokenRef = useRef<string>(token);
  tokenRef.current = token;
  const catalogHashRef = useRef<string>(catalogHash);
  catalogHashRef.current = catalogHash;
  const taxYearRef = useRef<number>(taxYear);
  taxYearRef.current = taxYear;
  const workspaceRef = useRef<CachedWorkspace | null>(workspace);
  workspaceRef.current = workspace;

  const [basket, setBasket] = useState<BasketState>(() => createEmptyBasket());
  const [basketPendingReceiptText, setBasketPendingReceiptText] = useState('');
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [basketSwitchPrompt, setBasketSwitchPrompt] = useState<BasketSwitchPromptState | null>(
    null
  );
  const [donationModal, setDonationModal] = useState<DonationModalState | null>(null);
  const [charityModalTarget, setCharityModalTarget] = useState<CharityRecord | null | undefined>(
    undefined
  );
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkCharityId, setBulkCharityId] = useState('');
  const [bulkTargetBasket, setBulkTargetBasket] = useState(false);
  const [logDonationOpen, setLogDonationOpen] = useState(false);
  const [deleteModal, setDeleteModal] = useState<
    | { kind: 'item'; donation: DonationRecord }
    | { kind: 'basket'; target: DeleteBasketTarget }
    | null
  >(null);
  const [viewerTarget, setViewerTarget] = useState<{
    donation: DonationRecord;
    receiptIndex: number;
  } | null>(null);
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

  const adjustManualPendingWrites = (delta: number) => {
    manualPendingRef.current = Math.max(0, manualPendingRef.current + delta);
    setManualPendingWrites(manualPendingRef.current);
  };

  const writeQueue = useMemo(() => {
    const q = new DonationWriteQueue(
      (inputs, deleteIds) => api.donationSaveBatch(token, inputs, deleteIds),
      50,
      (count) => {
        if (activeQueueRef.current === q) setQueuePendingWrites(count);
      }
    );
    activeQueueRef.current = q;
    return q;
  }, [token]);

  useEffect(() => () => writeQueue.clear(), [writeQueue]);

  const hasActiveLocalWrites = (): boolean =>
    writeQueue.pendingCount > 0 ||
    manualPendingRef.current > 0 ||
    pendingMutationIdsRef.current.size > 0 ||
    pendingCharityIdsRef.current.size > 0;

  // Warn before closing/refreshing the tab while background writes are still syncing
  useEffect(() => {
    if (pendingWrites <= 0 || typeof window === 'undefined') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [pendingWrites]);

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

  const clearPendingWriteRefs = () => {
    pendingCharityIdsRef.current.clear();
    resolvedCharityIdsRef.current.clear();
    pendingMutationIdsRef.current.clear();
    pendingRefreshAfterIdleRef.current = false;
    manualPendingRef.current = 0;
    setQueuePendingWrites(0);
    setManualPendingWrites(0);
  };

  const resetSessionUiState = () => {
    sessionEpochRef.current += 1;
    refreshSeqRef.current += 1;
    writeQueue.clear();
    clearPendingWriteRefs();
    setCatalog([]);
    setCatalogHash('');
    setBasket(createEmptyBasket());
    setBasketPendingReceiptText('');
    setCheckoutOpen(false);
    setBasketSwitchPrompt(null);
    setDonationModal(null);
    setCharityModalTarget(undefined);
    setLogDonationOpen(false);
    setDeleteModal(null);
    setViewerTarget(null);
    setBulkOpen(false);
    setBulkCharityId('');
    setBulkTargetBasket(false);
    setAdminOpen(false);
    setTypeFilter('all');
    setActiveTab('donations');
    setSyncing(false);
    setCatalogLoading(false);
  };

  const handleUnauthorized = (msg?: string) => {
    setStoredToken('');
    clientCache.clearAll();
    setToken('');
    setWorkspace(null);
    resetSessionUiState();
    setAuthError(msg || 'Session expired. Please sign in again.');
  };

  const maybeFlushDeferredRefresh = () => {
    if (
      pendingRefreshAfterIdleRef.current &&
      tokenRef.current &&
      !hasActiveLocalWrites()
    ) {
      pendingRefreshAfterIdleRef.current = false;
      void refreshAll(tokenRef.current, catalogHashRef.current);
    }
  };

  const refreshAll = async (t: string, knownHash: string) => {
    const epoch = sessionEpochRef.current;
    const seq = ++refreshSeqRef.current;
    const startMutationVersion = mutationVersionRef.current;
    setSyncing(true);
    try {
      const boot = await api.appBootstrap(t, knownHash);
      if (sessionEpochRef.current !== epoch || refreshSeqRef.current !== seq) return;
      const localChangedOrBusy =
        workspaceRef.current !== null &&
        (hasActiveLocalWrites() || mutationVersionRef.current !== startMutationVersion);
      if (localChangedOrBusy) {
        // Local optimistic mutations started or settled while bootstrap was in flight.
        // Never overwrite local optimistic state; re-fetch cleanly once the queue drains.
        pendingRefreshAfterIdleRef.current = true;
        setAuthLoading(false);
        maybeFlushDeferredRefresh();
        return;
      }
      const nextWs: CachedWorkspace = {
        me: boot.me,
        availableYears: boot.availableYears,
        charities: boot.charities,
        donations: boot.donations,
        lastSelectedYear: taxYearRef.current,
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
      if (sessionEpochRef.current !== epoch || refreshSeqRef.current !== seq) return;
      const msg = err instanceof Error ? err.message : 'Session expired. Please sign in again.';
      if (msg.includes('UNAUTHORIZED')) {
        handleUnauthorized(msg);
      } else {
        showToast(msg);
      }
      setAuthLoading(false);
    } finally {
      if (sessionEpochRef.current === epoch && refreshSeqRef.current === seq) {
        setSyncing(false);
      }
    }
  };

  useEffect(() => {
    if (
      pendingRefreshAfterIdleRef.current &&
      pendingWrites === 0 &&
      token &&
      !hasActiveLocalWrites()
    ) {
      pendingRefreshAfterIdleRef.current = false;
      void refreshAll(token, catalogHashRef.current);
    }
  }, [pendingWrites, token]);

  useEffect(() => {
    sessionEpochRef.current += 1;
    refreshSeqRef.current += 1;
    clearPendingWriteRefs();
    if (!token) {
      setWorkspace(null);
      setAuthLoading(false);
      return;
    }
    if (!workspaceRef.current) setAuthLoading(true);
    void refreshAll(token, catalogHashRef.current);
  }, [token]);

  const reloadCatalog = async (t: string) => {
    const epoch = sessionEpochRef.current;
    setCatalogLoading(true);
    try {
      const items = await api.catalogGetItems(t);
      if (sessionEpochRef.current !== epoch) return;
      setCatalog(items);
      setCatalogHash('');
      clientCache.setCatalog({ hash: '', items });
    } catch (err) {
      if (sessionEpochRef.current !== epoch) return;
      showToast(err instanceof Error ? err.message : 'Failed to reload Valuation Guide.');
    } finally {
      if (sessionEpochRef.current === epoch) setCatalogLoading(false);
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
    resetSessionUiState();
  };

  const handleYearChange = (year: number) => {
    setTaxYear(year);
    if (workspace) {
      saveWorkspace({ ...workspace, lastSelectedYear: year });
    }
  };

  const handleExportPdf = async () => {
    if (pendingWrites > 0 || hasActiveLocalWrites()) {
      showToast('Waiting for recent changes to finish syncing—try Export again in a moment.');
      return;
    }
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

  // All hooks MUST run unconditionally before any early return (Rules of Hooks)
  const availableYears = workspace?.availableYears ?? [currentYear];
  const activeYear = availableYears.includes(taxYear) ? taxYear : availableYears[0];
  const yearDonations = useMemo(
    () => (workspace ? workspace.donations.filter((d) => d.taxYear === activeYear) : []),
    [workspace, activeYear]
  );
  const summary = useMemo(() => computeClientSummary(yearDonations), [yearDonations]);
  const basketTotals = useMemo(() => computeBasketTotals(basket.items), [basket.items]);

  const openAddCash = (prefillCharityId?: string) => {
    const active = sortedCharities.filter((c) => !c.archived);
    const defaultCharityId =
      prefillCharityId !== undefined
        ? prefillCharityId
        : active.length === 1
          ? active[0].charityId
          : '';
    setDonationModal({
      mode: 'add-cash',
      form: {
        ...createInitialDonationForm(defaultCharityId),
        type: 'cash',
      },
    });
  };

  const describeCurrentBasket = () => {
    const curCharity = sortedCharities.find((c) => c.charityId === basket.charityId)?.name;
    const countLabel = `${basketTotals.totalQuantity} item${basketTotals.totalQuantity === 1 ? '' : 's'} (${formatCurrency(basketTotals.totalValue)})`;
    if (basket.editingBatchId) {
      return `You are currently editing a drop-off${curCharity ? ` for ${curCharity}` : ''} with ${countLabel}.`;
    }
    return `Your current basket has ${countLabel}${curCharity ? ` for ${curCharity}` : ''}.`;
  };

  const handleDonateForCharity = (c: CharityRecord) => {
    const effectiveCharityId =
      c.charityId.startsWith('temp-charity-')
        ? resolvedCharityIdsRef.current.get(c.charityId) ?? c.charityId
        : c.charityId;
    if (
      effectiveCharityId.startsWith('temp-charity-') &&
      !pendingCharityIdsRef.current.has(effectiveCharityId)
    ) {
      showToast('Still saving this charity—try again in a moment.');
      return;
    }
    if (c.defaultType === 'cash') {
      openAddCash(effectiveCharityId);
      return;
    }
    if (hasBasketConflict(basket, effectiveCharityId, null)) {
      const wasEditing = basket.editingBatchId !== null;
      setBasketSwitchPrompt({
        currentSummary: describeCurrentBasket(),
        nextTitle: wasEditing
          ? `Discard your unsaved drop-off edit and start a new basket for ${c.name}?`
          : `Reassign your current basket to ${c.name}, or finish checking out first?`,
        switchLabel: wasEditing ? 'Start New' : 'Switch Charity',
        onConfirm: () => {
          setBasket((prev) =>
            prev.editingBatchId !== null
              ? { ...createEmptyBasket(), charityId: effectiveCharityId }
              : { ...prev, charityId: effectiveCharityId }
          );
          if (wasEditing) setBasketPendingReceiptText('');
          setBasketSwitchPrompt(null);
          setActiveTab('valuation');
        },
      });
      return;
    }
    setBasket((prev) => ({ ...prev, charityId: effectiveCharityId }));
    setActiveTab('valuation');
  };

  const isDonationLocked = (donationId: string): boolean =>
    donationId.startsWith('temp-') || (pendingMutationIdsRef.current.get(donationId) ?? 0) > 0;

  const lockDonationIds = (ids: string[]) => {
    for (const id of ids) {
      if (id && !id.startsWith('temp-')) {
        pendingMutationIdsRef.current.set(id, (pendingMutationIdsRef.current.get(id) ?? 0) + 1);
      }
    }
  };

  const unlockDonationIds = (ids: string[]) => {
    for (const id of ids) {
      const cur = pendingMutationIdsRef.current.get(id) ?? 0;
      if (cur <= 1) pendingMutationIdsRef.current.delete(id);
      else pendingMutationIdsRef.current.set(id, cur - 1);
    }
  };

  const invalidateEditingBasketIfAffected = (affectedIds: string[]) => {
    if (affectedIds.length === 0) return;
    const idSet = new Set(affectedIds);
    if (
      basket.editingBatchId !== null &&
      basket.originalDonationIds.some((id) => idSet.has(id))
    ) {
      setBasket(createEmptyBasket());
      setBasketPendingReceiptText('');
      setCheckoutOpen(false);
    }
  };

  const resolveCharityIdSync = (charityId: string): string => {
    if (!charityId.startsWith('temp-charity-')) return charityId;
    const resolvedId = resolvedCharityIdsRef.current.get(charityId);
    if (resolvedId) return resolvedId;
    if (pendingCharityIdsRef.current.has(charityId)) return charityId;
    throw new Error('This charity did not finish saving—please re-select a charity and try again.');
  };

  const updateWorkspaceDonations = (updater: (donations: DonationRecord[]) => DonationRecord[]) => {
    setWorkspace((cur) => {
      if (!cur) return cur;
      const nextDonations = updater(cur.donations);
      const updated: CachedWorkspace = {
        ...cur,
        availableYears: computeAvailableYears(nextDonations),
        donations: nextDonations,
      };
      clientCache.setWorkspace(updated);
      return updated;
    });
  };

  const buildOptimisticDonationRecord = (
    uid: string,
    payload: DonationInput,
    existing: DonationRecord | undefined,
    indexSeed = 0
  ): { record: DonationRecord; tempId: string; isNew: boolean } => {
    const validated = validateDonationInput(payload);
    if (!validated.valid) {
      throw new Error(validated.errors.join(' '));
    }
    const isNew = !payload.donationId;
    const tempId =
      payload.donationId ||
      `temp-${Date.now()}-${indexSeed}-${Math.random().toString(36).slice(2, 7)}`;
    const s = validated.sanitized;
    const record: DonationRecord = {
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
      sourceKey: existing?.sourceKey ?? '',
      batchId: s.batchId !== undefined ? s.batchId : existing?.batchId || '',
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    return { record, tempId, isNew };
  };

  const resolvePendingCharityInputs = async (
    inputs: DonationInput[],
    epoch: number
  ): Promise<DonationInput[] | null> => {
    const resolved: DonationInput[] = [];
    for (const inp of inputs) {
      if (inp.charityId.startsWith('temp-charity-')) {
        const alreadyResolved = resolvedCharityIdsRef.current.get(inp.charityId);
        if (alreadyResolved) {
          resolved.push({ ...inp, charityId: alreadyResolved });
          continue;
        }
        const pendingCharity = pendingCharityIdsRef.current.get(inp.charityId);
        if (pendingCharity) {
          const realCharity = await pendingCharity;
          if (sessionEpochRef.current !== epoch) return null;
          resolved.push({ ...inp, charityId: realCharity.charityId });
          continue;
        }
        throw new Error('Charity did not finish saving—please re-select a charity.');
      }
      resolved.push(inp);
    }
    return resolved;
  };

  const loadRowsIntoBasketEdit = (rows: DonationRecord[], entryKey: string) => {
    if (rows.length === 0) return;
    if (rows.some((r) => isDonationLocked(r.donationId))) {
      showToast('Still syncing items in this drop-off—try again in a moment.');
      return;
    }
    const existingBatchId = (rows[0].batchId || '').trim();
    const conflictKey = existingBatchId || entryKey;

    if (
      basket.editingSourceKey === entryKey ||
      (Boolean(existingBatchId) && basket.editingBatchId === existingBatchId)
    ) {
      setCheckoutOpen(true);
      return;
    }

    const applyLoad = () => {
      const next = loadBasketFromExistingDropOff(rows, catalog, generateClientBatchId(), entryKey);
      setBasket(next);
      setBasketPendingReceiptText('');
      setBasketSwitchPrompt(null);
      setCheckoutOpen(true);
    };

    if (hasBasketConflict(basket, rows[0].charityId, conflictKey)) {
      const targetCharity =
        sortedCharities.find((c) => c.charityId === rows[0].charityId)?.name || 'this drop-off';
      setBasketSwitchPrompt({
        currentSummary: describeCurrentBasket(),
        nextTitle: `Discard your current basket and reopen the drop-off for ${targetCharity}?`,
        switchLabel: 'Open Drop-Off Edit',
        onConfirm: applyLoad,
      });
      return;
    }

    applyLoad();
  };

  const handleOpenEditBasket = (entry: GoodsBasketEntry) => {
    const fullRows = resolveUnfilteredBasketRows(yearDonations, entry);
    loadRowsIntoBasketEdit(fullRows, entry.key);
  };

  const handleEditDonation = (d: DonationRecord) => {
    if (isDonationLocked(d.donationId)) {
      showToast('Still syncing this item—try again in a moment.');
      return;
    }
    const rawCat = (d.category || '').trim();
    const looksCustom = rawCat === '' && d.quality === 'Custom' && !d.sourceKey;
    const matchedCatalog =
      d.type === 'goods'
        ? findCatalogMatchForDonation(buildCatalogMatchIndex(catalog), {
            itemName: d.itemName,
            category: rawCat,
            unitFmv: d.unitFmv,
            isCustom: looksCustom,
          })
        : null;
    setDonationModal({
      mode: 'edit',
      sourceDonation: d,
      form: {
        donationId: d.donationId,
        expectedUpdatedAt: d.updatedAt,
        batchId: d.batchId || '',
        type: d.type,
        charityId: d.charityId,
        donationDate: normalizeYmdDate(d.donationDate),
        itemName: d.itemName,
        category: d.category,
        quality: d.quality || 'High',
        quantity: d.quantity !== null ? String(d.quantity) : '1',
        unitFmv: d.unitFmv !== null ? String(d.unitFmv) : '',
        isCustomItem: d.type === 'goods' ? !matchedCatalog : false,
        paymentType: d.paymentType || 'Cash',
        amount: d.type === 'cash' ? String(d.totalValue) : '',
        receiptRef: d.receiptRef,
        notes: d.notes,
      },
    });
  };

  const handleSwitchFromItemToFullBasket = (d: DonationRecord) => {
    const key = getGoodsBasketKey(d);
    const fullRows = yearDonations.filter(
      (row) => row.type === 'goods' && getGoodsBasketKey(row) === key
    );
    setDonationModal(null);
    loadRowsIntoBasketEdit(fullRows.length > 0 ? fullRows : [d], key);
  };

  /**
   * Unified optimistic runner for all donation saves and deletes (single cash/item,
   * basket checkout/edit, bulk upload, and single/basket deletes). Validates and checks
   * locks synchronously, applies optimistic workspace updates & closes UI immediately,
   * locks affected real donationIds, and flushes serially through DonationWriteQueue with
   * partial-chunk-safe rollback and deferred CONFLICT/NOT_FOUND refresh on error.
   */
  const runOptimisticDonationBatch = (opts: {
    inputs: DonationInput[];
    deleteIds: string[];
    coalesceSingle?: boolean;
    onOptimisticApplied: () => void;
    successToast: string;
    failurePrefix: string;
  }) => {
    if (!workspace) return;
    if (opts.inputs.length === 0 && opts.deleteIds.length === 0) return;

    for (const inp of opts.inputs) {
      if (inp.donationId && isDonationLocked(inp.donationId)) {
        throw new Error('Still syncing this item—try again in a moment.');
      }
    }
    for (const id of opts.deleteIds) {
      if (isDonationLocked(id)) {
        throw new Error('Still syncing this drop-off—try again in a moment.');
      }
    }

    const normalizedInputs: DonationInput[] = opts.inputs.map((inp) => ({
      ...inp,
      charityId: resolveCharityIdSync(inp.charityId),
    }));

    const uid = workspace.me.user.userId;
    const existingById = new Map<string, DonationRecord>();
    for (const d of workspace.donations) {
      existingById.set(d.donationId, d);
    }

    const optimisticRecords: DonationRecord[] = [];
    const tempIds: string[] = [];
    const unmatchedEditIds: string[] = [];
    const lockedRealIds = new Set<string>();
    const preEditSnapshots = new Map<string, DonationRecord>();

    for (let i = 0; i < normalizedInputs.length; i++) {
      const inp = normalizedInputs[i];
      const existing = inp.donationId ? existingById.get(inp.donationId) : undefined;
      const built = buildOptimisticDonationRecord(uid, inp, existing, i);
      optimisticRecords.push(built.record);
      if (built.isNew) {
        tempIds.push(built.tempId);
      } else {
        lockedRealIds.add(built.tempId);
        if (existing) preEditSnapshots.set(existing.donationId, existing);
        else unmatchedEditIds.push(built.tempId);
      }
    }

    for (const id of opts.deleteIds) {
      lockedRealIds.add(id);
      const existing = existingById.get(id);
      if (existing) preEditSnapshots.set(id, existing);
    }

    const lockedArr = Array.from(lockedRealIds);
    lockDonationIds(lockedArr);
    mutationVersionRef.current += 1;
    updateWorkspaceDonations((cur) =>
      mergeAndPruneDonations(cur, optimisticRecords, opts.deleteIds)
    );
    opts.onOptimisticApplied();
    showToast(opts.successToast);

    const epoch = sessionEpochRef.current;
    const hasPendingCharity = normalizedInputs.some((inp) =>
      pendingCharityIdsRef.current.has(inp.charityId)
    );
    if (hasPendingCharity) adjustManualPendingWrites(1);

    void (async () => {
      let charityLockReleased = !hasPendingCharity;
      const releaseCharityLock = () => {
        if (!charityLockReleased && sessionEpochRef.current === epoch) {
          charityLockReleased = true;
          adjustManualPendingWrites(-1);
        }
      };

      try {
        const resolvedInputs = hasPendingCharity
          ? await resolvePendingCharityInputs(normalizedInputs, epoch)
          : normalizedInputs;
        releaseCharityLock();
        if (!resolvedInputs) return;

        let res: { saved: DonationRecord[]; deletedIds: string[] };
        if (opts.coalesceSingle && resolvedInputs.length === 1 && opts.deleteIds.length === 0) {
          const savedOne = await writeQueue.enqueue(resolvedInputs[0]);
          res = { saved: [savedOne], deletedIds: [] };
        } else {
          res = await writeQueue.enqueueBatch({
            inputs: resolvedInputs,
            deleteIds: opts.deleteIds,
          });
        }
        if (sessionEpochRef.current !== epoch) return;

        mutationVersionRef.current += 1;
        updateWorkspaceDonations((cur) =>
          mergeAndPruneDonations(cur, res.saved, [...tempIds, ...res.deletedIds])
        );
      } catch (err) {
        releaseCharityLock();
        if (sessionEpochRef.current !== epoch) return;

        const msg = err instanceof Error ? err.message : opts.failurePrefix;
        if (msg.includes('UNAUTHORIZED')) {
          handleUnauthorized(msg);
          return;
        }

        mutationVersionRef.current += 1;
        const savedSoFar = err instanceof BatchWriteError ? err.savedSoFar : [];
        const deletedSoFar = err instanceof BatchWriteError ? err.deletedSoFar : [];
        const committedIds = new Set<string>([
          ...savedSoFar.map((r) => r.donationId),
          ...deletedSoFar,
        ]);
        const isConflict = msg.includes('CONFLICT');
        const isNotFound = msg.includes('NOT_FOUND');
        const isPureDelete = normalizedInputs.length === 0 && opts.deleteIds.length > 0;
        const rowsToRestore =
          isNotFound && isPureDelete
            ? []
            : Array.from(preEditSnapshots.values()).filter((r) => !committedIds.has(r.donationId));
        const unmatchedToPrune = unmatchedEditIds.filter((id) => !committedIds.has(id));

        updateWorkspaceDonations((cur) =>
          mergeAndPruneDonations(cur, [...savedSoFar, ...rowsToRestore], [
            ...tempIds,
            ...unmatchedToPrune,
            ...deletedSoFar,
          ])
        );

        if (isConflict || isNotFound) {
          pendingRefreshAfterIdleRef.current = true;
          showToast(
            isNotFound && isPureDelete
              ? 'Already removed elsewhere. Refreshing latest data.'
              : 'Updated elsewhere. Refreshing latest data—please reopen to edit.'
          );
        } else if (savedSoFar.length > 0 || deletedSoFar.length > 0) {
          const totalDone = savedSoFar.length + deletedSoFar.length;
          const totalRequested = normalizedInputs.length + opts.deleteIds.length;
          showToast(
            `${opts.failurePrefix} (${totalDone} of ${totalRequested} synced before error): ${msg}`
          );
        } else {
          showToast(`${opts.failurePrefix}: ${msg}`);
        }
      } finally {
        if (sessionEpochRef.current === epoch) {
          unlockDonationIds(lockedArr);
          maybeFlushDeferredRefresh();
        }
      }
    })();
  };

  const handleSubmitDonation = async (payload: DonationInput, keepOpen: boolean) => {
    if (!workspace) return;
    const editedId = payload.donationId;
    runOptimisticDonationBatch({
      inputs: [payload],
      deleteIds: [],
      coalesceSingle: true,
      onOptimisticApplied: () => {
        if (editedId) invalidateEditingBasketIfAffected([editedId]);
        if (!keepOpen) setDonationModal(null);
      },
      successToast: 'Donation saved.',
      failurePrefix: 'Failed to save donation',
    });
  };

  const handleSyncBasket = async (
    inputs: DonationInput[],
    deleteIds: string[],
    _batchId: string
  ) => {
    if (!workspace) return;
    if (inputs.length === 0 && deleteIds.length === 0) return;

    const wasEditing = basket.editingBatchId !== null;
    const toastMsg =
      inputs.length === 0 && deleteIds.length > 0
        ? `Deleted drop-off (${deleteIds.length} item${deleteIds.length === 1 ? '' : 's'}).`
        : wasEditing
          ? `Saved drop-off (${inputs.length} item${inputs.length === 1 ? '' : 's'}${
              deleteIds.length > 0 ? `, ${deleteIds.length} removed` : ''
            }).`
          : `Saved ${inputs.length} donation${inputs.length === 1 ? '' : 's'}.`;

    runOptimisticDonationBatch({
      inputs,
      deleteIds,
      onOptimisticApplied: () => {
        setBasket(createEmptyBasket());
        setBasketPendingReceiptText('');
        setCheckoutOpen(false);
        setActiveTab('donations');
      },
      successToast: toastMsg,
      failurePrefix: 'Failed to save drop-off',
    });
  };

  const handleSaveBulk = async (inputs: DonationInput[]) => {
    if (!workspace || inputs.length === 0) return;
    runOptimisticDonationBatch({
      inputs,
      deleteIds: [],
      onOptimisticApplied: () => {
        setActiveTab('donations');
      },
      successToast: `Added ${inputs.length} donation${inputs.length === 1 ? '' : 's'}.`,
      failurePrefix: 'Failed to save bulk donations',
    });
  };

  const handleRequestDeleteItem = (d: DonationRecord) => {
    if (isDonationLocked(d.donationId)) {
      showToast('Still syncing this item—try again in a moment.');
      return;
    }
    setDeleteModal({ kind: 'item', donation: d });
  };

  const handleConfirmDelete = () => {
    if (!workspace || deleteModal?.kind !== 'item') return;
    const d = deleteModal.donation;
    if (isDonationLocked(d.donationId)) {
      showToast('Still syncing this item—try again in a moment.');
      setDeleteModal(null);
      return;
    }
    runOptimisticDonationBatch({
      inputs: [],
      deleteIds: [d.donationId],
      onOptimisticApplied: () => {
        invalidateEditingBasketIfAffected([d.donationId]);
        setDeleteModal(null);
      },
      successToast: 'Donation deleted.',
      failurePrefix: 'Failed to delete donation',
    });
  };

  const handleRequestDeleteBasket = (entry: GoodsBasketEntry) => {
    const fullRows = resolveUnfilteredBasketRows(yearDonations, entry);
    if (fullRows.length === 0) return;
    if (fullRows.some((r) => isDonationLocked(r.donationId))) {
      showToast('Still syncing this drop-off—try again in a moment.');
      return;
    }
    const charityName =
      sortedCharities.find((c) => c.charityId === entry.charityId)?.name || 'Charity';
    setDeleteModal({
      kind: 'basket',
      target: {
        charityName,
        donationDate: entry.donationDate,
        rows: fullRows,
        basketKey: entry.key,
        batchId: entry.batchId,
      },
    });
  };

  const handleConfirmDeleteBasket = () => {
    if (!workspace || deleteModal?.kind !== 'basket') return;
    const target = deleteModal.target;
    if (target.rows.some((r) => isDonationLocked(r.donationId))) {
      showToast('Still syncing this drop-off—try again in a moment.');
      setDeleteModal(null);
      return;
    }
    const deleteIds = target.rows.map((r) => r.donationId);
    runOptimisticDonationBatch({
      inputs: [],
      deleteIds,
      onOptimisticApplied: () => {
        if (
          (target.batchId && basket.editingBatchId === target.batchId) ||
          basket.editingSourceKey === target.basketKey
        ) {
          setBasket(createEmptyBasket());
          setBasketPendingReceiptText('');
          setCheckoutOpen(false);
        }
        setDeleteModal(null);
      },
      successToast: 'Drop-off deleted.',
      failurePrefix: 'Failed to delete drop-off',
    });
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

    if (donationModal) {
      setDonationModal((prev) => (prev ? { ...prev, form: { ...prev.form, charityId: tempId } } : prev));
    }
    if (checkoutOpen) {
      setBasket((prev) => ({ ...prev, charityId: tempId }));
    }
    if (bulkOpen) {
      setBulkCharityId(tempId);
    }
    showToast(`Saved ${optimisticCharity.name}.`);

    const epoch = sessionEpochRef.current;
    mutationVersionRef.current += 1;
    adjustManualPendingWrites(1);
    const reqPromise = api.charitySave(token, payload);
    if (!isEdit) {
      pendingCharityIdsRef.current.set(tempId, reqPromise);
    }

    reqPromise
      .then((saved) => {
        if (sessionEpochRef.current !== epoch) return;
        if (!isEdit) {
          resolvedCharityIdsRef.current.set(tempId, saved.charityId);
        }
        mutationVersionRef.current += 1;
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
        setDonationModal((prev) =>
          prev && prev.form.charityId === tempId
            ? { ...prev, form: { ...prev.form, charityId: saved.charityId } }
            : prev
        );
        setBasket((prev) =>
          prev.charityId === tempId ? { ...prev, charityId: saved.charityId } : prev
        );
        setBulkCharityId((prev) => (prev === tempId ? saved.charityId : prev));
      })
      .catch((err) => {
        if (sessionEpochRef.current !== epoch) return;
        const msg = err instanceof Error ? err.message : 'Failed to save charity.';
        if (msg.includes('UNAUTHORIZED')) {
          handleUnauthorized(msg);
          return;
        }
        mutationVersionRef.current += 1;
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
          setDonationModal((prev) =>
            prev && prev.form.charityId === tempId
              ? { ...prev, form: { ...prev.form, charityId: '' } }
              : prev
          );
          setBasket((prev) => (prev.charityId === tempId ? { ...prev, charityId: '' } : prev));
          setBulkCharityId((prev) => (prev === tempId ? '' : prev));
        }
        showToast(msg);
      })
      .finally(() => {
        pendingCharityIdsRef.current.delete(tempId);
        if (sessionEpochRef.current === epoch) {
          adjustManualPendingWrites(-1);
          maybeFlushDeferredRefresh();
        }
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
  const basketActiveOnGuide =
    activeTab === 'valuation' && (basket.items.length > 0 || basket.editingBatchId !== null);

  const navItems = [
    { id: 'donations' as const, label: 'Donations', icon: IconDonations },
    { id: 'charities' as const, label: 'Charities', icon: IconCharities },
    {
      id: 'valuation' as const,
      label:
        basketTotals.totalQuantity > 0 && activeTab !== 'valuation'
          ? `Guide (${basketTotals.totalQuantity})`
          : 'Guide',
      fullLabel:
        basketTotals.totalQuantity > 0
          ? `Valuation Guide (${basketTotals.totalQuantity})`
          : 'Valuation Guide',
      icon: IconGuide,
    },
  ];

  return (
    <div class={`${ui.page} pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-24`}>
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
            catalog={catalog}
            typeFilter={typeFilter}
            onTypeFilterChange={setTypeFilter}
            onLogDonation={() => setLogDonationOpen(true)}
            onDonateCharity={handleDonateForCharity}
            onEditBasket={handleOpenEditBasket}
            onDeleteBasket={handleRequestDeleteBasket}
            onEdit={handleEditDonation}
            onDelete={handleRequestDeleteItem}
            onViewReceipt={(d, idx) => setViewerTarget({ donation: d, receiptIndex: idx })}
            onAddFirstGoods={() => setActiveTab('valuation')}
            onAddFirstCash={() => openAddCash()}
            onAddFirstBulk={() => {
              setBulkTargetBasket(false);
              setBulkCharityId('');
              setBulkOpen(true);
            }}
            onCopyToast={showToast}
          />
        )}

        {activeTab === 'charities' && (
          <CharitiesTab
            charities={charities}
            donations={yearDonations}
            onAddCharity={() => setCharityModalTarget(null)}
            onDonateCharity={handleDonateForCharity}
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
              const epoch = sessionEpochRef.current;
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
              mutationVersionRef.current += 1;
              adjustManualPendingWrites(1);
              try {
                const updated = await api.charityArchive(token, c.charityId, nextArchived);
                if (sessionEpochRef.current !== epoch) return;
                mutationVersionRef.current += 1;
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
                if (sessionEpochRef.current !== epoch) return;
                const msg = err instanceof Error ? err.message : 'Failed to update charity.';
                if (msg.includes('UNAUTHORIZED')) {
                  handleUnauthorized(msg);
                  return;
                }
                mutationVersionRef.current += 1;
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
                showToast(msg);
              } finally {
                if (sessionEpochRef.current === epoch) {
                  adjustManualPendingWrites(-1);
                  maybeFlushDeferredRefresh();
                }
              }
            }}
          />
        )}

        {activeTab === 'valuation' && (
          <ValuationTab
            items={catalog}
            loading={catalogLoading && catalog.length === 0}
            isAdmin={me.user.role === 'admin'}
            charities={charities}
            basket={basket}
            onStepTier={(item, tier, delta) =>
              setBasket((prev) => stepGuideCatalogTier(prev, item, tier, delta))
            }
            onAddCustomItem={(input) => {
              setBasket((prev) => addCustomItemToBasket(prev, input));
              showToast(`Added "${input.itemName}" to basket.`);
            }}
            onClearBasketCharity={() => setBasket((prev) => ({ ...prev, charityId: '' }))}
            onLogCashForCharity={(cid) => openAddCash(cid)}
            onOpenCheckout={() => setCheckoutOpen(true)}
            onToggleActive={async (item) => {
              const epoch = sessionEpochRef.current;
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
              mutationVersionRef.current += 1;
              adjustManualPendingWrites(1);
              try {
                await api.adminToggleCatalogItemActive(token, item.rowIndex, nextActive);
                if (sessionEpochRef.current === epoch) mutationVersionRef.current += 1;
              } catch (err) {
                if (sessionEpochRef.current !== epoch) return;
                const msg = err instanceof Error ? err.message : 'Failed to update catalog item.';
                if (msg.includes('UNAUTHORIZED')) {
                  handleUnauthorized(msg);
                  return;
                }
                mutationVersionRef.current += 1;
                setCatalog((cur) => {
                  const rolledBack = cur.map((x) =>
                    x.rowIndex === item.rowIndex ? { ...x, active: prevActive } : x
                  );
                  clientCache.setCatalog({ hash: '', items: rolledBack });
                  return rolledBack;
                });
                showToast(msg);
              } finally {
                if (sessionEpochRef.current === epoch) {
                  adjustManualPendingWrites(-1);
                  maybeFlushDeferredRefresh();
                }
              }
            }}
          />
        )}
      </main>

      {/* Expandable Speed-Dial FAB across all tabs (hidden on Guide when sticky Basket Bar shows) */}
      <SpeedDialFab
        hidden={basketActiveOnGuide}
        onAddGoods={() => setActiveTab('valuation')}
        onAddCash={() => openAddCash()}
        onAddCharity={() => setCharityModalTarget(null)}
        onBulkAdd={() => {
          setBulkTargetBasket(false);
          setBulkCharityId('');
          setBulkOpen(true);
        }}
      />

      {/* Mobile 3-tab bottom navigation bar (< sm) */}
      <nav
        aria-label="Primary navigation"
        class="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))]"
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

      {checkoutOpen && (
        <BasketCheckoutModal
          key={basket.editingBatchId ?? 'new'}
          token={token}
          basket={basket}
          charities={charities}
          catalog={catalog}
          pendingReceiptText={basketPendingReceiptText}
          onPendingReceiptTextChange={setBasketPendingReceiptText}
          onUpdateBasket={setBasket}
          onClose={() => {
            if (basket.editingBatchId !== null) {
              setBasket(createEmptyBasket());
              setBasketPendingReceiptText('');
            }
            setCheckoutOpen(false);
          }}
          onKeepBrowsing={() => {
            setCheckoutOpen(false);
            setActiveTab('valuation');
          }}
          onPasteList={() => {
            setCheckoutOpen(false);
            setBulkTargetBasket(true);
            setBulkOpen(true);
          }}
          onRequestNewCharity={() => setCharityModalTarget(null)}
          onSyncBasket={handleSyncBasket}
        />
      )}

      {basketSwitchPrompt && (
        <BasketSwitchModal
          currentSummary={basketSwitchPrompt.currentSummary}
          nextTitle={basketSwitchPrompt.nextTitle}
          switchLabel={basketSwitchPrompt.switchLabel}
          onSwitch={basketSwitchPrompt.onConfirm}
          onCheckoutCurrent={() => {
            setBasketSwitchPrompt(null);
            setCheckoutOpen(true);
          }}
          onCancel={() => setBasketSwitchPrompt(null)}
        />
      )}

      {donationModal && (
        <DonationModal
          key={donationModal.form.donationId || donationModal.mode}
          mode={donationModal.mode}
          token={token}
          initialForm={donationModal.form}
          charities={charities}
          catalog={catalog}
          charityName={
            charities.find((c) => c.charityId === donationModal.form.charityId)?.name
          }
          onClose={() => setDonationModal(null)}
          onRequestNewCharity={() => setCharityModalTarget(null)}
          onSubmitDonation={handleSubmitDonation}
          onEditFullBasket={
            donationModal.mode === 'edit' &&
            donationModal.sourceDonation &&
            donationModal.sourceDonation.type === 'goods'
              ? () => handleSwitchFromItemToFullBasket(donationModal.sourceDonation!)
              : undefined
          }
        />
      )}

      {bulkOpen && (
        <BulkUploadModal
          key={bulkTargetBasket ? 'basket-bulk' : 'standalone-bulk'}
          charities={charities}
          catalog={catalog}
          selectedCharityId={bulkCharityId}
          basketContext={
            bulkTargetBasket
              ? {
                  charityName: charities.find((c) => c.charityId === basket.charityId)?.name || '',
                  donationDate: basket.donationDate,
                  existingItems: basket.items,
                  isEditing: basket.editingBatchId !== null,
                }
              : undefined
          }
          onClose={() => {
            const returnToBasket = bulkTargetBasket;
            setBulkOpen(false);
            setBulkCharityId('');
            setBulkTargetBasket(false);
            if (returnToBasket) setCheckoutOpen(true);
          }}
          onRequestNewCharity={() => setCharityModalTarget(null)}
          onSaveBulk={handleSaveBulk}
          onApplyToBasket={
            bulkTargetBasket
              ? (pickedRows: BulkBasketRowInput[]) => {
                  const res = appendBulkRowsToBasket(basket, pickedRows);
                  setBasket((prev) => appendBulkRowsToBasket(prev, pickedRows).basket);
                  setBulkOpen(false);
                  setBulkTargetBasket(false);
                  setCheckoutOpen(true);
                  const parts: string[] = [];
                  if (res.addedLines > 0) {
                    parts.push(`added ${res.addedLines} new`);
                  }
                  if (res.updatedLines > 0) {
                    parts.push(`updated ${res.updatedLines} existing`);
                  }
                  const saveLabel = basket.editingBatchId ? 'Save Changes' : 'Complete';
                  showToast(
                    `Basket updated (${parts.join(', ')}) — tap ${saveLabel} to save.`
                  );
                }
              : undefined
          }
        />
      )}

      {charityModalTarget !== undefined && (
        <CharityModal
          token={token}
          initial={charityModalTarget}
          nested={Boolean(donationModal || bulkOpen || checkoutOpen)}
          onClose={() => setCharityModalTarget(undefined)}
          onSubmitCharity={handleSubmitCharity}
        />
      )}

      {logDonationOpen && (
        <LogDonationModal
          onClose={() => setLogDonationOpen(false)}
          onChooseGoods={() => {
            setLogDonationOpen(false);
            setActiveTab('valuation');
          }}
          onChooseCash={() => {
            setLogDonationOpen(false);
            openAddCash();
          }}
          onChooseBulk={() => {
            setLogDonationOpen(false);
            setBulkTargetBasket(false);
            setBulkCharityId('');
            setBulkOpen(true);
          }}
        />
      )}

      {deleteModal && (
        <ConfirmDeleteModal
          donation={deleteModal.kind === 'item' ? deleteModal.donation : null}
          basketTarget={deleteModal.kind === 'basket' ? deleteModal.target : null}
          onCancel={() => setDeleteModal(null)}
          onConfirm={() => {
            if (deleteModal.kind === 'basket') {
              handleConfirmDeleteBasket();
            } else {
              handleConfirmDelete();
            }
          }}
        />
      )}

      {adminOpen && me.user.role === 'admin' && (
        <AdminPanel
          token={token}
          allowSignups={me.allowSignups ?? true}
          catalog={catalog}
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

      {viewerTarget && (
        <ReceiptViewerModal
          token={token}
          donation={viewerTarget.donation}
          receiptIndex={viewerTarget.receiptIndex}
          onClose={() => setViewerTarget(null)}
        />
      )}

      {toast && (
        <div class="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:bottom-5 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-40 z-[70] rounded-xl bg-slate-900 dark:bg-slate-800 text-white px-4 py-2.5 text-xs font-medium shadow-lg border border-slate-700/60">
          {toast}
        </div>
      )}
    </div>
  );
}
