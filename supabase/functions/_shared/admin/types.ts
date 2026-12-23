// The Admin screens' server side (M15): for the operator only. Everything here reads or changes data that
// shops never see. The AI trace shows what the AI did (tools, checks, tokens), never what was said.
import type { BillingSettings, PaymentRecord, ShopBilling } from "../billing/types.ts";
import type { OpsProblem } from "../ops/usage_alert.ts";

export interface AdminOverview {
  pendingPayments: number;
  openAppeals: number;
  shops: number;
  shopsWithPlan: number;
  runs24h: number;
  runErrors24h: number;
}

export interface ShopRow {
  shopId: string;
  shopName: string;
  ownerEmail: string | null;
  planId: string | null;
  planExpiresAt: string | null;
  aiState: string;
  createdAt: string;
}

export interface GrantRow {
  kind: string;
  planId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  note: string | null;
  createdAt: string;
}

export interface UsageDay {
  day: string;
  aiReplies: number;
  creditReplies: number;
}

export interface ShopDetail {
  billing: ShopBilling;
  ownerEmail: string | null;
  usage: UsageDay[];
  grants: GrantRow[];
  payments: PaymentRecord[];
}

export interface PlanRow {
  id: string;
  name: string;
  aiRepliesPerDay: number;
  channels: number;
  contentCreditsPerMonth: number;
  adPlansPerMonth: number;
  priceBdt: number;
  isActive: boolean;
}

export interface PackRow {
  id: string;
  name: string;
  replies: number;
  priceBdt: number;
  isActive: boolean;
}

export interface AppealRow {
  id: string;
  createdAt: string;
  source: string;
  verified: boolean;
  status: string;
  message: string;
  contact: string | null;
}

export interface RunRow {
  id: string;
  shopId: string;
  channel: string;
  model: string | null;
  status: string;
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  tools: string[];
  guardFailures: string[];
  latencyMs: number | null;
  createdAt: string;
}

export interface RunFilter {
  shopId: string | null;
  status: string | null;
  limit: number;
}

export interface SeasonRow {
  key: string;
  nameEn: string;
  kind: string;
  month: number;
  day: number;
  dateAdjustDays: number;
  active: boolean;
}

export interface BenchmarkRow {
  metric: string;
  category: string;
  low: number;
  high: number;
  unit: string;
  basis: string;
  note: string;
}

export interface KnowledgePack {
  version: number;
  asOf: string;
  sections: Record<string, string>;
  sourceNote: string;
}

export interface ApplyResult {
  ok: boolean;
  error?: string;
  data?: Record<string, unknown>;
}

export interface LogEntry {
  adminId: string;
  action: string;
  shopId: string | null;
  detail: Record<string, unknown>;
}

/** The Admin health screen (I3). `problems` is null when the checks could not run. */
export interface OpsView {
  checkedAt: string | null;
  problems: OpsProblem[] | null;
  /** Counts per part of the system; see admin_ops_snapshot(). */
  snapshot: Record<string, unknown>;
}

export type PlanPatch = Partial<Omit<PlanRow, "id">>;
export type PackPatch = Partial<Omit<PackRow, "id">>;
export type SettingsPatch = Partial<BillingSettings>;

export interface AdminDb {
  isAdmin(userId: string): Promise<boolean>;
  overview(): Promise<AdminOverview>;
  opsView(): Promise<OpsView>;
  listPayments(status: string, limit: number): Promise<PaymentRecord[]>;
  findShops(query: string, limit: number): Promise<ShopRow[]>;
  shopDetail(shopId: string): Promise<ShopDetail | null>;
  grantPlan(shopId: string, planId: string, days: number, by: string, note: string | null): Promise<ApplyResult>;
  endPlan(shopId: string, by: string, note: string | null): Promise<ApplyResult>;
  addCredits(shopId: string, delta: number, note: string): Promise<ApplyResult>;
  listPlans(): Promise<{ plans: PlanRow[]; packs: PackRow[] }>;
  updatePlan(id: string, patch: PlanPatch): Promise<boolean>;
  updatePack(id: string, patch: PackPatch): Promise<boolean>;
  updateSettings(patch: SettingsPatch): Promise<void>;
  listAppeals(status: string, limit: number): Promise<AppealRow[]>;
  resolveAppeal(id: string, status: "resolved" | "rejected", note: string): Promise<boolean>;
  fraudCheck(phone: string): Promise<Record<string, unknown>>;
  fraudClear(phone: string): Promise<boolean>;
  listRuns(filter: RunFilter): Promise<RunRow[]>;
  runSummary(): Promise<{ status: string; count: number }[]>;
  listSeasons(): Promise<SeasonRow[]>;
  adjustSeason(key: string, days: number): Promise<boolean>;
  listBenchmarks(): Promise<BenchmarkRow[]>;
  upsertBenchmark(row: BenchmarkRow): Promise<void>;
  getKnowledgePack(): Promise<KnowledgePack | null>;
  publishKnowledgePack(sections: Record<string, string>, sourceNote: string): Promise<number>;
  log(entry: LogEntry): Promise<void>;
}
