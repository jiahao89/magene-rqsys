// 流水线 API 契约 schemas：对齐 openapi.yaml 的请求体与查询参数定义。
// 验证在服务端进行；源契约是 openapi.yaml，本文件是其 TypeScript 执行形式。
// 严格度与契约一致：不在 zod 中添加契约没有的约束，避免契约合法请求被拒。

import { z } from "zod";
import { IdempotencyKeySchema } from "./source.js";

// POST /api/sync/run 请求体
export const SyncRunRequestSchema = z.object({
  sourceId: z.uuid(),
  mode: z.enum(["full_pipeline", "source_only"]).default("full_pipeline"),
});

// PUT /api/requirements/{id}/owner 请求体
export const OwnerMappingUpdateSchema = z.object({
  feishuUserId: z.string().min(1),
  feishuIdType: z.enum(["open_id", "user_id", "union_id"]),
  tbUserId: z.string().nullable().optional(),
  tbDisplayName: z.string().nullable().optional(),
});

// PUT /api/requirements/{id}/collaborators 请求体（关联参与人多人设置）
export const RequirementCollaboratorSchema = z.strictObject({
  feishuUserId: z.string().trim().min(1).max(128),
  feishuIdType: z.enum(["open_id", "user_id", "union_id"]),
  name: z.string().trim().max(100).nullable().optional(),
});
export const CollaboratorsUpdateSchema = z.strictObject({
  collaborators: z.array(RequirementCollaboratorSchema).max(20),
});

// 通用分页参数（openapi: integer 1-100, default 25/50）
const LimitSchema = z.coerce.number().int().min(1).max(100);
const CursorSchema = z.string();

// GET /api/batches 查询参数
export const BatchListQuerySchema = z.object({
  status: z.enum(["running", "succeeded", "partial_failure", "failed"]).optional(),
  // 池作用域：集合接口显式传 pool，缺省 product（现有前端零改动）。
  pool: z.enum(["product", "group"]).default("product"),
  since: z.iso.datetime({ offset: true }).optional(),
  until: z.iso.datetime({ offset: true }).optional(),
  limit: LimitSchema.default(25),
  cursor: CursorSchema.optional(),
});

// GET /api/requirements 查询参数
export const RequirementListQuerySchema = z.object({
  q: z.string().max(200).optional(),
  executorName: z.string().trim().min(1).max(100).optional(),
  pullState: z.enum(["pending", "running", "synced", "failed"]).optional(),
  analysisState: z.enum(["pending", "running", "analyzed", "failed_retryable"]).optional(),
  ownerState: z.enum(["pending_mapping", "auto_mapped", "manually_mapped", "not_required"]).optional(),
  unassigned: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  pushState: z.enum(["pending", "running", "pushed", "failed"]).optional(),
  // 重复决策派生的处理状态筛选：active / suppressed（含 duplicate 与 ignored）。
  processingState: z.enum(["active", "suppressed"]).optional(),
  // PRD-40 (0038)：平台内 7 态业务处理状态筛选（单值、逗号分隔多值或分组别名）。
  workStatus: z.string().trim().min(1).max(200).optional(),
  // 优先级分诊视图（2026-11-06）：按生效优先级筛选；sort=priority_asc 时按 P0→P3 排序且不分页。
  priority: z.enum(["P0", "P1", "P2", "P3"]).optional(),
  // 0034：回收站视图（默认 false 排除已删除；true 时只返回本人删除的记录）。
  deleted: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  // 0034：「我的需求」别名（等价于 /api/requirements/mine，便于列表组件复用）。
  mine: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  // 5c-1 来源筛选：chat_paste = source_type='web_manual' 且 source_payload.intakeOrigin='chat_paste'；
  // base_form 为 5b 预留（当前无数据，筛选结果为空是正确行为）。
  source: z.enum(["teambition", "web_manual", "base_form", "chat_paste"]).optional(),
  sort: z.enum(["created_desc", "priority_asc"]).optional(),
  // 池作用域：缺省 product；集团池页面显式传 group。
  pool: z.enum(["product", "group"]).default("product"),
  batchId: z.uuid().optional(),
  since: z.iso.datetime({ offset: true }).optional(),
  until: z.iso.datetime({ offset: true }).optional(),
  limit: LimitSchema.default(25),
  cursor: CursorSchema.optional(),
});
// I3-2：CSV 导出复用列表筛选，但不接受分页及「我的/回收站」参数（导出仅支持需求池/集团池全集）。
export const RequirementExportQuerySchema = RequirementListQuerySchema.omit({ limit: true, cursor: true, mine: true, deleted: true });

