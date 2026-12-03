// 持久化 repository 端口：为 13 张 DDL 表定义应用层接口。
// 目标 PostgreSQL 适配器在 Ticket 00 验证后接入；接口只声明各纵向切片
// （05 手动同步、06 AI 分析、07 负责人与 Base 推送、08 调度重试审计）实际需要的操作。
// 唯一性约束由 DDL 保证（见 domain/persistence.ts 注释），端口语义与之对齐。

import type { AuditEventRecord, BasePushRunRecord, BatchState, AnalysisRunRecord, FunctionModuleEntry, ModuleDictionaryVersionRecord, PersonMappingRecord, PmSnapshotRecord, PipelineJobRecord, PipelineJobType, PriorityLevel, PriorityRuleVersionRecord, SourceConfigRecord, SourceSnapshotRecord, SyncBatchRecord, SyncItemAction, SyncItemRecord, SyncTrigger, FeishuIdType, AudienceLevel, RiceDraftRecord, KanoEvidenceVersion, KanoRunRecord, RequirementScoreVersionRecord, SourcePool } from "../domain/persistence.js";
import type { AnalysisState, OwnerState, PullState, PushState, WorkStatus } from "../domain/workflow.js";
import type { ResolvedSourceConfigUpdate } from "../contracts/source.js";
import type { RequirementCollaborator, RequirementManualOwner, RequirementRecord, RequirementPriorityOverride, RequirementAnalysisContext, BaseFormRequirementInput, RequirementAssessmentRecord, RequirementPrdPromptRecord } from "../domain/persistence.js";
import type { TeamPersonBindingInput, TeamPersonRecord } from "../domain/team-directory.js";

export type AuditEventInput = Omit<AuditEventRecord, "entityId">;

// source_configs
export interface SourceConfigRepository {
  list(): Promise<SourceConfigRecord[]>;
  get(id: string): Promise<SourceConfigRecord | null>;
  update(id: string, update: ResolvedSourceConfigUpdate, auditEvent?: AuditEventInput): Promise<SourceConfigRecord | null>;
  // 受控初始化：MVP 只允许一个产品组来源；唯一性由调用方（HTTP 层）与部署流程共同保证。
  create(input: ResolvedSourceConfigUpdate & { auditEvent?: AuditEventInput }): Promise<SourceConfigRecord>;
}

// sync_batches
export interface SyncBatchRepository {
  create(params: {
    sourceConfigId: string;
    triggerType: SyncTrigger;
    actorId: string | null;
    idempotencyKey: string;
    startedAt: string;
  }): Promise<SyncBatchRecord>;
  get(id: string): Promise<SyncBatchRecord | null>;
  findByIdempotencyKey(sourceConfigId: string, key: string): Promise<SyncBatchRecord | null>;
  list(query: {
    status?: BatchState;
    /** 池作用域：缺省 product（不与集团池批次混排）。 */
    pool?: SourcePool;
    since?: string;
    until?: string;
    limit: number;
    cursor?: SyncBatchSearchCursor;
  }): Promise<{ items: SyncBatchRecord[]; nextCursor: string | null }>;
  complete(
    id: string,
    result: {
      status: BatchState;
      totalCount: number;
      succeededCount: number;
      failedCount: number;
      /** 因执行人名单跳过的任务数（0031）；缺省不覆盖已有值。 */
      filteredCount?: number;
      errorSummary: string | null;
      completedAt: string;
    },
  ): Promise<SyncBatchRecord | null>;
  /**
   * 重新占用批次：把 failed / partial_failure 的批次置回 running。
   * 同步作业因可重试失败被重排时调用，让来源并发守卫覆盖"排队等重试"的窗口，
   * 避免同一来源另起一个批次并发拉取。可选：内存实现可不提供。
   */
  reopen?(id: string): Promise<SyncBatchRecord | null>;
}

export interface SyncBatchSearchCursor {
  startedAt: string;
  id: string;
}

// sync_items
export interface SyncItemRepository {
  upsert(params: {
    batchId: string;
    requirementId: string | null;
    teambitionRequirementId: string;
    action: SyncItemAction;
    status: "succeeded" | "failed";
    errorCode?: string;
    errorDetail?: string;
    startedAt: string;
    completedAt: string;
  }): Promise<SyncItemRecord>;
  get(id: string): Promise<SyncItemRecord | null>;
  listByBatch(batchId: string): Promise<SyncItemRecord[]>;
}

// source_snapshots（只追加）
export interface SourceSnapshotRepository {
  append(params: {
    requirementId: string;
    sourceVersion: number;
    sourceHash: string;
    substantiveHash: string;
    payload: Record<string, unknown>;
    isSubstantiveChange: boolean;
    capturedAt: string;
  }): Promise<SourceSnapshotRecord>;
  latest(requirementId: string): Promise<SourceSnapshotRecord | null>;
  getAtVersion(requirementId: string, sourceVersion: number): Promise<SourceSnapshotRecord | null>;
}

