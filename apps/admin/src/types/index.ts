export type Role = "user" | "admin" | "superadmin";
export type SubscriptionType = "free" | "premium";
export type EmailStatus = "queued" | "sent" | "delivered" | "bounced" | "complained" | "failed";
export type Segment = "active" | "cooling" | "dead";

export interface UserPreferences {
  language: string;
  alerts: boolean;
  sportsAlerts: boolean;
  weeklyDigest: boolean;
  promotions: boolean;
  amountToBet: number | null;
  timeToSpendMinutes: number | null;
  existingAccounts: string[];
}

export interface Subscription {
  name: string;
  type: SubscriptionType;
}

export interface User {
  id: string;
  clerkId: string;
  email: string;
  firstName: string;
  lastName: string;
  imageUrl: string | null;
  role: Role;
  isBanned: boolean;
  signupMethod: string;
  onboardingCompleted: boolean;
  timeZone: string;
  lastSignedInAt: string | null;
  clickId: string | null;
  network: string | null;
  createdAt: string;
  preferences: UserPreferences | null;
  subscription: Subscription | null;
  subscriptionType?: SubscriptionType;
  // Injected by some endpoints
  segment?: Segment;
  isOnline?: boolean;
  socketCount?: number;
  watchlistItems?: WatchlistItem[];
  referralCode?: {
    code: string;
    signupCount: number;
  };
  referredUsers?: ReferredUser[];
  userPoints?: {
    totalPoints: number;
  };
}

export interface ReferredUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  imageUrl: string | null;
  points: number;
  referredAt: string;
  createdAt: string;
}

export interface RewardTask {
  id: string;
  name: string;
  type: string;
  points: number;
  maxPerUser: number | null;
  cooldownHours: number | null;
  isActive: boolean;
  _count?: { transactions: number };
}

export interface RewardStation {
  id: string;
  name: string;
  pointsRequired: number;
  prizeName: string | null;
  description: string | null;
  isActive: boolean;
  stats?: {
    totalUnlocked: number;
    claimed: number;
    fulfilled: number;
  };
}

export type TremendousOrderStatus =
  | "pending_approval"
  | "approved"
  | "delivered"
  | "delivery_failed"
  | "canceled"
  | "order_failed"
  | "flagged";

export interface TremendousOrder {
  id: string;
  tremendousOrderId: string;
  approvalId: string | null;
  externalId: string;
  status: TremendousOrderStatus;
  amount: number;
  currency: string;
  recipientEmail: string;
  recipientName: string;
  deliveryMethod: string;
  estimatedDeliveryAt: string | null;
  deliveredAt: string | null;
  failedReason: string | null;
  approvedByAdminId: string | null;
  approvedAt: string | null;
  createdAt: string;
  lastWebhookEvent: string | null;
  lastWebhookAt: string | null;
}

export interface RewardClaim {
  id: string;
  status: "available" | "claimed" | "rejected" | "fulfilled";
  claimedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  user: { id: string; firstName: string; lastName: string; email: string; imageUrl: string | null };
  station: { id: string; name: string; pointsRequired: number; prizeName: string | null };
  tremendousOrder: TremendousOrder | null;
}

export interface TremendousBalance {
  availableCents: number;
  currency: string;
  lowBalance: boolean;
  method: string | null;
}

export interface SocialClaim {
  id: string;
  platform: string;
  username: string;
  createdAt: string;
  user: { firstName: string; lastName: string; email: string };
}

export interface RewardStats {
  totalPointsDistributed: number;
  usersWithPoints: number;
  pendingStationClaims: number;
  pendingSocialClaims: number;
  topEarners: TopEarner[];
}

export interface TopEarner {
  userId: string;
  totalPoints: number;
  user: { firstName: string; lastName: string; email: string };
}

export interface WatchlistItem {
  id: string;
  eventName: string;
  selectionName: string;
  sportCode: string;
  initialOdds: number;
  targetOdds?: number;
  startTime: string;
  createdAt: string;
}

export interface EmailLog {
  id: string;
  subject: string;
  recipient: string;
  status: EmailStatus;
  sentAt: string | null;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  errorMessage: string | null;
  contentJson: Record<string, unknown> | null;
  createdAt: string;
  user?: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  };
}