// PRD-40 (0038)：PATCH /api/requirements/:id/work-status 请求体
export const WorkStatusUpdateSchema = z.strictObject({
  workStatus: z.enum(["pending_analysis", "analyzing", "deferred", "analysis_done", "in_development", "dev_done", "launched"]),
});

// P1 批量操作请求体（单次上限 50 条）
export const BatchRequirementIdsSchema = z.strictObject({
  requirementIds: z.array(z.uuid()).min(1).max(50),
});
export const BatchWorkStatusUpdateSchema = z.strictObject({
  requirementIds: z.array(z.uuid()).min(1).max(50),
  workStatus: z.enum(["pending_analysis", "analyzing", "deferred", "analysis_done", "in_development", "dev_done", "launched"]),
});
export const BatchOwnerUpdateSchema = z.strictObject({
  requirementIds: z.array(z.uuid()).min(1).max(50),
  feishuUserId: z.string().min(1),
  feishuIdType: z.enum(["open_id", "user_id", "union_id"]),
  tbDisplayName: z.string().nullable().optional(),
});

// PRD-40：GET /api/overview/metrics 查询参数
export const OverviewMetricsQuerySchema = z.object({
  pool: z.enum(["product", "group"]).default("product"),
  months: z.coerce.number().int().refine((v) => v === 6 || v === 12, { message: "months must be 6 or 12" }).default(6),
});


// GET /api/audit 查询参数（date-time 允许 "+08:00" 等偏移，offset: true 对齐 RFC 3339）
// PUT /api/ops/gates/:id — 人工确认上线 Gate（需证据）。
export const GateConfirmSchema = z.strictObject({
  confirmed: z.boolean(),
  evidence: z.string().trim().min(1).max(500).optional(),
});

// GET /api/ops/metrics — 运营指标窗口（天）。
export const OpsMetricsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
  /** 集团池运维看板显式传 group；缺省 product。 */
  pool: z.enum(["product", "group"]).default("product"),
});

// GET /api/ops/jobs — 只读运维视图：失败作业与卡住的运行中作业。
export const OpsJobsQuerySchema = z.object({
  limit: LimitSchema.default(50),
  /** 集团池作业显式传 group；缺省 product。 */
  pool: z.enum(["product", "group"]).default("product"),
});

export const AuditListQuerySchema = z.object({
  entityId: z.string().optional(),
  // 事件类型精确匹配（如 analysis.retry_requested）；只允许小写点分标识，避免任意文本进入查询。
  eventType: z.string().trim().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/).max(100).optional(),
  since: z.iso.datetime({ offset: true }).optional(),
  until: z.iso.datetime({ offset: true }).optional(),
  limit: LimitSchema.default(50),
});

// GET /api/feishu/users — keep directory search bounded and avoid logging user data.
export const FeishuUserSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
});

// 同步运行请求的 Idempotency-Key header（openapi: minLength 8, maxLength 128）
export const SyncIdempotencyHeaderSchema = IdempotencyKeySchema;