// analysis_runs（只追加新版本，不覆盖旧版本）
export interface AnalysisRunRepository {
  append(params: {
    requirementId: string;
    sourceVersion: number;
    analysisVersion: number;
    startedAt: string;
    provider?: string;
    model?: string;
    promptVersion?: string;
    moduleDictionaryVersion?: number;
    priorityRuleVersionId?: string | null;
  }): Promise<AnalysisRunRecord>;
  complete(
    id: string,
    result: {
      status: "analyzed" | "failed_retryable";
      moduleSuggestion?: string;
      confidence?: "high" | "medium" | "low";
      confidenceReason?: string;
      priority?: PriorityLevel;
      structuredResult?: Record<string, unknown>;
      provider?: string;
      model?: string;
      promptVersion?: string;
      moduleDictionaryVersion?: number;
      priorityRuleVersionId?: string;
      safeErrorCode?: string;
      safeErrorSummary?: string;
      completedAt: string;
    },
  ): Promise<AnalysisRunRecord | null>;
  latest(requirementId: string): Promise<AnalysisRunRecord | null>;
  listByRequirement(requirementId: string): Promise<AnalysisRunRecord[]>;
  /** I3-3：窗口内指定失败码的运行数（AI 额度暂停判定）。可选，内存实现可不提供。 */
  countRecentFailures?(safeErrorCode: string, since: string): Promise<number>;
  /**
   * 收尾被新版本取代的 running 行：同一需求已有更高版本成功分析时，旧行标记 failed_retryable/interrupted。
   * 传 requirementId 只收该需求；不传则全局扫一遍（恢复器用）。只动 analysis_runs，不改需求状态。
   */
  closeSupersededRunning?(at: string, requirementId?: string): Promise<number>;
  /** 总览 AI 区：全部调用次数、今日调用次数、最近一次调用的时间与状态（无调用则 null）。 */
  /** 总览 AI 卡片统计；pool 缺省 product（集团池调用不计入总览）。 */
  aiCallStats?(since: string, pool?: SourcePool): Promise<{ total: number; today: number; lastAt: string | null; lastStatus: string | null }>;
}

/** 0030：需求评估版本。按需生成；同一需求版本号递增，失败版本保留 errorCode。 */
// 0030：同需求单飞。create 在事务锁内先清理超过 staleAfterMs 的 running，再判断是否已有 running：
// 有则返回 in_progress（不新建版本），否则新建 running 版本返回 created。
export type RequirementAssessmentCreateResult =
  | { outcome: "created"; record: RequirementAssessmentRecord }
  | { outcome: "in_progress"; record: RequirementAssessmentRecord };

export interface RequirementAssessmentRepository {
  create(input: {
    requirementId: string;
    promptVersion: string;
    model: string | null;
    inputs: Record<string, unknown>;
    createdBy: string;
    at: string;
    staleAfterMs: number;
  }): Promise<RequirementAssessmentCreateResult>;
  complete(id: string, output: Record<string, unknown>, at: string): Promise<RequirementAssessmentRecord | null>;
  /** detail：失败子类型（non_json / contract:<fields> / empty_content / envelope / unexpected），可为空。 */
  fail(id: string, errorCode: string, at: string, detail?: string | null): Promise<RequirementAssessmentRecord | null>;
  list(requirementId: string): Promise<RequirementAssessmentRecord[]>;
  /** GET 兜底：把开始时间早于 before 的 running 版本标为 failed/timeout，返回处理条数。 */
  expireStaleRunning(requirementId: string, before: string, at: string): Promise<number>;
}

/** 2026-11-21：PRD 提示词同需求单飞。create 在事务锁内先清理超过 staleAfterMs 的 running，再判断是否已有 running。 */
export type RequirementPrdPromptCreateResult =
  | { outcome: "created"; record: RequirementPrdPromptRecord }
  | { outcome: "in_progress"; record: RequirementPrdPromptRecord };

/** 2026-11-21：PRD 提示词版本仓储（单飞与版本号在同一把锁内推进）。 */
export interface RequirementPrdPromptRepository {
  create(input: {
    requirementId: string;
    promptVersion: string;
    model: string | null;
    inputs: Record<string, unknown>;
    createdBy?: string | null;
    at: string;
    staleAfterMs: number;
  }): Promise<RequirementPrdPromptCreateResult>;
  complete(id: string, output: Record<string, unknown>, at: string): Promise<RequirementPrdPromptRecord | null>;
  fail(id: string, errorCode: string, at: string): Promise<RequirementPrdPromptRecord | null>;
  list(requirementId: string): Promise<RequirementPrdPromptRecord[]>;
  /** GET 兜底：把开始时间早于 before 的 running 版本标为 failed/timeout，返回处理条数。 */
  expireStaleRunning(requirementId: string, before: string, at: string): Promise<number>;
}

/** I3-3：全局运行开关（如 AI 暂停）。value 为扁平 JSON 对象。 */
export interface SystemFlagRepository {
  get(name: string): Promise<{ value: Record<string, unknown>; updatedAt: string } | null>;
  set(name: string, value: Record<string, unknown>, at: string): Promise<void>;
  /** 按前缀批量读取标志（例如 gate:），避免 N+1 逐条查库。 */
  listByPrefix?(prefix: string): Promise<Array<{ name: string; value: Record<string, unknown>; updatedAt: string }>>;
}

