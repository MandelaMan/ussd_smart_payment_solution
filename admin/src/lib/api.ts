import {
  CONNECTIVITY_ERROR_MESSAGE,
  REQUEST_TIMEOUT_MESSAGE,
  SERVER_UNREACHABLE_MESSAGE,
  isBrowserNetworkFailure,
  noteNetworkActivity,
  reportReachabilityFailure,
} from "./connectivity";
import { noteDraftMutationSuccess } from "./formDrafts";
import { coalesceInflight } from "./moduleDataCache";

export {
  CONNECTIVITY_ERROR_MESSAGE,
  REQUEST_TIMEOUT_MESSAGE,
  isConnectivityError,
} from "./connectivity";

const API_BASE = "/api";

type AuthSessionExpiredHandler = () => void;
let authSessionExpiredHandler: AuthSessionExpiredHandler | null = null;
let authSessionExpiredNotified = false;

/** Called by AuthProvider — confirms via /auth/me before clearing the session. */
export function registerAuthSessionExpiredHandler(handler: AuthSessionExpiredHandler | null) {
  authSessionExpiredHandler = handler;
}

export function resetAuthSessionExpiredFlag() {
  authSessionExpiredNotified = false;
}

/** Latch after a confirmed logout so parallel 401s do not re-enter the handler. */
export function markAuthSessionExpiredNotified() {
  authSessionExpiredNotified = true;
}

export function notifyAuthSessionExpired(path: string) {
  if (authSessionExpiredNotified) return;
  // /auth/me is handled by AuthProvider.refresh / focus validation.
  // /auth/login 401s are invalid credentials, not an expired session.
  if (
    path.startsWith("/auth/login") ||
    path.startsWith("/auth/me") ||
    path.startsWith("/auth/recover-account") ||
    path.startsWith("/auth/forgot-password") ||
    path.startsWith("/auth/reset-password") ||
    path.startsWith("/public/")
  )
    return;
  // Do not set the notified flag here — AuthProvider re-checks /auth/me and
  // only marks notified when the session is actually dead (avoids locking out
  // after a single spurious 401 from an unrelated endpoint).
  authSessionExpiredHandler?.();
}

export class ApiError extends Error {
  status: number;
  path: string;

  constructor(message: string, status: number, path: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.path = path;
  }
}

export function isForbiddenError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403;
}

export function isUnauthorizedError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

type ApiRequestOptions = RequestInit & {
  /** Override the default client abort window for this call. */
  timeoutMs?: number;
};

function isTransientRequestError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return (
      err.status === 0 ||
      err.status === 408 ||
      err.status === 502 ||
      err.status === 503 ||
      err.status === 504
    );
  }
  if (isBrowserNetworkFailure(err)) return true;
  return false;
}