export type SyncRunRequest = z.infer<typeof SyncRunRequestSchema>;
export type OwnerMappingUpdate = z.infer<typeof OwnerMappingUpdateSchema>;
export type BatchListQuery = z.infer<typeof BatchListQuerySchema>;
// 0030：需求评估输入。用户补充的背景/目标/场景均可选；服务端只存非空字符串。
// 0030：PRD §4.10.3 的输入上限（背景 2,000 / 目标 1,000 / 场景 2,000）；三项均可不填。
export const RequirementAssessmentInputSchema = z.strictObject({
  background: z.string().trim().max(2000).optional(),
  goal: z.string().trim().max(1000).optional(),
  scenario: z.string().trim().max(2000).optional(),
});
export type RequirementAssessmentInput = z.infer<typeof RequirementAssessmentInputSchema>;
// 2026-11-21：PRD 提示词生成请求。investigationNotes 是 PM 回填的调研结论（0–8,000 字，可空）；
// assessmentId 可选：不传用最新成功评估，传了必须属于同一需求且成功。
export const PrdPromptRequestSchema = z.strictObject({
  assessmentId: z.string().uuid().optional(),
  investigationNotes: z.string().max(8000).default(""),
});
export type PrdPromptRequest = z.infer<typeof PrdPromptRequestSchema>;


export type RequirementListQuery = z.infer<typeof RequirementListQuerySchema>;
export type AuditListQuery = z.infer<typeof AuditListQuerySchema>;

// 外部链接只接受 http(s) 且不得包含用户名/密码凭据：z.string().url() 会放行
// javascript: / data: / file:// 以及 https://user:pass@host，与 base/form-sync.ts 口径对齐。
export const HttpUrlSchema = z.string().trim().max(500).refine((value) => {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:")
      && parsed.username === ""
      && parsed.password === "";
  } catch {
    return false;
  }
}, { message: "URL must be a valid http(s) address without embedded credentials" });