// V02-S06：评分版本。AI 建议、人工确认和历史分表保存；current/confirmed 至多一个。
export interface RequirementScoringRepository {
  current(requirementId: string): Promise<RequirementScoreVersionRecord | null>;
  aiSuggestion(requirementId: string): Promise<RequirementScoreVersionRecord | null>;
  list(requirementId: string): Promise<RequirementScoreVersionRecord[]>;
  createAi(input: {
    requirementId: string;
    sourceVersion: number;
    analysisVersion: number | null;
    ruleVersionId: string | null;
    inputs: Record<string, unknown>;
    alpha: number;
    score: number;
    priority: PriorityLevel;
    scoreConfidence: string | null;
    scoreConfidenceReason: string | null;
    safetyFlag: boolean;
    basis: Record<string, unknown>;
    rationale: string | null;
    auditEvent?: AuditEventInput;
  }): Promise<RequirementScoreVersionRecord>;
  saveManual(input: {
    requirementId: string;
    expectedVersion: number;
    sourceVersion: number;
    analysisVersion: number | null;
    ruleVersionId: string | null;
    inputs: Record<string, unknown>;
    alpha: number;
    score: number;
    priority: PriorityLevel;
    scoreConfidence: string | null;
    scoreConfidenceReason: string | null;
    safetyFlag: boolean;
    basis: Record<string, unknown>;
    rationale: string | null;
    actorId: string;
    reason: string;
    auditEvent: AuditEventInput;
  }): Promise<
    | { outcome: "saved"; version: RequirementScoreVersionRecord }
    | { outcome: "version_conflict"; currentVersion: number }
  >;
  applyAi(input: {
    requirementId: string;
    expectedVersion: number;
    aiVersion: number;
    actorId: string;
    reason: string | null;
    auditEvent: AuditEventInput;
  }): Promise<
    | { outcome: "saved"; version: RequirementScoreVersionRecord }
    | { outcome: "version_conflict"; currentVersion: number }
    | { outcome: "ai_not_found" }
  >;
}

// person_mappings（有歧义时 resolveActive 返回 null，不自动匹配）
// upsertManual 在目标飞书账号已绑定其他人员时抛 PersonMappingConflict（HTTP 层 409）。
export interface PersonMappingRepository {
  upsertManual(params: {
    sourceConfigId: string;
    teambitionUserId: string | null;
    teambitionDisplayName: string | null;
    feishuUserId: string;
    feishuIdType: "open_id" | "user_id" | "union_id";
    createdBy: string | null;
    now: string;
  }): Promise<PersonMappingRecord>;
  resolveActive(
    sourceConfigId: string,
    by: { tbUserId?: string; normalizedName?: string },
  ): Promise<PersonMappingRecord | null>;
  // 活跃映射列表（工单 17 工作台展示）：按来源过滤、最近更新优先
  listActive(sourceConfigId: string): Promise<PersonMappingRecord[]>;
}

// pm_snapshots（只追加；推送前保存，读取失败时不覆盖 Base 行）
export interface PmSnapshotRepository {
  append(params: {
    requirementId: string;
    sourceVersion: number;
    baseRecordId: string;
    pmValues: Record<string, unknown>;
    capturedAt: string;
  }): Promise<PmSnapshotRecord>;
  latest(requirementId: string): Promise<PmSnapshotRecord | null>;
}

// base_push_runs（版本化推送尝试）
export interface BasePushRunRepository {
  append(params: {
    requirementId: string;
    sourceVersion: number;
    pushVersion: number;
    idempotencyKey: string;
    startedAt: string;
  }): Promise<BasePushRunRecord>;
  updateResult(
    id: string,
    result: {
      status: "pushed" | "failed";
      baseRecordId?: string;
      safeErrorCode?: string;
      safeErrorSummary?: string;
      completedAt: string;
    },
  ): Promise<BasePushRunRecord | null>;
  restart(id: string, startedAt: string): Promise<BasePushRunRecord | null>;
  findByIdempotencyKey(key: string): Promise<BasePushRunRecord | null>;
  // 需求最近一次推送尝试（含失败）——用于实质变化判断：仅当本次源版本新于上次推送版本时读 PM 快照
  latest(requirementId: string): Promise<BasePushRunRecord | null>;
  latestSuccessful(requirementId: string): Promise<BasePushRunRecord | null>;
}

