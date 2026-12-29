export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'disabled';

export interface UserRecord {
  userId: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  tokenVersion: number;
  createdAt: string;
  lastLoginAt: string;
}

export interface SessionPayload {
  uid: string;
  email: string;
  name: string;
  role: UserRole;
  tv: number;
  exp: number; // Unix timestamp in milliseconds
}

export type CharityDefaultType = 'both' | 'cash' | 'goods';

export interface CharityRecord {
  charityId: string;
  userId: string;
  name: string;
  address: string;
  ein: string;
  defaultType: CharityDefaultType;
  archived: boolean;
  createdAt: string;
}

export interface CharityInput {
  charityId?: string;
  name: string;
  address?: string;
  ein?: string;
  defaultType?: CharityDefaultType;
}

export type DonationType = 'goods' | 'cash';
export type GoodsQuality = 'High' | 'Medium' | 'Custom';
export type PaymentType = 'Cash' | 'Card' | 'Check' | 'DAF' | 'Payroll' | 'Other';

export interface DonationRecord {
  donationId: string;
  userId: string;
  taxYear: number;
  charityId: string;
  donationDate: string; // YYYY-MM-DD
  type: DonationType;
  itemName: string;
  category: string;
  quality: GoodsQuality | '';
  quantity: number | null;
  unitFmv: number | null;
  paymentType: PaymentType | '';
  receiptRef: string;
  totalValue: number;
  notes: string;
  sourceKey: string;
  batchId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DonationInput {
  donationId?: string;
  charityId: string;
  donationDate: string; // YYYY-MM-DD
  type: DonationType;
  itemName?: string;
  category?: string;
  quality?: GoodsQuality;
  quantity?: number | string | null;
  unitFmv?: number | string | null;
  paymentType?: PaymentType;
  receiptRef?: string;
  amount?: number | string | null; // Cash amount
  notes?: string;
  batchId?: string;
  isCustomItem?: boolean;
  expectedUpdatedAt?: string;
}

export interface DonationBatchSaveResult {
  saved: DonationRecord[];
  deletedIds?: string[];
}

export interface CatalogItem {
  rowIndex: number; // 1-based sheet row in Valuation Guide
  category: string;
  sub1: string;
  sub2: string;
  sub3: string;
  path: string[]; // Deduplicated hierarchy path
  displayCategory: string; // Concise display label (Col N), blank falls back to path
  item: string;
  highValue: number | null;
  mediumValue: number | null;
  high2025: number | null;
  medium2025: number | null;
  effectiveHigh: number;
  effectiveMedium: number;
  active: boolean;
  lastUpdated: string;
}

export interface CatalogTreeNode {
  name: string;
  path: string[];
  children: CatalogTreeNode[];
  items: CatalogItem[];
  totalItemCount: number;
}

export type SuggestionStatus = 'pending' | 'promoted' | 'dismissed';

export interface CatalogSuggestion {
  suggestionId: string;
  normalizedName: string;
  itemName: string;
  suggestedCategory: string;
  suggestedHigh: number;
  suggestedMedium: number;
  timesDonated: number;
  status: SuggestionStatus;
  submittedBy: string;
  createdAt: string;
}

export interface PromoteSuggestionPayload {
  category?: string;
  sub1?: string;
  sub2?: string;
  sub3?: string;
  displayCategory?: string;
  itemName?: string;
  highValue?: number;
  mediumValue?: number;
}

export interface IrsCharitySummary {
  ein: string; // Formatted XX-XXXXXXX
  rawEin: string; // 9-digit zero-padded string
  name: string;
  city: string;
  state: string;
  nteeCode: string;
}

export interface IrsCharityDetail {
  ein: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zipcode: string;
  fullAddress: string;
}

export interface IrsLookupResponse {
  ok: boolean;
  results: IrsCharitySummary[];
  fallbackMessage?: string;
}

export interface CpiPreviewItem {
  rowIndex: number;
  category: string;
  item: string;
  currentHigh: number;
  proposedHigh: number;
  currentMedium: number;
  proposedMedium: number;
}

export interface CpiPreviewResult {
  ok: boolean;
  baseYear: number;
  targetYear: number;
  pctIncrease: number;
  source: 'bls' | 'manual';
  affectedCount: number;
  items: CpiPreviewItem[];
  errorMessage?: string;
}

export interface YearSummary {
  totalDeductible: number;
  goodsTotal: number;
  goodsItemCount: number;
  goodsEntryCount: number;
  cashTotal: number;
  cashEntryCount: number;
}

export interface YearDonationsResponse {
  taxYear: number;
  availableYears: number[];
  charities: CharityRecord[];
  donations: DonationRecord[];
  summary: YearSummary;
}

export interface PdfReceiptResult {
  filename: string;
  base64Pdf: string;
}

export interface ReceiptFileUploadInput {
  filename: string;
  mimeType: string;
  base64Data: string;
}

export interface ReceiptFileUploadResult {
  receiptRef: string; // drive:<fileId>|<filename>
  fileId: string;
  filename: string;
}

export interface ReceiptFileDownloadResult {
  filename: string;
  mimeType: string;
  base64Data: string;
}

export interface AuthMeResponse {
  user: {
    userId: string;
    email: string;
    displayName: string;
    role: UserRole;
  };
  allowSignups?: boolean;
  pendingSuggestionsCount?: number;
}

export interface AppBootstrapResponse {
  me: AuthMeResponse;
  availableYears: number[];
  charities: CharityRecord[];
  donations: DonationRecord[];
  catalogHash: string;
  catalog?: CatalogItem[];
}

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'BUSY'
  | 'SIGNUPS_PAUSED'
  | 'INTERNAL_ERROR';