// V02-T04：Web 手工收录（web_manual）的固定渠道与创建请求校验。
// 必填仅标题/描述/渠道（PRD 3.2）；描述是单字段，四段提示是 UI 引导不是四个必填项。
export const REQUIREMENT_INTAKE_CHANNELS = ["销售", "售后", "电商", "运营/用研", "终端用户", "产品/研发/测试"] as const;
export const REQUIREMENT_INTAKE_TYPES = ["新增功能", "功能扩展", "体验优化", "性能优化", "质量修复", "安全合规", "成本效率", "技术治理"] as const;
export const RequirementIntakeSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(20_000),
  sourceChannel: z.enum(REQUIREMENT_INTAKE_CHANNELS),
  // V02-T05 可选精简上下文：未知留空，不自动补造；链接需 http(s) 且不带凭据形态。
  productModel: z.string().trim().max(100).nullish(),
  requirementType: z.enum(REQUIREMENT_INTAKE_TYPES).nullish(),
  constraintNotes: z.string().trim().max(2_000).nullish(),
  supplementUrl: HttpUrlSchema.nullish(),
  // V02-T06：受控词典模块（服务端对照已发布词典校验）与可选需求级负责人（D-12：人工分配首推通知被分配人）。
  intakeModule: z.string().trim().min(1).max(100).nullish(),
  // PRD-26：聊天粘贴路径的来源标记（落 source_payload，不改 source_type=web_manual）；现值只有这一个，
  // 5c 做来源徽标/筛选时读它。提出人只做展示，不参与负责人匹配，也不发通知。
  intakeOrigin: z.literal("chat_paste").optional(),
  proposerName: z.string().trim().min(1).max(100).nullish(),
  owner: z.strictObject({
    feishuUserId: z.string().trim().min(1).max(64),
    feishuIdType: z.enum(["open_id", "user_id", "union_id"]),
    tbDisplayName: z.string().trim().max(100).nullish(),
  }).nullish(),
});
// V02-T07/PRD-30：手工与多维表格编辑（web_manual/base_form）。全部字段可选（未传=保持不变，null=清空可选值）；
// 期望源版本做乐观并发；渠道/类型仍受固定枚举约束。
export const RequirementIntakeEditSchema = z.strictObject({
  expectedSourceVersion: z.number().int().min(1),
  title: z.string().trim().min(1).max(200).optional(),
  // 描述在创建时必填，编辑不能把它清空；未传=保持不变。
  description: z.string().trim().min(1).max(20_000).optional(),
  sourceChannel: z.enum(REQUIREMENT_INTAKE_CHANNELS).optional(),
  productModel: z.string().trim().max(100).nullish(),
  requirementType: z.enum(REQUIREMENT_INTAKE_TYPES).nullish(),
  constraintNotes: z.string().trim().max(2_000).nullish(),
  supplementUrl: HttpUrlSchema.nullish(),
});
// V02-T09：人工人群标签保存。多选（含明确空集=已确认空）；期望版本乐观并发。
export const AUDIENCE_LEVELS = ["L1", "L2", "L3", "L4", "L5", "L6"] as const;
export const AudienceUpdateSchema = z.strictObject({
  tags: z.array(z.enum(AUDIENCE_LEVELS)).max(6),
  expectedVersion: z.number().int().min(0),
});
// V02-T11：RICE Beta 草稿保存。未传字段=保持不变；null=清空；全部允许缺项（草稿）。
export const RiceDraftUpdateSchema = z.strictObject({
  reach: z.string().trim().max(500).nullish(),
  impact: z.string().trim().max(500).nullish(),
  confidence: z.string().trim().max(500).nullish(),
  effort: z.string().trim().max(500).nullish(),
  notes: z.string().trim().max(4_000).nullish(),
  expectedEditVersion: z.number().int().min(0),
});
// V02-T13：Kano 访谈资料导入（维护者受控入口）。未知字段显式 null/缺省，不补造。
export const KanoEvidenceImportSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  sourceUrl: HttpUrlSchema.nullish(),
  sourceSection: z.string().trim().max(200).nullish(),
  summary: z.string().trim().min(1).max(20_000),
  evidenceFragments: z.array(z.strictObject({ ref: z.string().trim().min(1).max(40), text: z.string().trim().min(1).max(2_000) })).max(200),
  coverageNotes: z.string().trim().max(4_000).nullish(),
  knownAudiences: z.array(z.enum(AUDIENCE_LEVELS)).max(6).default([]),
  knownScenes: z.string().trim().max(500).nullish(),
  interviewDate: z.string().trim().max(40).nullish(),
});
// V02-T14：手动触发 Kano 假设报告。资料版本必须是已批准且未标记 PII 的版本。
export const KanoRunRequestSchema = z.strictObject({
  evidenceVersion: z.number().int().min(1),
});

// V02-T25：重复处理决策（P1）。人工确认是唯一写入口；suspected 只提示、不压制。
export const DuplicateDecisionSchema = z.strictObject({
  decision: z.enum(["duplicate", "ignored", "confirmed_unique"]),
  canonicalRequirementId: z.uuid().nullish(),
  reason: z.string().trim().min(1).max(500),
  expectedVersion: z.number().int().min(0),
});
export const ClearDuplicateDecisionSchema = z.strictObject({
  expectedVersion: z.number().int().min(0),
});

// V02-T26：人工优先级覆盖（null=清除；清除时 reason 仍必填，用于审计留痕）。
export const PriorityOverrideUpdateSchema = z.strictObject({
  priority: z.enum(["P0", "P1", "P2", "P3"]).nullable(),
  reason: z.string().trim().min(1).max(500),
});
// V02-T26：分析补充上下文（null=清除；非空 1–4000 字，trim 后不得为空）。
export const AnalysisContextUpdateSchema = z.strictObject({
  context: z.string().trim().min(1).max(4_000).nullable(),
});
// 保存上下文后强制重跑分析：跳过“同源版本已分析”的幂等短路，并生成唯一 dedupe key。
export const RetryAnalysisRequestSchema = z.strictObject({
  force: z.boolean().optional(),
});