// pipeline_jobs（dedupe_key 唯一；claim 用租约语义，与 jobs/ 模块决策逻辑配合）
export interface PipelineJobRepository {
  enqueue(params: {
    jobType: PipelineJobType;
    dedupeKey: string;
    payload: Record<string, unknown>;
    availableAt: string;
    maxAttempts?: number;
  }): Promise<PipelineJobRecord>;
  findByDedupeKey?(key: string): Promise<PipelineJobRecord | null>;
  /**
   * 回收用：status='running' 且尝试次数已用尽、租约已过期的作业。
   * 这类作业既不能被 claimNext 认领（要求 attempt_count < max_attempts），
   * 也不能被任何存活 worker 的 complete 收尾，必须由回收器兜底。
   * 只覆盖自身没有恢复路径的类型（base_push / kano_run）：sync 由批次回收器处理，
   * analysis 由分析恢复处理，放进来会重复收尾。
   * 可选：内存实现可不提供。
   */
  listExhaustedRunning?(now: string, limit: number, pool?: SourcePool): Promise<PipelineJobRecord[]>;
  /**
   * 运维视图（只读）：最近失败的作业，按更新时间倒序。
   * 只返回作业元数据与安全错误摘要，调用方不得回传 payload。
   * 可选：内存实现可不提供。
   */
  listFailed?(limit: number, pool?: SourcePool): Promise<PipelineJobRecord[]>;
  claimNext(workerId: string, leaseMs: number, now: string): Promise<PipelineJobRecord | null>;
  /**
   * 续约：仅当作业仍是本次认领的那次（status='running' 且 attempt_count 匹配）才延长租约。
   * 返回 false 表示租约已被他人接管，调用方应停止续约（fencing 会拒绝最终结果）。
   * 可选：内存实现可不提供，worker 会退化为"不续约"。
   */
  renewLease?(id: string, params: { expectedAttempt: number; leaseMs: number; now: string }): Promise<boolean>;
  // 失败重排：状态回到 queued，available_at 按退避推迟；超出最大尝试由 worker 判定终态。
  // expectedAttempt 是 fencing 令牌：仅当 attempt_count 仍等于认领时的值才允许更新（工单 15）。
  reschedule(id: string, params: {
    expectedAttempt: number;
    backoffMs: number;
    errorCode?: string;
    errorSummary?: string;
    now: string;
  }): Promise<PipelineJobRecord | null>;
  // expectedAttempt：仅当 attempt_count 匹配认领时的值且仍在 running 才接受结果；
  // 返回 null 表示租约已被其他 worker 重新认领，迟到的结果被拒绝且不覆盖新状态。
  complete(
    id: string,
    result: {
      expectedAttempt: number;
      status: "succeeded" | "failed" | "cancelled";
      errorCode?: string;
      errorSummary?: string;
      now: string;
      /** 同一条原子 SQL 内，在有效 claim 成功终结后收敛 sync 批次。 */
      settleSyncBatch?: boolean;
    },
  ): Promise<PipelineJobRecord | null>;
}

// audit_events（追加只读；safe_details 为白名单字段）
/** 运营指标（PRD §10）：窗口内的同步/分析/推送成功率与耗时，以及当前快照。 */
export interface OpsMetricsRepository {
  getOpsMetrics(input: { days: number; now: string; pool?: SourcePool }): Promise<{
    window: { days: number; since: string };
    sync: { total: number; succeeded: number; partialFailure: number; failed: number; successRate: number | null; avgDurationSeconds: number | null; lastCompletedAt: string | null };
    analysis: { total: number; analyzed: number; failedRetryable: number; running: number; successRate: number | null; avgDurationSeconds: number | null; lowConfidence: number; lowConfidenceRate: number | null; failureCodes: Array<{ code: string; count: number }> };
    owner: { autoMapped: number; manuallyMapped: number; pendingMapping: number; notRequired: number };
    push: { total: number; pushed: number; failed: number; successRate: number | null; avgDurationSeconds: number | null };
    duplicate: { confirmedSuppressed: number; suspected: number };
    scoring: { aiSuggested: number; manual: number; aiApplied: number; adoptionRate: number | null };
  }>;
}

export interface AuditEventRepository {
  append(record: AuditEventRecord): Promise<void>;
  search(query: {
    entityId?: string;
    eventType?: string;
    since?: string;
    until?: string;
    limit: number;
  }): Promise<AuditEventRecord[]>;
  /** 总览 AI 区：按实体类型统计若干事件的全量/今日次数与最近一条（走 entity_type 前缀索引）。 */
  countByEntityType?(query: {
    entityType: string;
    eventTypes: readonly string[];
    since: string;
  }): Promise<{ total: number; today: number; lastAt: string | null; lastEventType: string | null }>;
}

// module_dictionary_versions / priority_rule_versions（受控版本，发布状态留痕）
// 发布语义：仅 draft 可发布；发布时自动 retired 旧的 published 版本，保持单一生效版本。
export interface ModuleDictionaryRepository {
  list(): Promise<ModuleDictionaryVersionRecord[]>;
  get(version: number): Promise<ModuleDictionaryVersionRecord | null>;
  create(input: { entries: unknown[]; createdBy: string; now: string; auditEvent?: AuditEventInput }): Promise<ModuleDictionaryVersionRecord>;
  publish(version: number, publishedAt: string, auditEvent?: AuditEventInput): Promise<ModuleDictionaryVersionRecord>;
}

// 团队人员沿用单项目 source_configs.owner_names；模块责任人关系随词典版本快照保存。
// 人员改名/删除与模块责任人更新由适配器在同一事务内完成。
// 飞书账号绑定落 person_mappings（按规范化姓名匹配的活跃映射），与需求分配下拉共用同一份映射；
// 同一姓名只保留一条活跃映射，避免自动匹配出现歧义。
export interface TeamDirectoryRepository {
  listPeople(): Promise<TeamPersonRecord[]>;
  addPerson(name: string, auditEvent: AuditEventInput): Promise<TeamPersonRecord[]>;
  renamePerson(from: string, to: string, auditEvent: AuditEventInput): Promise<TeamPersonRecord[]>;
  deletePerson(name: string, auditEvent: AuditEventInput): Promise<TeamPersonRecord[]>;
  // 人员页的飞书账号绑定：幂等；同一飞书账号不能同时绑定两位人员。
  bindPersonFeishu(name: string, binding: TeamPersonBindingInput, auditEvent: AuditEventInput): Promise<TeamPersonRecord[]>;
  unbindPersonFeishu(name: string, auditEvent: AuditEventInput): Promise<TeamPersonRecord[]>;
  listModules(): Promise<{ version: number; items: FunctionModuleEntry[] }>;
  saveModules(expectedVersion: number, items: FunctionModuleEntry[], createdBy: string, now: string, auditEvent: AuditEventInput): Promise<{ version: number; items: FunctionModuleEntry[] }>;
}