export interface Stats {
  totalUsers: number;
  newUsersLast7Days: number;
  newUsersLast30Days: number;
  onlineUsers: number;
  onboardingCompleted: number;
  alertsEnabled: number;
  usersByRole: Record<string, number>;
  usersBySubscription: Record<string, number>;
  recentUsers: User[];
}

export interface SegmentCounts {
  active: number;
  cooling: number;
  dead: number;
  total: number;
}

export interface EmailStats {
  period: string;
  total: number;
  queued: number;
  sent: number;
  delivered: number;
  bounced: number;
  failed: number;
  opened: number;
  clicked: number;
  openRate: number;
  clickRate: number;
  bounceRate: number;
}

export interface Pagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface HotGame {
  event_id: string | number;
  name: string;
  league_name: string;
  sport_code: string;
  event_start_time: string;
  excitement_score: number;
  selected_at: string;
  odds?: Record<string, unknown>;
}

export interface HotGamesResponse {
  hotGames: HotGame[];
  metadata: {
    count: number;
    earliestGame: string | null;
    latestGame: string | null;
  };
  scheduler: SchedulerStatus;
}

export interface SchedulerStatus {
  isActive: boolean;
  isRunning: boolean;
  lastExecution: {
    timestamp: string;
    formattedTime: string;
    duration: string;
    success: boolean;
    accumulation: {
      expired: number;
      existing: number;
      candidates: number;
      newlySelected: number;
      total: number;
    } | null;
    error?: string;
  } | null;
  lastAccumulationStats: Record<string, number> | null;
  schedule: string;
  accumulationConfig: {
    minDaysAhead: number;
    maxDaysAhead: number;
    newSelectionsPerRun: number;
  };
}

export interface SystemHealth {
  server: {
    uptime: number;
    nodeVersion: string;
    env: string;
    memory: {
      rss: number;
      heapUsed: number;
      heapTotal: number;
    };
  };
  redis: {
    connected: boolean;
    version?: string;
    connectedClients?: string;
    usedMemory?: string;
    error?: string;
  };
  postgres: {
    connected: boolean;
    error?: string;
  };
  scheduler: {
    topEvents: SchedulerStatus;
    digest: {
      isActive: boolean;
      schedule: string;
      timezone: string;
    };
  };
  emailQueue: {
    available: boolean;
    waiting?: number;
    active?: number;
    completed?: number;
    failed?: number;
    error?: string;
  };
  sockets: {
    onlineUsers: number;
    totalConnections: number;
  };
}

export interface OnlineUser {
  id: string;
  clerkId: string;
  email: string;
  firstName: string;
  lastName: string;
  imageUrl: string | null;
  socketCount: number;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  targetId: string | null;
  targetType: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  /** Null for the internal API key and for a deleted admin. */
  admin: { email: string; firstName: string; lastName: string } | null;
}

export interface DailyStatsSnapshot {
  date: string;
  totalUsers: number;
  newUsers: number;
  activeUsers: number;
  alertsEnabled: number;
  emailsSent: number;
  emailsDelivered: number;
  emailsOpened: number;
  emailsBounced: number;
  openRate: number;
  clickRate: number;
  bounceRate: number;
}

export type ReportType = "user_growth" | "email_performance" | "engagement" | "custom";

export interface Report {
  id: string;
  type: ReportType;
  title: string;
  periodStart: string;
  periodEnd: string;
  data: Record<string, unknown>;
  createdAt: string;
  admin: { email: string; firstName: string; lastName: string };
}

// Custom report builder v2 (unified, join-aware)

export type FilterOperator =
  | "eq" | "ne" | "in" | "notIn"
  | "gt" | "lt" | "gte" | "lte"
  | "contains" | "startsWith" | "endsWith"
  | "isNull" | "isNotNull"
  | "any" | "notAny";

export interface WhereRow {
  col: string;
  op: FilterOperator;
  value?: string | number | boolean | string[] | null;
}

export interface HavingRow {
  metric: string;
  op: FilterOperator;
  value?: string | number | null;
}

export interface CatalogColumn {
  key: string;            // "User.signupMethod"
  column: string;
  type: "string" | "enum" | "date" | "bool" | "number" | "id" | "array";
  isArray?: boolean;
  elementType?: string;
  label: string;
  enumValues: string[] | null;
}

export interface CatalogMetric {
  key: string;            // "emails.openRate"
  label: string;
  type: "count" | "sum" | "rate" | "avg";
  format: "number" | "percent" | "currency";
  chartType: "bar" | "line" | "pie";
  requires: string[];
}

