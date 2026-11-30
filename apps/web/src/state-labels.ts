export type WorkStatus =
  | "pending_analysis"
  | "analyzing"
  | "deferred"
  | "analysis_done"
  | "in_development"
  | "dev_done"
  | "launched";

export interface WorkStatusOption {
  value: WorkStatus;
  label: string;
  color: string;
  group: "analyzing" | "executing" | "implemented" | "deferred";
}

export const WORK_STATUS_OPTIONS: readonly WorkStatusOption[] = [
  { value: "pending_analysis", label: "待分析", color: "gray", group: "analyzing" },
  { value: "analyzing", label: "分析中", color: "arcoblue", group: "analyzing" },
  { value: "deferred", label: "暂不处理", color: "gray", group: "deferred" },
  { value: "analysis_done", label: "分析完成", color: "cyan", group: "executing" },
  { value: "in_development", label: "开发中", color: "orange", group: "executing" },
  { value: "dev_done", label: "开发完成", color: "purple", group: "executing" },
  { value: "launched", label: "已上线", color: "green", group: "implemented" },
] as const;

const WORK_STATUS_MAP = new Map<string, WorkStatusOption>(
  WORK_STATUS_OPTIONS.map((item) => [item.value, item]),
);

export function normalizeWorkStatus(value: string | null | undefined): WorkStatus {
  return value && WORK_STATUS_MAP.has(value) ? (value as WorkStatus) : "pending_analysis";
}

export function workStatusLabel(value: string | null | undefined): string {
  return WORK_STATUS_MAP.get(normalizeWorkStatus(value))?.label ?? "待分析";
}

export function workStatusColor(value: string | null | undefined): string {
  return WORK_STATUS_MAP.get(normalizeWorkStatus(value))?.color ?? "gray";
}

const labels: Record<string, string> = {
  pending: "等待中",
  running: "进行中",
  synced: "已同步",
  collected: "已收录",
  analyzed: "已分析",
  pushed: "已推送",
  failed: "失败",
  failed_retryable: "待重试",
  partial_failure: "部分失败",
  succeeded: "已完成",
  pending_mapping: "待匹配",
  auto_mapped: "已匹配",
  manually_mapped: "手动匹配",
  not_required: "无需匹配",
  pending_analysis: "待分析",
  analyzing: "分析中",
  deferred: "暂不处理",
  analysis_done: "分析完成",
  in_development: "开发中",
  dev_done: "开发完成",
  launched: "已上线",
};

export function stateLabel(state: string): string {
  return labels[state] ?? state;
}