export interface PriorityRuleRepository {
  get(id: string): Promise<PriorityRuleVersionRecord | null>;
  getPublished(): Promise<PriorityRuleVersionRecord | null>;
  list(): Promise<PriorityRuleVersionRecord[]>;
  create(input: { rules: Record<string, unknown>; validationEvidence: unknown[]; createdBy: string; now: string; auditEvent?: AuditEventInput }): Promise<PriorityRuleVersionRecord>;
  publish(id: string, publishedAt: string, auditEvent?: AuditEventInput): Promise<PriorityRuleVersionRecord>;
  rollback?(id: string, publishedAt: string, auditEvent?: AuditEventInput): Promise<PriorityRuleVersionRecord>;
}

// requirements 查询与状态迁移（handlers 与 worker 共用）
export interface RequirementOwnerRepository {
  get(id: string): Promise<RequirementRecord | null>;
  updateOwnerState(requirementId: string, to: OwnerState): Promise<void>;
  updatePushState(requirementId: string, to: PushState, baseRecordId?: string): Promise<void>;
}

export interface RequirementSearchCursor {
  createdAt: string;
  id: string;
}

// 0034：回收站按 (deleted_at, id) 倒序分页；和按创建时间的列表游标分开，避免两套排序混用。
export interface DeletedRequirementSearchCursor {
  deletedAt: string;
  id: string;
}

import type { RequirementResolutionRecord } from "../domain/requirement-resolution.js";

// 0034：需求逻辑删除/还原的仓储结果；not_deleted 表示还原时本来就没删（幂等提示用）。
export type RequirementLifecycleOutcome =
  | { outcome: "deleted" | "replayed" | "restored" | "not_deleted"; requirement: RequirementRecord }
  | { outcome: "not_found" }
  | { outcome: "forbidden" };

export type RequirementWorkStatusOutcome =
  | { outcome: "updated"; requirement: RequirementRecord; previousStatus: WorkStatus }
  | { outcome: "not_found" | "deleted" };

export interface WorkStatusCounts {
  pendingAnalysis: number;
  analyzing: number;
  deferred: number;
  analysisDone: number;
  inDevelopment: number;
  devDone: number;
  launched: number;
  analyzingGroup: number;
  executingGroup: number;
  implementedGroup: number;
  currentMonthNew: number;
}

export interface MonthlyNewPoint {
  month: string;
  count: number;
}

export interface OwnerFlowRow {
  ownerKey: string;
  ownerName: string;
  unassigned: boolean;
  total: number;
  pendingAnalysis: number;
  analyzing: number;
  deferred: number;
  analysisDone: number;
  inDevelopment: number;
  devDone: number;
  launched: number;
  completionRate: number;
}

export interface RequirementDashboardStats {
  pool: SourcePool;
  workStatusCounts: WorkStatusCounts;
  monthlyNew: MonthlyNewPoint[];
  ownerFlow: OwnerFlowRow[];
}
// M7/M8：删除/还原的审计与状态变更必须同一事务；仓储按结果自行补 id/eventType/safeDetails，
// 重放（没有实际状态变更）不写审计。调用方不需要知道 audit_events.id 是 uuid 列。
export interface RequirementLifecycleAudit {
  actorId: string;
  occurredAt: string;
}

export interface RequirementQueryRepository {
  // 重复/忽略决策（决策表与需求行生命周期解耦；确认后压制处理链路）。
  getResolution?(requirementId: string): Promise<RequirementResolutionRecord | null>;
  decideResolution?(input: {
    requirementId: string; decision: "duplicate" | "ignored" | "confirmed_unique";
    canonicalRequirementId: string | null; reason: string | null; actorId: string;
    expectedVersion: number; now: string; auditEvent?: AuditEventInput;
  }): Promise<{ outcome: "saved"; version: number } | { outcome: "version_conflict"; version: number } | { outcome: "not_found" }>;
  clearResolution?(input: { requirementId: string; expectedVersion: number; auditEvent?: AuditEventInput }):
    Promise<{ outcome: "cleared" } | { outcome: "version_conflict"; version: number } | { outcome: "not_found" }>;

  // V02-T26：人工优先级覆盖（null=清除）。优先于当前评分版本 priority；只影响应用内展示/统计，不回写 Base。
  setPriorityOverride(requirementId: string, input: {
    priority: PriorityLevel | null; reason: string | null; actorId: string; at: string; auditEvent?: AuditEventInput;
  }): Promise<{ outcome: "saved"; override: RequirementPriorityOverride | null } | { outcome: "not_found" }>;
  // V02-T26：分析补充上下文（null=清除）。只进入下一次分析请求，不写 Base。
  setAnalysisContext(requirementId: string, input: {
    context: string | null; actorId: string; at: string; auditEvent?: AuditEventInput;
  }): Promise<{ outcome: "updated"; context: RequirementAnalysisContext | null } | { outcome: "not_found" }>;