export interface CatalogTable {
  name: string;           // "User"
  label: string;
  primaryKey: string;
  defaultDateColumn: string | null;
  columns: CatalogColumn[];
  metrics: CatalogMetric[];
}

export interface CatalogJoin {
  name: string;
  from: string;
  to: string;
  label?: string;
}

export interface CustomReportSchema {
  tables: CatalogTable[];
  joins: CatalogJoin[];
  dateBuckets: ("day" | "week" | "month")[];
  aiAvailable: boolean;
}

export interface CustomReportRequest {
  baseTable: string;
  dimensions: string[];
  metrics: string[];
  dateBucket?: "day" | "week" | "month";
  filters?: Record<string, string | boolean | number | undefined>;
  where?: WhereRow[];
  having?: HavingRow[];
  joinHints?: Record<string, string>;
  sort?: { by: string; dir: "asc" | "desc" } | null;
  limit?: number;
  compareTo?: "previous" | { from: string; to: string };
  save?: boolean;
  name?: string;
}

export interface CustomReportColumn {
  key: string;
  label: string;
  kind: "dimension" | "metric";
  type: string;
  format?: "number" | "percent" | "currency";
  chartType?: "bar" | "line" | "pie";
}

export interface CustomReportResult {
  baseTable: string;
  joinsUsed: string[];
  columns: CustomReportColumn[];
  rows: Record<string, unknown>[];
  totals: Record<string, number>;
  rowCount: number;
  durationMs: number;
  comparison?: {
    periodFrom: string;
    periodTo: string;
    totals: Record<string, number>;
    deltas: Record<
      string,
      { current: number; previous: number; delta: number; percentChange: number | null }
    >;
  };
  savedReportId?: string;
}

export interface NLGenerationSuccess {
  config: CustomReportRequest;
  explanation: string | null;
  confidence: "high" | "medium" | "low";
  model: string;
  costUsd: number;
  durationMs: number;
}

export interface NLGenerationFailure {
  error: string;
  suggestion?: string | null;
  badConfig?: CustomReportRequest;
  model?: string;
  costUsd?: number;
  durationMs?: number;
}

export type NLGenerationResult = NLGenerationSuccess | NLGenerationFailure;

export type TicketStatus = "open" | "replied" | "closed";

export interface SupportTicket {
  id: string;
  subject: string;
  senderEmail: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  user: { id: string; firstName: string; lastName: string; imageUrl: string | null } | null;
  _count?: { messages: number };
}

export interface SupportMessage {
  id: string;
  direction: "inbound" | "outbound";
  senderEmail: string;
  body: string;
  htmlBody: string | null;
  createdAt: string;
  admin: { firstName: string; lastName: string; email: string } | null;
}

export interface SupportTicketDetail extends SupportTicket {
  messages: SupportMessage[];
}

// Comments moderation
export type CommentStatus = "active" | "flagged" | "removed";
export type ReportReason = "spam" | "harassment" | "hate_speech" | "misinformation" | "other";

export interface FlaggedComment {
  id: string;
  eventId: string;
  eventName: string;
  eventLeague: string;
  content: string;
  status: CommentStatus;
  moderationNote: string | null;
  likesCount: number;
  repliesCount: number;
  createdAt: string;
  updatedAt: string;
  user: { id: string; firstName: string; lastName: string; email: string; imageUrl: string | null };
  reports: Array<{
    id: string;
    reason: ReportReason;
    details: string | null;
    createdAt: string;
    user: { firstName: string; email: string };
  }>;
  _count: { reports: number; likes: number };
}

export interface CommentStats {
  total: number;
  flagged: number;
  removed: number;
  bans: number;
  reportsToday: number;
}

export interface CommentBan {
  id: string;
  userId: string;
  reason: string | null;
  bannedBy: string;
  expiresAt: string | null;
  createdAt: string;
  user: { id: string; firstName: string; lastName: string; email: string; imageUrl: string | null };
}

export interface BannedWord {
  id: string;
  word: string;
  language: string;
  isActive: boolean;
  createdAt: string;
}

