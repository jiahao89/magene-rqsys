/**
 * 需求池的 URL 查询参数契约（design.md 第 8–10 章）。
 *
 * 列表筛选、详情深链都写在同一组查询参数里，刷新与分享 URL 不丢上下文：
 * - 列表筛选：title / owner / pull / analysis / ownerState / push / processingState / batchId / from / to
 * - 详情深链：requirement（复用 deep-link.ts 的语义）
 *
 * 这里只做「字符串 → 状态 → 字符串」的纯映射，不读写 location，
 * 方便测试以及 `history.pushState/replaceState` 的调用方决定历史行为。
 */

export interface RequirementListFilters {
  title: string;
  owner: string;
  /** 未分配负责人筛选（"true" 或 ""，与总览“未分配负责人”口径一致）。 */
  unassigned: string;
  pull: string;
  analysis: string;
  ownerState: string;
  push: string;
  /** 重复处理视图：all=全部，active=仅活跃（默认），suppressed=已压制（重复/忽略）。 */
  processingState: RequirementProcessingView;
  /** PRD-40 (0038)：平台内业务处理状态筛选（单值、逗号多值或分组别名 analyzing_group/executing_group/implemented_group）。 */
  workStatus: string;
  /** 优先级分诊视图（2026-11-06）：P0–P3 生效优先级筛选。 */
  priority: string;
  /** 5c-1 来源筛选：空=全部；teambition / web_manual / base_form / chat_paste。 */
  source: string;
  /** 排序：空=默认（仅活跃的注意力排序由前端完成），priority_asc=按生效优先级 P0→P3 分诊。 */
  sort: string;
  batchId: string;
  from: string;
  to: string;
}

/**
 * 重复处理视图的合法取值。
 * 注意 `all` 只存在于 URL/UI 层：请求服务端时省略 processingState 表示不过滤。
 */
export type RequirementProcessingView = "all" | "active" | "suppressed";

/** 默认工作视图：仅活跃（PRD 验收 #27：默认工作视图不包含已压制需求）。 */
export const DEFAULT_PROCESSING_VIEW: RequirementProcessingView = "active";

/** URL 参数 → 重复处理视图；未知值回落到默认视图，避免深链把非法枚举发给服务端。 */
export function parseRequirementProcessingView(value: string | null | undefined): RequirementProcessingView {
  return value === "all" || value === "suppressed" || value === "active" ? value : DEFAULT_PROCESSING_VIEW;
}

const REQUIREMENT_PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
// 5c-1：来源筛选的合法取值。base_form 为 5b 预留；chat_paste 由 web_manual + source_payload.intakeOrigin 判定。
const REQUIREMENT_SOURCES = ["teambition", "web_manual", "base_form", "chat_paste"] as const;

/** 非法/未知优先级回落到空（不过滤），避免深链把任意文本发给服务端。 */
export function parseRequirementPriority(value: string | null | undefined): string {
  return value && (REQUIREMENT_PRIORITIES as readonly string[]).includes(value) ? value : "";
}

/** 非法/未知来源回落到空（不过滤），避免深链把任意文本发给服务端。 */
export function parseRequirementSource(value: string | null | undefined): string {
  return value && (REQUIREMENT_SOURCES as readonly string[]).includes(value) ? value : "";
}

export const emptyRequirementListFilters: RequirementListFilters = {
  title: "",
  owner: "",
  unassigned: "",
  pull: "",
  analysis: "",
  ownerState: "",
  push: "",
  processingState: DEFAULT_PROCESSING_VIEW,
  workStatus: "",
  priority: "",
  source: "",
  sort: "",
  batchId: "",
  from: "",
  to: "",
};

export const requirementFilterParams = [
  "title",
  "owner",
  "unassigned",
  "pull",
  "analysis",
  "ownerState",
  "push",
  "processingState",
  "workStatus",
  "priority",
  "source",
  "sort",
  "batchId",
  "from",
  "to",
] as const;