  // V02-T14：Kano Beta 运行。独立版本/状态；失败不触碰主流程（AC07）。
  listKanoRuns(requirementId: string): Promise<KanoRunRecord[]>;
  getKanoRun(id: string): Promise<KanoRunRecord | null>;
  createKanoRun(input: { requirementId: string; sourceVersion: number; audienceSnapshot: { tags: string[]; confirmed: boolean }; evidenceVersion: number; promptVersion: string; createdBy: string }): Promise<{ outcome: "created"; run: KanoRunRecord } | { outcome: "active_run_exists" }>;
  completeKanoRun(id: string, result: unknown, model: string | null): Promise<KanoRunRecord | null>;
  failKanoRun(id: string, safeErrorCode: string, safeErrorSummary: string): Promise<KanoRunRecord | null>;
  // V02-T13：Kano 资料版本。导入不可变（更新=新版本）；仅 approved 且未标记 PII 的版本可作模型输入。
  listKanoEvidence(): Promise<KanoEvidenceVersion[]>;
  createKanoEvidence(input: {
    title: string; sourceUrl?: string | null; sourceSection?: string | null; summary: string;
    evidenceFragments: Array<{ ref: string; text: string }>; coverageNotes?: string | null;
    knownAudiences?: string[]; knownScenes?: string | null; interviewDate?: string | null; createdBy: string;
  }): Promise<KanoEvidenceVersion>;
  approveKanoEvidence(id: string, actorId: string): Promise<{ outcome: "approved" } | { outcome: "pii_flagged" } | { outcome: "not_found" }>;
  // V02-T11：RICE Beta 草稿。保存只落草稿与历史（乐观版本），不触发任何主流程。
  getRiceDraft(requirementId: string): Promise<RiceDraftRecord | null>;
  saveRiceDraft(input: {
    requirementId: string;
    expectedEditVersion: number;
    actorId: string;
    sourceVersion: number;
    reachInput?: string | null;
    impactInput?: string | null;
    confidenceInput?: string | null;
    effortInput?: string | null;
    notes?: string | null;
  }): Promise<{ outcome: "saved"; editVersion: number } | { outcome: "unchanged"; editVersion: number } | { outcome: "version_conflict"; currentEditVersion: number } | { outcome: "source_version_conflict"; currentSourceVersion: number }>;
  // V02-T09：人工人群标签（多选/空集，确认语义）。乐观版本；修改只落库与审计，不触发任何主流程。
  setAudienceTags(requirementId: string, input: { tags: AudienceLevel[]; expectedVersion: number; actorId: string }): Promise<
    | { outcome: "updated"; version: number }
    | { outcome: "version_conflict"; currentVersion: number }
    | { outcome: "not_found" }>;
  // V02-T02/T04：手工收录。同幂等键重放返回同一需求；hash 不一致视为冲突由调用方拒绝。
  findIntakeReceipt(key: string): Promise<{ requirementId: string; requestHash: string; actorId: string } | null>;
  createManualRequirement(input: {
    idempotencyKey: string;
    actorId: string;
    requestHash: string;
    title: string;
    description: string | null;
    sourceChannel: string;
    productModel?: string | null;
    requirementType?: string | null;
    constraintNotes?: string | null;
    supplementUrl?: string | null;
    intakeModule?: string | null;
    /** PRD-26：聊天粘贴来源标记，只写 source_payload，不改 source_type。 */
    intakeOrigin?: "chat_paste" | null;
    /** PRD-26：聊天中提到的提出人，只做展示。 */
    proposerName?: string | null;
    owner?: { feishuUserId: string; feishuIdType: "open_id" | "user_id" | "union_id"; name?: string | null };
  }): Promise<{ requirementId: string; platformRequirementId: string; replay: boolean } | { outcome: "key_conflict" }>;
  // V02-T07/PRD-30：手工与多维表格需求编辑（web_manual/base_form）。期望源版本乐观并发；
  // 实质变更原子落新版本/快照/审计/分析任务；元数据变更仅更新投影并入队非实质推送；
  // 规范化后无变化不新建版本。编辑回执同事务写入；base_form 不回写收集表，保留 source_payload 溯源。
  updateManualRequirement(input: {
    requirementId: string;
    expectedSourceVersion: number;
    idempotencyKey: string;
    actorId: string;
    requestHash: string;
    title?: string;
    description?: string | null;
    sourceChannel?: string;
    productModel?: string | null;
    requirementType?: string | null;
    constraintNotes?: string | null;
    supplementUrl?: string | null;
  }): Promise<
    | { outcome: "updated"; sourceVersion: number; substantiveChanged: boolean; replay: false }
    | { outcome: "unchanged"; sourceVersion: number; replay: false }
    | { outcome: "replay"; sourceVersion: number; substantiveChanged: boolean }
    | { outcome: "key_conflict" }
    | { outcome: "version_conflict"; currentSourceVersion: number }
    | { outcome: "not_manual" }
    | { outcome: "not_found" }>;
  getPipelineCounts(pool?: SourcePool): Promise<{
    total: number;
    pullSynced: number;
    /** 仅拉取失败（pull_state = 'failed'），与总览「同步异常」下钻口径一致。 */
    pullFailed?: number;
    analysisAnalyzed: number;
    ownerResolved: number;
    pushPushed: number;
    failed: number;
    /** 仅推送失败，与总览「推送失败」卡片的筛选口径一致。 */
    pushFailed: number;
    /** 仅推送待处理，与「待推送」卡片的筛选口径一致。 */
    pushPending: number;
    /** 已压制（重复/忽略）需求数量；不计入上面的阶段与优先级统计（验收 #27）。 */
    suppressed: number;
    /** 总览优先级分级：人工优先级覆盖 > 当前评分版本 > 最近一次已分析优先级（legacy）；三者皆无计入 unscored。 */
    priority: {
      P0: number; P1: number; P2: number; P3: number;
      scored: number; legacy: number; unscored: number;
    };
  }>;
  /** PRD-40 (0038)：看板月度新增、7 态业务处理状态分布与按负责人流转情况（仅活跃未删除需求）。 */
  getDashboardStats?(pool: SourcePool, months: number, now: Date): Promise<RequirementDashboardStats>;
  // 按 openapi /api/requirements 查询参数检索（q 匹配标题，游标按 created_at,id 倒序）
  search(query: {
    q?: string;
    executorName?: string;
    pullState?: PullState;
    analysisState?: AnalysisState;
    ownerState?: OwnerState;
    /** 仅未分配或已分配负责人筛选（与总览“未分配负责人”口径一致）。 */
    unassigned?: boolean;
    pushState?: PushState;
    /** 处理状态筛选（active / suppressed / suppressed_duplicate / suppressed_ignored）。 */
    processingState?: string;
    /** PRD-40 (0038)：业务处理状态筛选（支持多值）。 */
    workStatuses?: WorkStatus[];
    /** 生效优先级筛选：人工覆盖优先于当前评分版本。 */
    priority?: PriorityLevel;
    /** 5c-1 来源筛选：chat_paste 由 web_manual + source_payload.intakeOrigin 判定。 */
    source?: "teambition" | "web_manual" | "base_form" | "chat_paste";
    /** 0034：我的需求范围；匹配人工负责人，或 TB 执行人经活跃人员映射指向该飞书 user_id。 */
    ownerFeishuUserId?: string;
    /** 0034：true=只看回收站；缺省 false=只看未删除（所有列表/导出/调度查询默认排除已删除）。 */
    deleted?: boolean;
    /** 回收站只看某个删除人的记录（本期=本人）。 */
    deletedBy?: string;
    /** 池作用域：缺省 product（集团池数据不进入产品池视图）；0034 回收站传 all 表示聚合两池。 */
    pool?: SourcePool | "all";
    /** created_desc（默认，游标分页）/ priority_asc（分诊视图，单页最多 100 条，不分页）。 */
    sort?: "created_desc" | "priority_asc";
    batchId?: string;
    since?: string;
    until?: string;
    limit: number;
    cursor?: RequirementSearchCursor;
    // 0034：回收站的 (deleted_at,id) 游标；和 cursor 互斥。
    deletedCursor?: DeletedRequirementSearchCursor;
  }): Promise<{ items: RequirementRecord[]; nextCursor: string | null; total?: number }>;
  /** 5c-2：来源 Tab 计数。支持按列表同口径筛选（忽略 source），默认 processing_state='active'，四种来源互斥。 */
  sourceCounts?(input?: SourcePool | RequirementSourceCountsQuery): Promise<{ teambition: number; web_manual: number; base_form: number; chat_paste: number; all: number }>;
  get(id: string): Promise<RequirementRecord | null>;
  // 0034：我的需求计数（含已压制、不含已删除），按池拆分；owner 口径=人工负责人或唯一活跃的 TB 执行人映射。
  mineCounts?(ownerFeishuUserId: string): Promise<{ product: number; group: number; total: number; suppressed: number }>;
  // 0034 / PRD-40：逻辑删除（PRD-40 起所有登录用户均可删除；deleted_by 存登录身份，仅删除人可还原）。
  // M7/M8：传入 audit 时在同一事务内写审计，重放不写。
  markDeleted?(input: { requirementId: string; ownerFeishuUserId?: string; deletedBy: string; at: string; audit?: RequirementLifecycleAudit }): Promise<RequirementLifecycleOutcome>;
  // 0034：还原（只有删除人能还原）；deleterUserId 与 deleted_by 同口径（妙搭 userId）。
  restoreDeleted?(input: { requirementId: string; deleterUserId: string; audit?: RequirementLifecycleAudit }): Promise<RequirementLifecycleOutcome>;
  // PRD-40 (0038)：更新平台内 7 态业务处理状态；已删除返回 deleted；不触发模型/Base/通知。
  updateWorkStatus?(input: { requirementId: string; workStatus: WorkStatus; at: string; audit?: RequirementLifecycleAudit }): Promise<RequirementWorkStatusOutcome>;
  // 同步幂等查找：返回流水线推进所需的最小字段；deleted 用于在 upsert 前整条跳过已删除需求。
  findForSync(sourceConfigId: string, teambitionRequirementId: string): Promise<{
    id: string;
    sourceVersion: number;
    sourceHash: string;
    substantiveHash: string;
    analysisState: AnalysisState;
    deleted: boolean;
  } | null>;
  // 5b：收集表行按 Base record_id 查已建需求；同一行重复读取只建一次。
  findBaseFormRequirement?(sourceExternalId: string): Promise<{ id: string; platformRequirementId: string } | null>;
  // 5b：收集表行创建需求（来源类型 base_form，无 TB 身份；提出人只做展示）。
  createBaseFormRequirement?(input: BaseFormRequirementInput): Promise<{ requirementId: string; platformRequirementId: string; created: boolean }>;
  // 状态迁移（内部走 domain/transitions 校验，非法迁移抛 InvalidTransitionError）
  updateAnalysisState(requirementId: string, to: AnalysisState): Promise<void>;
  // 负责人落库：feishuUserId 来自 person_mappings，本表只推进 owner 状态
  setOwner(requirementId: string, feishuUserId: string | null, state: OwnerState): Promise<void>;
  // 逐条人工负责人：写入需求本身并迁移到 manually_mapped（非法迁移抛 InvalidTransitionError）。
  // 适用于所有需求（无论 TB 是否有执行人）；绝不再写 person_mappings。
  assignManualOwner(requirementId: string, owner: Omit<RequirementManualOwner, "pushedFeishuUserId" | "assignmentVersion">, auditEvent?: AuditEventInput): Promise<void>;
  // 推送成功写入了人工负责人后记账；只在仍是同一负责人时生效，避免覆盖推送期间发生的改派。
  markManualOwnerPushed(requirementId: string, feishuUserId: string): Promise<void>;
  // 清除逐条人工负责人（恢复 TB 默认负责人/空负责人）。
  clearManualOwner(requirementId: string): Promise<void>;
  /**
   * 恢复默认负责人：同一事务内清除人工指定并把负责人状态迁到 state。
   * 拆成 clearManualOwner + setOwner 两步时，中途失败会留下"manually_mapped 但没有人工负责人"的行，
   * 重试又被"没有单独指定的负责人"挡住。manually_mapped 到 auto_mapped/not_required 没有直接迁移，
   * 实现需在事务内经 pending_mapping 中转。
   */
  releaseManualOwner(requirementId: string, state: OwnerState, auditEvent?: AuditEventInput): Promise<void>;
  // 记录最近一次成功推送写入 Base 的负责人，用于下一次"负责人变更"判断。
  markLastPushedOwner(requirementId: string, owner: { feishuUserId: string; feishuIdType: FeishuIdType } | null): Promise<void>;
  // 设置需求的关联参与人（除主责人外的多人协同名单）；与审计同事务提交。
  setCollaborators?(requirementId: string, collaborators: RequirementCollaborator[], auditEvent?: AuditEventInput): Promise<RequirementRecord | null>;
  // 疑似重复：查询同标题链接（仅详情使用）。
  listDuplicates(requirementId: string): Promise<Array<{ id: string; title: string; teambitionRequirementId: string }>>;
  /**
   * Q4：全量同步成功后，把本来源本次未出现的 TB 需求标记为「来源已移除」。
   * 已标记的行保留首次缺失时间；返回本次新标记的条数。
   */
  markSourceMissing(input: { sourceConfigId: string; seenTeambitionIds: string[]; now: string }): Promise<number>;
  /**
   * 集团池执行人过滤：本来源已经入池的 TB 需求 ID（执行人迁出名单也继续同步）。
   * 可选：未实现时按全部未入池处理，只会跳过新任务，不会误标缺失。
   */
  listKnownTeambitionIds?(sourceConfigId: string): Promise<string[]>;
  // 标题重复检测的输入：当前来源全部需求（含已标记重复项）。
  listTitleCandidates(sourceConfigId: string): Promise<Array<{ id: string; teambitionRequirementId: string; title: string; sourceCreatedAt: string | null; duplicateOfRequirementId: string | null }>>;
  /** 2026-11-23：PRD §4.7.5 的「疑似重复候选」——同来源、其他 active 需求，排除自身与已压制；传入 titleKey 时 SQL 层按规范化标题预过滤。 */
  listDuplicateCandidates?(input: { requirementId: string; sourceConfigId: string | null; titleKey?: string }): Promise<Array<{ id: string; title: string; platformRequirementId: string; teambitionRequirementId: string | null }>>;
  listSimilarRequirements?(input: { requirementId: string; sourceConfigId: string | null; title: string; days?: number; minSimilarity?: number; limit?: number }): Promise<Array<{ id: string; platformRequirementId: string; title: string; similarity: number; createdAt: string }>>;
  setDuplicateOf(requirementId: string, canonicalRequirementId: string | null): Promise<void>;
  setBaseRecord(requirementId: string, baseRecordId: string, pushedAt: string): Promise<void>;
  setPushState(requirementId: string, state: PushState): Promise<void>;
  /**
   * 同一需求的推送关键区串行化（可选能力）。
   * Postgres 实现用「同一事务内的 pg_advisory_xact_lock」包住读 req → 建 run → 外部写 → 落库，
   * 锁随事务结束自动释放；内存/测试桩直接执行 fn。
   */
  withRequirementLock?<T>(requirementId: string, fn: () => Promise<T>): Promise<T>;
}

/** 5c-2：来源 Tab 计数筛选口径（除 source 外与列表检索同口径）。 */
export interface RequirementSourceCountsQuery {
  pool?: SourcePool | "all";
  q?: string;
  executorName?: string;
  pullState?: PullState;
  analysisState?: AnalysisState;
  ownerState?: OwnerState;
  unassigned?: boolean;
  pushState?: PushState;
  processingState?: string;
  workStatuses?: WorkStatus[];
  priority?: PriorityLevel;
  ownerFeishuUserId?: string;
  deleted?: boolean;
  deletedBy?: string;
  batchId?: string;
  since?: string;
  until?: string;
}
