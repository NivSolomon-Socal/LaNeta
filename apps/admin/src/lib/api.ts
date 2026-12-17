import axios from "axios";
import { blockedFeatureForUrl, FeatureDisabledError } from "./features";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export const createApiClient = (token: string | null) => {
  const client = axios.create({
    baseURL: API_URL,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  // A feature whose API isn't in apps/api is disabled (lib/features.ts): its
  // requests never leave the browser.
  client.interceptors.request.use((config) => {
    const blocked = blockedFeatureForUrl(config.url ?? "");
    if (blocked) throw new FeatureDisabledError(blocked);
    return config;
  });
  return client;
};

export const adminApi = {
  // Dashboard stats
  getStats: (token: string) =>
    createApiClient(token).get("/api/admin/stats"),

  // Users
  getUsers: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/users", { params }),

  getUser: (token: string, id: string) =>
    createApiClient(token).get(`/api/admin/users/${id}`),

  updateRole: (token: string, id: string, role: string) =>
    createApiClient(token).patch(`/api/admin/users/${id}/role`, { role }),

  updatePreferences: (token: string, id: string, data: Record<string, boolean>) =>
    createApiClient(token).patch(`/api/admin/users/${id}/preferences`, data),

  toggleBan: (token: string, id: string, isBanned: boolean) =>
    createApiClient(token).patch(`/api/admin/users/${id}/ban`, { isBanned }),

  // Segments
  getSegments: (token: string) =>
    createApiClient(token).get("/api/admin/segments"),

  getSegmentUsers: (token: string, segment: string, params: Record<string, string | number>) =>
    createApiClient(token).get(`/api/admin/segments/${segment}`, { params }),

  // Email stats & campaigns
  getEmailStats: (token: string, days?: number) =>
    createApiClient(token).get("/api/admin/email/stats", { params: days ? { days } : {} }),

  getEmailLogs: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/email/logs", { params }),

  sendPromotion: (token: string, data: {
    title: string; description: string; ctaText: string; ctaUrl: string;
    imageUrl?: string; expiresAt?: string;
  }) => createApiClient(token).post("/api/admin/email/promotion", data),

  sendBroadcast: (token: string, data: {
    title: string; message: string; ctaText?: string; ctaUrl?: string;
  }) => createApiClient(token).post("/api/admin/email/broadcast", data),

  triggerReEngagement: (token: string) =>
    createApiClient(token).post("/api/admin/email/re-engagement"),

  triggerSuppression: (token: string) =>
    createApiClient(token).post("/api/admin/email/suppress"),

  // Hot games
  getHotGames: (token: string, params?: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/hot-games", { params }),

  triggerHotGames: (token: string) =>
    createApiClient(token).post("/api/admin/hot-games/trigger"),

  // Watchlist
  getWatchlistStats: (token: string) =>
    createApiClient(token).get("/api/admin/watchlist/stats"),

  getWatchlistItems: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/watchlist/items", { params }),

  // System health
  getSystemHealth: (token: string) =>
    createApiClient(token).get("/api/admin/system/health"),

  // Notifications
  getOnlineUsers: (token: string) =>
    createApiClient(token).get("/api/admin/notifications/online-users"),

  sendNotification: (token: string, data: { title: string; message: string; type?: string }) =>
    createApiClient(token).post("/api/admin/notifications/broadcast", data),

  // Audit log
  getAuditLog: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/audit-log", { params }),

  // Search
  search: (token: string, q: string) =>
    createApiClient(token).get("/api/admin/search", { params: { q } }),

  // Stats trends
  getStatsTrends: (token: string, days?: number) =>
    createApiClient(token).get("/api/admin/stats/trends", { params: days ? { days } : {} }),

  // Reports
  getReports: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/reports", { params }),

  getReport: (token: string, id: string) =>
    createApiClient(token).get(`/api/admin/reports/${id}`),

  generateReport: (token: string, data: { type: string; startDate: string; endDate: string }) =>
    createApiClient(token).post("/api/admin/reports/generate", data),

  // Custom report builder
  getCustomReportSchema: (token: string) =>
    createApiClient(token).get("/api/admin/reports/custom/schema"),

  generateNLReport: (token: string, body: { question: string; model?: "default" | "strong" }) =>
    createApiClient(token).post("/api/admin/reports/custom/nl", body),

  runCustomReport: (token: string, body: Record<string, unknown>) =>
    createApiClient(token).post("/api/admin/reports/custom", body),

  exportCustomReport: (token: string, body: Record<string, unknown>) =>
    createApiClient(token).post("/api/admin/reports/custom/export", body, { responseType: "blob" }),

  getSavedCustomReports: (token: string, params?: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/reports/custom/saved", { params: params || {} }),

  rerunSavedCustomReport: (token: string, id: string) =>
    createApiClient(token).post(`/api/admin/reports/custom/saved/${id}/run`),

  deleteSavedCustomReport: (token: string, id: string) =>
    createApiClient(token).delete(`/api/admin/reports/custom/saved/${id}`),

  // Support
  getSupportTickets: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/support/tickets", { params }),

  createSupportTicket: (token: string, data: { senderEmail: string; subject: string; body: string }) =>
    createApiClient(token).post("/api/admin/support/tickets", data),

  getSupportTicket: (token: string, id: string) =>
    createApiClient(token).get(`/api/admin/support/tickets/${id}`),

  replySupportTicket: (token: string, id: string, body: string) =>
    createApiClient(token).post(`/api/admin/support/tickets/${id}/reply`, { body }),

  updateTicketStatus: (token: string, id: string, status: string) =>
    createApiClient(token).patch(`/api/admin/support/tickets/${id}/status`, { status }),

  getSupportCount: (token: string) =>
    createApiClient(token).get("/api/admin/support/count"),

  // Comments moderation
  getCommentStats: (token: string) =>
    createApiClient(token).get("/api/admin/comments/stats"),

  getFlaggedComments: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/comments/flagged", { params }),

  updateCommentStatus: (token: string, id: string, status: string) =>
    createApiClient(token).patch(`/api/admin/comments/${id}/status`, { status }),

  banUser: (token: string, data: { userId: string; reason?: string; durationDays?: number }) =>
    createApiClient(token).post("/api/admin/comments/ban", data),

  unbanUser: (token: string, userId: string) =>
    createApiClient(token).delete(`/api/admin/comments/ban/${userId}`),

  getBannedWords: (token: string) =>
    createApiClient(token).get("/api/admin/banned-words"),

  addBannedWord: (token: string, data: { word: string; language?: string }) =>
    createApiClient(token).post("/api/admin/banned-words", data),

  deleteBannedWord: (token: string, id: string) =>
    createApiClient(token).delete(`/api/admin/banned-words/${id}`),

  getAllComments: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/comments/all", { params }),

  getCommentReports: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/comments/reports", { params }),

  // Rewards
  getRewardTasks: (token: string) =>
    createApiClient(token).get("/api/admin/rewards/tasks"),

  updateRewardTask: (token: string, id: string, data: Record<string, unknown>) =>
    createApiClient(token).patch(`/api/admin/rewards/tasks/${id}`, data),

  getRewardStations: (token: string) =>
    createApiClient(token).get("/api/admin/rewards/stations"),

  createRewardStation: (token: string, data: Record<string, unknown>) =>
    createApiClient(token).post("/api/admin/rewards/stations", data),

  updateRewardStation: (token: string, id: string, data: Record<string, unknown>) =>
    createApiClient(token).patch(`/api/admin/rewards/stations/${id}`, data),

  deleteRewardStation: (token: string, id: string) =>
    createApiClient(token).delete(`/api/admin/rewards/stations/${id}`),

  getRewardClaims: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/rewards/claims", { params }),

  approveClaim: (token: string, id: string) =>
    createApiClient(token).post(`/api/admin/rewards/claims/${id}/approve-claim`),

  approveSend: (token: string, id: string) =>
    createApiClient(token).post(`/api/admin/rewards/claims/${id}/approve-send`),

  rejectClaim: (token: string, id: string, reason: string) =>
    createApiClient(token).post(`/api/admin/rewards/claims/${id}/reject`, { reason }),

  getClaimOrder: (token: string, id: string) =>
    createApiClient(token).get(`/api/admin/rewards/claims/${id}/order`),

  getTremendousBalance: (token: string) =>
    createApiClient(token).get("/api/admin/rewards/tremendous/balance"),

  getSocialClaims: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/rewards/social-claims", { params }),

  reviewSocialClaim: (token: string, id: string, status: string) =>
    createApiClient(token).patch(`/api/admin/rewards/social-claims/${id}`, { status }),

  awardBonusPoints: (token: string, data: { userId: string; points: number; description: string }) =>
    createApiClient(token).post("/api/admin/rewards/bonus", data),

  getRewardStats: (token: string) =>
    createApiClient(token).get("/api/admin/rewards/stats"),

  getRewardUsers: (token: string, params: Record<string, string | number>) =>
    createApiClient(token).get("/api/admin/rewards/users", { params }),

  // Campaigns
  getCampaigns: (token: string, params: Record<string, string | number> = {}) =>
    createApiClient(token).get("/api/admin/campaigns", { params }),

  getCampaign: (token: string, id: string) =>
    createApiClient(token).get(`/api/admin/campaigns/${id}`),

  createCampaign: (token: string, data: Record<string, unknown>) =>
    createApiClient(token).post("/api/admin/campaigns", data),

  updateCampaign: (token: string, id: string, data: Record<string, unknown>) =>
    createApiClient(token).patch(`/api/admin/campaigns/${id}`, data),

  deleteCampaign: (token: string, id: string) =>
    createApiClient(token).delete(`/api/admin/campaigns/${id}`),

  previewCampaign: (token: string, id: string, params: Record<string, unknown> = {}) =>
    createApiClient(token).post(`/api/admin/campaigns/${id}/preview`, { params }),

  testCampaign: (token: string, id: string, data: { email: string; params?: Record<string, unknown> }) =>
    createApiClient(token).post(`/api/admin/campaigns/${id}/test`, data),

  previewAudience: (token: string, data: { audienceType: string; audienceConfig: Record<string, unknown> }) =>
    createApiClient(token).post("/api/admin/campaigns/audience/preview", data),

  sendCampaign: (token: string, id: string) =>
    createApiClient(token).post(`/api/admin/campaigns/${id}/send`),

  cancelCampaign: (token: string, id: string) =>
    createApiClient(token).post(`/api/admin/campaigns/${id}/cancel`),

  getCampaignRecipients: (token: string, id: string, params: Record<string, string | number> = {}) =>
    createApiClient(token).get(`/api/admin/campaigns/${id}/recipients`, { params }),

  getCampaignStats: (token: string, id: string) =>
    createApiClient(token).get(`/api/admin/campaigns/${id}/stats`),

  // Email Templates (system + custom)
  getEmailTemplates: (token: string) =>
    createApiClient(token).get("/api/admin/email-templates"),

  getEmailTemplate: (token: string, type: string) =>
    createApiClient(token).get(`/api/admin/email-templates/${type}`),

  updateEmailTemplate: (token: string, type: string, data: Record<string, unknown>) =>
    createApiClient(token).put(`/api/admin/email-templates/${type}`, data),

  resetEmailTemplate: (token: string, type: string) =>
    createApiClient(token).post(`/api/admin/email-templates/${type}/reset`),
};