async function requestWithRetry<T>(
  path: string,
  options: ApiRequestOptions = {},
  retries = 1
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await request<T>(path, options);
    } catch (err) {
      lastErr = err;
      if (isUnauthorizedError(err) || attempt >= retries || !isTransientRequestError(err)) {
        throw err;
      }
      await new Promise((r) => window.setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function rejectApiResponse(res: Response, body: Record<string, unknown>, path: string): never {
  if (res.status === 401) {
    notifyAuthSessionExpired(path);
  }
  const message =
    (typeof body.error === "string" && body.error) ||
    (typeof body.message === "string" && body.message) ||
    `Request failed (${res.status})`;
  throw new ApiError(message, res.status, path);
}

export type UserGroupRef = {
  id: number;
  slug: string;
  name: string;
};

export type ImpersonationInfo = {
  impersonator: {
    id: number;
    name: string;
    email: string;
  };
};

export type User = {
  id: number;
  name: string;
  email: string;
  role: "admin" | "user" | "support" | "cfo" | "viewer" | "partner" | "ceo";
  jobTitle?: string | null;
  mustChangePassword?: boolean;
  permissions?: string[];
  groups?: UserGroupRef[];
  impersonating?: ImpersonationInfo | null;
};

export type AuthSession = {
  user: User;
  expiresAt: number | null;
};

export type AdminUser = User & {
  is_active: number;
  created_at: string;
  notes?: string | null;
  legacyRole?: string | null;
  lockedUntil?: string | null;
};

export type ApiKeyScope = {
  key: string;
  label: string;
  description: string;
  group: string;
};

export type ApiKeyRecord = {
  id: number;
  name: string;
  description: string | null;
  prefix: string;
  ownerUserId: number;
  ownerName: string | null;
  createdBy: number | null;
  scopes: string[];
  allowedIps: string[];
  rateLimitPerMinute: number;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  createdAt: string | null;
  status: "active" | "expired" | "revoked";
};

export type BuildingOlt = {
  id: number;
  popId?: number | null;
  buildingId?: number | null;
  name: string | null;
  host: string;
  port: number;
  mac: string;
  username: string;
  tenantId: string;
  passwordConfigured: boolean;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type Pop = {
  id: number;
  name: string;
  c2bCode: string;
  b2bCode: string;
  ipSetup: "STATIC" | "PPOE";
  dstvSetup: "headend_coax" | "decoder";
  ipPrefixes: string[];
  olts?: BuildingOlt[];
  oltCount?: number;
  buildingCount?: number;
  createdAt?: string;
  updatedAt?: string;
};

export type Building = {
  id: number;
  popId: number;
  popName?: string | null;
  name: string;
  buildingCode?: string | null;
  /** Flat DSTV partner payout (KES) used on partner reports for this building. */
  dstvPartnerAmount?: number | null;
  c2bCode: string;
  b2bCode: string;
  ipSetup: "STATIC" | "PPOE";
  dstvSetup: "headend_coax" | "decoder";
  olts?: BuildingOlt[];
  oltCount?: number;
  ipPrefixes: string[];
  popIpPrefixes?: string[];
  addressAttention?: string | null;
  addressStreet?: string | null;
  addressStreet2?: string | null;
  addressPoBox?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  addressZip?: string | null;
  addressCountry?: string | null;
  createdAt?: string;
};

export type CustomerIpSuggestion = {
  ip: string;
  prefix: string;
  lastOctet: number;
  reusedFromCancelled: boolean;
};

export type CustomerIpCheck = {
  ip: string;
  status: "available" | "taken" | "reserved" | "releasable" | "invalid";
};

export type CustomerIpSuggestions = {
  suggestions: CustomerIpSuggestion[];
  preferredPrefix: string | null;
  preferredFreeCount: number;
  preferredExhausted: boolean;
  buildingExhausted: boolean;
  unavailableLastOctets: number[];
  releasableLastOctets: number[];
  reservedLastOctets: number[];
  message: string | null;
  ipSetup: "STATIC" | "PPOE" | null;
};

export type BuildingLeadStage =
  | "new"
  | "contacted"
  | "qualified"
  | "proposal_sent"
  | "needs_assessment"
  | "negotiation"
  | "won"
  | "installing"
  | "active_client"
  | "lost";

export type BuildingLeadSource =
  | "referral"
  | "walk_by"
  | "cold_outreach"
  | "partner"
  | "website"
  | "existing_customer"
  | "other";

export type BuildingLeadPriority = "low" | "normal" | "high";

export type BuildingLead = {
  id: number;
  name: string;
  address: string | null;
  city: string | null;
  area: string | null;
  estimatedUnits: number | null;
  contactName: string | null;
  contactRole: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  source: BuildingLeadSource;
  sourceDetail: string | null;
  stage: BuildingLeadStage;
  priority: BuildingLeadPriority | null;
  score: number | null;
  nextAction: string | null;
  nextActionOn: string | null;
  lostReason: string | null;
  notes: string | null;
  assignedTo: number | null;
  assignedToName: string | null;
  popId: number | null;
  popName: string | null;
  buildingId: number | null;
  buildingName: string | null;
  createdBy: number | null;
  createdByName: string | null;
  stageChangedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type BuildingLeadEvent = {
  id: number;
  buildingLeadId: number;
  eventType: "created" | "stage" | "note" | "edited" | "linked" | string;
  body: string | null;
  fromStage: BuildingLeadStage | null;
  toStage: BuildingLeadStage | null;
  actorId: number | null;
  actorName: string | null;
  createdAt: string;
};

export type BuildingLeadStats = {
  open: number;
  live: number;
  lost: number;
  overdue: number;
  estimatedUnitsOpen: number;
  byStage: Record<BuildingLeadStage, number>;
};

export type BuildingLeadInput = {
  name?: string;
  address?: string | null;
  city?: string | null;
  area?: string | null;
  estimatedUnits?: number | null;
  contactName?: string | null;
  contactRole?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  source?: BuildingLeadSource;
  sourceDetail?: string | null;
  stage?: BuildingLeadStage;
  priority?: BuildingLeadPriority | null;
  score?: number | null;
  nextAction?: string | null;
  nextActionOn?: string | null;
  lostReason?: string | null;
  notes?: string | null;
  assignedTo?: number | null;
  popId?: number | null;
};

export type Product = {
  id: number;
  planVariantId: number | null;
  name: string;
  mbps: number;
  extraBandwidth?: number;
  paymentFrequency: "monthly" | "quarterly" | "yearly";
  hasDstv: number;
  buildingId: number;
  buildingName: string;
  premiseType?: "apartment" | "shop";
  price: number;
  monthlyPrice: number;
  isActive: number;
  createdAt: string;
  categoryId?: number | null;
  categoryCode?: string | null;
  categoryName?: string | null;
  planId?: number | null;
  planCode?: string | null;
  planName?: string | null;
  planSortOrder?: number | null;
  requiresDecoderFee?: number | null;
  decoderFeeAmount?: number | null;
  buildingDstvSetup?: "headend_coax" | "decoder";
  customerCount?: number;
  assignedCustomerCount?: number;
  /** PackageDescription sent to TISP. Empty when the package is not created on TISP. */
  tispPackageName?: string;
};

export type ProductBillingSync = {
  customers: number;
  active: number;
  zohoUpdated: number;
  zohoSkipped: number;
  zohoFailed: number;
  tispFailed: number;
  agencyUpdated: number;
  errors?: Array<{
    customerId?: number;
    customerNumber?: string | null;
    agencyId?: number;
    system?: string;
    error?: string;
  }>;
};

export type PackagePlanVariant = {
  id: number;
  planId: number;
  paymentFrequency: "monthly" | "quarterly" | "yearly";
  defaultMbps: number;
};

export type PackagePlan = {
  id: number;
  categoryId: number;
  code: string;
  name: string;
  sortOrder: number;
  variants: PackagePlanVariant[];
};

export type PackageCategory = {
  id: number;
  code: string;
  name: string;
  hasApartonet: boolean;
  hasDstv: boolean;
  isDstvOnly?: boolean;
  requiresDecoderFee: boolean;
  decoderFeeAmount: number | null;
  sortOrder: number;
  plans: PackagePlan[];
};

export type Agency = {
  id: number;
  name: string;
  email: string;
  phone: string;
  contactPerson: string | null;
  /** Optional negotiated discount % from onboarding (e.g. 14.88). */
  discountPercent: number | null;
  createdAt: string;
  activeCustomers?: number;
};

export type LeadStatus =
  | "new"
  | "interested"
  | "contacted"
  | "qualified"
  | "converted"
  | "closed";

export type LeadSource = "whatsapp" | "web" | "embed" | "email" | "signup" | "manual";

export type Lead = {
  id: number;
  source: LeadSource;
  status: LeadStatus;
  name: string | null;
  phone: string | null;
  email: string | null;
  interest: string | null;
  buildingInterest: string | null;
  apartmentNumber?: string | null;
  block?: string | null;
  buildingId?: number | null;
  buildingName?: string | null;
  message: string | null;
  notes: string | null;
  whatsappWaId: string | null;
  conversationState: string | null;
  metadata: Record<string, unknown> | null;
  convertedCustomerId: number | null;
  assignedTo: number | null;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
  lastMessage?: string | null;
  lastMessageAt?: string | null;
  lastMessageDirection?: "inbound" | "outbound" | null;
};

export type LeadMessage = {
  id: number;
  leadId: number;
  direction: "inbound" | "outbound";
  channel: "whatsapp" | "web" | "embed" | "system";
  body: string;
  payload: Record<string, unknown> | null;
  externalMessageId: string | null;
  createdAt: string;
};

export type CustomerEmailMessage = {
  id: string;
  localId?: number;
  source: "local" | "zoho";
  direction: "inbound" | "outbound";
  fromAddress: string | null;
  toAddress: string | null;
  subject: string;
  summary?: string;
  bodyHtml?: string | null;
  bodyText?: string | null;
  attachmentNames?: string[];
  zohoMessageId?: string | null;
  status?: string;
  createdAt: string | null;
};

export type LeadStats = {
  total: number;
  byStatus: Record<LeadStatus, number>;
  bySource: Record<LeadSource, number>;
  withEmail?: number;
};

export type AgencyBilling = {
  totalCustomers: number;
  activeCustomers: number;
  cancelledCustomers: number;
  totalActiveAmount: number;
  discountPercent: number | null;
  /** Package prices after agency discount (invoice amount). */
  totalInvoiceAmount: number;
};

export type AgencyInvoiceDiscount = {
  type: "percent" | "amount";
  value: number;
};

export type CampaignMetrics = {
  applications: number;
  discountAmountTotal: number;
  referralsPending: number;
  referralsQualified: number;
  referralsRewarded: number;
  referralsCancelled: number;
  rewardsQueued: number;
  rewardsApplied: number;
  rewardsRestored: number;
  rewardsFailed: number;
};

export type Campaign = {
  id: number;
  code: string;
  name: string;
  status: "draft" | "active" | "paused" | "ended";
  startsAt: string;
  endsAt: string | null;
  newCustomerDiscountPercent: number;
  referrerRewardPercent: number;
  appliesToDecoder: boolean;
  priority: number;
  description: string | null;
  createdAt?: string;
  updatedAt?: string;
  metrics?: CampaignMetrics;
};

export type AgencyInvoicePayload = {
  mode: "consolidated" | "customer";
  customerId?: number;
  /** Explicit discount for this invoice; null clears standing agency discount. */
  discount?: AgencyInvoiceDiscount | null;
};

export type AgencyZohoStatus = {
  linked: boolean;
  zohoContactId: string | null;
  invoiceCount: number;
  unpaidCount: number;
  totalBalanceDue: number;
  zohoError?: string;
  /** True when agency detail skipped live Zoho (load via invoices endpoint). */
  deferred?: boolean;
};

export type ApiCallLog = {
  id: number;
  service: "tisp" | "zoho" | "mpesa" | "other";
  operation: string;
  method: string;
  endpoint: string;
  status: "success" | "failure";
  httpStatus: number | null;
  requestPayload?: Record<string, unknown>;
  responsePayload?: unknown;
  errorMessage: string | null;
  customerId: number | null;
  customerNumber: string | null;
  referenceId: string | null;
  retryable: boolean;
  retryCount: number;
  parentLogId: number | null;
  createdAt: string;
};

export type AppSettings = {
  webhooks: {
    mpesa: {
      callback: string;
      confirmation: string;
      validation: string;
      b2cResult: string;
      b2cTimeout: string;
    };
    zoho: {
      invoicePaid: string;
      secretConfigured: boolean;
    };
    leads: {
      publicForm: string;
      signupForm?: string;
      embedScript: string;
      embedSnippet: string;
      whatsappWebhook: string;
      whatsappVerifyTokenConfigured: boolean;
      whatsappConfigured: boolean;
    };
  };
  communication?: {
    email: {
      fromAddress: string;
      fromName: string;
      accountId: string | null;
      /** @deprecated Prefer communication.customerEmail.invoiceCcEmails */
      invoiceCcEmails?: string[];
      configured: boolean;
      oauthTokenConfigured: boolean;
      dnsHint?: string;
    };
    customerEmail?: {
      welcomeEnabled: boolean;
      welcomeSubject: string;
      welcomeBodyHtml: string;
      welcomeCcEmails: string[];
      invoiceCcEmails: string[];
      templates?: Record<
        string,
        {
          enabled: boolean;
          subject: string;
          bodyHtml: string;
          ccEmails: string[];
          label?: string;
          description?: string;
        }
      >;
    };
    whatsapp?: {
      phoneNumberId: string;
      accessTokenConfigured: boolean;
      appSecretConfigured: boolean;
      webhookVerifyToken: string;
      webhookVerifyTokenConfigured: boolean;
      clickToChatUrl: string | null;
      welcomeMessage: string;
      completeMessage: string;
      outboundTemplate: string | null;
      outboundTemplateLang: string;
      configured: boolean;
    };
  };
  integrations: {
    xtreamSyncEnabled: boolean;
    mpesaStkLiveAmount: boolean;
    zohoTaxInclusive: boolean;
    iptv?: IptvSettings;
  };
  roles: Array<{
    id: string;
    label: string;
    description: string;
  }>;
};

export type EmailTemplate = {
  id: number;
  name: string;
  subject: string;
  bodyHtml: string;
  createdAt: string;
  updatedAt: string;
};

export type MediaItem = {
  id: number | string;
  storedName: string;
  originalName: string;
  mime: string;
  kind: "image" | "file";
  folder: string;
  sizeBytes: number;
  system: boolean;
  path: string;
  previewUrl: string;
  url: string;
  createdAt: string | null;
};

export type EmailTemplateInput = {
  name: string;
  subject: string;
  bodyHtml: string;
};

export type EmailRecipient = {
  id: number;
  fullName: string;
  customerNumber: string | null;
  email: string | null;
  popId: number | null;
  popName: string | null;
  buildingName: string | null;
  apartmentNumber: string | null;
  planId: number | null;
  packageName: string | null;
  categoryName: string | null;
  paymentFrequency: string;
  status: string;
  subscriptionStatus: string;
};

export type Customer = {
  id: number;
  /** True when personal fields were stripped for a partner role. */
  partnerSafe?: boolean;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  billingAttention?: string | null;
  billingAddress?: string | null;
  billingStreet2?: string | null;
  billingCity?: string | null;
  billingState?: string | null;
  billingZip?: string | null;
  billingCountry?: string | null;
  ipAddress: string | null;
  isVatExempt: boolean;
  customerType: "C2B" | "B2B";
  premiseType?: "apartment" | "shop";
  apartmentNumber: string;
  block?: string | null;
  businessName?: string | null;
  shopLocation?: string | null;
  paymentFrequency: "monthly" | "quarterly" | "yearly" | "custom";
  customPeriodDays: number | null;
  buildingId: number;
  buildingName: string;
  popId?: number | null;
  popName?: string | null;
  productId: number;
  productName: string;
  productMbps: number;
  productExtraBandwidth?: number | null;
  planId?: number | null;
  planName?: string | null;
  planSortOrder?: number | null;
  planVariantId?: number | null;
  categoryId?: number | null;
  categoryCode?: string | null;
  categoryName?: string | null;
  /** True when the customer's product is not linked to the current package catalog. */
  catalogPackageMissing?: boolean;
  agencyId: number | null;
  agencyName: string | null;
  agencyEmail?: string | null;
  agencyPhone?: string | null;
  customerNumber: string;
  ipSetup?: string | null;
  ppoeUsername?: string | null;
  buildingOltId?: number | null;
  buildingOltName?: string | null;
  buildingOltHost?: string | null;
  buildingOltPort?: number | null;
  buildingOltMac?: string | null;
  buildingOltConfigured?: boolean;
  oltMac?: string | null;
  onuIndexStr?: string | null;
  onuSn?: string | null;
  tispPassword?: string | null;
  packagePrice: number;
  tvCount?: number;
  extraDecoderCount?: number;
  decoderFeeAmount: number | null;
  decoderFeeRequired: boolean;
  hasDstv: boolean;
  dstvSerialRequired?: boolean;
  dstvDecoderSerial: string | null;
  /** IUC/serial for each extra decoder, in order. The included decoder is dstvDecoderSerial. */
  dstvExtraDecoderSerials?: string[];
  /** True when IUC values were stripped because the caller lacks customers.dstv_serial. */
  dstvSerialRestricted?: boolean;
  dstvSerialMissing: boolean;
  buildingDstvSetup?: "headend_coax" | "decoder";
  subscriptionStatus: string | null;
  tispSyncStatus: "pending" | "synced" | "failed" | "skipped";
  tispSyncError: string | null;
  zohoBillingStatus: "pending" | "completed" | "failed";
  zohoBillingError: string | null;
  /** Set when staff hid the reused-Zoho-contact warning after a manual Zoho fix. */
  formerTenantPromptDismissedAt?: string | null;
  zohoSignupInvoiceId?: string | null;
  zohoSignupInvoiceEmailedAt?: string | null;
  trialPeriodEnabled: boolean;
  trialEndsAt: string | null;
  referredByCustomerId?: number | null;
  campaignId?: number | null;
  lastPaymentDate: string | null;
  tispDueDate: string | null;
  status: "active" | "cancelled";
  cancellationReason?: string | null;
  staffNotes?: string | null;
  staffNotesUpdatedAt?: string | null;
  noteFollowUp?: {
    id: number;
    status: string;
    dueDate: string | null;
    title?: string;
  } | null;
  onuCollectedAt?: string | null;
  dstvDecoderCollectedAt?: string | null;
  pauseStartDate?: string | null;
  pauseEndDate?: string | null;
  pauseReason?: string | null;
  pauseIndefinite?: boolean;
  /** Startlyx / media-server user id for Apartonet IPTV accounts. */
  iptvUserId?: string | null;
  pauseCreditDays?: number | null;
  pauseOriginalDueDate?: string | null;
  pauseCreditedDueDate?: string | null;
  pauseCreditAppliedAt?: string | null;
  pauseAllowanceDays?: number | null;
  pauseDaysUsed?: number | null;
  pauseDaysRemaining?: number | null;
  upgradePaymentStatus?: "none" | "payment_pending";
  createdAt: string;
  updatedAt: string;
};

export type PauseListItem = {
  id: number;
  customerNumber: string;
  firstName: string;
  middleName?: string | null;
  lastName: string;
  businessName?: string | null;
  customerType?: string | null;
  apartmentNumber?: string | null;
  buildingId?: number | null;
  buildingName?: string | null;
  subscriptionStatus: string;
  pauseIndefinite: boolean;
  pauseStartDate?: string | null;
  pauseEndDate?: string | null;
  pauseReason?: string | null;
  pauseCreditDays?: number | null;
  pauseOriginalDueDate?: string | null;
  pauseCreditedDueDate?: string | null;
  pauseCreditAppliedAt?: string | null;
  pauseAllowanceDays?: number | null;
  pauseDaysUsed?: number | null;
  pauseDaysRemaining?: number | null;
  overdueReturn?: boolean;
  tispDueDate?: string | null;
  phone?: string | null;
};

export type CustomerNoteStatus = "open" | "actioned" | "resolved";

export type CustomerNoteItem = {
  id: number;
  customerId: number;
  body: string;
  status: CustomerNoteStatus;
  actionItemId: number | null;
  actionTypeKey: string | null;
  actionTypeName: string | null;
  actionStatus: string | null;
  actionDueDate: string | null;
  actionTitle: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  actionedAt: string | null;
  resolvedAt: string | null;
  createdByName: string | null;
  actionAssigneeNames?: string | null;
};

export type CustomerNoteTrail = {
  customerId: number;
  customerNumber: string | null;
  fullName: string;
  businessName: string | null;
  premiseType: string | null;
  apartmentNumber: string | null;
  shopLocation: string | null;
  block: string | null;
  buildingName: string | null;
  customerStatus: string | null;
  subscriptionStatus: string | null;
  notes: CustomerNoteItem[];
};

export type UpgradePaymentMethod = "invoice" | "stk";

export type UpgradeQuote = {
  topUpAmount: number;
  currentPrice: number;
  newPrice: number;
  priceDifference: number;
  remainingCredit?: number;
  creditAmount?: number;
  dueDate: string | null;
  subscriptionStatus: string | null;
  isActive: boolean;
  periodDays: number;
  currentPeriodDays?: number;
  daysUntilDue: number | null;
  daysRemainingInPeriod: number | null;
  frequencyChanged?: boolean;
  recommendedPaymentMethod: UpgradePaymentMethod | "none";
  explanation: string;
  paymentRequired: boolean;
  invoiceRewrite?: boolean;
  currentInvoiceNumber?: string | null;
  currentInvoiceTotal?: number;
  customerNumber: string;
  currentMbps: number;
  newMbps: number;
  newProductName: string;
  paymentFrequency: string;
  customPeriodDays: number | null;
};

export type PendingUpgrade = {
  id: number;
  customerId: number;
  targetProductId: number;
  paymentMethod: UpgradePaymentMethod;
  topUpAmount: number;
  status: "payment_pending" | "completed" | "cancelled" | "failed";
  zohoInvoiceId: string | null;
  zohoInvoiceNumber: string | null;
  mpesaCheckoutRequestId: string | null;
  quote: UpgradeQuote | null;
  targetProductMbps: number | null;
  targetProductName: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type CustomerEvent = {
  id: number;
  eventType: string;
  oldApartment: string | null;
  newApartment: string | null;
  notes: string | null;
  createdAt: string;
  oldProductName: string | null;
  newProductName: string | null;
};

export type CustomerPayment = {
  id: string;
  source: "mpesa" | "zoho";
  amount: number | null;
  referenceId: string | null;
  phone: string | null;
  channel: string | null;
  status: string;
  invoiceNumber: string | null;
  paidAt: string;
};

export type CustomerConnectionLogPayment = {
  paidAt: string | null;
  amount: number | null;
  reference: string | null;
  invoiceNumber: string | null;
  source: string | null;
};

export type CustomerConnectionCycle = {
  disconnectedAt: string | null;
  disconnectReason: "non_payment" | "staff" | "other" | null;
  disconnectNotes: string | null;
  invoiceNumber: string | null;
  payment: CustomerConnectionLogPayment | null;
  reconnectedAt: string | null;
  reconnectNotes: string | null;
  stillDisconnected: boolean;
  reconnectInferred?: boolean;
  finding: string;
  confirmedNonPaymentThenPayment: boolean;
};

export type CustomerConnectionLogs = {
  customer: {
    id: number;
    customerNumber: string | null;
    apartmentNumber: string | null;
    name: string;
    building: string | null;
    status: string | null;
    subscriptionStatus: string | null;
  };
  cycles: CustomerConnectionCycle[];
  events: Array<{
    kind: "disconnect" | "reconnect";
    at: string | null;
    notes: string | null;
    title: string | null;
    source: string | null;
    invoiceNumber: string | null;
  }>;
};

export type ZohoInvoice = {
  id: string;
  invoiceNumber: string | null;
  orderNumber: string | null;
  date: string | null;
  dueDate: string | null;
  status: string;
  total: number | null;
  balanceDue: number | null;
  currency: string;
};

export type CustomerZohoStatus = {
  linked: boolean;
  zohoContactId: string | null;
  invoices: ZohoInvoice[];
  invoiceCount: number;
  unpaidCount: number;
  totalBalanceDue: number;
  /** Zoho unused credit / overpayment on the contact (KES). */
  creditBalance?: number;
  /** True when the linked Zoho contact still has invoices from a previous tenant. */
  hasFormerTenantInvoices?: boolean;
  formerTenantInvoiceCount?: number;
  billedViaAgency?: boolean;
  agencyId?: number | null;
  agencyName?: string | null;
  billingNote?: string | null;
  lastSyncedAt?: string | null;
  fromSnapshot?: boolean;
  cacheFresh?: boolean;
};

export type ZohoApiUsageReport = {
  day: string;
  hour: string;
  dailyLimit: number;
  used: number;
  remaining: number;
  hourly: number;
  percentUsed: number;
  alert: { level: string; threshold: number };
  thresholds: { warning: number; critical: number; emergency: number };
  byModule: Record<string, number>;
  bySource: Record<string, number>;
};

export type ApartmentHistoryEntry = {
  id: number;
  buildingId: number;
  buildingName: string;
  apartmentNumber: string;
  customerId: number;
  customerNumber: string;
  customerName: string;
  movedInAt: string;
  movedOutAt: string | null;
  reason: "signup" | "switch_in" | "switch_out" | "cancel" | string;
  customerStatus: "active" | "cancelled";
  isCurrent: boolean;
  ipAddress?: string | null;
  phone: string | null;
  email: string | null;
  customerType: "C2B" | "B2B";
  paymentFrequency: "monthly" | "quarterly" | "yearly" | "custom";
  customPeriodDays: number | null;
  packagePrice: number | null;
  lastPaymentDate: string | null;
  subscriptionStatus: string | null;
  productName: string | null;
  productMbps: number | null;
  onuCollectedAt?: string | null;
  dstvDecoderCollectedAt?: string | null;
  cancellationReason?: string | null;
};

export type ApartmentUnit = {
  buildingId: number;
  buildingName: string;
  c2bCode: string;
  b2bCode: string;
  ipSetup: "STATIC" | "PPOE" | string;
  dstvSetup?: string | null;
  apartmentNumber: string;
  occupancyStatus: "occupied" | "vacant";
  occupied: boolean;
  currentIp: string | null;
  lastKnownIp: string | null;
  currentCustomerId: number | null;
  currentCustomerNumber: string | null;
  tenureCount: number;
  firstOccupiedAt: string | null;
  lastActivityAt: string | null;
  occupiedSince: string | null;
};

export type ApartmentOccupancy = {
  available: boolean;
  apartmentKnown?: boolean;
  lastIp?: string | null;
  needsIpInput?: boolean;
  ipSetup?: string | null;
  tenant: {
    id: number;
    customerNumber: string;
    customerName: string;
    apartmentNumber: string;
  } | null;
};

export type CustomerImportEvent = {
  type:
    | "start"
    | "row_start"
    | "progress"
    | "row_done"
    | "row_error"
    | "complete";
  line?: number;
  index?: number;
  total?: number;
  step?: string;
  message?: string;
  customerNumber?: string;
  ok?: boolean;
  error?: string;
  succeeded?: number;
  failed?: number;
  tispOk?: boolean;
  tispError?: string | null;
  zohoOk?: boolean;
  zohoError?: string | null;
  zohoLinked?: boolean;
};

export type MpesaTransaction = {
  id: number;
  checkoutRequestId: string | null;
  mpesaReceipt: string | null;
  phone: string | null;
  amount: number | null;
  accountReference: string | null;
  status: "PENDING" | "SUCCESS" | "FAILED";
  resultDesc: string | null;
  channel: string | null;
  createdAt: string;
};

export type IntegrationEvent = {
  id: number;
  source: "zoho" | "tisp";
  status: string;
  customerNo: string | null;
  amount: number | null;
  referenceId: string | null;
  outcome: string | null;
  channel: string | null;
  checkoutRequestId?: string | null;
  mpesaReceipt?: string | null;
  phone?: string | null;
  createdAt: string;
};

export type UnifiedTransaction = {
  id: number;
  source: "mpesa" | "zoho" | "zoho_invoice" | "tisp";
  status: string;
  amount: number | null;
  customerRef: string | null;
  phone: string | null;
  referenceId: string | null;
  channel: string | null;
  checkoutRequestId: string | null;
  detail: string | null;
  outcome: string | null;
  zohoAction?: "created" | "updated" | null;
  createdAt: string;
};

export type MpesaTransactionDetail = {
  transaction: MpesaTransaction;
  integrations: Array<{
    id: number;
    source: string;
    status: string;
    outcome: string | null;
    createdAt: string;
  }>;
};

export type IntegrationEventDetail = {
  id: number;
  source: "zoho" | "tisp";
  status: string;
  customerNo: string | null;
  amount: number | null;
  referenceId: string | null;
  outcome: string | null;
  channel: string | null;
  checkoutRequestId: string | null;
  mpesaReceipt: string | null;
  phone: string | null;
  accountReference: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type ZohoCustomerPaymentDetail = {
  id: number;
  paymentId: string;
  paymentNumber: string | null;
  paymentDate: string;
  amount: number | null;
  status: string;
  referenceNumber: string | null;
  description: string | null;
  referenceId: string | null;
  channel: string | null;
  accountName: string | null;
  invoiceNumbers: string | null;
  customerId: number | null;
  customerNumber: string | null;
  customerName: string | null;
  phone: string | null;
  email: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type ActivityChange = {
  field: string;
  label: string;
  from: string | null;
  to: string | null;
};

export type ActivityItem = {
  id: number;
  eventType: string;
  title: string;
  message: string | null;
  source: string;
  status: "success" | "failed" | "pending" | "partial" | string;
  customerRef: string | null;
  amount: number | null;
  referenceId: string | null;
  actorUserId?: number | null;
  actorName?: string | null;
  createdAt: string;
  metadata?: {
    changes?: ActivityChange[];
    [key: string]: unknown;
  } | null;
};

export type ActivityAuditItem = ActivityItem & {
  metadata?: {
    changes?: ActivityChange[];
    [key: string]: unknown;
  } | null;
};

export type IptvChannel = {
  id: string | null;
  name: string;
  channelNumber: string | null;
  categoryId: string | null;
  categoryName: string | null;
  enabled: boolean;
  drmEnabled: boolean;
  status: string;
  alive: boolean | null;
  bitrate: number | null;
  clientCount: number | null;
  lastError: string | null;
  uptimeMs: number | null;
};

export type IptvPackage = {
  id: string | null;
  name: string | null;
  rank: number | null;
  price: string | number | null;
  currency: string;
  sessions: number | null;
  channelCount: number | null;
  features: string[];
  active: boolean;
};

export type IptvRemoteUser = {
  id: string | null;
  email: string | null;
  username: string | null;
  phoneNumber: string | null;
  address: string | null;
  status?: string | null;
  starlynxUserId?: string | null;
  lastPackageId?: string | null;
  lastPackageName?: string | null;
};

export type IptvSubscription = {
  id: string | null;
  userId: string | null;
  username: string | null;
  packageId: string | null;
  packageName: string | null;
  status: string | null;
  startDate: string | null;
  endDate: string | null;
};

export type IptvStatus = {
  ok: boolean;
  configured: boolean;
  authenticated: boolean;
  baseUrl: string;
  adminEmail: string | null;
  error: string | null;
};

export type IptvSettings = {
  ok?: boolean;
  baseUrl: string;
  adminEmail: string;
  /** Startlyx package for Internet + Apartonet (and fallback). */
  defaultPackageId?: string;
  /** Optional Startlyx package for Internet + DSTV + Apartonet. */
  defaultPackageIdDstv?: string;
  passwordConfigured: boolean;
  configured: boolean;
};

export type IptvSimulateResult = {
  ok: boolean;
  user: IptvRemoteUser | null;
  subscription: IptvSubscription | null;
  userCreated: boolean;
  subscriptionCreated: boolean;
  reusedExistingUser: boolean;
};

export type IptvUserAccessResult = {
  ok: boolean;
  userId: string;
  disconnected?: boolean;
  reconnected?: boolean;
  alreadyActive?: boolean;
  alreadyDisconnected?: boolean;
  cancelledSubscriptions?: number;
  sessionsEnded?: number;
  userStatus?: string | null;
  user?: IptvRemoteUser | null;
  subscription: IptvSubscription | null;
  subscriptions?: IptvSubscription[];
};

export type ReconciliationRecommendation = {
  action: string;
  label: string;
  detail: string | null;
};

export type ReconciliationMetrics = {
  expectedAmount: number;
  monthlyPrice: number | null;
  amountPaid: number;
  outstandingBalance: number;
  creditBalance: number;
  billingFrequency: string;
  customPeriodDays: number | null;
  subscriptionStatus: string;
  tispDueDate?: string | null;
  lastInvoiceDate?: string | null;
  lastPaymentDate?: string | null;
  accountStatus?: string | null;
  serviceActive: boolean;
  serviceDisconnected?: boolean;
  overdueCount: number;
  unpaidInvoiceCount: number;
  unmatchedMpesaCount: number;
  recurringInvoiceActive: boolean;
  zohoLinked?: boolean;
  revenueAtRisk: number;
};

export type ReconciliationCustomerRow = {
  customerId: number;
  customerNumber: string;
  customerName: string;
  buildingName: string | null;
  productName: string | null;
  customerType?: "C2B" | "B2B";
  primaryStatus: string;
  statuses: string[];
  metrics: ReconciliationMetrics;
  recommendations: ReconciliationRecommendation[];
  issueBasis: string | null;
  actionLabel: string | null;
  syncedAt: string;
};

export type ReconciliationIssueCustomer = {
  customerId: number | null;
  customerNumber: string;
  customerName: string;
  buildingName: string | null;
  productName: string | null;
  outstandingBalance: number;
  expectedAmount: number;
  amountPaid: number;
  billingFrequency: string | null;
  subscriptionStatus: string | null;
  actionLabel: string | null;
  issueBasis: string | null;
  primaryStatus: string;
  mpesaPaymentId?: number;
};

export type ReconciliationIssueTile = {
  id: string;
  label: string;
  severity: "critical" | "high" | "medium" | "low";
  count: number;
  customers: ReconciliationIssueCustomer[];
};

export type ReconciliationSyncProgress = {
  phase: string;
  processed: number;
  total: number;
  issuesFound: number;
  partialReady: boolean;
};

export type UpcomingInvoicesForecast = {
  windowDays: number;
  windowStart: string;
  windowEnd: string;
  monthsLabel?: string;
  invoiceCount: number;
  anticipatedAmount: number;
  items?: Array<{
    customerId: number;
    customerNumber: string;
    customerName: string;
    buildingName: string | null;
    agencyName?: string | null;
    customerType?: string;
    expectedAmount: number;
    paymentFrequency: string;
    scheduledDate: string;
    month?: string;
    source: string;
  }>;
};

export type ReconciliationSummary = {
  connectedWithoutPayment: number;
  paidButDisconnected: number;
  overdueCustomers: number;
  partialPayments: number;
  unmatchedMpesaPayments: number;
  recurringInvoicesStopped: number;
  missingInvoices: number;
  billingGaps?: number;
  disconnectedNotInvoiced: number;
  communicationsEligible?: number;
  communicationsTotal?: number;
  manualReviewsRequired: number;
  paymentUnderReview?: number;
  cancelledStillActive?: number;
  staleBilling?: number;
  skippedPayments?: number;
  noZohoLink?: number;
  revenueAtRisk: number;
  totalOutstandingBalance: number;
  expectedRevenueThisMonth: number;
  revenueCollectedThisMonth: number;
  collectionRate: number;
  upcomingInvoices?: UpcomingInvoicesForecast;
  issueTiles: ReconciliationIssueTile[];
  fromCache?: boolean;
  cacheUpdatedAt?: string | null;
  cachePartial?: boolean;
  sync: {
    status: string;
    lastSyncAt: string | null;
    lastError: string | null;
    customerCount: number;
    issueCustomerCount?: number;
    fullZohoReady?: boolean;
    progress?: ReconciliationSyncProgress;
  };
  mailConfig?: {
    configured: boolean;
    fromAddress: string | null;
    fromName: string;
    accountId: string | null;
  };
};

export type ReconciliationSyncStatus = {
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
  runId: number | null;
  intervalMs: number;
  customerCount: number;
  unmatchedMpesaCount: number;
};

export type SyncJobRow = {
  id: number;
  integration: string;
  jobId: string | null;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  recordsProcessed: number;
  recordsCreated: number;
  recordsUpdated: number;
  recordsFailed: number;
  lastError: string | null;
  lastSyncedAt: string | null;
  correlationId: string | null;
  createdAt: string;
};

export type SyncIntegrationState = {
  integration: string;
  status?: string;
  lastSyncedAt: string | null;
  lastAttemptAt?: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  recordsUpdated?: number;
  syncCursor?: Record<string, unknown> | null;
  updatedAt: string;
};

export type SyncQueueStats = {
  integration: string;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
};

export type SyncIntegrationStatus = {
  integration: string;
  label: string;
  intervalMs: number | null;
  state: SyncIntegrationState | null;
  queue: SyncQueueStats | null;
};

export type OverdueJobOutcome = {
  customerId: number | null;
  customerNumber: string | null;
  invoiceNumber: string | null;
  invoiceDueDate: string | null;
  kind: string;
  needsAction: boolean;
  detail: string;
};

export type JobRunDetail = {
  id: number;
  integration: string;
  status: string;
  rawStatus: string;
  skipped: boolean;
  triggeredBy: string | null;
  catchUp: boolean;
  runDate: string | null;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  recordsProcessed: number;
  recordsCreated: number;
  recordsUpdated: number;
  recordsFailed: number;
  lastError: string | null;
  lines: string[];
  linesOmitted: number;
  outcomes?: OverdueJobOutcome[];
  outcomesOmitted?: number;
  summary: {
    scanned: number | null;
    aligned: number | null;
    disconnected: number | null;
    skipped: number | null;
    failed: number | null;
  };
};

export type OverdueTispJobSettings = {
  enabled: boolean;
  hour: number;
  minute: number;
  timezone: string;
  concurrency: number;
  cron: string;
  timeLabel: string;
};

export type JobBoardEntry = {
  kind: "queue" | "report";
  id: string;
  integration: string;
  label: string;
  scheduleLabel: string;
  onceDaily: boolean;
  enabled?: boolean;
  todayState: "done" | "failed" | "running" | "missed" | null;
  latest: JobRunDetail | null;
  runs: JobRunDetail[];
  error?: string;
};

export type JobBoard = {
  today: string;
  timezone: string;
  overdueTisp: OverdueTispJobSettings;
  jobs: JobBoardEntry[];
};

export type SyncOverview = {
  syncEnabled: boolean;
  redisConnected: boolean;
  zohoBudget?: ZohoBudgetStatus;
  apiUsage?: ZohoApiUsageReport | null;
  zohoSyncPolicy?: {
    mode: string;
    scheduledModules: string[];
    incrementalLookbackDays: number;
    fullReconciliationScheduled: boolean;
    backgroundSyncEnabled: boolean;
    syncIntervalMs: number;
  };
  integrations: SyncIntegrationStatus[];
  runningJobs: SyncJobRow[];
};

export type ZohoBudgetStatus = {
  enabled: boolean;
  day: string;
  dailyLimit: number;
  reserve: number;
  backgroundLimit: number;
  used: number;
  remaining: number;
  backgroundRemaining: number;
  percentUsed: number;
  resetsAtUtc: string;
};

export type SyncProgressEvent = {
  integration: string;
  correlationId?: string;
  syncJobDbId?: number;
  jobId?: string;
  status?: string;
  event?: string;
  error?: string;
  progress?: {
    processed: number;
    total: number;
    percent: number;
    created?: number;
    updated?: number;
    failed?: number;
    phase?: string;
  };
};

export type ReconciliationCustomerDetail = ReconciliationCustomerRow & {
  customer: Customer;
  invoices: ZohoInvoice[];
  mpesaPayments: Array<CustomerPayment & { matchedToZoho?: boolean; id?: number | string }>;
  zohoPayments: CustomerPayment[];
  recurringInvoices: Array<{
    id: string;
    status: string;
    nextInvoiceDate: string | null;
    lastSentDate: string | null;
  }>;
  validations: Array<{ code: string; severity: string; message: string }>;
  auditTrail: Array<{
    id: number;
    actionType: string;
    previousValue: string | null;
    newValue: string | null;
    reason: string | null;
    userEmail: string | null;
    createdAt: string;
  }>;
  activityTrail: Array<{
    id: number;
    eventType: string;
    title: string;
    message: string | null;
    source: string;
    status: string;
    amount: number | null;
    referenceId: string | null;
    actorUserId?: number | null;
    actorName?: string | null;
    createdAt: string;
  }>;
  zohoError: string | null;
  tispError: string | null;
  billedViaAgency?: boolean;
  agencyName?: string | null;
  billingNote?: string | null;
};

export type Stats = {
  mpesa: {
    total: number;
    success: number;
    failed: number;
    pending: number;
    revenue: number;
    gatewayAttempts?: number;
    gatewaySuccess?: number;
  };
  today: { transactions: number; revenue: number };
  month: { transactions: number; revenue: number };
  period: { days: number; transactions: number; revenue: number };
  customers: {
    unique: number;
    returning: number;
    newInPeriod: number;
    returningRate: number;
  };
  subscribers: {
    total: number;
    active: number;
    cancelled: number;
    c2b: number;
    b2b: number;
    tispFailed: number;
    tispPending: number;
    newInPeriod: number;
    newThisWeek: number;
    newThisMonth: number;
    lostThisMonth: number;
    buildings: number;
    agencies: number;
    topBuildings: Array<{ building: string; subscribers: number }>;
    topPackages: Array<{
      package: string;
      mbps: number;
      premiseType?: "apartment" | "shop";
      subscribers: number;
    }>;
    avgCustomerPayment: number;
    avgPaymentsPerCustomer: number;
    tispActive: number;
    tispSuspended: number;
    tispPaused?: number;
    tispUnknown: number;
  };
  zoho: { total: number; success: number };
  tisp: { total: number; success: number };
  avgTransaction: number;
  recentActivity: Array<{
    id: number;
    source: string;
    status: string;
    amount: number | null;
    label: string | null;
    created_at: string;
  }>;
  chart: Array<{
    day: string;
    count: number;
    revenue: number;
    success: number;
    failed: number;
  }>;
  statusBreakdown: Array<{ status: string; count: number }>;
  channelBreakdown: Array<{ channel: string; count: number; revenue: number }>;
  integrationBreakdown: Array<{ source: string; total: number; success: number }>;
  topCustomers: Array<{
    customer: string;
    phone: string;
    payments: number;
    totalSpent: number;
    lastPayment: string;
  }>;
  revenueByBuilding: Array<{ building: string; revenue: number; subscribers: number }>;
  activityFeed: ActivityItem[];
};

export type PartnerExpectedHorizon = {
  days: number;
  windowStart: string;
  windowEnd: string;
  monthsLabel: string;
  invoiceCount: number;
  amount: number;
};

export type PartnerCamCardsSummary = {
  totalCards: number;
  pops: Array<{
    popId: number;
    popName: string;
    cardCount: number;
    serials: string[];
  }>;
};

export type PartnerDashboard = {
  period: { months: number; from: string };
  partnerType?: "investor" | "dstv" | "internet" | null;
  customerScope?: "all" | "dstv";
  customers: {
    total: number;
    active: number;
    serviceActive?: number;
    accountActive?: number;
    disconnected?: number;
    paused?: number;
    cancelled: number;
    c2b: number;
    b2b: number;
    dstvAccounts?: number;
    iucAssigned?: number;
    iucMissing?: number;
  };
  collections?: {
    collectedPeriod: number;
    expectedNext30Days: PartnerExpectedHorizon;
    expectedNext90Days: PartnerExpectedHorizon;
  };
  periodMetrics: {
    revenue: number;
    added: number;
    lost: number;
    packageChanges: number;
  };
  packageChanges: {
    upgrades: number;
    downgrades: number;
    apartmentSwitches: number;
    typeChanges: number;
    cancellations: number;
    disconnects?: number;
  };
  revenueByMonth: Array<{
    year: number;
    month: number;
    label: string;
    revenue: number;
    paymentCount: number;
  }>;
  customerTrend: Array<{
    year: number;
    month: number;
    label: string;
    added: number;
    lost: number;
    net: number;
  }>;
  packageMix: Array<{
    packageName: string;
    mbps: number;
    hasDstv?: boolean;
    subscribers: number;
  }>;
  buildingMix: Array<{ buildingName: string; subscribers: number }>;
  lifecycleBreakdown: Array<{ event: string; count: number }>;
  camCards?: PartnerCamCardsSummary;
};

export type CamCard = {
  id: number;
  popId: number;
  popName: string | null;
  serialNumber: string;
  label: string | null;
  notes: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export type SupportStats = {
  period: { days: number };
  subscribers: Pick<
    Stats["subscribers"],
    | "total"
    | "active"
    | "cancelled"
    | "c2b"
    | "b2b"
    | "tispFailed"
    | "tispPending"
    | "newInPeriod"
    | "buildings"
    | "agencies"
    | "topBuildings"
    | "topPackages"
  >;
  subscriptionStatus: Array<{ status: string; count: number }>;
  tispSync: { synced: number; failed: number; pending: number };
  activity: ActivityItem[];
};

type Paginated<T> = {
  data: T[];
  pagination: { page: number; limit: number; total: number; pages: number };
  browseMode?: boolean;
  searchMode?: boolean;
  sync?: {
    status: string;
    lastSyncAt?: string | null;
    fullZohoReady?: boolean;
    progress?: ReconciliationSyncProgress;
  };
};

export type ListPagination = Paginated<unknown>["pagination"];

export type MonthlyPaymentChurnSummary = {
  month: string;
  period: { from: string; to: string };
  total: number;
  totalOutstanding: number;
  byReason: Array<{
    reason: string;
    label: string;
    count: number;
    outstanding: number;
  }>;
};

export type InvoicesVsPaymentsSummary = {
  month: string;
  period: { from: string; to: string };
  invoiceCount: number;
  invoiceTotal: number;
  outstandingTotal: number;
  paymentCount: number;
  paymentTotal: number;
  net: number;
  source?: string;
};

export type ReportFamily =
  | "Executive"
  | "Financial"
  | "Billing"
  | "Forecasting"
  | "Customer"
  | "Network"
  | "Audit";

export type ReportColumnOption = {
  key: string;
  label: string;
  /** Always included. The picker shows it checked and locked. */
  required?: boolean;
  /** Selected when the viewer has not saved a column set. */
  defaultOn?: boolean;
};

export type ReportDefinition = {
  id: string;
  title: string;
  description: string;
  /** @deprecated use family */
  category: string;
  family: ReportFamily;
  /** Host modules for in-module Reports tabs. */
  modules?: string[];
  dateFilter: boolean;
  /** Projection window. From/to are forward dates, not the past 30 days. */
  forecastWindow?: boolean;
  /** Days ahead used when the viewer has not picked dates yet. */
  defaultHorizonDays?: number;
  /** Starting date span when the report uses a date filter. */
  defaultDateSpan?: "month" | "30d" | "all" | "dueSoon";
  /** Extra From/To preset buttons for invoice / AR / coming-due reports. */
  datePresets?: "collection" | "open" | "dueSoon";
  /** Viewer can include or exclude B2B customers. */
  b2bChoice?: boolean;
  monthFilter?: boolean;
  /** Viewer picks a date range or a calendar month. The runner receives that span. */
  periodChoice?: boolean;
  yearFilter?: boolean;
  /** Year report with optional monthFrom–monthTo span (1–12) */
  monthRangeFilter?: boolean;
  /** false = catalogued but runner not ready */
  available?: boolean;
  /** Viewer can look up a customer by apartment or number. */
  searchFilter?: boolean;
  searchLabel?: string;
  searchPlaceholder?: string;
  /** Present when the viewer can add or remove columns. */
  columns?: ReportColumnOption[];
};

export type ForecastInsight = {
  severity: "success" | "warning" | "danger" | "info";
  title: string;
  detail: string;
  action?: string;
};

export type ForecastIntelligence = {
  asOf: string;
  kpis: {
    mrr: number;
    arr: number;
    expectedCollections30d: number;
    collectedMtd: number;
    projectedMonthEnd: number;
    outstanding: number;
    atRisk: number;
    collectionRate: number | null;
  };
  dueBuckets: Array<{
    key: string;
    label: string;
    days: number;
    invoiceCount: number;
    amount: number;
  }>;
  expectedVsActual: {
    expectedInvoices: number;
    expectedValue: number;
    collectedMtd: number;
    outstanding: number;
    atRisk: number;
    securedMrr: number;
    securedArr: number;
  };
  cashFlow: {
    asOf: string;
    monthStart: string;
    monthEnd: string;
    collectedMtd: number;
    remainingExpected: number;
    projectedMonthEnd: number;
    mrr: number;
    outstandingBalance: number;
    atRiskTotal: number;
    coverageVsMrr: number;
    horizons: Array<{ horizonDays: number; expectedInvoices: number; expectedAmount: number }>;
  };
  scenarios: Array<{
    label: string;
    shockPct: number;
    remainingExpected: number;
    projectedMonthEnd: number;
    gapVsMrr: number;
    coverageVsMrr: number;
  }>;
  variance: {
    period: { from: string; to: string };
    budgetOrExpected: number;
    actual: number;
    variance: number;
    variancePct: number;
    label: string;
  };
  atRiskInvoices: Array<{
    invoiceNumber: string;
    customerId: number;
    customerNumber: string;
    customerName: string;
    dueDate: string;
    daysOverdue: number;
    balanceDue: number;
    risk: string;
  }>;
  churnRiskCustomers: Array<{
    customerId: number;
    customerNumber: string;
    customerName: string;
    building?: string;
    failedPayments: number;
    lastFailedAt?: string;
    outstanding: number;
    riskScore: number;
  }>;
  upcomingSample: Array<Record<string, unknown>>;
  insights: ForecastInsight[];
  networkReady: boolean;
  meta: { generatedAt: string; engine?: string; cached?: boolean };
};

export type ReportSchedule = {
  id: number;
  reportId: string;
  title: string;
  format: "xlsx" | "pdf" | "csv";
  cronExpr: string;
  timezone: string;
  recipients: string[];
  params: Record<string, unknown>;
  active: boolean;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
};

export type BiDashboardFilters = {
  from?: string;
  to?: string;
  buildingId?: string;
  productId?: string;
  agencyId?: string;
  customerStatus?: string;
  subscriptionStatus?: string;
  hasDstv?: string;
  internetOnly?: string;
  internetTv?: string;
};

export type BiFilterOptions = {
  buildings: Array<{ id: number; name: string }>;
  products: Array<{ id: number; name: string; hasDstv: boolean }>;
  agencies: Array<{ id: number; name: string }>;
};

export type BiDashboard = {
  period: { from: string; to: string };
  filterOptions: BiFilterOptions;
  kpis: {
    totalActiveCustomers: number;
    totalSuspendedCustomers: number;
    totalDisconnectedCustomers: number;
    mrr: number;
    arr?: number;
    revenueCollectedThisMonth: number;
    expectedCollections?: number;
    outstandingInvoiceBalance: number;
    collectionRate: number | null;
    newCustomersThisMonth: number;
    customerChurnRate: number;
    activeTvSubscribers: number;
    arpu: number;
    avgCustomerLifetimeValue: number | null;
    paymentSuccessRate?: number | null;
    avgDaysToPay?: number | null;
    avgInstallationTimeDays: number | null;
    activeSupportTickets: number | null;
    networkUptimePct: number | null;
    trends: {
      revenueCollected: number;
      newCustomers: number;
      mrr: number | null;
      churnRate: number;
    };
  };
  revenue: {
    monthlyTrend: Array<{
      month: string;
      totalRevenue: number;
      recurringRevenue: number;
      installationRevenue: number;
      forecast?: number | null;
    }>;
    byPackage: Array<{
      package: string;
      packageId?: number;
      customers: number;
      monthlyRevenue: number;
      revenue: number;
    }>;
    byArea: Array<{ area: string; buildingId: number; revenue: number; customers: number }>;
    forecast: Array<{
      month: string;
      totalRevenue: number;
      forecast: number | null;
    }>;
  };
  customers: {
    growth: Array<{ day: string; new: number; churned: number }>;
    churn: Array<{
      day: string;
      churnRate: number;
      newCustomers: number;
      lostCustomers: number;
      activeCustomers: number;
    }>;
    packagePopularity: Array<{ package: string; subscribers: number; revenue: number }>;
    tvAdoption: Array<{ segment: string; count: number }>;
    geographic: Array<{ buildingId: number; area: string; customers: number; mrr: number }>;
    clvByPackage: Array<{ package: string; clv: number }>;
  };
  sales: {
    leaderboard: Array<{
      agencyId: number;
      agent: string;
      customersAcquired: number;
      revenue: number;
      conversionRate: number | null;
    }>;
    funnel: Array<{ stage: string; count: number }>;
  };
  financial: {
    collectionPerformance: Array<{
      month: string;
      invoiced: number;
      paid: number;
      outstanding: number;
    }>;
    debtAging: Array<{ bucket: string; amount: number }>;
    paymentStatus: Array<{ status: string; count: number }>;
  };
  operations?: {
    installations: { available: boolean; message: string };
    supportTickets: { available: boolean; message: string };
    avgInstallTime: unknown[];
  };
  network?: {
    uptime: { today: number | null; monthly: number | null; annual: number | null; message?: string };
    bandwidth: unknown[];
    speedComplaints: unknown[];
    outagesByArea: Array<{ area: string; outages: number }>;
  };
  insights: {
    upgradeDowngrade: Array<{ month: string; upgrades: number; downgrades: number }>;
    referralSources: Array<{ source: string; count: number }>;
    profitMarginByPackage?: Array<{
      package: string;
      revenue: number;
      networkCost: number;
      supportCost: number;
      margin: number;
    }>;
    routerInventory?: unknown[];
    dataConsumption?: unknown[];
    peakUsageHeatmap?: unknown[];
  };
  meta: { generatedAt: string; cached: boolean; metricEngine?: string };
};

export type ReportAnalytics = {
  period: { from: string; to: string };
  summary: {
    totalRevenue: number;
    totalTransactions: number;
    successRate: number;
    activeSubscribers: number;
    newSubscribers: number;
    churned: number;
    avgTransactionValue: number;
  };
  revenueTrend: Array<{
    day: string;
    revenue: number;
    transactions: number;
    success: number;
    failed: number;
  }>;
  paymentStatus: Array<{ status: string; count: number; revenue: number }>;
  revenueByChannel: Array<{ channel: string; count: number; revenue: number }>;
  subscriberTypeMix: Array<{ type: string; active: number; cancelled: number }>;
  revenueByBuilding: Array<{ building: string; revenue: number; subscribers: number }>;
  packageMix: Array<{ package: string; subscribers: number; revenue: number }>;
  subscriberGrowth: Array<{ day: string; new: number; churned: number }>;
  agencyPerformance: Array<{ agency: string; customers: number; revenue: number }>;
  lifecycleEvents: Array<{ event: string; count: number }>;
  paymentFrequencyMix: Array<{ frequency: string; count: number }>;
  tispSyncStatus: Array<{ status: string; count: number }>;
  failureReasons: Array<{ reason: string; count: number }>;
  integrationHealth: Array<{ source: string; total: number; success: number; failed: number }>;
  arpuByBuilding: Array<{ building: string; arpu: number; payers: number; revenue: number }>;
  upcomingInvoices?: {
    windowStart: string;
    windowEnd: string;
    invoiceCount: number;
    anticipatedAmount: number;
  };
};

function buildQueryString(params: Record<string, string | undefined> = {}) {
  const entries = Object.entries(params).filter(
    ([, value]) => value != null && String(value).trim() !== ""
  );
  if (!entries.length) return "";
  return `?${new URLSearchParams(entries as [string, string][]).toString()}`;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

async function request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal: callerSignal, ...fetchOptions } =
    options;
  const outer = new AbortController();
  let timedOutByClient = false;
  const timer = window.setTimeout(() => {
    timedOutByClient = true;
    outer.abort();
  }, timeoutMs);

  // Honor caller abort (e.g. api.me) and still enforce a max wait so page
  // spinners cannot spin forever on a hung proxy / nodemon restart.
  const onCallerAbort = () => outer.abort();
  if (callerSignal) {
    if (callerSignal.aborted) outer.abort();
    else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      credentials: "include",
      ...fetchOptions,
      headers: {
        "Content-Type": "application/json",
        ...(fetchOptions.headers || {}),
      },
      signal: outer.signal,
      cache: fetchOptions.cache ?? "no-store",
    });
    noteNetworkActivity();

    // Conditional GETs (304) have no body — treat as failure for JSON APIs.
    if (res.status === 304 || !res.ok) {
      const body = res.status === 304 ? {} : await res.json().catch(() => ({}));
      rejectApiResponse(res, body as Record<string, unknown>, path);
    }

    const method = String(fetchOptions.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") noteDraftMutationSuccess();

    return res.json();
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "AbortError") {
      if (timedOutByClient) {
        reportReachabilityFailure("timeout");
        const offline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        throw new ApiError(
          offline ? CONNECTIVITY_ERROR_MESSAGE : REQUEST_TIMEOUT_MESSAGE,
          408,
          path
        );
      }
      throw new ApiError(`Request cancelled (${path})`, 499, path);
    }
    if (isBrowserNetworkFailure(err)) {
      reportReachabilityFailure("network");
      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      throw new ApiError(
        offline ? CONNECTIVITY_ERROR_MESSAGE : SERVER_UNREACHABLE_MESSAGE,
        0,
        path
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

async function downloadExport(path: string, filename: string) {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { credentials: "include" });
    noteNetworkActivity();
  } catch (err) {
    if (isBrowserNetworkFailure(err)) {
      reportReachabilityFailure("network");
      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      throw new ApiError(
        offline ? CONNECTIVITY_ERROR_MESSAGE : SERVER_UNREACHABLE_MESSAGE,
        0,
        path
      );
    }
    throw err;
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    rejectApiResponse(res, body, path);
  }
  const blob = await res.blob();
  downloadBlobFile(filename, blob);
}

function downloadBlobFile(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function slugifyTag(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function exportFilename(
  base: string,
  scope: string,
  format: "csv" | "xls" | "pdf",
  filterTags: string[] = []
) {
  const suffix = scope === "all" ? "all-records" : "current-view";
  const ext = format === "xls" ? "xlsx" : format === "pdf" ? "pdf" : "csv";
  const tags = filterTags
    .map(slugifyTag)
    .filter((t) => t.length > 0 && t.length <= 40);
  const parts = [base, ...tags, suffix].join("-");
  return `${parts}.${ext}`;
}

async function downloadReportFile(
  reportId: string,
  params: Record<string, string>
) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${API_BASE}/admin/reports/${reportId}/download?${qs}`, {
    credentials: "include",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    rejectApiResponse(res, body, `/admin/reports/${reportId}/download`);
  }
  const disposition = res.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="?([^"]+)"?/);
  const filename = match?.[1] || `report.${params.format === "pdf" ? "pdf" : params.format === "csv" ? "csv" : "xlsx"}`;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export type EquipmentPickupResult = {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  dueDate?: string;
  id?: number;
  items?: string[];
  error?: string;
};

export type CancelCustomerPayload = {
  reason: string;
  notes?: string;
};

export type ReinstateBillingPreview = {
  needsNewInvoice: boolean;
  dueDate: string | null;
  openInvoiceCount?: number;
  invoiceNumber?: string | null;
  invoiceStatus?: string | null;
  balance?: number | null;
  note?: string | null;
  contactFound?: boolean;
};

export type Installation = {
  id: number;
  customerId: number;
  customerNumber: string;
  customerName: string;
  buildingId: number | null;
  buildingName: string | null;
  apartmentNumber: string;
  kind: "onboarding" | "apartment_switch";
  scheduledAt: string | null;
  scheduledDate: string;
  scheduledTime: string;
  needsSchedule?: boolean;
  displayDate: string;
  displayTime: string;
  displayDateTime: string;
  durationMinutes: number;
  assignmentMode: "auto" | "manual";
  technicianId: number | null;
  technicianName: string | null;
  technicianEmail: string | null;
  status: "unassigned" | "assigned" | "in_progress" | "completed" | "cancelled";
  notes: string | null;
  cancellationReason?: string | null;
  createdBy: number | null;
  assignedAt: string | null;
  completedAt: string | null;
  createdAt: string | null;
};

export type InstallationTechnician = {
  id: number;
  name: string;
  email: string;
  jobTitle?: string | null;
};

export type ActionTypeStep = {
  key: string;
  label: string;
  description: string;
  sortOrder: number;
};

export type ActionType = {
  id: number;
  key: string;
  name: string;
  description: string;
  requiresCustomer: boolean;
  notifyCustomer: boolean;
  sortOrder: number;
  steps: ActionTypeStep[];
};

export type ActionAssignee = {
  id: number;
  name: string;
  email: string;
  jobTitle?: string | null;
  role?: string | null;
};

export type ActionItemStep = {
  id: number;
  actionItemId: number;
  stepKey: string;
  label: string;
  description: string;
  sortOrder: number;
  status: "pending" | "done" | "skipped";
  assignedTo: number | null;
  assignedToName: string | null;
  completedAt: string | null;
  completedBy: number | null;
  completedByName: string | null;
  notes: string | null;
};

export type ActionItemEvent = {
  id: number | string;
  type: string;
  message: string;
  detail: string | null;
  actorUserId: number | null;
  actorName: string | null;
  createdAt: string | null;
};

export type ActionItem = {
  id: number;
  typeId: number;
  typeKey: string;
  typeName: string;
  title: string;
  description: string;
  customerId: number | null;
  customerNumber: string;
  customerName: string;
  buildingName: string | null;
  apartmentNumber: string;
  dueDate: string | null;
  dueDisplay: string;
  priority: "low" | "normal" | "high" | "urgent";
  status: "open" | "in_progress" | "completed" | "cancelled";
  createdBy: number | null;
  createdByName: string | null;
  completedAt: string | null;
  completedBy: number | null;
  completedByName: string | null;
  notes: string;
  stepCount: number;
  stepsDone: number;
  assigneeNames: string;
  createdAt: string | null;
  updatedAt: string | null;
  steps?: ActionItemStep[];
  assignees?: ActionAssignee[];
  history?: ActionItemEvent[];
};

export type UserNotification = {
  id: number;
  userId: number;
  type: string;
  title: string;
  body: string;
  actionItemId: number | null;
  isRead: boolean;
  createdAt: string;
};

export type CreateActionItemPayload = {
  typeKey: string;
  customerId?: number | null;
  title?: string;
  description?: string;
  notes?: string;
  dueDate?: string | null;
  priority?: ActionItem["priority"];
  assigneeIds?: number[];
  extraSteps?: Array<{ label: string; description?: string }>;
  notifyCustomer?: boolean;
};

export const api = {
  loginNotice: () =>
    request<{ restricted: boolean; message?: string; appUrl?: string }>(
      "/auth/login-notice"
    ),

  login: (email: string, password: string) =>
    request<AuthSession>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  recoverAccount: (email: string, note?: string) =>
    request<{ ok: boolean; message: string }>("/auth/recover-account", {
      method: "POST",
      body: JSON.stringify({
        email,
        ...(note ? { note } : {}),
      }),
    }),

  validatePasswordResetToken: (token: string) =>
    request<{ valid: boolean }>(
      `/auth/reset-password?token=${encodeURIComponent(token)}`
    ),

  resetPasswordWithToken: (token: string, newPassword: string) =>
    request<{ ok: boolean }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, newPassword }),
    }),

  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),

  impersonateUser: (id: number) =>
    request<AuthSession>(`/admin/users/${id}/impersonate`, { method: "POST" }),

  stopImpersonation: () =>
    request<AuthSession>("/auth/stop-impersonation", { method: "POST" }),

  me: () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    return request<AuthSession>("/auth/me", { signal: controller.signal }).finally(() =>
      window.clearTimeout(timer)
    );
  },

  getLoginStats: () =>
    request<{
      totalRevenue: number;
      totalTransactions: number;
      successRate: number;
      failedCount: number;
      todayTransactions: number;
      todayRevenue: number;
      monthRevenue: number;
      monthTransactions: number;
      returningCustomers: number;
      activeCustomers: number;
      integrationsActive: number;
      transactionTrend: number[];
      customerTrend: number[];
    }>("/public/login-stats"),

  getStats: (period = "30d") =>
    requestWithRetry<Stats>(`/admin/stats?period=${period}`, {}, 1),

  getSupportStats: (period = "30d") =>
    request<SupportStats>(`/admin/support-stats?period=${period}`),

  getPartnerDashboard: (months = 12) =>
    request<PartnerDashboard>(`/admin/partner/dashboard?months=${months}`),

  getRevenueChart: (
    month: string,
    year = new Date().getFullYear(),
    options: ApiRequestOptions = {}
  ) =>
    request<{ month: string; year: number; chart: Stats["chart"] }>(
      `/admin/revenue-chart?month=${encodeURIComponent(month)}&year=${year}`,
      options
    ),

  getActivity: (limit = 40) =>
    request<{ data: ActivityItem[] }>(`/admin/activity?limit=${limit}`),

  getActivityAudit: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request<{
      data: ActivityAuditItem[];
      pagination: {
        page: number;
        limit: number;
        total: number;
        pages: number;
      };
    }>(`/admin/activity/audit${qs ? `?${qs}` : ""}`);
  },

  getIptvStatus: () => request<IptvStatus>("/admin/iptv/status"),

  getIptvSettings: () => request<IptvSettings>("/admin/iptv/settings"),

  updateIptvSettings: (data: {
    baseUrl?: string;
    adminEmail?: string;
    adminPassword?: string;
    defaultPackageId?: string;
    defaultPackageIdDstv?: string;
  }) =>
    request<{
      ok: boolean;
      settings: IptvSettings;
      status: IptvStatus;
    }>("/admin/iptv/settings", {
      method: "PUT",
      body: JSON.stringify(data),
      timeoutMs: 45_000,
    }),

  getIptvChannels: async () => {
    const res = await request<{
      ok: boolean;
      items?: IptvChannel[];
      channels?: IptvChannel[];
      total?: number;
    }>("/admin/iptv/channels", { timeoutMs: 45_000 });
    const items = Array.isArray(res.items)
      ? res.items
      : Array.isArray(res.channels)
        ? res.channels
        : [];
    return {
      ...res,
      items,
      total: Number.isFinite(Number(res.total)) ? Number(res.total) : items.length,
    };
  },

  getIptvPackages: async () => {
    const res = await request<{ ok: boolean; packages?: IptvPackage[] }>(
      "/admin/iptv/packages",
      { timeoutMs: 45_000 }
    );
    return { ...res, packages: Array.isArray(res.packages) ? res.packages : [] };
  },

  getIptvUsers: async () => {
    const res = await request<{ ok: boolean; users?: IptvRemoteUser[] }>(
      "/admin/iptv/users",
      { timeoutMs: 45_000 }
    );
    return { ...res, users: Array.isArray(res.users) ? res.users : [] };
  },

  simulateIptvCustomer: (data: {
    email: string;
    username: string;
    phoneNumber?: string;
    address?: string;
    packageId: string;
    durationMonths?: number;
  }) =>
    request<IptvSimulateResult>("/admin/iptv/simulate", {
      method: "POST",
      body: JSON.stringify(data),
      timeoutMs: 45000,
    }),

  updateIptvUser: (
    userId: string,
    data: {
      email?: string;
      username?: string;
      phoneNumber?: string;
      address?: string;
    }
  ) =>
    request<{ ok: boolean; user: IptvRemoteUser }>(
      `/admin/iptv/users/${encodeURIComponent(userId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
        timeoutMs: 45_000,
      }
    ),

  disconnectIptvUser: (userId: string) =>
    request<IptvUserAccessResult>(
      `/admin/iptv/users/${encodeURIComponent(userId)}/disconnect`,
      { method: "POST", timeoutMs: 45_000 }
    ),

  reconnectIptvUser: (
    userId: string,
    data: { packageId?: string; durationMonths?: number } = {}
  ) =>
    request<IptvUserAccessResult>(
      `/admin/iptv/users/${encodeURIComponent(userId)}/reconnect`,
      {
        method: "POST",
        body: JSON.stringify(data),
        timeoutMs: 45_000,
      }
    ),

  getTransactions: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request<Paginated<UnifiedTransaction>>(
      `/admin/transactions${qs ? `?${qs}` : ""}`
    );
  },

  getMpesaTransaction: (id: number) =>
    request<MpesaTransactionDetail>(`/admin/transactions/mpesa/${id}`),

  getIntegrationEvent: (id: number) =>
    request<{ event: IntegrationEventDetail }>(`/admin/transactions/integration/${id}`),

  getZohoCustomerPayment: (id: number) =>
    request<{ payment: ZohoCustomerPaymentDetail }>(
      `/admin/transactions/zoho-payment/${id}`
    ),

  getMpesaTransactions: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request<Paginated<MpesaTransaction>>(
      `/admin/transactions/mpesa${qs ? `?${qs}` : ""}`
    );
  },

  getZohoEvents: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request<Paginated<IntegrationEvent>>(
      `/admin/transactions/zoho${qs ? `?${qs}` : ""}`
    );
  },

  getTispEvents: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request<Paginated<IntegrationEvent>>(
      `/admin/transactions/tisp${qs ? `?${qs}` : ""}`
    );
  },

  exportMpesa: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return downloadExport(
      `/admin/transactions/mpesa/export${qs ? `?${qs}` : ""}`,
      "mpesa-transactions.csv"
    );
  },

  exportZoho: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return downloadExport(
      `/admin/transactions/zoho/export${qs ? `?${qs}` : ""}`,
      "zoho-events.csv"
    );
  },

  exportTisp: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return downloadExport(
      `/admin/transactions/tisp/export${qs ? `?${qs}` : ""}`,
      "tisp-events.csv"
    );
  },

  listUsers: () => request<{ users: AdminUser[] }>("/admin/users"),

  getPermissionCatalog: () =>
    request<{
      modules: Array<{
        key: string;
        label: string;
        description: string | null;
        permissions: Array<{
          key: string;
          label: string;
          description: string | null;
          dangerous: boolean;
        }>;
      }>;
    }>("/admin/rbac/catalog"),

  listGroups: () =>
    request<{
      groups: Array<{
        id: number;
        slug: string;
        name: string;
        description: string | null;
        isSystem: boolean;
        isActive: boolean;
        memberCount: number;
        permissions: string[];
      }>;
    }>("/admin/rbac/groups"),

  createGroup: (data: {
    name: string;
    description?: string;
    slug?: string;
    permissions?: string[];
  }) =>
    request<{ ok: boolean; id: number }>("/admin/rbac/groups", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateGroup: (
    id: number,
    data: {
      name?: string;
      description?: string | null;
      permissions?: string[];
      is_active?: boolean;
    }
  ) =>
    request<{ ok: boolean }>(`/admin/rbac/groups/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteGroup: (id: number) =>
    request<{ ok: boolean }>(`/admin/rbac/groups/${id}`, {
      method: "DELETE",
    }),

  getUserPermissions: (id: number) =>
    request<{
      userId: number;
      role: string;
      groups: UserGroupRef[];
      permissions: string[];
      sources: Record<string, string[]>;
      overrides: Array<{ key: string; effect: "grant" | "deny" }>;
      catalog: Array<{
        key: string;
        label: string;
        description: string | null;
        permissions: Array<{
          key: string;
          label: string;
          description: string | null;
          dangerous: boolean;
        }>;
      }>;
    }>(`/admin/rbac/users/${id}/permissions`),

  setUserPermissions: (
    id: number,
    data: { grants: string[]; denies: string[] }
  ) =>
    request<{
      ok: boolean;
      permissions: string[];
      sources: Record<string, string[]>;
    }>(`/admin/rbac/users/${id}/permissions`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  changePassword: (data: {
    currentPassword?: string;
    newPassword: string;
  }) =>
    request<{ ok: boolean; user: User; expiresAt: number | null }>(
      "/auth/change-password",
      {
        method: "POST",
        body: JSON.stringify(data),
      }
    ),

  getSettings: () => request<AppSettings>("/admin/settings"),

  updateCommunicationEmailSettings: (data: {
    fromAddress?: string;
    fromName?: string;
    accountId?: string | null;
  }) =>
    request<{
      ok: boolean;
      email: {
        fromAddress: string;
        fromName: string;
        accountId: string | null;
        configured: boolean;
        oauthTokenConfigured?: boolean;
      };
    }>("/admin/settings/communication/email", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  getCustomerEmailSettings: () =>
    request<{
      ok: boolean;
      customerEmail: NonNullable<
        NonNullable<AppSettings["communication"]>["customerEmail"]
      >;
    }>("/admin/settings/customer-email"),

  updateCustomerEmailSettings: (data: {
    welcomeEnabled?: boolean;
    welcomeSubject?: string;
    welcomeBodyHtml?: string;
    welcomeCcEmails?: string[] | string;
    invoiceCcEmails?: string[] | string;
    templates?: Record<
      string,
      {
        enabled?: boolean;
        subject?: string;
        bodyHtml?: string;
        ccEmails?: string[] | string;
      }
    >;
  }) =>
    request<{
      ok: boolean;
      customerEmail: NonNullable<
        NonNullable<AppSettings["communication"]>["customerEmail"]
      >;
    }>("/admin/settings/customer-email", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  updateCommunicationWhatsAppSettings: (data: {
    phoneNumberId?: string;
    accessToken?: string;
    appSecret?: string;
    webhookVerifyToken?: string;
    clickToChatUrl?: string | null;
    welcomeMessage?: string;
    completeMessage?: string;
    outboundTemplate?: string | null;
    outboundTemplateLang?: string;
  }) =>
    request<{
      ok: boolean;
      whatsapp: NonNullable<NonNullable<AppSettings["communication"]>["whatsapp"]>;
    }>("/admin/settings/communication/whatsapp", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  createUser: (data: {
    name: string;
    email: string;
    role: string;
    jobTitle?: string;
    notes?: string;
    is_active?: boolean;
    groupIds?: number[];
    password?: string;
  }) =>
    request<{
      ok: boolean;
      id: number;
      temporaryPassword: string;
      mustChangePassword: boolean;
    }>("/admin/users", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateUser: (
    id: number,
    data: {
      role?: string;
      is_active?: boolean;
      name?: string;
      jobTitle?: string | null;
      notes?: string | null;
      groupIds?: number[];
    }
  ) =>
    request<{ ok: boolean }>(`/admin/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  resetUserPassword: (
    id: number,
    options?: { password?: string; sendEmail?: boolean }
  ) =>
    request<{
      ok: boolean;
      temporaryPassword: string;
      mustChangePassword: boolean;
      emailed?: boolean;
      email?: string;
    }>(`/admin/users/${id}/reset-password`, {
      method: "POST",
      body: JSON.stringify({
        ...(options?.password ? { password: options.password } : {}),
        ...(options?.sendEmail ? { sendEmail: true } : {}),
      }),
    }),

  sendUserResetLink: (id: number) =>
    request<{ ok: boolean; emailed: boolean; email: string }>(
      `/admin/users/${id}/send-reset-link`,
      { method: "POST" }
    ),

  unlockUser: (id: number) =>
    request<{ ok: boolean }>(`/admin/users/${id}/unlock`, { method: "POST" }),

  emailTemporaryPassword: (id: number, temporaryPassword: string) =>
    request<{ ok: boolean; emailed: boolean; email: string }>(
      `/admin/users/${id}/email-temporary-password`,
      {
        method: "POST",
        body: JSON.stringify({ temporaryPassword }),
      }
    ),

  listPops: (params: Record<string, string | undefined> = {}) =>
    request<{ pops: Pop[]; data: Pop[] }>(
      `/admin/pops${buildQueryString(params)}`
    ),

  listCamCards: (params: Record<string, string | undefined> = {}) =>
    request<{ cards: CamCard[]; summary: PartnerCamCardsSummary }>(
      `/admin/cam-cards${buildQueryString(params)}`
    ),

  listPopCamCards: (popId: number) =>
    request<{ cards: CamCard[] }>(`/admin/pops/${popId}/cam-cards`),

  createPopCamCard: (
    popId: number,
    data: { serialNumber: string; label?: string | null; notes?: string | null }
  ) =>
    request<{ ok: boolean; card: CamCard }>(`/admin/pops/${popId}/cam-cards`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateCamCard: (
    id: number,
    data: Partial<{
      popId: number;
      serialNumber: string;
      label: string | null;
      notes: string | null;
    }>
  ) =>
    request<{ ok: boolean; card: CamCard }>(`/admin/cam-cards/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteCamCard: (id: number) =>
    request<{ ok: boolean }>(`/admin/cam-cards/${id}`, { method: "DELETE" }),

  createPop: (data: {
    name: string;
    c2bCode: string;
    b2bCode: string;
    ipSetup: "STATIC" | "PPOE";
    dstvSetup: "headend_coax" | "decoder";
    ipPrefixes?: string[];
  }) =>
    request<{ ok: boolean; id: number; pop: Pop }>("/admin/pops", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updatePop: (
    id: number,
    data: Partial<{
      name: string;
      c2bCode: string;
      b2bCode: string;
      ipSetup: "STATIC" | "PPOE";
      dstvSetup: "headend_coax" | "decoder";
      ipPrefixes: string[];
    }>
  ) =>
    request<{ ok: boolean; pop: Pop }>(`/admin/pops/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  listPopOlts: (popId: number) =>
    request<{ ok: boolean; olts: BuildingOlt[] }>(`/admin/pops/${popId}/olts`),

  createPopOlt: (
    popId: number,
    data: {
      name?: string | null;
      host: string;
      port?: number;
      mac: string;
      username: string;
      password: string;
      tenantId?: string;
    }
  ) =>
    request<{ ok: boolean; olt: BuildingOlt }>(`/admin/pops/${popId}/olts`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updatePopOlt: (
    popId: number,
    oltId: number,
    data: Partial<{
      name: string | null;
      host: string;
      port: number;
      mac: string;
      username: string;
      password: string;
      tenantId: string;
      isActive: boolean;
    }>
  ) =>
    request<{ ok: boolean; olt: BuildingOlt }>(
      `/admin/pops/${popId}/olts/${oltId}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      }
    ),

  deletePopOlt: (popId: number, oltId: number) =>
    request<{ ok: boolean }>(`/admin/pops/${popId}/olts/${oltId}`, {
      method: "DELETE",
    }),

  listBuildings: (params: Record<string, string | undefined> = {}) =>
    request<{ buildings: Building[]; data: Building[]; pagination: ListPagination }>(
      `/admin/buildings${buildQueryString(params)}`
    ),

  createBuilding: (data: {
    name: string;
    popId: number;
    buildingCode?: string | null;
    dstvPartnerAmount?: number | null;
    ipPrefixes?: string[];
    addressAttention?: string;
    addressStreet?: string;
    addressStreet2?: string;
    addressPoBox?: string;
    addressCity?: string;
    addressState?: string;
    addressZip?: string;
    addressCountry?: string;
  }) =>
    request<{ ok: boolean; id: number; building: Building }>("/admin/buildings", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  listBuildingPipeline: (params: Record<string, string | undefined> = {}) =>
    request<{
      leads: BuildingLead[];
      stats: BuildingLeadStats;
      truncated?: boolean;
    }>(`/admin/buildings/pipeline${buildQueryString(params)}`),

  listBuildingPipelineAssignees: () =>
    request<{ ok: boolean; users: ActionAssignee[] }>("/admin/buildings/pipeline/assignees"),

  getBuildingLead: (id: number) =>
    request<{ lead: BuildingLead; events: BuildingLeadEvent[] }>(
      `/admin/buildings/pipeline/${id}`
    ),

  createBuildingLead: (data: BuildingLeadInput) =>
    request<{ ok: boolean; lead: BuildingLead }>("/admin/buildings/pipeline", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateBuildingLead: (id: number, data: BuildingLeadInput) =>
    request<{ ok: boolean; lead: BuildingLead; events: BuildingLeadEvent[] }>(
      `/admin/buildings/pipeline/${id}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      }
    ),

  addBuildingLeadNote: (id: number, body: string) =>
    request<{ ok: boolean; lead: BuildingLead; events: BuildingLeadEvent[] }>(
      `/admin/buildings/pipeline/${id}/notes`,
      {
        method: "POST",
        body: JSON.stringify({ body }),
      }
    ),

  onboardBuildingLead: (
    id: number,
    data: { popId?: number; buildingCode?: string | null; linkBuildingId?: number; markLive?: boolean }
  ) =>
    request<{
      ok: boolean;
      lead: BuildingLead;
      events: BuildingLeadEvent[];
      buildingId: number;
      created: boolean;
    }>(`/admin/buildings/pipeline/${id}/onboard`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateBuilding: (
    id: number,
    data: Partial<{
      name: string;
      popId: number;
      buildingCode: string | null;
      dstvPartnerAmount: number | null;
      ipPrefixes: string[];
      addressAttention: string;
      addressStreet: string;
      addressStreet2: string;
      addressPoBox: string;
      addressCity: string;
      addressState: string;
      addressZip: string;
      addressCountry: string;
    }>
  ) =>
    request<{ ok: boolean; building: Building }>(`/admin/buildings/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  listBuildingOlts: (buildingId: number) =>
    request<{ ok: boolean; olts: BuildingOlt[] }>(
      `/admin/buildings/${buildingId}/olts`
    ),

  createBuildingOlt: (
    buildingId: number,
    data: {
      name?: string | null;
      host: string;
      port?: number;
      mac: string;
      username: string;
      password: string;
      tenantId?: string;
    }
  ) =>
    request<{ ok: boolean; olt: BuildingOlt }>(
      `/admin/buildings/${buildingId}/olts`,
      {
        method: "POST",
        body: JSON.stringify(data),
      }
    ),

  updateBuildingOlt: (
    buildingId: number,
    oltId: number,
    data: Partial<{
      name: string | null;
      host: string;
      port: number;
      mac: string;
      username: string;
      password: string;
      tenantId: string;
      isActive: boolean;
    }>
  ) =>
    request<{ ok: boolean; olt: BuildingOlt }>(
      `/admin/buildings/${buildingId}/olts/${oltId}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      }
    ),

  deleteBuildingOlt: (buildingId: number, oltId: number) =>
    request<{ ok: boolean }>(`/admin/buildings/${buildingId}/olts/${oltId}`, {
      method: "DELETE",
    }),

  listProducts: (params: Record<string, string | undefined> = {}) => {
    return request<{
      products: Product[];
      data: Product[];
      pagination: ListPagination;
    }>(`/admin/products${buildQueryString(params)}`);
  },

  getPackageCatalog: () =>
    request<{ categories: PackageCategory[] }>("/admin/package-catalog"),

  createProduct: (data: {
    planVariantId: number;
    buildingId: number;
    mbps?: number;
    price: number;
    monthlyPrice?: number;
    extraBandwidth?: number;
    premiseType: "apartment" | "shop";
  }) =>
    request<{
      ok: boolean;
      id: number;
      tisp?: {
        ok: boolean;
        skipped?: boolean;
        error?: string;
        packageLabel?: string;
      };
    }>("/admin/products", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateProduct: (
    id: number,
    data: Partial<{
      planVariantId: number;
      buildingId: number;
      name: string;
      mbps: number;
      price: number;
      monthlyPrice: number;
      extraBandwidth: number;
      isActive: boolean;
      hasDstv: boolean;
      paymentFrequency: string;
      premiseType: "apartment" | "shop";
    }>
  ) =>
    request<{
      ok: boolean;
      product: Product;
      tisp?: {
        ok: boolean;
        skipped?: boolean;
        error?: string;
        packageLabel?: string;
      };
      billing?: ProductBillingSync;
    }>(`/admin/products/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
      timeoutMs: 180_000,
    }),

  deleteProduct: (id: number, data?: { targetProductId?: number }) =>
    request<{ ok: boolean; id: number; billing?: ProductBillingSync }>(
      `/admin/products/${id}`,
      {
        method: "DELETE",
        body:
          data?.targetProductId != null
            ? JSON.stringify({ targetProductId: data.targetProductId })
            : undefined,
        timeoutMs: 180_000,
      }
    ),

  listAgencies: (params: Record<string, string | undefined> = {}) =>
    request<{
      agencies: Agency[];
      data: Agency[];
      pagination: ListPagination;
    }>(`/admin/agencies${buildQueryString(params)}`),

  listLeads: (params: Record<string, string | undefined> = {}) =>
    request<{
      leads: Lead[];
      data: Lead[];
      pagination: ListPagination;
    }>(`/admin/leads${buildQueryString(params)}`),

  getLeadStats: () => request<LeadStats>("/admin/leads/stats"),

  getLead: (id: number) =>
    request<{ lead: Lead; messages: LeadMessage[] }>(`/admin/leads/${id}`),

  getWhatsAppLeadByPhone: (phone: string) =>
    request<{ lead: Lead | null; messages: LeadMessage[] }>(
      `/admin/leads/whatsapp-by-phone${buildQueryString({ phone })}`
    ),

  updateLead: (
    id: number,
    data: Partial<{
      status: LeadStatus;
      name: string;
      phone: string;
      email: string;
      interest: string;
      buildingInterest: string;
      message: string;
      notes: string;
      assignedTo: number | null;
      convertedCustomerId: number | null;
    }>
  ) =>
    request<{ ok: boolean; lead: Lead }>(`/admin/leads/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  addLeadNote: (id: number, body: string) =>
    request<{ ok: boolean; lead: Lead; messages: LeadMessage[] }>(
      `/admin/leads/${id}/notes`,
      {
        method: "POST",
        body: JSON.stringify({ body }),
      }
    ),

  sendLeadWhatsAppReply: (id: number, body: string) =>
    request<{
      ok: boolean;
      lead: Lead;
      messages: LeadMessage[];
      sendMode?: string;
    }>(`/admin/leads/${id}/whatsapp-reply`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),

  createLead: (data: {
    name: string;
    phone: string;
    email?: string;
    apartmentNumber?: string;
    block?: string;
    buildingId?: number | null;
    buildingInterest?: string;
    message?: string;
  }) =>
    request<{ ok: boolean; lead: Lead; created: boolean }>("/admin/leads", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  createProspect: (data: {
    name: string;
    phone: string;
    email?: string;
    apartmentNumber?: string;
    buildingId?: number | null;
    buildingInterest?: string;
  }) =>
    request<{ ok: boolean; lead: Lead; created: boolean }>("/admin/leads/prospects", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  createEmailProspect: (data: {
    name: string;
    email: string;
    phone?: string;
    apartmentNumber?: string;
    buildingId?: number | null;
    buildingInterest?: string;
  }) =>
    request<{ ok: boolean; lead: Lead; created: boolean }>(
      "/admin/leads/email-prospects",
      {
        method: "POST",
        body: JSON.stringify(data),
      }
    ),

  listLeadEmailConversation: (leadId: number, email?: string) =>
    request<{
      leadId: number;
      mailbox: { fromAddress: string; fromName: string };
      email: string | null;
      lead: Lead;
      messages: CustomerEmailMessage[];
    }>(
      `/admin/leads/${leadId}/email${buildQueryString(email ? { email } : {})}`
    ),

  sendLeadEmail: (data: {
    leadId: number;
    subject: string;
    body: string;
    to?: string;
    attachments?: Array<{
      fileName: string;
      contentType: string;
      contentBase64: string;
    }>;
  }) =>
    request<{
      ok: boolean;
      to: string;
      subject: string;
      leadId: number;
      from?: string;
      message?: CustomerEmailMessage | null;
      attachmentNames?: string[];
    }>("/admin/leads/email-send", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  sendCustomerWhatsAppMessage: (data: {
    phone: string;
    body: string;
    name?: string;
    customerId?: number;
  }) =>
    request<{
      ok: boolean;
      lead: Lead;
      messages: LeadMessage[];
      sendMode?: string;
    }>("/admin/leads/whatsapp-send", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getCommunicationStatus: () =>
    request<{
      email: {
        configured: boolean;
        fromAddress: string | null;
        fromName: string;
        accountId?: string | null;
        suggestedCcEmails?: string[];
      };
      whatsapp: { configured: boolean; ready: boolean; error: string | null };
    }>("/admin/communication/status"),

  listCustomerEmailConversation: (customerId: number, email?: string) =>
    request<{
      customerId: number;
      mailbox: { fromAddress: string; fromName: string };
      email: string | null;
      messages: CustomerEmailMessage[];
    }>(
      `/admin/communication/email/${customerId}${buildQueryString(
        email ? { email } : {}
      )}`
    ),

  sendCustomerEmail: (data: {
    customerId: number;
    subject: string;
    body: string;
    templateId?: number;
    to?: string;
    cc?: string[];
    attachments?: Array<{
      fileName: string;
      contentType: string;
      contentBase64: string;
    }>;
  }) =>
    request<{
      ok: boolean;
      to: string;
      cc?: string[];
      subject: string;
      customerId: number;
      from?: string;
      message?: CustomerEmailMessage | null;
      attachmentNames?: string[];
    }>("/admin/communication/email", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  uploadEmailImage: (contentBase64: string, fileName?: string) =>
    request<{
      ok: boolean;
      url: string;
      path?: string;
      previewUrl?: string;
    }>("/admin/communication/email-images", {
      method: "POST",
      body: JSON.stringify({ contentBase64, fileName }),
    }),

  listMedia: (kind?: "image" | "file") =>
    request<{ ok: boolean; items: MediaItem[] }>(
      `/admin/communication/media${kind ? `?kind=${kind}` : ""}`
    ),

  uploadMedia: (data: { contentBase64: string; fileName?: string }) =>
    request<{ ok: boolean; item: MediaItem }>("/admin/communication/media", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  deleteMedia: (id: number | string) =>
    request<{ ok: boolean }>(`/admin/communication/media/${id}`, {
      method: "DELETE",
    }),

  listEmailTemplates: () =>
    request<{ templates: EmailTemplate[] }>("/admin/communication/email-templates"),

  createEmailTemplate: (data: EmailTemplateInput) =>
    request<{ ok: boolean; template: EmailTemplate }>(
      "/admin/communication/email-templates",
      { method: "POST", body: JSON.stringify(data) }
    ),

  updateEmailTemplate: (id: number, data: EmailTemplateInput) =>
    request<{ ok: boolean; template: EmailTemplate }>(
      `/admin/communication/email-templates/${id}`,
      { method: "PUT", body: JSON.stringify(data) }
    ),

  deleteEmailTemplate: (id: number) =>
    request<{ ok: boolean }>(`/admin/communication/email-templates/${id}`, {
      method: "DELETE",
    }),

  previewEmailTemplate: (data: {
    kind: "reusable" | "lifecycle";
    templateKey?: string;
    subject: string;
    bodyHtml: string;
  }) =>
    request<{ ok: boolean; subject: string; html: string; to: string; cc: string }>(
      "/admin/communication/email-templates/preview",
      { method: "POST", body: JSON.stringify(data) }
    ),

  sendEmailTemplateTest: (data: {
    kind: "reusable" | "lifecycle";
    templateKey?: string;
    subject: string;
    bodyHtml: string;
  }) =>
    request<{ ok: boolean; to: string; cc: string[]; subject: string }>(
      "/admin/communication/email-templates/test",
      { method: "POST", body: JSON.stringify(data) }
    ),

  listEmailRecipients: (params: {
    popId?: string;
    planId?: string;
    categoryId?: string;
    paymentFrequency?: string;
    accountStatus?: string;
    search?: string;
  }) =>
    request<{
      recipients: EmailRecipient[];
      total: number;
      truncated: boolean;
      maxBulkRecipients: number;
    }>(`/admin/communication/email-recipients${buildQueryString(params)}`),

  sendBulkTemplateEmail: (data: {
    customerIds: number[];
    templateId?: number;
    subject: string;
    body: string;
    cc?: string[];
    attachments?: Array<{
      fileName: string;
      contentType: string;
      contentBase64: string;
    }>;
  }) =>
    request<{
      ok: boolean;
      sent: number;
      failed: number;
      results: Array<{ customerId: number; ok: boolean; to?: string; error?: string }>;
    }>("/admin/communication/email-bulk", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  downloadCustomerImportTemplate: () =>
    downloadExport(
      "/admin/customers/import/template",
      "customer-import-template.csv"
    ),

  importCustomers: async (file: File) => {
    const text = await file.text();
    const res = await fetch(`${API_BASE}/admin/customers/import`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "text/csv" },
      body: text,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      rejectApiResponse(res, body, "/admin/customers/import");
    }
    return res.json() as Promise<{
      ok: boolean;
      total: number;
      succeeded: number;
      failed: number;
      results: Array<{
        line: number;
        ok: boolean;
        customerNumber?: string;
        error?: string;
        tispOk?: boolean;
        tispError?: string | null;
        zohoOk?: boolean;
        zohoError?: string | null;
        zohoLinked?: boolean;
        zohoInvoiceCount?: number;
        zohoUnpaidCount?: number;
      }>;
    }>;
  },

  importCustomersStream: async (
    file: File,
    onEvent: (event: CustomerImportEvent) => void
  ) => {
    const text = await file.text();
    const res = await fetch(`${API_BASE}/admin/customers/import?stream=1`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "text/csv" },
      body: text,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      rejectApiResponse(res, body, "/admin/customers/import?stream=1");
    }
    if (!res.body) {
      throw new Error("Import stream unavailable");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        onEvent(JSON.parse(trimmed));
      }
    }

    const trailing = buffer.trim();
    if (trailing) {
      onEvent(JSON.parse(trailing));
    }
  },

  createAgency: (data: {
    name: string;
    email: string;
    phone: string;
    contactPerson?: string;
    discountPercent?: number | null;
  }) =>
    request<{ ok: boolean; id: number }>("/admin/agencies", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateAgency: (
    id: number,
    data: Partial<{
      name: string;
      email: string;
      phone: string;
      contactPerson: string;
      discountPercent: number | null;
    }>
  ) =>
    request<{ ok: boolean; agency: Agency }>(`/admin/agencies/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  getAgency: (id: number) =>
    request<{
      agency: Agency;
      customers: Customer[];
      billing: AgencyBilling;
      zoho: AgencyZohoStatus;
    }>(`/admin/agencies/${id}`),

  getAgencyInvoices: (id: number) =>
    request<AgencyZohoStatus & { invoices: ZohoInvoice[] }>(
      `/admin/agencies/${id}/invoices`
    ),

  createAgencyInvoice: (id: number, data: AgencyInvoicePayload) =>
    request<{
      ok: boolean;
      invoice: {
        id: string;
        invoiceNumber: string | null;
        subtotal: number;
        discountAmount: number;
        total: number;
        status: string;
        zohoContactId: string;
      };
      billedCustomers: Array<{
        id: number;
        customerNumber: string;
        fullName: string;
        packagePrice: number;
      }>;
    }>(`/admin/agencies/${id}/invoices`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  listCampaigns: (params: Record<string, string | undefined> = {}) =>
    request<{ ok: boolean; campaigns: Campaign[] }>(
      `/admin/campaigns${buildQueryString(params)}`
    ),

  getActiveCampaign: () =>
    request<{
      ok: boolean;
      campaign: Campaign | null;
      campaigns: Campaign[];
    }>(`/admin/campaigns/active`),

  createCampaign: (data: {
    code: string;
    name: string;
    status?: "draft" | "active" | "paused" | "ended";
    startsAt?: string;
    endsAt?: string | null;
    newCustomerDiscountPercent?: number;
    referrerRewardPercent?: number;
    priority?: number;
    description?: string | null;
  }) =>
    request<{ ok: boolean; campaign: Campaign }>(`/admin/campaigns`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateCampaign: (
    id: number,
    data: {
      name?: string;
      status?: "draft" | "active" | "paused" | "ended";
      startsAt?: string;
      endsAt?: string | null;
      newCustomerDiscountPercent?: number;
      referrerRewardPercent?: number;
      priority?: number;
      description?: string | null;
    }
  ) =>
    request<{ ok: boolean; campaign: Campaign }>(`/admin/campaigns/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteCampaign: (id: number) =>
    request<{ ok: boolean; campaign: Campaign }>(`/admin/campaigns/${id}`, {
      method: "DELETE",
    }),

  lookupCustomerByNumber: (customerNumber: string) =>
    request<{
      ok: boolean;
      found: boolean;
      reason?: string;
      customer?: {
        id: number;
        customerNumber: string;
        apartmentNumber?: string | null;
        fullName: string;
        status: string;
        buildingName?: string | null;
      };
    }>(
      `/admin/customers/lookup${buildQueryString({ customerNumber })}`
    ),

  lookupCustomerByApartment: (
    apartmentNumber: string,
    buildingId?: number | string | null
  ) =>
    request<{
      ok: boolean;
      found: boolean;
      reason?: string;
      customer?: {
        id: number;
        customerNumber: string;
        apartmentNumber?: string | null;
        fullName: string;
        status: string;
        buildingName?: string | null;
      };
    }>(
      `/admin/customers/lookup${buildQueryString({
        apartmentNumber,
        buildingId:
          buildingId != null && String(buildingId) !== ""
            ? String(buildingId)
            : undefined,
      })}`
    ),

  listCustomers: (
    params: Record<string, string | undefined> = {},
    options: ApiRequestOptions = {}
  ) =>
    requestWithRetry<Paginated<Customer>>(
      `/admin/customers${buildQueryString(params)}`,
      options,
      2
    ),
  exportCustomers: (
    params: Record<string, string | undefined> = {},
    format: "csv" | "xls" | "pdf" = "csv",
    filterTags: string[] = []
  ) => {
    const scope = params.scope || "view";
    return downloadExport(
      `/admin/customers/export${buildQueryString({ ...params, format, scope })}`,
      exportFilename("customers", scope, format, filterTags)
    );
  },

  exportTableReport: async (
    report: {
      title: string;
      headers: Array<{ key: string; label: string }>;
      rows: Array<Record<string, string | number | null | undefined>>;
    },
    format: "csv" | "xls" | "pdf",
    filename: string
  ) => {
    const filenameBase = filename.replace(/\.(csv|xlsx|pdf)$/i, "");
    const res = await fetch(`${API_BASE}/admin/export/table`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...report, format, filenameBase }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      rejectApiResponse(res, body, "/admin/export/table");
    }
    const blob = await res.blob();
    downloadBlobFile(filename, blob);
  },

  exportTransactions: (
    params: Record<string, string | undefined> = {},
    format: "csv" | "xls" | "pdf" = "csv"
  ) => {
    const scope = params.scope || "all";
    return downloadExport(
      `/admin/transactions/export${buildQueryString({ ...params, format })}`,
      exportFilename("transactions", scope, format)
    );
  },

  getCustomer: (id: number, refresh = false) =>
    coalesceInflight(
      `customer:${id}:${refresh ? "refresh" : "read"}`,
      () =>
        request<{ customer: Customer; events: CustomerEvent[]; pendingUpgrade?: PendingUpgrade | null }>(
          `/admin/customers/${id}${refresh ? "?refresh=true" : ""}`
        )
    ),

  refreshCustomer: (id: number) =>
    request<{
      customer: Customer;
      events: CustomerEvent[];
      pendingUpgrade?: PendingUpgrade | null;
      zoho: CustomerZohoStatus;
      tisp: {
        refreshed: boolean;
        migrated?: boolean;
        dueDate?: string | null;
        overdueAlign?: {
          ok?: boolean;
          skipped?: boolean;
          reason?: string;
          error?: string;
          locallySuspended?: boolean;
        } | null;
      };
    }>(`/admin/customers/${id}/refresh`, { method: "POST" }),

  refreshCustomersBatch: (
    ids: number[],
    options: { includeZoho?: boolean; force?: boolean } = {}
  ) =>
    request<{
      customers: Customer[];
      refreshed: number;
      skipped: number;
    }>("/admin/customers/refresh-batch", {
      method: "POST",
      body: JSON.stringify({
        ids,
        includeZoho: options.includeZoho === true,
        force: options.force === true,
      }),
    }),

  retryBillingOnboarding: (
    id: number,
    options?: {
      paymentAlreadyMade?: boolean;
      paymentDate?: string;
      paymentMethod?: "mpesa" | "paystack" | "bank";
      mpesaCode?: string;
      paystackReference?: string;
      bankReference?: string;
    }
  ) =>
    request<{
      ok: boolean;
      billing: {
        ok: boolean;
        linked: boolean;
        zohoContactId: string | null;
        invoice: {
          created?: boolean;
          reused?: boolean;
          invoiceId?: string | null;
          invoiceNumber?: string | null;
          emailed?: boolean;
          total?: number;
        } | null;
        recurring?: {
          created?: boolean;
          updated?: boolean;
          recurringInvoiceId?: string;
          nextCycleDue?: string;
          serviceDueDate?: string;
        } | null;
        error?: string;
      };
      customer: Customer;
      zoho: CustomerZohoStatus;
    }>(`/admin/customers/${id}/retry-billing-onboarding`, {
      method: "POST",
      body: JSON.stringify(options || {}),
    }),

  dismissFormerTenantPrompt: (id: number) =>
    request<{ ok: boolean; customer: Customer }>(
      `/admin/customers/${id}/dismiss-former-tenant-prompt`,
      { method: "POST" }
    ),

  getInvoiceStkConfig: () =>
    request<{
      testPhone: string | null;
      testOverride: boolean;
      liveAmount: boolean;
    }>("/admin/invoice-stk/config"),

  promptCustomerInvoiceStk: (customerId: number, invoiceId: string) =>
    request<{
      ok: boolean;
      payment: {
        checkoutRequestId: string;
        merchantRequestId: string | null;
        phone: string;
        amount: number;
        invoiceBalance: number;
        invoiceNumber: string | null;
        testOverride: boolean;
        liveAmount: boolean;
      };
    }>(`/admin/customers/${customerId}/invoices/${encodeURIComponent(invoiceId)}/stk`, {
      method: "POST",
    }),

  promptAgencyInvoiceStk: (agencyId: number, invoiceId: string) =>
    request<{
      ok: boolean;
      payment: {
        checkoutRequestId: string;
        merchantRequestId: string | null;
        phone: string;
        amount: number;
        invoiceBalance: number;
        invoiceNumber: string | null;
        testOverride: boolean;
        liveAmount: boolean;
      };
    }>(`/admin/agencies/${agencyId}/invoices/${encodeURIComponent(invoiceId)}/stk`, {
      method: "POST",
    }),

  getCustomerInvoices: (id: number) =>
    coalesceInflight(`customer:${id}:invoices`, () =>
      request<{
        invoices: ZohoInvoice[];
        zohoLinked: boolean;
        zohoContactId: string | null;
        billedViaAgency?: boolean;
        agencyName?: string | null;
        billingNote?: string | null;
        lastSyncedAt?: string | null;
        fromSnapshot?: boolean;
        cacheFresh?: boolean;
        creditBalance?: number;
        hasFormerTenantInvoices?: boolean;
        formerTenantInvoiceCount?: number;
        overdueAlign?: {
          ok?: boolean;
          skipped?: boolean;
          reason?: string;
          error?: string;
          locallySuspended?: boolean;
        } | null;
      }>(`/admin/customers/${id}/invoices`)
    ),

  getCustomerPayments: (id: number, params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request<{ payments: CustomerPayment[] }>(
      `/admin/customers/${id}/payments${qs ? `?${qs}` : ""}`
    );
  },

  getCustomerConnectionLogs: (id: number) =>
    request<CustomerConnectionLogs>(`/admin/customers/${id}/connection-logs`),

  getCustomerTransactions: (id: number, params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request<Paginated<UnifiedTransaction>>(
      `/admin/customers/${id}/transactions${qs ? `?${qs}` : ""}`
    );
  },

  previewShopCustomerNumber: (
    buildingId: number,
    customerType: "C2B" | "B2B",
    shopLocation?: string
  ) =>
    request<{ unitCode: string; customerNumber: string }>(
      `/admin/customers/shop-number-preview${buildQueryString({
        buildingId: String(buildingId),
        customerType,
        ...(shopLocation ? { shopLocation } : {}),
      })}`
    ),

  suggestCustomerIps: (buildingId: number, prefix?: string) =>
    request<CustomerIpSuggestions>(
      `/admin/customers/ip-suggestions${buildQueryString({
        buildingId: String(buildingId),
        limit: "20",
        ...(prefix ? { prefix } : {}),
      })}`
    ),

  checkCustomerIp: (ip: string) =>
    request<CustomerIpCheck>(
      `/admin/customers/ip-check${buildQueryString({ ip })}`
    ),

  confirmAdvancePayment: (body: {
    method: "mpesa" | "paystack" | "bank";
    reference: string;
  }) =>
    request<{
      found: boolean;
      reference: string;
      amount: number | null;
      mpesa: { found: boolean; receipt?: string | null; amount?: number | null };
      zoho: { found: boolean; paymentId?: string | null; amount?: number | null };
    }>("/admin/customers/confirm-advance-payment", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  createCustomer: (data: Record<string, unknown>) =>
    request<{
      ok: boolean;
      customer: Customer;
      tisp: { ok: boolean; error?: string; skipped?: boolean; reason?: string; dueDate?: string };
      iptv?: {
        ok: boolean;
        skipped?: boolean;
        reason?: string;
        error?: string;
        created?: boolean;
        subscriptionCreated?: boolean;
        reusedExistingUser?: boolean;
        iptvUserId?: string | null;
        packageId?: string;
      };
      zoho?: {
        ok: boolean;
        error?: string;
        zohoContactId?: string | null;
        contactCreated?: boolean;
        contactUpdated?: boolean;
        billingSkipped?: boolean;
        invoice?: {
          created?: boolean;
          skipped?: boolean;
          reason?: string;
          reused?: boolean;
          emailed?: boolean;
          paid?: boolean;
          paymentError?: string;
          paymentAttached?: boolean;
          paymentMethod?: "mpesa" | "paystack" | "bank";
          paymentReference?: string | null;
          mpesaCode?: string;
          receiptEmailed?: boolean;
          invoiceNumber?: string | null;
          invoiceId?: string | null;
          /** Advance payment amount matches expected signup total (within KES 1). */
          paymentMatch?: boolean;
          paymentAmount?: number;
          expectedTotal?: number;
          packageDiscountPercent?: number;
          packageDiscountAmount?: number;
        } | null;
        /** Separate unpaid invoice for decoder / package / balance shortfall. */
        outstandingInvoice?: {
          created?: boolean;
          error?: string;
          invoiceNumber?: string | null;
          invoiceId?: string | null;
          decoderOnly?: boolean;
          packageOnly?: boolean;
          balanceOnly?: boolean;
        } | null;
        recurring?: {
          created?: boolean;
          skipped?: boolean;
          reason?: string;
          updated?: boolean;
          error?: string;
          startDate?: string;
          serviceDueDate?: string;
        } | null;
        trial?: { enabled?: boolean; endsAt?: string } | null;
      };
    }>(
      "/admin/customers",
      { method: "POST", body: JSON.stringify(data) }
    ),

  updateCustomer: (
    id: number,
    data: {
      firstName: string;
      lastName: string;
      middleName?: string;
      phone: string;
      email: string;
      billingAttention?: string;
      billingAddress?: string;
      billingStreet2?: string;
      billingCity?: string;
      billingState?: string;
      billingZip?: string;
      billingCountry?: string;
      isVatExempt?: boolean;
      customerType?: "C2B" | "B2B";
      agencyId?: number;
      apartmentNumber?: string;
      businessName?: string;
      shopLocation?: string;
      block?: string;
      paymentFrequency?: Customer["paymentFrequency"];
      customPeriodDays?: number;
      productId?: number;
      /**
       * Local package/frequency correction on edit without Upgrade/Downgrade.
       * Updates the database only; does not create Zoho price-difference invoices.
       * Requires customers.package_edit.
       */
      forceLocalPackageCorrection?: boolean;
      ipAddress?: string;
      dstvDecoderSerial?: string | null;
      dstvExtraDecoderSerials?: string[];
      tvCount?: number;
      extraDecoderCount?: number;
      /** Create Zoho signup invoice when provisioning a missing Zoho contact (default false). */
      createInitialInvoice?: boolean;
      /** Create Zoho recurring when provisioning missing Zoho contact (default false). */
      createRecurringInvoice?: boolean;
      /** Update/create Zoho recurring when already linked (default false). */
      updateZohoRecurring?: boolean;
      /** Required when creating on TISP; optional update when already on TISP (YYYY-MM-DD). */
      tispDueDate?: string;
      /** User changed the due date field (not just the prefilled value). */
      tispDueDateEdited?: boolean;
      /** User chose create/update recurring — schedule it from the due date. */
      recurringFromDueDate?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      customer: Customer;
      apartmentChanged?: boolean;
      previousCustomerNumber?: string | null;
      tisp: {
        ok: boolean;
        error?: string;
        created?: boolean;
        updated?: boolean;
        skipped?: boolean;
        reason?: string;
        dueDate?: string | null;
        migrated?: boolean;
      };
      zoho?: {
        ok: boolean;
        error?: string;
        created?: boolean;
        updated?: boolean;
        contactUpdated?: boolean;
        replacedInaccessibleContact?: boolean;
        skipped?: boolean;
        contactId?: string;
        invoice?: {
          created?: boolean;
          reused?: boolean;
          emailed?: boolean;
        };
        recurring?: {
          created?: boolean;
          updated?: boolean;
          startDate?: string;
          reason?: string;
          startDateWarning?: string;
        };
      };
      olt?: { clearedMapping?: boolean };
    }>(`/admin/customers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  listCurrentPauses: (params: Record<string, string | undefined> = {}) =>
    request<Paginated<PauseListItem>>(`/admin/pauses${buildQueryString(params)}`),

  listPauseHistory: (params: Record<string, string | undefined> = {}) =>
    request<Paginated<ActivityItem>>(`/admin/pauses/history${buildQueryString(params)}`),

  listCustomerNotes: (params: Record<string, string | undefined> = {}) =>
    request<Paginated<CustomerNoteTrail>>(`/admin/customers/notes${buildQueryString(params)}`),

  listCustomerNoteItems: (id: number) =>
    request<{ ok: boolean; notes: CustomerNoteItem[] }>(`/admin/customers/${id}/note-items`),

  createCustomerNote: (
    id: number,
    body: string,
    action?: {
      typeKey: string;
      dueDate?: string | null;
      priority?: string;
      taggedUserIds?: number[];
      notifyCustomer?: boolean;
    } | null
  ) =>
    request<{
      ok: boolean;
      note: CustomerNoteItem;
      customer: Customer;
      actionItem?: {
        id: number;
        title?: string;
        status?: string;
        dueDate?: string | null;
        typeKey?: string;
        typeName?: string;
      } | null;
      staffEmailed?: number;
      actionError?: string | null;
    }>(`/admin/customers/${id}/note-items`, {
      method: "POST",
      body: JSON.stringify({
        body,
        ...(action ? { action } : {}),
      }),
    }),

  updateCustomerNote: (id: number, noteId: number, status: CustomerNoteStatus) =>
    request<{ ok: boolean; note: CustomerNoteItem }>(`/admin/customers/${id}/note-items/${noteId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  actionCustomerNote: (
    id: number,
    noteId: number,
    action: {
      typeKey: string;
      dueDate?: string | null;
      priority?: string;
      taggedUserIds?: number[];
      notifyCustomer?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      note: CustomerNoteItem;
      staffEmailed?: number;
      actionItem?: {
        id: number;
        title?: string;
        status?: string;
        dueDate?: string | null;
        typeKey?: string;
        typeName?: string;
      } | null;
    }>(`/admin/customers/${id}/note-items/${noteId}/action`, {
      method: "POST",
      body: JSON.stringify(action),
    }),

  deleteCustomerNote: (id: number, noteId: number) =>
    request<{ ok: boolean; customer: Customer }>(`/admin/customers/${id}/note-items/${noteId}`, {
      method: "DELETE",
    }),

  listNoteTaggableUsers: () =>
    request<{
      ok: boolean;
      users: { id: number; name: string; jobTitle: string | null }[];
    }>("/admin/customers/notes/taggable-users"),

  getCustomerNoteFollowUp: (id: number) =>
    request<{
      ok: boolean;
      followUp: Customer["noteFollowUp"];
    }>(`/admin/customers/${id}/note-followup`),

  updateCustomerNotes: (
    id: number,
    notes: string,
    followUp?: {
      dueDate?: string | null;
      priority?: string;
      taggedUserIds?: number[];
    } | null
  ) =>
    request<{
      ok: boolean;
      customer: Customer;
      followUp?: {
        ok: boolean;
        id?: number;
        title?: string;
        dueDate?: string | null;
        status?: string;
        created?: boolean;
        error?: string;
      } | null;
    }>(`/admin/customers/${id}/notes`, {
      method: "PATCH",
      body: JSON.stringify({
        notes,
        ...(followUp ? { followUp } : {}),
      }),
    }),

  updateCustomerTvCount: (id: number, tvCount: number) =>
    request<{
      ok: boolean;
      customer: Customer;
      changed: boolean;
      zoho?: { ok?: boolean; error?: string; skipped?: boolean };
    }>(`/admin/customers/${id}/tv-count`, {
      method: "PATCH",
      body: JSON.stringify({ tvCount }),
    }),

  getCustomerIntegrations: (id: number) =>
    coalesceInflight(`customer:${id}:integrations`, () =>
      request<{
        customerId: number;
        customerNumber: string;
        customerType: string;
        status?: string;
        onTisp: boolean;
        onZoho: boolean;
        zohoContactId: string | null;
        zohoContactStatus?: string | null;
        zohoCompanyName?: string | null;
        zohoInactive?: boolean;
        formerTenantArchived?: boolean;
        tispDueDate: string | null;
        isB2B: boolean;
        invoiceCount: number;
        invoicesInSync: boolean;
        lastPaymentDate: string | null;
        zohoLastPaymentDate: string | null;
        paymentsInSync: boolean;
        hasActiveRecurring: boolean;
        recurringCount: number;
        recurringStatus: string | null;
        nextRecurringDate: string | null;
        nextRecurringAmount: number | null;
        iptv?: {
          applicable: boolean;
          categoryCode?: string | null;
          categoryLabel?: string | null;
          configured: boolean;
          onMediaServer: boolean;
          iptvUserId?: string | null;
          username?: string | null;
          accessStatus?: string | null;
          packageName?: string | null;
          packageId?: string | null;
          reason?: string | null;
          error?: string | null;
        };
      }>(`/admin/customers/${id}/integrations`)
    ),

  getCustomerOltStatus: (id: number) =>
    request<{
      ok: boolean;
      skipped?: boolean;
      reason?: string | null;
      error?: string | null;
      building: {
        host: string | null;
        port: number | null;
        mac: string | null;
        configured: boolean;
      };
      buildingOltId?: number | null;
      buildingOltName?: string | null;
      match: string | null;
      onu: {
        authOnu: number;
        authPon: number;
        authSlot: number;
        adminStatus: string;
        phaseStatus: string;
        authInfo: string;
        description: string;
        onuModel: string;
        onuType: string;
        onuRttDistance: number;
        indexStr: string;
      } | null;
      onuCount?: number | null;
      linked: {
        buildingOltId?: number | null;
        oltMac: string | null;
        onuIndexStr: string | null;
        onuSn: string | null;
      };
    }>(`/admin/customers/${id}/olt-status`),

  convertCustomerType: (
    id: number,
    data: {
      customerType: "C2B" | "B2B";
      agencyId?: number;
      newAgency?: {
        name: string;
        email: string;
        phone: string;
        contactPerson?: string;
      };
    }
  ) =>
    request<{
      ok: boolean;
      customer: Customer;
      previousType: string;
      newType: string;
      previousCustomerNumber: string;
      newCustomerNumber: string;
      agencyId: number | null;
      agencyName: string | null;
      tisp: { ok: boolean; error?: string };
    }>(`/admin/customers/${id}/convert-type`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getUpgradeQuote: (
    id: number,
    productId: number,
    billing?: {
      paymentFrequency?: Customer["paymentFrequency"];
      customPeriodDays?: number | null;
    }
  ) =>
    request<{ quote: UpgradeQuote }>(
      `/admin/customers/${id}/upgrade-quote${buildQueryString({
        productId: String(productId),
        paymentFrequency: billing?.paymentFrequency,
        customPeriodDays:
          billing?.customPeriodDays != null
            ? String(billing.customPeriodDays)
            : undefined,
      })}`
    ),

  getDowngradeQuote: (
    id: number,
    productId: number,
    billing?: {
      paymentFrequency?: Customer["paymentFrequency"];
      customPeriodDays?: number | null;
    }
  ) =>
    request<{ quote: UpgradeQuote }>(
      `/admin/customers/${id}/downgrade-quote${buildQueryString({
        productId: String(productId),
        paymentFrequency: billing?.paymentFrequency,
        customPeriodDays:
          billing?.customPeriodDays != null
            ? String(billing.customPeriodDays)
            : undefined,
      })}`
    ),

  upgradeCustomer: (
    id: number,
    productId: number,
    options?: {
      paymentMethod?: UpgradePaymentMethod;
      paymentFrequency?: Customer["paymentFrequency"];
      customPeriodDays?: number | null;
    }
  ) =>
    request<{
      ok: boolean;
      pending?: boolean;
      customer: Customer;
      quote?: UpgradeQuote;
      pendingUpgrade?: PendingUpgrade;
      payment?: {
        method: UpgradePaymentMethod;
        invoiceId?: string | null;
        invoiceNumber?: string | null;
        checkoutRequestId?: string | null;
        amount?: number;
        phone?: string;
        rewritten?: boolean;
        total?: number;
      };
      invoiceUpdate?: {
        updated?: boolean;
        skipped?: boolean;
        reason?: string;
        invoiceId?: string | null;
        invoiceNumber?: string | null;
        previousTotal?: number;
        total?: number;
      } | null;
      invoiceUpdateError?: string;
      tisp?: { ok: boolean; error?: string };
    }>(`/admin/customers/${id}/upgrade`, {
      method: "POST",
      body: JSON.stringify({
        productId,
        paymentMethod: options?.paymentMethod,
        paymentFrequency: options?.paymentFrequency,
        customPeriodDays: options?.customPeriodDays,
      }),
    }),

  cancelPendingUpgrade: (id: number) =>
    request<{
      ok: boolean;
      customer: Customer;
      pendingUpgrade: PendingUpgrade | null;
    }>(`/admin/customers/${id}/upgrade/cancel`, { method: "POST" }),

  downgradeCustomer: (
    id: number,
    productId: number,
    billing?: {
      paymentFrequency?: Customer["paymentFrequency"];
      customPeriodDays?: number | null;
    }
  ) =>
    request<{
      ok: boolean;
      customer: Customer;
      quote?: UpgradeQuote;
      creditNote?: {
        creditNoteId: string | null;
        creditNoteNumber: string | null;
        total: number;
      } | null;
      creditNoteError?: string;
      invoiceUpdate?: {
        updated?: boolean;
        skipped?: boolean;
        reason?: string;
        invoiceId?: string | null;
        invoiceNumber?: string | null;
        previousTotal?: number;
        total?: number;
      } | null;
      invoiceUpdateError?: string;
      tisp?: { ok: boolean; error?: string };
    }>(`/admin/customers/${id}/downgrade`, {
      method: "POST",
      body: JSON.stringify({
        productId,
        paymentFrequency: billing?.paymentFrequency,
        customPeriodDays: billing?.customPeriodDays,
      }),
    }),

  changeCustomerPaymentFrequency: (
    id: number,
    data: {
      paymentFrequency: Customer["paymentFrequency"];
      customPeriodDays?: number | null;
    }
  ) =>
    request<{
      ok: boolean;
      customer: Customer;
      packagePrice: number;
      tisp?: { ok: boolean; error?: string };
    }>(`/admin/customers/${id}/change-payment-frequency`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  switchCustomerApartment: (
    id: number,
    apartmentNumber: string,
    options: {
      ipAddress?: string;
      installationDate?: string;
      installationTime?: string;
      installationAssignmentMode?: "auto" | "manual";
      installationTechnicianId?: number | null;
    } = {}
  ) =>
    request<{
      ok: boolean;
      customer: Customer;
      tisp?: { ok: boolean; error?: string };
      zoho?: { ok?: boolean; error?: string; contactUpdated?: boolean };
      installation?: Installation | null;
    }>(`/admin/customers/${id}/switch-apartment`, {
      method: "POST",
      body: JSON.stringify({
        apartmentNumber,
        ipAddress: options.ipAddress,
        installationDate: options.installationDate,
        installationTime: options.installationTime,
        installationAssignmentMode: options.installationAssignmentMode,
        installationTechnicianId: options.installationTechnicianId,
      }),
    }),

  cancelCustomer: (id: number, payload: CancelCustomerPayload) =>
    request<{
      ok: boolean;
      customer: Customer;
      tisp?: { ok: boolean; skipped?: boolean; pending?: boolean; dueDate?: string; error?: string; reason?: string };
      zoho?: {
        ok: boolean;
        skipped?: boolean;
        pending?: boolean;
        contactInactivated?: boolean;
        recurringStopped?: number;
        error?: string;
        reason?: string;
      };
      pickup?: EquipmentPickupResult;
    }>(`/admin/customers/${id}/cancel`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  previewReinstateCustomer: (id: number) =>
    request<ReinstateBillingPreview & { ok: boolean }>(
      `/admin/customers/${id}/reinstate-billing`
    ),

  reinstateCustomer: (id: number, payload?: { createInvoice?: boolean }) =>
    request<{
      ok: boolean;
      customer: Customer;
      dueDate?: string;
      billing?: ReinstateBillingPreview;
      tisp?: { ok: boolean; pending?: boolean; error?: string };
      zoho?: { ok: boolean; pending?: boolean; error?: string };
      pickup?: { ok?: boolean; released?: number; error?: string };
      dstvSerialsRestored?: boolean;
      dstvSerialsSkipped?: boolean;
    }>(`/admin/customers/${id}/reinstate`, {
      method: "POST",
      body: JSON.stringify({ createInvoice: payload?.createInvoice === true }),
    }),

  disconnectCustomer: (id: number, notes?: string) =>
    request<{
      ok: boolean;
      customer: Customer;
      tisp?: { ok: boolean; skipped?: boolean; dueDate?: string; error?: string; reason?: string };
    }>(`/admin/customers/${id}/disconnect`, {
      method: "POST",
      body: JSON.stringify({ notes }),
    }),

  pauseCustomer: (
    id: number,
    payload: {
      reason: string;
      pauseStartDate: string;
      pauseEndDate: string;
      notes?: string;
    }
  ) =>
    request<{
      ok: boolean;
      customer: Customer;
      pause?: {
        startDate: string;
        endDate: string;
        reason: string;
        creditDays?: number;
        creditAmount?: number;
        originalDueDate?: string | null;
        creditedDueDate?: string | null;
        allowanceDays?: number;
        daysUsed?: number;
        daysRemaining?: number;
      };
      tisp?: { ok: boolean; skipped?: boolean; dueDate?: string; error?: string; reason?: string };
      zoho?: {
        ok: boolean;
        skipped?: boolean;
        error?: string;
        recurring?: {
          deferred: number;
          matched: number;
          failed?: number;
          resumeDate?: string;
        };
        creditNote?: {
          skipped?: boolean;
          amount?: number;
          creditNoteId?: string | null;
          creditNoteNumber?: string | null;
          error?: string;
        };
      };
      email?: {
        ok?: boolean;
        skipped?: boolean;
        reason?: string;
        error?: string;
      };
    }>(`/admin/customers/${id}/pause`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  pauseCustomerIndefinitely: (id: number, payload: { reason: string; notes?: string }) =>
    request<{
      ok: boolean;
      customer: Customer;
      pause?: { indefinite: boolean; reason: string; startDate?: string | null };
      tisp?: { ok: boolean; skipped?: boolean; dueDate?: string; error?: string; reason?: string };
      olt?: { ok?: boolean; skipped?: boolean; error?: string; reason?: string };
      iptv?: { ok?: boolean; skipped?: boolean; error?: string; reason?: string; userId?: string };
      zoho?: {
        ok?: boolean;
        skipped?: boolean;
        b2b?: boolean;
        stopped?: number;
        error?: string;
        reason?: string;
      };
      email?: { ok?: boolean; skipped?: boolean; reason?: string; error?: string };
    }>(`/admin/customers/${id}/pause-indefinite`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  restartCustomer: (id: number) =>
    request<{
      ok: boolean;
      customer: Customer;
      pause?: { indefinite?: boolean; reason?: string | null; dueDate?: string | null };
      tisp?: { ok: boolean; skipped?: boolean; dueDate?: string; error?: string; reason?: string };
      olt?: { ok?: boolean; skipped?: boolean; error?: string; reason?: string };
      iptv?: { ok?: boolean; skipped?: boolean; error?: string; reason?: string };
      zoho?: {
        ok?: boolean;
        skipped?: boolean;
        b2b?: boolean;
        resumed?: number;
        error?: string;
        reason?: string;
      };
    }>(`/admin/customers/${id}/restart`, {
      method: "POST",
    }),

  resumeCustomer: (id: number) =>
    request<{
      ok: boolean;
      customer: Customer;
      pause?: {
        allowanceDays?: number;
        daysUsed?: number;
        daysRemaining?: number;
      };
      tisp?: { ok: boolean; skipped?: boolean; dueDate?: string; error?: string; reason?: string };
      olt?: { ok?: boolean; skipped?: boolean; error?: string; reason?: string };
      zoho?: {
        ok?: boolean;
        skipped?: boolean;
        updated?: number;
        error?: string;
        reason?: string;
      };
    }>(`/admin/customers/${id}/resume`, {
      method: "POST",
    }),

  deleteCustomerPermanently: (id: number) =>
    request<{ ok: boolean; customerNumber: string }>(`/admin/customers/${id}`, {
      method: "DELETE",
    }),

  bulkCancelCustomers: (ids: number[], payload: CancelCustomerPayload) =>
    request<{
      ok: boolean;
      total: number;
      succeeded: number;
      failed: number;
      results: Array<{
        id: number;
        ok: boolean;
        customerNumber?: string | null;
        error?: string;
        tisp?: { ok: boolean; error?: string; pending?: boolean };
        zoho?: { ok: boolean; error?: string; pending?: boolean };
        pickup?: EquipmentPickupResult;
      }>;
    }>("/admin/customers/bulk-cancel", {
      method: "POST",
      body: JSON.stringify({ ids, ...payload }),
    }),

  createCustomerOnTisp: (id: number, dueDate: string) =>
    request<{
      ok: boolean;
      created: boolean;
      updated: boolean;
      dueDate: string;
      customer: Customer;
      tisp: { ok: boolean; created?: boolean; updated?: boolean; dueDate?: string; error?: string };
    }>(`/admin/customers/${id}/create-on-tisp`, {
      method: "POST",
      body: JSON.stringify({ dueDate }),
    }),

  bulkCreateCustomersOnTisp: (ids: number[], dueDate: string) =>
    request<{
      ok: boolean;
      total: number;
      succeeded: number;
      failed: number;
      created: number;
      updated: number;
      dueDate: string;
      results: Array<{
        id: number;
        ok: boolean;
        created?: boolean;
        updated?: boolean;
        customerNumber?: string | null;
        dueDate?: string;
        error?: string;
      }>;
    }>("/admin/customers/bulk-create-on-tisp", {
      method: "POST",
      body: JSON.stringify({ ids, dueDate }),
    }),

  createCustomerOnMediaServer: (
    id: number,
    data: { packageId: string; durationMonths?: number }
  ) =>
    request<{
      ok: boolean;
      created: boolean;
      subscriptionCreated: boolean;
      reusedExistingUser: boolean;
      iptvUserId: string | null;
      customer: Customer;
      user: IptvRemoteUser | null;
      subscription: IptvSubscription | null;
    }>(`/admin/customers/${id}/create-on-media-server`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  bulkCreateCustomersOnMediaServer: (
    ids: number[],
    data: { packageId: string; durationMonths?: number }
  ) =>
    request<{
      ok: boolean;
      total: number;
      succeeded: number;
      failed: number;
      created: number;
      reused: number;
      packageId: string;
      results: Array<{
        id: number;
        ok: boolean;
        created?: boolean;
        subscriptionCreated?: boolean;
        reusedExistingUser?: boolean;
        customerNumber?: string | null;
        iptvUserId?: string | null;
        error?: string;
      }>;
    }>("/admin/customers/bulk-create-on-media-server", {
      method: "POST",
      body: JSON.stringify({ ids, ...data }),
    }),

  getApartmentHistory: (buildingId: number, apartmentNumber: string) =>
    request<{ history: ApartmentHistoryEntry[] }>(
      `/admin/buildings/${buildingId}/apartments/${encodeURIComponent(apartmentNumber)}/history`
    ),

  listApartments: (params: Record<string, string | undefined> = {}) =>
    request<Paginated<ApartmentUnit>>(
      `/admin/apartments${buildQueryString(params)}`
    ),

  getApartment: (buildingId: number, apartmentNumber: string) =>
    request<{ apartment: ApartmentUnit }>(
      `/admin/apartments/${buildingId}/${encodeURIComponent(apartmentNumber)}`
    ),

  getApartmentUnitHistory: (buildingId: number, apartmentNumber: string) =>
    request<{ history: ApartmentHistoryEntry[] }>(
      `/admin/apartments/${buildingId}/${encodeURIComponent(apartmentNumber)}/history`
    ),

  listApartmentHistory: (params: Record<string, string | undefined> = {}) =>
    request<Paginated<ApartmentHistoryEntry>>(
      `/admin/apartments/history${buildQueryString(params)}`
    ),

  checkApartmentOccupancy: (
    buildingId: number,
    apartmentNumber: string,
    excludeCustomerId?: number
  ) =>
    request<ApartmentOccupancy>(
      `/admin/apartments/check${buildQueryString({
        buildingId: String(buildingId),
        apartmentNumber,
        excludeCustomerId:
          excludeCustomerId != null ? String(excludeCustomerId) : undefined,
      })}`
    ),

  listLogs: (
    params: Record<string, string | undefined> = {},
    options: ApiRequestOptions = {}
  ) =>
    request<Paginated<ApiCallLog>>(`/admin/logs${buildQueryString(params)}`, options),

  getLog: (id: number) => request<{ log: ApiCallLog }>(`/admin/logs/${id}`),

  retryLog: (id: number) =>
    request<{ ok: boolean; message?: string; error?: string }>(`/admin/logs/${id}/retry`, {
      method: "POST",
    }),

  listReports: (params: { module?: string } = {}) =>
    request<{ reports: ReportDefinition[]; families: string[]; modules?: string[] }>(
      `/admin/reports${buildQueryString(params)}`
    ),

  previewReport: (reportId: string, params: Record<string, string | undefined> = {}) =>
    request<{
      id: string;
      title: string;
      period: { from: string; to: string } | null;
      summary: Record<string, unknown> | null;
      matrix?: {
        rowHeaderKey?: string;
        rowHeaderLabel?: string;
        groups: Array<{
          label: string;
          columns: Array<{ key: string; label: string }>;
        }>;
      } | null;
      columnOptions?: ReportColumnOption[] | null;
      sections: Array<{
        title: string | null;
        headers: Array<{ key: string; label: string }>;
        rows: Array<Record<string, unknown>>;
        totalRows: number;
      }>;
      truncated: boolean;
    }>(`/admin/reports/${reportId}/preview${buildQueryString(params)}`, {
      timeoutMs: 45_000,
    }),

  getKpis: (params: BiDashboardFilters & { horizonDays?: string } = {}) =>
    request<{
      kpis: BiDashboard["kpis"];
      dictionary: Array<{ key: string; label: string; unit: string }>;
    }>(`/admin/reports/kpis${buildQueryString(params)}`),

  getInvoicesVsPaymentsSummary: (month: string) =>
    requestWithRetry<InvoicesVsPaymentsSummary>(
      `/admin/reports/invoices-vs-payments/summary?month=${encodeURIComponent(month)}`,
      { timeoutMs: 45_000 },
      1
    ),
  getMonthlyPaymentChurnSummary: (month: string) =>
    request<MonthlyPaymentChurnSummary>(
      `/admin/reports/monthly-payment-churn/summary?month=${encodeURIComponent(month)}`
    ),

  getReportAnalytics: (params: { from?: string; to?: string } = {}) => {
    const qs = buildQueryString({
      from: params.from,
      to: params.to,
    });
    return request<ReportAnalytics>(`/admin/reports/analytics${qs}`);
  },

  getBiDashboard: (params: BiDashboardFilters = {}) =>
    request<BiDashboard>(
      `/admin/bi/dashboard${buildQueryString({
        from: params.from,
        to: params.to,
        buildingId: params.buildingId,
        productId: params.productId,
        agencyId: params.agencyId,
        customerStatus: params.customerStatus,
        subscriptionStatus: params.subscriptionStatus,
        hasDstv: params.hasDstv,
        internetOnly: params.internetOnly,
        internetTv: params.internetTv,
      })}`
    ),

  getBiForecast: (params: BiDashboardFilters = {}) =>
    request<ForecastIntelligence>(
      `/admin/bi/forecast${buildQueryString({
        from: params.from,
        to: params.to,
        buildingId: params.buildingId,
        productId: params.productId,
        agencyId: params.agencyId,
        customerStatus: params.customerStatus,
        subscriptionStatus: params.subscriptionStatus,
      })}`,
      { timeoutMs: 45_000 }
    ),

  listReportSchedules: () =>
    request<{ schedules: ReportSchedule[] }>("/admin/reports/schedules"),

  listReportScheduleRecipients: () =>
    request<{ recipients: Array<{ id: number; name: string; email: string }> }>(
      "/admin/reports/schedules/recipients"
    ),

  createReportSchedule: (body: {
    reportId: string;
    title?: string;
    format?: "xlsx" | "pdf" | "csv";
    cadence?: "daily" | "weekly" | "monthly" | "quarterly" | "yearly";
    cronExpr?: string;
    recipients: string[];
    params?: Record<string, string>;
  }) =>
    request<{ schedule: ReportSchedule }>("/admin/reports/schedules", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  runReportSchedule: (id: number) =>
    request<{
      ok: boolean;
      delivery: string;
      message: string;
      byteLength: number;
    }>(`/admin/reports/schedules/${id}/run`, { method: "POST" }),

  setReportScheduleActive: (id: number, active: boolean) =>
    request<{ schedule: ReportSchedule }>(`/admin/reports/schedules/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ active }),
    }),

  deleteReportSchedule: (id: number) =>
    request<{ ok: boolean }>(`/admin/reports/schedules/${id}`, { method: "DELETE" }),

  exportBiSection: (section: string, params: BiDashboardFilters = {}) => {
    const qs = buildQueryString({
      section,
      from: params.from,
      to: params.to,
      buildingId: params.buildingId,
      productId: params.productId,
      agencyId: params.agencyId,
      customerStatus: params.customerStatus,
      subscriptionStatus: params.subscriptionStatus,
    });
    return downloadExport(`/admin/bi/export${qs}`, `bi-${section}.csv`);
  },

  downloadReport: (reportId: string, params: Record<string, string>) =>
    downloadReportFile(reportId, params),

  getReconciliationSummary: (opts?: { cached?: boolean }) =>
    request<ReconciliationSummary>(
      `/admin/reconciliation/summary${opts?.cached ? "?cached=1" : ""}`
    ),

  getReconciliationSyncStatus: () =>
    request<ReconciliationSyncStatus>("/admin/reconciliation/sync-status"),

  runReconciliationSync: (fullZoho = true) =>
    request<{
      ok: boolean;
      queued?: boolean;
      jobId?: string;
      syncJobDbId?: number;
      message?: string;
      customersScanned?: number;
      issuesFound?: number;
      unmatchedMpesa?: number;
      syncedAt?: string;
      error?: string;
    }>("/admin/reconciliation/sync", {
      method: "POST",
      body: JSON.stringify({ fullZoho }),
    }),

  listReconciliationCustomers: (params: Record<string, string | undefined> = {}) =>
    request<Paginated<ReconciliationCustomerRow>>(
      `/admin/reconciliation/customers${buildQueryString(params)}`
    ),

  getReconciliationCustomer: (id: number, refresh = false) =>
    request<ReconciliationCustomerDetail>(
      `/admin/reconciliation/customers/${id}${refresh ? "?refresh=true" : ""}`
    ),

  executeReconciliationAction: (
    customerId: number,
    action: string,
    payload: Record<string, unknown> = {}
  ) =>
    request<{ ok: boolean; message?: string; customer?: ReconciliationCustomerRow }>(
      `/admin/reconciliation/customers/${customerId}/actions`,
      { method: "POST", body: JSON.stringify({ action, ...payload }) }
    ),

  exportReconciliation: (
    params: Record<string, string> = {},
    format: "csv" | "xls" | "pdf" = "csv"
  ) => {
    const scope = params.scope || "all";
    return downloadExport(
      `/admin/reconciliation/export${buildQueryString({ ...params, format })}`,
      exportFilename("billing-reconciliation", scope, format)
    );
  },

  getJobBoard: () => request<JobBoard>("/admin/job-board"),

  getJobIntegrationRuns: (integration: string) =>
    request<{ runs: JobRunDetail[] }>(
      `/admin/job-board/integrations/${encodeURIComponent(integration)}`
    ),

  saveOverdueTispJobSettings: (body: {
    enabled: boolean;
    time: string;
    timezone: string;
    concurrency: number;
  }) =>
    request<{ settings: OverdueTispJobSettings; applied: boolean }>("/admin/job-settings", {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  getSyncOverview: () => request<SyncOverview>("/admin/sync/overview"),

  listSyncJobs: (params: Record<string, string> = {}) =>
    request<{ data: SyncJobRow[] }>(`/admin/sync/jobs${buildQueryString(params)}`),

  triggerSync: (integration: string, body: { fullZoho?: boolean; incremental?: boolean } = {}) =>
    request<{ ok: boolean; jobId?: string; error?: string; status?: string }>(
      `/admin/sync/${integration}/trigger`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  retrySyncJob: (integration: string, jobId: string) =>
    request<{ ok: boolean; error?: string }>(`/admin/sync/${integration}/retry`, {
      method: "POST",
      body: JSON.stringify({ jobId }),
    }),

  listInstallations: (params: Record<string, string | undefined> = {}) =>
    request<{
      ok: boolean;
      data: Installation[];
      pagination: { page: number; limit: number; total: number; pages: number };
    }>(`/admin/installations${buildQueryString(params)}`),

  listInstallationTechnicians: () =>
    request<{ ok: boolean; technicians: InstallationTechnician[] }>(
      "/admin/installations/technicians"
    ),

  assignInstallation: (id: number, technicianId: number | null) =>
    request<{ ok: boolean; installation: Installation }>(
      `/admin/installations/${id}/assign`,
      {
        method: "POST",
        body: JSON.stringify({ technicianId }),
      }
    ),

  updateInstallation: (
    id: number,
    data: { status?: Installation["status"]; notes?: string; scheduledAt?: string; cancellationReason?: string }
  ) =>
    request<{
      ok: boolean;
      installation: Installation;
      email?: { ok?: boolean; skipped?: boolean; reason?: string; error?: string } | null;
    }>(`/admin/installations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  listActionTypes: () =>
    request<{ ok: boolean; types: ActionType[] }>("/admin/action-items/types"),

  listActionAssignees: () =>
    request<{ ok: boolean; users: ActionAssignee[] }>("/admin/action-items/assignees"),

  listDueReminders: () =>
    request<{ ok: boolean; asOf: string; reminders: ActionItem[] }>("/admin/action-items/due"),

  listActionItems: (params: Record<string, string | undefined> = {}) =>
    request<{
      ok: boolean;
      data: ActionItem[];
      pagination: { page: number; limit: number; total: number; pages: number };
    }>(`/admin/action-items${buildQueryString(params)}`),

  getActionItem: (id: number) =>
    request<{ ok: boolean; actionItem: ActionItem }>(`/admin/action-items/${id}`),

  createActionItem: (data: CreateActionItemPayload) =>
    request<{ ok: boolean; actionItem: ActionItem }>("/admin/action-items", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateActionItem: (
    id: number,
    data: Partial<{
      title: string;
      description: string;
      notes: string;
      dueDate: string | null;
      priority: ActionItem["priority"];
      status: ActionItem["status"];
      assigneeIds: number[];
    }>
  ) =>
    request<{ ok: boolean; actionItem: ActionItem }>(`/admin/action-items/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  assignActionItem: (id: number, assigneeIds: number[]) =>
    request<{ ok: boolean; actionItem: ActionItem }>(`/admin/action-items/${id}/assign`, {
      method: "POST",
      body: JSON.stringify({ assigneeIds }),
    }),

  updateActionStep: (
    id: number,
    stepId: number,
    data: { status?: ActionItemStep["status"]; notes?: string }
  ) =>
    request<{ ok: boolean; actionItem: ActionItem }>(
      `/admin/action-items/${id}/steps/${stepId}`,
      { method: "PATCH", body: JSON.stringify(data) }
    ),

  addActionStep: (id: number, data: { label: string; description?: string }) =>
    request<{ ok: boolean; actionItem: ActionItem }>(`/admin/action-items/${id}/steps`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  listNotifications: (params: Record<string, string | undefined> = {}) =>
    request<{
      ok: boolean;
      notifications: UserNotification[];
      unreadCount: number;
    }>(`/admin/notifications${buildQueryString(params)}`),

  notificationUnreadCount: () =>
    request<{ ok: boolean; unreadCount: number }>("/admin/notifications/unread-count"),

  markNotificationsRead: (data: { ids?: number[]; all?: boolean } = {}) =>
    request<{ ok: boolean; unreadCount: number }>("/admin/notifications/read", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getPushVapidPublicKey: () =>
    request<{ ok: boolean; publicKey: string | null; configured: boolean }>(
      "/admin/push/vapid-public-key"
    ),

  subscribePush: (subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }) =>
    request<{ ok: boolean }>("/admin/push/subscribe", {
      method: "POST",
      body: JSON.stringify(subscription),
    }),

  unsubscribePush: (endpoint?: string) =>
    request<{ ok: boolean }>("/admin/push/subscribe", {
      method: "DELETE",
      body: JSON.stringify({ endpoint }),
    }),

  listApiKeys: () =>
    request<{
      keys: ApiKeyRecord[];
      scopes: ApiKeyScope[];
      owners: Array<{ id: number; name: string; email: string; role: string }>;
      canManage: boolean;
    }>("/admin/api-keys"),

  createApiKey: (data: {
    name: string;
    description?: string;
    ownerUserId?: number;
    scopes: string[];
    allowedIps?: string[];
    rateLimitPerMinute?: number;
    expiresInDays?: number | null;
  }) =>
    request<{ key: ApiKeyRecord; secret: string; warning: string }>("/admin/api-keys", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  rotateApiKey: (id: number) =>
    request<{ key: ApiKeyRecord; secret: string; warning: string; revokedId: number }>(
      `/admin/api-keys/${id}/rotate`,
      { method: "POST" }
    ),

  revokeApiKey: (id: number) =>
    request<{ key: ApiKeyRecord }>(`/admin/api-keys/${id}`, { method: "DELETE" }),
};

export function formatCurrency(amount: number | null | undefined) {
  if (amount == null) return "—";
  return new Intl.NumberFormat("en-KE", {
    style: "currency",
    currency: "KES",
    minimumFractionDigits: 0,
  }).format(amount);
}

/** Compact currency for dashboard metric tiles (e.g. 50.7M above 1M). */
export function formatMetricCurrency(amount: number | null | undefined) {
  if (amount == null) return "—";
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";

  if (abs >= 1_000_000_000) {
    const compact = (abs / 1_000_000_000).toFixed(1).replace(/\.0$/, "");
    return `${sign}${compact}B`;
  }
  if (abs >= 1_000_000) {
    const compact = (abs / 1_000_000).toFixed(1).replace(/\.0$/, "");
    return `${sign}${compact}M`;
  }
  return formatCurrency(amount);
}

/** Package prices are VAT-inclusive (16%). */
export function splitVatInclusive(amount: number) {
  const vat = Math.round((amount * 16) / 116);
  return { exclVat: amount - vat, vat };
}

export function formatDate(value: string) {
  if (!value) return "—";
  // Date-only fields (e.g. Zoho payment_date) have no clock time. Parsed as UTC
  // midnight they display as 03:00 in Kenya (UTC+3) — omit the fake time.
  if (isDateOnlyTimestamp(value)) {
    return formatDateOnly(value);
  }
  return formatDateTime(value);
}

/**
 * Date and clock time in Africa/Nairobi. Use for events (API logs, activity),
 * never for calendar-only fields.
 */
export function formatDateTime(value: string | Date | null | undefined) {
  if (value == null || value === "") return "—";
  const d = parseApiDateTime(value);
  if (!d) return "—";
  return d.toLocaleString("en-KE", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Nairobi",
  });
}

function parseApiDateTime(value: string | Date): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const s = String(value).trim();
  if (!s) return null;
  // Safaricom TransTime: YYYYMMDDHHmmss in Africa/Nairobi.
  const mpesaTime = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s);
  if (mpesaTime) {
    const parsed = new Date(
      `${mpesaTime[1]}-${mpesaTime[2]}-${mpesaTime[3]}T${mpesaTime[4]}:${mpesaTime[5]}:${mpesaTime[6]}+03:00`
    );
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  // mysql2 timezone "Z": naive DATETIME/TIMESTAMP strings are UTC.
  const naive = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(s);
  if (naive) {
    const parsed = new Date(`${naive[1]}T${naive[2]}${naive[3] || ""}Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** True when the value is a calendar date with no meaningful time-of-day. */
function isDateOnlyTimestamp(value: string): boolean {
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return true;
  if (/^\d{4}-\d{2}-\d{2}T00:00:00(?:\.\d+)?Z$/i.test(s)) return true;
  if (/^\d{4}-\d{2}-\d{2}[ T]00:00:00(?:\.\d+)?$/.test(s)) return true;
  return false;
}

export function formatDateOnly(value: string | null | undefined) {
  if (!value) return "—";
  const s = String(value).trim();
  // Prefer calendar components for YYYY-MM-DD so timezone never shifts the day.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (dateOnly) {
    const y = Number(dateOnly[1]);
    const m = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const d = new Date(y, m - 1, day);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-KE", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-KE", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function timeAgo(value: string) {
  const diff = Date.now() - new Date(value).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(value).toLocaleDateString("en-KE", { month: "short", day: "numeric" });
}