export interface AdminComment {
  id: string;
  eventId: string;
  eventName: string;
  eventLeague: string;
  content: string;
  status: CommentStatus;
  moderationNote: string | null;
  likesCount: number;
  repliesCount: number;
  createdAt: string;
  updatedAt: string;
  user: { id: string; firstName: string; lastName: string; email: string; imageUrl: string | null };
  replies: Array<{
    id: string;
    content: string;
    status: CommentStatus;
    moderationNote: string | null;
    likesCount: number;
    createdAt: string;
    user: { id: string; firstName: string; lastName: string; email: string; imageUrl: string | null };
    reports: Array<{ id: string; reason: ReportReason; details: string | null; createdAt: string; user: { firstName: string; email: string } }>;
    _count: { reports: number; likes: number };
  }>;
  reports: Array<{ id: string; reason: ReportReason; details: string | null; createdAt: string; user: { firstName: string; email: string } }>;
  _count: { reports: number; likes: number; replies: number };
}

export interface CommentReport {
  id: string;
  reason: ReportReason;
  details: string | null;
  createdAt: string;
  user: { id: string; firstName: string; lastName: string; email: string; imageUrl: string | null };
  comment: {
    id: string;
    content: string;
    status: CommentStatus;
    user: { id: string; firstName: string; lastName: string; email: string };
  };
}

// =========================================================================
// Email Campaigns
// =========================================================================

export type AudienceType = "segment" | "filter" | "email_list";
export type CampaignStatus = "draft" | "sending" | "sent" | "failed" | "canceled";
export type CampaignRecipientStatus =
  | "pending"
  | "queued"
  | "sent"
  | "delivered"
  | "bounced"
  | "failed"
  | "opened"
  | "clicked";

export interface CampaignVariable {
  name: string;
  required?: boolean;
  defaultValue?: string | number | boolean | null;
}

export interface SegmentAudienceConfig {
  segment: "active" | "cooling" | "all_subscribers";
}

export interface FilterAudienceConfig {
  filter: {
    subscriptionType?: SubscriptionType | null;
    signupMethodIn?: string[];
    lastSignedInBeforeDays?: number;
    lastSignedInAfterDays?: number;
    language?: string;
    promotionsEnabled?: boolean;
    hasOnboardingCompleted?: boolean;
    alertsEnabled?: boolean;
  };
}

export interface EmailListAudienceConfig {
  emails: string[];
  respectOptOuts?: boolean;
  allowUnregistered?: boolean;
}

export type AudienceConfig =
  | SegmentAudienceConfig
  | FilterAudienceConfig
  | EmailListAudienceConfig
  | Record<string, unknown>;

export interface Campaign {
  id: string;
  name: string;
  subject: string;
  fromName: string;
  fromEmail: string | null;
  html: string;
  variables: CampaignVariable[];
  staticParams: Record<string, unknown>;
  audienceType: AudienceType;
  audienceConfig: AudienceConfig;
  status: CampaignStatus;
  totalRecipients: number;
  queuedCount: number;
  sentCount: number;
  failedCount: number;
  deliveredCount: number;
  bouncedCount: number;
  openedCount: number;
  clickedCount: number;
  startedAt: string | null;
  completedAt: string | null;
  createdById: string;
  createdBy?: { id: string; email: string; firstName: string; lastName: string };
  createdAt: string;
  updatedAt: string;
}

export interface CampaignRecipient {
  id: string;
  campaignId: string;
  userId: string | null;
  email: string;
  paramsSnapshot: Record<string, unknown>;
  emailLogId: string | null;
  status: CampaignRecipientStatus;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  emailLog?: {
    sentAt: string | null;
    deliveredAt: string | null;
    openedAt: string | null;
    clickedAt: string | null;
    errorMessage: string | null;
    status: EmailStatus;
  } | null;
}

export interface CampaignStats {
  total: number;
  pending: number;
  queued: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  failed: number;
  deliveryRate: number;
  openRate: number;
  clickRate: number;
}

export interface CampaignStatsResponse {
  campaign: Campaign;
  stats: CampaignStats;
  timeseries: Array<{ bucket: string; opened: number; clicked: number }>;
}

export interface AudiencePreview {
  count: number;
  sample: Array<{ email: string; firstName: string | null; userId: string | null }>;
  error?: string;
}

export interface EmailTemplate {
  id: string;
  name: string;
  type: string;
  subject: string;
  htmlContent: string | null;
  introHtml: string | null;
  outroHtml: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
  variables: CampaignVariable[];
  isSystem: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
