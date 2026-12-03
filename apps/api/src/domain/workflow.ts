export type PullState = "pending" | "running" | "synced" | "failed" | "collected";
export type AnalysisState =
  | "pending"
  | "running"
  | "analyzed"
  | "failed_retryable";
export type OwnerState =
  | "pending_mapping"
  | "auto_mapped"
  | "manually_mapped"
  | "not_required";
export type PushState = "pending" | "running" | "pushed" | "failed";
export type BatchState = "running" | "succeeded" | "partial_failure" | "failed";

/** PRD-40 (0038)：RQ-Sys 平台内 7 态业务处理状态，独立于技术流水线状态与飞书 Base。 */
export const WORK_STATUS_VALUES = [
  "pending_analysis",
  "analyzing",
  "deferred",
  "analysis_done",
  "in_development",
  "dev_done",
  "launched",
] as const;

export type WorkStatus = (typeof WORK_STATUS_VALUES)[number];

export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  pending_analysis: "待分析",
  analyzing: "分析中",
  deferred: "暂不处理",
  analysis_done: "分析完成",
  in_development: "开发中",
  dev_done: "开发完成",
  launched: "已上线",
};

export function workStatusLabel(value: string | null | undefined): string {
  return value && isWorkStatus(value) ? WORK_STATUS_LABELS[value] : WORK_STATUS_LABELS.pending_analysis;
}

const WORK_STATUS_SET = new Set<string>(WORK_STATUS_VALUES);

const WORK_STATUS_GROUP_ALIASES: Record<string, readonly WorkStatus[]> = {
  analyzing_group: ["pending_analysis", "analyzing"],
  executing_group: ["analysis_done", "in_development", "dev_done"],
  implemented_group: ["launched"],
};

export function isWorkStatus(value: unknown): value is WorkStatus {
  return typeof value === "string" && WORK_STATUS_SET.has(value);
}

/** 解析列表查询参数 workStatus：支持单值、逗号分隔多值或看板分组别名；含非法值时返回 null。 */
export function expandWorkStatusFilter(raw: string): WorkStatus[] | null {
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const expanded = new Set<WorkStatus>();
  for (const part of parts) {
    const group = WORK_STATUS_GROUP_ALIASES[part];
    if (group) {
      for (const status of group) expanded.add(status);
      continue;
    }
    if (!isWorkStatus(part)) return null;
    expanded.add(part);
  }
  return [...expanded];
}

export interface RequirementPipelineState {
  pull: PullState;
  analysis: AnalysisState;
  owner: OwnerState;
  push: PushState;
}

export interface SourceProjectConfig {
  id: string;
  projectId: string;
  projectName: string;
  requirementTypeId: string;
  enabled: boolean;
  schedule: {
    enabled: boolean;
    weekday: number | null;
    weekdays?: number[] | null;
    time: string | null;
    timezone: string | null;
  };
  ownerNames: string[];
  fieldMap: Record<string, string>;
}

/**
 * 收录完成判定（V02-S00）：后台就绪判断基于来源事实已持久化，而不是所有来源都 pull=synced。
 * T01 阶段仅 TB 拉取的 synced 视为收录完成；V02-T02/T04 扩展手工来源的 collected 语义。
 */
export function isIntakeComplete(pull: PullState): boolean {
  // collected：Web 手工收录（V02-T02 预留语义）；TB 拉取的 synced 语义不变。
  return pull === "synced" || pull === "collected";
}

/** Normalize PostgreSQL TIME values to the API's minute-precision HH:mm clock. */
export function normalizeScheduleTime(value: string | null): string | null {
  if (value === null) return null;
  const match = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.exec(value);
  return match ? match[0].slice(0, 5) : value;
}

export interface NormalizedTeambitionRequirement {
  sourceProjectId: string;
  sourceRequirementId: string;
  title: string;
  sourceUniqueId: number | null;
  sourceCreatedAt: string | null;
  sourceUpdatedAt: string | null;
  sourceCreatorId: string | null;
  sourceExecutorId: string | null;
  /** 执行人显示名：优先来自 field_map 的 executorName，否则由 TB 组织成员目录按 executor_id 补齐。 */
  sourceExecutorName: string | null;
  sourceStatusId: string | null;
  sourceTypeId: string | null;
  mappedFields: Record<string, unknown>;
  sourcePayload: Record<string, unknown>;
}