export function readRequirementListFilters(search: string): RequirementListFilters {
  const params = new URLSearchParams(search);
  return {
    title: params.get("title")?.trim() ?? "",
    owner: params.get("owner")?.trim() ?? "",
    unassigned: params.get("unassigned")?.trim() === "true" ? "true" : "",
    pull: params.get("pull")?.trim() ?? "",
    analysis: params.get("analysis")?.trim() ?? "",
    ownerState: params.get("ownerState")?.trim() ?? "",
    push: params.get("push")?.trim() ?? "",
    processingState: parseRequirementProcessingView(params.get("processingState")),
    workStatus: params.get("workStatus")?.trim() ?? "",
    priority: parseRequirementPriority(params.get("priority")),
    source: parseRequirementSource(params.get("source")),
    sort: params.get("sort") === "priority_asc" ? "priority_asc" : "",
    batchId: params.get("batchId")?.trim() ?? "",
    from: params.get("from")?.trim() ?? "",
    to: params.get("to")?.trim() ?? "",
  };
}

/** 默认视图不算筛选：避免「清除筛选」和筛选计数把默认的「仅活跃」当成用户条件。 */
export function isRequirementFilterApplied(key: typeof requirementFilterParams[number], value: string): boolean {
  if (value === "") return false;
  return !(key === "processingState" && value === DEFAULT_PROCESSING_VIEW);
}

export function hasRequirementListFilters(filters: RequirementListFilters): boolean {
  return requirementFilterParams.some((key) => isRequirementFilterApplied(key, filters[key]));
}

/** 已生效筛选数量，口径与 hasRequirementListFilters 一致。 */
export function requirementFilterCount(filters: RequirementListFilters): number {
  return requirementFilterParams.filter((key) => isRequirementFilterApplied(key, filters[key])).length;
}

/**
 * 生成 `?title=...&requirement=...`。空筛选与空详情都不写入，
 * 因此列表首页/总览不会留下无意义的查询串。
 */
export function buildRequirementPoolSearch(
  filters: RequirementListFilters,
  requirementId?: string | null,
): string {
  const params = new URLSearchParams();
  for (const key of requirementFilterParams) {
    const value = filters[key];
    // 默认视图不写入 URL：无参数即默认（仅活跃），URL 更短且语义稳定。
    if (isRequirementFilterApplied(key, value)) params.set(key, value);
  }
  const requirement = requirementId?.trim();
  if (requirement) params.set("requirement", requirement);
  const search = params.toString();
  return search ? `?${search}` : "";
}

export function requirementPoolUrl(
  pathname: string,
  filters: RequirementListFilters,
  requirementId?: string | null,
  hash = "",
): string {
  const suffix = hash ? (hash.startsWith("#") ? hash : `#${hash}`) : "";
  return `${pathname || "/"}${buildRequirementPoolSearch(filters, requirementId)}${suffix}`;
}

// ---------- PRD §4.13：我的需求 / 回收站 URL ----------

/** 「我的需求」Tab 的池：缺省 product，与首页卡/菜单入口一致。 */
export function readMyRequirementsPool(search: string): "product" | "group" {
  return new URLSearchParams(search).get("pool") === "group" ? "group" : "product";
}

/**
 * 「我的需求」页 URL：`?stage=mine&pool=product|group[&requirement=<id>]#my-requirements`。
 * 列表筛选不在本页使用（PRD §4.13.4 不显示高级筛选），只保留池与详情深链。
 */
export function myRequirementsUrl(
  pathname: string,
  pool: "product" | "group",
  requirementId?: string | null,
  hash = "#my-requirements",
): string {
  const params = new URLSearchParams();
  params.set("stage", "mine");
  params.set("pool", pool);
  const requirement = requirementId?.trim();
  if (requirement) params.set("requirement", requirement);
  const suffix = hash ? (hash.startsWith("#") ? hash : `#${hash}`) : "";
  return `${pathname || "/"}?${params.toString()}${suffix}`;
}

/** 回收站 URL：`?stage=recycle[&requirement=<id>]#recycle-bin`。 */
export function recycleBinUrl(pathname: string, requirementId?: string | null, hash = "#recycle-bin"): string {
  const params = new URLSearchParams();
  params.set("stage", "recycle");
  const requirement = requirementId?.trim();
  if (requirement) params.set("requirement", requirement);
  const suffix = hash ? (hash.startsWith("#") ? hash : `#${hash}`) : "";
  return `${pathname || "/"}?${params.toString()}${suffix}`;
}
