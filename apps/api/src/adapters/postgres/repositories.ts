import type { Pool, PoolClient } from "pg";
import { stableHash, substantiveHash } from "../../sync/hashes.js";
import { countPiiFindings } from "../../analysis/contract.js";
import { randomUUID } from "node:crypto";
import type {
  AnalysisRunRecord, AuditEventRecord, BasePushRunRecord, BatchState, FunctionModuleEntry,
  ModuleDictionaryVersionRecord, PersonMappingRecord, PmSnapshotRecord,
  PipelineJobRecord, PipelineJobType, PriorityLevel, PriorityRuleVersionRecord,
  RequirementCollaborator, RequirementManualOwner, RequirementRecord, SourceConfigRecord, SourceSnapshotRecord, SyncBatchRecord, SyncItemAction,
  SyncItemRecord, SyncTrigger, AudienceLevel, RequirementScoreVersionRecord, BaseFormRequirementInput,
  SourcePool, SourceExecutorBinding } from "../../domain/persistence.js";
import { isWorkStatus, normalizeScheduleTime, type AnalysisState, type OwnerState, type PullState, type PushState, type WorkStatus } from "../../domain/workflow.js";
import { assertTransition, canTransition } from "../../domain/transitions.js";
import type { ResolvedSourceConfigUpdate } from "../../contracts/source.js";
import { DEFAULT_FUNCTION_MODULES, DEFAULT_TEAM_MEMBERS, mergeTeamBindings, type TeamMappingRow, type TeamPersonBindingInput, type TeamPersonRecord } from "../../domain/team-directory.js";
import { normalizeOwnerName } from "../../owner/mapping.js";
import type {
  AnalysisRunRepository, AuditEventInput, AuditEventRepository, BasePushRunRepository,
  ModuleDictionaryRepository, PersonMappingRepository, PmSnapshotRepository,
  PipelineJobRepository, PriorityRuleRepository, RequirementQueryRepository, OpsMetricsRepository, SystemFlagRepository,
  RequirementSearchCursor, SourceConfigRepository, SourceSnapshotRepository, SyncBatchRepository, SyncItemRepository, TeamDirectoryRepository,
  RequirementScoringRepository, RequirementDashboardStats, RequirementSourceCountsQuery,
} from "../../application/repositories.js";
import { encodeDeletedRequirementCursor, encodeRequirementCursor } from "../../application/requirement-cursor.js";
import { encodeBatchCursor } from "../../application/batch-cursor.js";
import { redactSafeDetails } from "../../audit/event.js";

export interface RequirementRowWrite {
  sourceConfigId: string;
  teambitionRequirementId: string;
  title: string;
  description: string | null;
  scope: string | null;
  acceptanceCriteria: string | null;
  proposerUserId: string | null;
  proposerName: string | null;
  /** 0031：集团池「关联产品的具体信息」映射；产品池为空映射时为 null。 */
  productModel?: string | null;
  executorUserId: string | null;
  executorName: string | null;
  statusId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  sourceUrl: string | null;
  uniqueId: number | null;
  attachmentRefs: string[];
  customFields: unknown[];
  payload: Record<string, unknown>;
  sourceHash: string;
  substantiveHash: string;
  sourceVersion: number;
  latestBatchId: string;
  snapshot?: { payload: Record<string, unknown>; isSubstantiveChange: boolean; capturedAt: string };
}

const manualOwner=(r:any):RequirementManualOwner|null=>r.manual_owner_feishu_user_id?{feishuUserId:r.manual_owner_feishu_user_id,feishuIdType:r.manual_owner_feishu_id_type,name:r.manual_owner_name??null,assignedBy:r.manual_owner_assigned_by??null,assignedAt:asDate(r.manual_owner_assigned_at)!,pushedFeishuUserId:r.manual_owner_pushed_feishu_user_id??null,assignmentVersion:Number(r.manual_owner_assignment_version??1)}:null;
const parseCollaborators=(raw:unknown):RequirementCollaborator[]=>Array.isArray(raw)?raw.filter((item):item is Record<string,unknown>=>Boolean(item)&&typeof item==="object"&&typeof (item as any).feishuUserId==="string"&&((item as any).feishuIdType==="open_id"||(item as any).feishuIdType==="user_id"||(item as any).feishuIdType==="union_id")).map((item)=>({feishuUserId:String(item.feishuUserId),feishuIdType:item.feishuIdType as RequirementCollaborator["feishuIdType"],name:typeof item.name==="string"&&item.name.trim()?item.name.trim():null})):[];
const resolution=(r:any)=>({decision:r.decision as "duplicate"|"ignored"|"confirmed_unique",reviewState:r.review_state as "suspected"|"confirmed",canonicalRequirementId:r.canonical_requirement_id??null,canonicalPlatformRequirementId:r.canonical_platform_requirement_id??null,canonicalTbRequirementId:r.canonical_tb_requirement_id??null,reason:r.reason??null,version:Number(r.version),decidedBy:r.decided_by,decidedAt:asDate(r.decided_at)??""});
const requirement=(r:any):RequirementRecord=>({id:r.id,platformRequirementId:r.platform_requirement_id,sourceType:r.source_type??"teambition",sourceChannel:r.source_channel??null,productModel:r.product_model??null,requirementType:r.requirement_type??null,constraintNotes:r.constraint_notes??null,supplementUrl:r.supplement_url??null,intakeModule:r.intake_module??null,audienceTags:Array.isArray(r.audience_tags)?r.audience_tags.filter((level:unknown): level is AudienceLevel=>typeof level==="string"&&["L1","L2","L3","L4","L5","L6"].includes(level as string)):[],audienceConfirmed:Boolean(r.audience_confirmed),audienceVersion:Number(r.audience_version??0),sourceConfigId:r.source_config_id,teambitionRequirementId:r.teambition_requirement_id,teambitionUniqueId:r.teambition_unique_id,title:r.title,description:r.description,scope:r.scope??null,acceptanceCriteria:r.acceptance_criteria??null,proposerUserId:r.proposer_user_id,proposerName:r.proposer_name,executorUserId:r.executor_user_id,executorName:r.executor_name,sourceStatusId:r.source_status_id,sourceCreatedAt:asDate(r.source_created_at),sourceUpdatedAt:asDate(r.source_updated_at),sourceUrl:r.source_url,attachmentRefs:Array.isArray(r.attachment_refs)?r.attachment_refs:[],sourceCustomFields:Array.isArray(r.source_custom_fields)?r.source_custom_fields:[],sourcePayload:r.source_payload??(typeof r.intake_origin==="string"&&r.intake_origin?{intakeOrigin:r.intake_origin}:{}),sourceHash:r.source_hash,substantiveHash:r.substantive_hash,sourceVersion:Number(r.source_version),latestBatchId:r.latest_batch_id,baseRecordId:r.base_record_id,lastPushedAt:asDate(r.last_pushed_at),pipeline:{pull:r.pull_state,analysis:r.analysis_state,owner:r.owner_state,push:r.push_state},manualOwner:manualOwner(r),collaborators:parseCollaborators(r.collaborators),lastPushedOwner:r.last_pushed_owner_feishu_user_id?{feishuUserId:r.last_pushed_owner_feishu_user_id,feishuIdType:r.last_pushed_owner_feishu_id_type}:null,duplicateOfRequirementId:r.duplicate_of_requirement_id??null,processingState:r.processing_state??"active",deletedAt:asDate(r.deleted_at??null),deletedBy:r.deleted_by??null,workStatus:isWorkStatus(r.work_status)?r.work_status:"pending_analysis",workStatusUpdatedAt:asDate(r.work_status_updated_at??null),sourceMissingSince:asDate(r.source_missing_since??null),priorityOverride:r.priority_override?{priority:r.priority_override,reason:String(r.priority_override_reason??""),actorId:String(r.priority_override_actor_id??""),at:asDate(r.priority_override_at)!}:null,currentScorePriority:r.current_score_priority??null,analysisContext:r.analysis_context_note?{note:String(r.analysis_context_note),updatedAt:asDate(r.analysis_context_updated_at)!,updatedBy:String(r.analysis_context_updated_by??"")}:null,firstSeenAt:asDate(r.first_seen_at)!,lastSeenAt:asDate(r.last_seen_at)!,createdAt:asDate(r.created_at)!,updatedAt:asDate(r.updated_at)!});
// 列表/导出精简列投影：跳过大体积 source_payload / source_custom_fields / attachment_refs / scope / acceptance_criteria，
// 仅投影 intakeOrigin 供来源徽标与筛选使用（详情接口仍通过 get() 读取完整行）。
const REQUIREMENT_LIST_COLUMNS="r.id,r.platform_requirement_id,r.source_type,r.source_channel,r.product_model,r.requirement_type,r.constraint_notes,r.supplement_url,r.intake_module,r.audience_tags,r.audience_confirmed,r.audience_version,r.source_config_id,r.teambition_requirement_id,r.teambition_unique_id,r.title,r.description,r.proposer_user_id,r.proposer_name,r.executor_user_id,r.executor_name,r.source_status_id,r.source_created_at,r.source_updated_at,r.source_url,r.source_hash,r.substantive_hash,r.source_version,r.latest_batch_id,r.base_record_id,r.last_pushed_at,r.pull_state,r.analysis_state,r.owner_state,r.push_state,r.manual_owner_feishu_user_id,r.manual_owner_feishu_id_type,r.manual_owner_name,r.manual_owner_assigned_by,r.manual_owner_assigned_at,r.manual_owner_pushed_feishu_user_id,r.manual_owner_assignment_version,r.collaborators,r.last_pushed_owner_feishu_user_id,r.last_pushed_owner_feishu_id_type,r.duplicate_of_requirement_id,r.processing_state,r.deleted_at,r.deleted_by,r.work_status,r.work_status_updated_at,r.source_missing_since,r.priority_override,r.priority_override_reason,r.priority_override_actor_id,r.priority_override_at,r.analysis_context_note,r.analysis_context_updated_at,r.analysis_context_updated_by,r.first_seen_at,r.last_seen_at,r.created_at,r.updated_at,r.source_payload->>'intakeOrigin' AS intake_origin";

const asDate=(v:Date|string|null):string|null=>v===null?null:new Date(v).toISOString();
/** PRD-40：生成最近 N 个 Asia/Shanghai 自然月键（YYYY-MM 升序），保证无数据月份补 0。 */
function recentShanghaiMonths(now:Date,months:number):string[]{
  const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit"});
  const parts=fmt.formatToParts(now);
  let year=Number(parts.find((p)=>p.type==="year")?.value??now.getUTCFullYear());
  let month=Number(parts.find((p)=>p.type==="month")?.value??now.getUTCMonth()+1);
  const out:string[]=[];
  for(let i=0;i<months;i+=1){
    out.unshift(`${year}-${String(month).padStart(2,"0")}`);
    month-=1;
    if(month<1){month=12;year-=1;}
  }
  return out;
}
/** 转义 ILIKE 通配符：用户输入的 % / _ / \ 按字面匹配（LIKE 默认转义符是反斜杠）。 */
function escapeIlikePattern(value:string):string{return value.replace(/[\\%_]/g,(ch)=>`\\${ch}`);}
function kanoRun(r:any):import("../../domain/persistence.js").KanoRunRecord{return{id:String(r.id),requirementId:String(r.requirement_id),runVersion:Number(r.run_version),status:r.status,sourceVersion:Number(r.source_version),audienceSnapshot:{tags:Array.isArray(r.audience_snapshot?.tags)?r.audience_snapshot.tags:[],confirmed:Boolean(r.audience_snapshot?.confirmed)},evidenceVersion:Number(r.evidence_version),promptVersion:r.prompt_version,model:r.model??null,result:r.result??null,safeErrorCode:r.safe_error_code??null,safeErrorSummary:r.safe_error_summary??null,createdBy:r.created_by??"",createdAt:(r.created_at instanceof Date?r.created_at.toISOString():String(r.created_at)),completedAt:r.completed_at?(r.completed_at instanceof Date?r.completed_at.toISOString():String(r.completed_at)):null};}
function kanoEvidence(r:any):import("../../domain/persistence.js").KanoEvidenceVersion{return{id:String(r.id),version:Number(r.version),title:r.title,sourceUrl:r.source_url??null,sourceSection:r.source_section??null,summary:r.summary,evidenceFragments:Array.isArray(r.evidence_fragments)?r.evidence_fragments:[],coverageNotes:r.coverage_notes??null,knownAudiences:Array.isArray(r.known_audiences)?r.known_audiences:[],knownScenes:r.known_scenes??null,interviewDate:r.interview_date??null,status:r.status,piiFlagged:Boolean(r.pii_flagged),createdBy:r.created_by??"",createdAt:(r.created_at instanceof Date?r.created_at.toISOString():String(r.created_at)),approvedBy:r.approved_by??null,approvedAt:r.approved_at?(r.approved_at instanceof Date?r.approved_at.toISOString():String(r.approved_at)):null};}
function pgIntArray(values: number[] | null | undefined): string | null {
  return values ? `{${values.join(",")}}` : null;
}
const sourceConfig=(r:any):SourceConfigRecord=>({id:r.id,provider:r.provider,pool:(r.pool==="group"?"group":"product") as SourcePool,executorAllowlist:Array.isArray(r.executor_allowlist)?r.executor_allowlist.filter((e:any)=>e&&typeof e.userId==="string"&&typeof e.name==="string").map((e:any):SourceExecutorBinding=>({userId:String(e.userId),name:String(e.name)})):[],externalProjectId:r.external_project_id,externalProjectName:r.external_project_name,requirementTypeId:r.requirement_type_id,enabled:r.enabled,scheduleEnabled:r.schedule_enabled,scheduleWeekday:r.schedule_weekday,scheduleWeekdays:Array.isArray(r.schedule_weekdays)?r.schedule_weekdays.map(Number):(r.schedule_weekday?[Number(r.schedule_weekday)]:null),scheduleLocalTime:normalizeScheduleTime(r.schedule_local_time),scheduleTimezone:r.schedule_timezone,ownerNames:r.owner_names,fieldMap:r.field_map,createdAt:asDate(r.created_at)!,updatedAt:asDate(r.updated_at)!});
const batch=(r:any):SyncBatchRecord=>({id:r.id,sourceConfigId:r.source_config_id,triggerType:r.trigger_type,actorId:r.actor_id,idempotencyKey:r.idempotency_key,status:r.status,startedAt:asDate(r.started_at)!,completedAt:asDate(r.completed_at),totalCount:r.total_count,succeededCount:r.succeeded_count,failedCount:r.failed_count,filteredCount:Number(r.filtered_count??0),errorSummary:r.error_summary,createdAt:asDate(r.created_at)!});
const item=(r:any):SyncItemRecord=>({id:r.id,batchId:r.batch_id,requirementId:r.requirement_id,teambitionRequirementId:r.teambition_requirement_id,action:r.action,status:r.status,errorCode:r.error_code,errorDetail:r.error_detail,startedAt:asDate(r.started_at)!,completedAt:asDate(r.completed_at)});
const snapshot=(r:any):SourceSnapshotRecord=>({id:r.id,requirementId:r.requirement_id,sourceVersion:r.source_version,sourceHash:r.source_hash,substantiveHash:r.substantive_hash,payload:r.payload,isSubstantiveChange:r.is_substantive_change,capturedAt:asDate(r.captured_at)!});
const analysis=(r:any):AnalysisRunRecord=>({id:r.id,requirementId:r.requirement_id,sourceVersion:r.source_version,analysisVersion:r.analysis_version,status:r.status,moduleSuggestion:r.module_suggestion,confidence:r.confidence,confidenceReason:r.confidence_reason,priority:r.priority,structuredResult:r.structured_result,provider:r.provider,model:r.model,promptVersion:r.prompt_version,moduleDictionaryVersion:r.module_dictionary_version,priorityRuleVersionId:r.priority_rule_version_id,safeErrorCode:r.safe_error_code,safeErrorSummary:r.safe_error_summary,startedAt:asDate(r.started_at)!,completedAt:asDate(r.completed_at)});
const mapping=(r:any):PersonMappingRecord=>({id:r.id,sourceConfigId:r.source_config_id,teambitionUserId:r.teambition_user_id,teambitionDisplayName:r.teambition_display_name,normalizedName:r.normalized_name,feishuUserId:r.feishu_user_id,feishuIdType:r.feishu_id_type,matchMethod:r.match_method,active:r.active,createdBy:r.created_by,createdAt:asDate(r.created_at)!,updatedAt:asDate(r.updated_at)!});
const pmSnapshot=(r:any):PmSnapshotRecord=>({id:r.id,requirementId:r.requirement_id,sourceVersion:r.source_version,baseRecordId:r.base_record_id,pmValues:r.pm_values,capturedAt:asDate(r.captured_at)!});
const basePush=(r:any):BasePushRunRecord=>({id:r.id,requirementId:r.requirement_id,sourceVersion:r.source_version,pushVersion:r.push_version,status:r.status,idempotencyKey:r.idempotency_key,baseRecordId:r.base_record_id,safeErrorCode:r.safe_error_code,safeErrorSummary:r.safe_error_summary,startedAt:asDate(r.started_at)!,completedAt:asDate(r.completed_at)});
const job=(r:any):PipelineJobRecord=>({id:r.id,jobType:r.job_type,dedupeKey:r.dedupe_key,payload:r.payload,status:r.status,attemptCount:r.attempt_count,maxAttempts:r.max_attempts,availableAt:asDate(r.available_at)!,lockedUntil:asDate(r.locked_until),lastErrorCode:r.last_error_code,lastErrorSummary:r.last_error_summary,createdAt:asDate(r.created_at)!,updatedAt:asDate(r.updated_at)!});
const audit=(r:any):AuditEventRecord=>({id:r.id,actorId:r.actor_id,eventType:r.event_type,entityType:r.entity_type,entityId:r.entity_id,result:r.result,safeDetails:r.safe_details,occurredAt:asDate(r.occurred_at)!});
const dictionary=(r:any):ModuleDictionaryVersionRecord=>({version:r.version,status:r.status,entries:r.entries,createdBy:r.created_by,createdAt:asDate(r.created_at)!,publishedAt:asDate(r.published_at)});
const priorityRule=(r:any):PriorityRuleVersionRecord=>({id:r.id,version:r.version,status:r.status,rules:r.rules,validationEvidence:r.validation_evidence,createdBy:r.created_by,createdAt:asDate(r.created_at)!,publishedAt:asDate(r.published_at)});

async function appendAuditInTransaction(client:PoolClient,event:AuditEventInput,entityId:string){
	await client.query("INSERT INTO audit_events(id,actor_id,event_type,entity_type,entity_id,result,safe_details,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[event.id,event.actorId,event.eventType,event.entityType,entityId,event.result,redactSafeDetails(event.safeDetails),event.occurredAt]);
}
// 0034：我的需求 / 删除权限的负责人归属判定（search / mineCounts / markDeleted 共用）：
// 1. 人工负责人优先（manual_owner_feishu_user_id IS NOT NULL）；
// 2. 否则按 TB 执行人 user_id 查活跃 person_mappings（存在活跃行时以此为准，要求目标唯一）；
// 3. 按 TB user_id 无活跃行（如仅在人员页通过 unique_name 绑定）时回落规范化执行人姓名匹配。
function ownerMatchSql(ownerParam:string):string{
	const normExpr="lower(regexp_replace(btrim(r.executor_name),'\\s+',' ','g'))";
	const tbActive="pm.source_config_id=r.source_config_id AND pm.active AND r.executor_user_id IS NOT NULL AND pm.teambition_user_id=r.executor_user_id";
	const nameActive=`pm.source_config_id=r.source_config_id AND pm.active AND r.executor_name IS NOT NULL AND pm.normalized_name=${normExpr}`;
	const uniqueTarget=(cond:string)=>`(EXISTS (SELECT 1 FROM person_mappings pm WHERE ${cond} AND pm.feishu_user_id=${ownerParam}::text AND pm.feishu_id_type='user_id') AND (SELECT count(DISTINCT pm.feishu_user_id||'|'||pm.feishu_id_type) FROM person_mappings pm WHERE ${cond})=1)`;
	return `CASE WHEN r.manual_owner_feishu_user_id IS NOT NULL THEN (r.manual_owner_feishu_user_id=${ownerParam}::text AND r.manual_owner_feishu_id_type='user_id') WHEN EXISTS (SELECT 1 FROM person_mappings pm WHERE ${tbActive}) THEN ${uniqueTarget(tbActive)} ELSE ${uniqueTarget(nameActive)} END`;
}
/** PR-20：与「我的需求」ownerMatchSql 严格同口径的有效负责人展示名表达式（仅可唯一解析到飞书 user_id 时非空）。 */
function effectiveOwnerNameSql(alias="r"):string{
	const normExpr=`lower(regexp_replace(btrim(${alias}.executor_name),'\\s+',' ','g'))`;
	const tbActive=`pm.source_config_id=${alias}.source_config_id AND pm.active AND ${alias}.executor_user_id IS NOT NULL AND pm.teambition_user_id=${alias}.executor_user_id`;
	const nameActive=`pm.source_config_id=${alias}.source_config_id AND pm.active AND ${alias}.executor_name IS NOT NULL AND pm.normalized_name=${normExpr}`;
	const uniqueUser=(cond:string)=>`(SELECT count(DISTINCT pm.feishu_user_id||'|'||pm.feishu_id_type) FROM person_mappings pm WHERE ${cond})=1 AND EXISTS (SELECT 1 FROM person_mappings pm WHERE ${cond} AND pm.feishu_id_type='user_id')`;
	const mappedName=(cond:string)=>`COALESCE((SELECT NULLIF(btrim(pm.teambition_display_name),'') FROM person_mappings pm WHERE ${cond} AND pm.feishu_id_type='user_id' ORDER BY pm.updated_at DESC LIMIT 1), NULLIF(btrim(${alias}.executor_name),''), (SELECT pm.feishu_user_id FROM person_mappings pm WHERE ${cond} AND pm.feishu_id_type='user_id' ORDER BY pm.updated_at DESC LIMIT 1))`;
	return `CASE WHEN ${alias}.manual_owner_feishu_user_id IS NOT NULL THEN CASE WHEN ${alias}.manual_owner_feishu_id_type='user_id' THEN COALESCE(NULLIF(btrim(${alias}.manual_owner_name),''), ${alias}.manual_owner_feishu_user_id) ELSE NULL END WHEN EXISTS (SELECT 1 FROM person_mappings pm WHERE ${tbActive}) THEN CASE WHEN ${uniqueUser(tbActive)} THEN ${mappedName(tbActive)} ELSE NULL END WHEN EXISTS (SELECT 1 FROM person_mappings pm WHERE ${nameActive}) THEN CASE WHEN ${uniqueUser(nameActive)} THEN ${mappedName(nameActive)} ELSE NULL END ELSE NULL END`;
}
function executorNameFilterSql(param:string):string{
	return `(lower(btrim(COALESCE(NULLIF(btrim(r.manual_owner_name),''), r.executor_name)))=lower(btrim(${param})) OR lower(btrim(r.executor_name))=lower(btrim(${param})))`;
}
function processingStateFilterSql(param:string):string{
	return `((${param}::text='active' AND r.processing_state='active') OR (${param}::text='suppressed' AND r.processing_state<>'active') OR r.processing_state=${param}::text)`;
}
function poolFilterSql(param:string):string{
	return `((${param}::text='product' AND (r.source_config_id IS NULL OR sc.pool='product')) OR (${param}::text='group' AND sc.pool='group'))`;
}
function sourceFilterSql(param:string):string{
	return `((${param}::text='teambition' AND r.source_type='teambition') OR (${param}::text='web_manual' AND r.source_type='web_manual' AND COALESCE(r.source_payload->>'intakeOrigin','')<>'chat_paste') OR (${param}::text='base_form' AND r.source_type='base_form') OR (${param}::text='chat_paste' AND r.source_type='web_manual' AND r.source_payload->>'intakeOrigin'='chat_paste'))`;
}
function deletedFilterSql(param:string):string{
	return `((${param}::boolean AND r.deleted_at IS NOT NULL) OR (NOT ${param}::boolean AND r.deleted_at IS NULL))`;
}
function isPgUniqueViolation(error:unknown,constraint?:string):boolean{
	let current=error;
	const seen=new Set<object>();
	for(let depth=0;depth<6&&typeof current==="object"&&current!==null&&!seen.has(current);depth+=1){
		seen.add(current);
		const candidate=current as{code?:unknown;constraint?:unknown;cause?:unknown;originalError?:unknown};
		if(candidate.code==="23505"&&(!constraint||!candidate.constraint||candidate.constraint===constraint))return true;
		current=candidate.cause??candidate.originalError;
	}
	return false;
}
const REQUIREMENT_LOCK_TTL_MS=60_000;
const REQUIREMENT_LOCK_RENEW_MS=20_000;
const REQUIREMENT_LOCK_WAIT_TIMEOUT_MS=30_000;
// 0034/M7：审计 safeDetails 的 pool 与 HTTP 层同口径（无来源=产品池）。
async function sourcePoolInTransaction(client:PoolClient,sourceConfigId:string|null):Promise<"product"|"group">{
	if(!sourceConfigId)return "product";
	const{rows}=await client.query("SELECT pool FROM source_configs WHERE id=$1",[sourceConfigId]);
	return rows[0]?.pool==="group"?"group":"product";
}
export class ActiveBatchConflict extends Error{constructor(){super("An active batch already exists for this source");this.name="ActiveBatchConflict";}}
export class PostgresSourceConfigRepository implements SourceConfigRepository{
  constructor(private readonly pool:Pool){}
  async list(){const{rows}=await this.pool.query("SELECT * FROM source_configs ORDER BY created_at,id");return rows.map(sourceConfig);}
  async get(id:string){const{rows}=await this.pool.query("SELECT * FROM source_configs WHERE id=$1",[id]);return rows[0]?sourceConfig(rows[0]):null;}
  async update(id:string,u:ResolvedSourceConfigUpdate,auditEvent?:AuditEventInput){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const{rows}=await c.query("UPDATE source_configs SET external_project_id=$2,external_project_name=$3,requirement_type_id=$4,enabled=$5,schedule_enabled=$6,schedule_weekday=$7,schedule_weekdays=$8::smallint[],schedule_local_time=$9,schedule_timezone=$10,owner_names=$11,field_map=$12,executor_allowlist=$13::jsonb,updated_at=now() WHERE id=$1 RETURNING *",[id,u.projectId,u.projectName,u.requirementTypeId,u.enabled,u.schedule.enabled,u.schedule.weekday,pgIntArray(u.schedule.weekdays),u.schedule.time,u.schedule.timezone,JSON.stringify(u.ownerNames),JSON.stringify(u.fieldMap),JSON.stringify(u.executorAllowlist??[])]);
      if(rows[0]&&auditEvent)await appendAuditInTransaction(c,auditEvent,id);
      await c.query("COMMIT");
      return rows[0]?sourceConfig(rows[0]):null;
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async create(p:ResolvedSourceConfigUpdate & {auditEvent?:AuditEventInput}):Promise<SourceConfigRecord>{
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const{rows}=await c.query("INSERT INTO source_configs(id,pool,external_project_id,external_project_name,requirement_type_id,enabled,schedule_enabled,schedule_weekday,schedule_weekdays,schedule_local_time,schedule_timezone,owner_names,field_map,executor_allowlist) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *",[randomUUID(),p.pool??"product",p.projectId,p.projectName,p.requirementTypeId,p.enabled,p.schedule.enabled,p.schedule.weekday,pgIntArray(p.schedule.weekdays),p.schedule.time,p.schedule.timezone,JSON.stringify(p.ownerNames),JSON.stringify(p.fieldMap),JSON.stringify(p.executorAllowlist??[])]);
      if(p.auditEvent)await appendAuditInTransaction(c,p.auditEvent,String(rows[0].id));
      await c.query("COMMIT");
      return sourceConfig(rows[0]);
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
}
export class PostgresSyncBatchRepository implements SyncBatchRepository{constructor(private readonly pool:Pool){}async reopen(id:string){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const row=await c.query("SELECT source_config_id FROM sync_batches WHERE id=$1 FOR UPDATE",[id]);
      if(!row.rows[0]){await c.query("COMMIT");return null;}
      // 与 create() 使用同一把来源级锁，并在锁内确认没有其它 running 批次，
      // 否则重排窗口会让同一来源出现两个 running 批次。
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) IS NULL AS lock_acquired",[String(row.rows[0].source_config_id)]);
      const active=await c.query("SELECT 1 FROM sync_batches WHERE source_config_id=$1 AND status='running' AND id<>$2 LIMIT 1",[row.rows[0].source_config_id,id]);
      if(active.rowCount){await c.query("COMMIT");return null;}
      const{rows}=await c.query("UPDATE sync_batches SET status='running',completed_at=NULL WHERE id=$1 AND status IN ('partial_failure','failed') RETURNING *",[id]);
      await c.query("COMMIT");
      return rows[0]?batch(rows[0]):null;
    }catch(error){try{await c.query("ROLLBACK");}catch{/* 连接失效由 release 兜底 */}throw error;}finally{c.release();}
  }
  async create(p:{sourceConfigId:string;triggerType:SyncTrigger;actorId:string|null;idempotencyKey:string;startedAt:string}){const c=await this.pool.connect();try{await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) IS NULL AS lock_acquired",[p.sourceConfigId]);const existing=await c.query("SELECT * FROM sync_batches WHERE source_config_id=$1 AND idempotency_key=$2",[p.sourceConfigId,p.idempotencyKey]);if(existing.rows[0]){await c.query("COMMIT");return batch(existing.rows[0]);}const active=await c.query("SELECT 1 FROM sync_batches WHERE source_config_id=$1 AND status='running' LIMIT 1",[p.sourceConfigId]);if(active.rowCount)throw new ActiveBatchConflict();const{rows}=await c.query("INSERT INTO sync_batches(id,source_config_id,trigger_type,actor_id,idempotency_key,started_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[randomUUID(),p.sourceConfigId,p.triggerType,p.actorId,p.idempotencyKey,p.startedAt]);await c.query("COMMIT");return batch(rows[0]);}catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}}async get(id:string){const{rows}=await this.pool.query("SELECT * FROM sync_batches WHERE id=$1",[id]);return rows[0]?batch(rows[0]):null;}async findByIdempotencyKey(s:string,k:string){const{rows}=await this.pool.query("SELECT * FROM sync_batches WHERE source_config_id=$1 AND idempotency_key=$2",[s,k]);return rows[0]?batch(rows[0]):null;}async list(q:{status?:BatchState;pool?:SourcePool;since?:string;until?:string;limit:number;cursor?:{startedAt:string;id:string}}){const{rows}=await this.pool.query("SELECT b.* FROM sync_batches b WHERE ($1::text IS NULL OR b.status=$1) AND ($2::timestamptz IS NULL OR b.started_at >= $2) AND ($3::timestamptz IS NULL OR b.started_at <= $3) AND ($4::timestamptz IS NULL OR (date_trunc('milliseconds', b.started_at AT TIME ZONE 'UTC'),b.id)<(date_trunc('milliseconds',$4::timestamptz AT TIME ZONE 'UTC'),$5::uuid)) AND EXISTS (SELECT 1 FROM source_configs sc WHERE sc.id=b.source_config_id AND sc.pool=$7::text) ORDER BY date_trunc('milliseconds', b.started_at AT TIME ZONE 'UTC') DESC,b.id DESC LIMIT $6",[q.status??null,q.since??null,q.until??null,q.cursor?.startedAt??null,q.cursor?.id??null,q.limit+1,q.pool??"product"]);const more=rows.length>q.limit,page=rows.slice(0,q.limit);return{items:page.map(batch),nextCursor:more?encodeBatchCursor({startedAt:asDate(page.at(-1)!.started_at)!,id:String(page.at(-1)!.id)}):null};}async complete(id:string,r:{status:BatchState;totalCount:number;succeededCount:number;failedCount:number;filteredCount?:number;errorSummary:string|null;completedAt:string}){const{rows}=await this.pool.query("UPDATE sync_batches SET status=$2,total_count=$3,succeeded_count=$4,failed_count=$5,error_summary=$6,completed_at=$7,filtered_count=$8 WHERE id=$1 RETURNING *",[id,r.status,r.totalCount,r.succeededCount,r.failedCount,r.errorSummary,r.completedAt,r.filteredCount??0]);return rows[0]?batch(rows[0]):null;}
}
export class PostgresSyncItemRepository implements SyncItemRepository{constructor(private readonly pool:Pool){}async upsert(p:{batchId:string;requirementId:string|null;teambitionRequirementId:string;action:SyncItemAction;status:"succeeded"|"failed";errorCode?:string;errorDetail?:string;startedAt:string;completedAt:string}){const{rows}=await this.pool.query("INSERT INTO sync_items(id,batch_id,requirement_id,teambition_requirement_id,action,status,error_code,error_detail,started_at,completed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(batch_id,teambition_requirement_id) DO UPDATE SET requirement_id=excluded.requirement_id,action=excluded.action,status=excluded.status,error_code=excluded.error_code,error_detail=excluded.error_detail,started_at=excluded.started_at,completed_at=excluded.completed_at /* A retry records its most recent orchestrator-measured start. */ RETURNING *",[randomUUID(),p.batchId,p.requirementId,p.teambitionRequirementId,p.action,p.status,p.errorCode??null,p.errorDetail??null,p.startedAt,p.completedAt]);return item(rows[0]);}async get(id:string){const{rows}=await this.pool.query("SELECT * FROM sync_items WHERE id=$1",[id]);return rows[0]?item(rows[0]):null;}async listByBatch(id:string){const{rows}=await this.pool.query("SELECT * FROM sync_items WHERE batch_id=$1 ORDER BY started_at,id",[id]);return rows.map(item);}}
export class PostgresSourceSnapshotRepository implements SourceSnapshotRepository{constructor(private readonly pool:Pool){}async append(p:{requirementId:string;sourceVersion:number;sourceHash:string;substantiveHash:string;payload:Record<string,unknown>;isSubstantiveChange:boolean;capturedAt:string}){const{rows}=await this.pool.query("INSERT INTO source_snapshots(id,requirement_id,source_version,source_hash,substantive_hash,payload,is_substantive_change,captured_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(requirement_id,source_version) DO NOTHING RETURNING *",[randomUUID(),p.requirementId,p.sourceVersion,p.sourceHash,p.substantiveHash,p.payload,p.isSubstantiveChange,p.capturedAt]);if(rows[0])return snapshot(rows[0]);const q=await this.pool.query("SELECT * FROM source_snapshots WHERE requirement_id=$1 AND source_version=$2",[p.requirementId,p.sourceVersion]);return snapshot(q.rows[0]);}async latest(id:string){const{rows}=await this.pool.query("SELECT * FROM source_snapshots WHERE requirement_id=$1 ORDER BY source_version DESC LIMIT 1",[id]);return rows[0]?snapshot(rows[0]):null;}async getAtVersion(id:string,version:number){const{rows}=await this.pool.query("SELECT * FROM source_snapshots WHERE requirement_id=$1 AND source_version=$2",[id,version]);return rows[0]?snapshot(rows[0]):null;}}
export class PostgresRequirementRepository implements RequirementQueryRepository{private readonly localLocks=new Map<string,Promise<void>>();constructor(private readonly pool:Pool){}async upsertRequirement(sourceConfigId:string,externalId:string,d:RequirementRowWrite){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    const lookup="SELECT id,platform_requirement_id,source_version,source_hash,executor_user_id,executor_name,deleted_at FROM requirements WHERE source_config_id=$1 AND teambition_requirement_id=$2 FOR UPDATE";
    let q=await c.query(lookup,[sourceConfigId,externalId]);
    let old=q.rows[0];
    if(!old?.platform_requirement_id){
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) IS NULL AS lock_acquired",["rqsys:platform-requirement-id"]);
      q=await c.query(lookup,[sourceConfigId,externalId]);
      old=q.rows[0];
    }
    // 0034：已逻辑删除的需求整条跳过——不更新源字段、不重置分析/推送、不清删除标记（防同步复活）。
    if(old?.deleted_at){
      await c.query("COMMIT");
      return{id:String(old.id),created:false,sourceVersion:Number(old.source_version),sourceHash:String(old.source_hash),substantiveHash:String(d.substantiveHash)};
    }
    const created=!old,id=old?.id??randomUUID(),hash=d.sourceHash,version=created?1:Number(old.source_version)+(old.source_hash===hash?0:1);
    let platformRequirementId=old?.platform_requirement_id;
    if(!platformRequirementId){
      // 0031：全局单调序列，跨池唯一、删除后不回收（nextval 自带并发原子性，不再需要 MAX+1 扫描）。
      const next=await c.query("SELECT nextval('requirement_platform_id_seq') AS next_number");
      platformRequirementId=`RQ-${String(next.rows[0].next_number).padStart(6,"0")}`;
    }
    const sourceChanged=created||old.source_hash!==hash;
    const values=[id,sourceConfigId,externalId,d.uniqueId,d.title,d.description,d.scope,d.acceptanceCriteria,d.proposerUserId,d.proposerName,d.executorUserId,d.executorName,d.statusId,d.createdAt,d.updatedAt,d.sourceUrl,JSON.stringify(d.attachmentRefs),JSON.stringify(d.customFields),JSON.stringify(d.payload),hash,d.substantiveHash,version,d.latestBatchId,platformRequirementId,d.productModel??null];
    const saved=await c.query("INSERT INTO requirements(id,source_config_id,teambition_requirement_id,teambition_unique_id,title,description,scope,acceptance_criteria,proposer_user_id,proposer_name,executor_user_id,executor_name,source_status_id,source_created_at,source_updated_at,source_url,attachment_refs,source_custom_fields,source_payload,source_hash,substantive_hash,source_version,latest_batch_id,platform_requirement_id,product_model,pull_state,analysis_state,owner_state,push_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,'synced','pending','pending_mapping','pending') ON CONFLICT(source_config_id,teambition_requirement_id) DO UPDATE SET teambition_unique_id=excluded.teambition_unique_id,title=excluded.title,description=excluded.description,scope=excluded.scope,acceptance_criteria=excluded.acceptance_criteria,proposer_user_id=excluded.proposer_user_id,proposer_name=excluded.proposer_name,executor_user_id=excluded.executor_user_id,executor_name=excluded.executor_name,source_status_id=excluded.source_status_id,source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_url=excluded.source_url,attachment_refs=excluded.attachment_refs,source_custom_fields=excluded.source_custom_fields,source_payload=excluded.source_payload,source_hash=excluded.source_hash,substantive_hash=excluded.substantive_hash,source_version=excluded.source_version,latest_batch_id=excluded.latest_batch_id,product_model=excluded.product_model,pull_state='synced',analysis_state=CASE WHEN requirements.substantive_hash IS DISTINCT FROM excluded.substantive_hash THEN 'pending' ELSE requirements.analysis_state END,owner_state=CASE WHEN requirements.owner_state='manually_mapped' AND requirements.manual_owner_feishu_user_id IS NOT NULL THEN 'manually_mapped' WHEN requirements.executor_user_id IS DISTINCT FROM excluded.executor_user_id OR (requirements.executor_user_id IS NULL AND excluded.executor_user_id IS NULL AND requirements.executor_name IS DISTINCT FROM excluded.executor_name) THEN 'pending_mapping' ELSE requirements.owner_state END,push_state=CASE WHEN requirements.source_hash IS DISTINCT FROM excluded.source_hash THEN 'pending' ELSE requirements.push_state END,source_missing_since=NULL,last_seen_at=now(),updated_at=now() RETURNING id",values);
    const savedId=String(saved.rows[0].id);
    if(sourceChanged&&d.snapshot){
      await c.query("INSERT INTO source_snapshots(id,requirement_id,source_version,source_hash,substantive_hash,payload,is_substantive_change,captured_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(requirement_id,source_version) DO NOTHING",[randomUUID(),savedId,version,hash,d.substantiveHash,JSON.stringify(d.snapshot.payload),d.snapshot.isSubstantiveChange,d.snapshot.capturedAt]);
    }
    await c.query("COMMIT");
    return{id:savedId,created,sourceVersion:version,sourceHash:hash,substantiveHash:d.substantiveHash};
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
// V02-T02/T04：手工收录（web_manual）。需求、首个来源快照、幂等回执与首分析作业在同一事务提交；
// 失败整体回滚，不留"已收录却永久无任务"的半条需求。编号与 TB 导入复用同一事务锁分配器。
// V02-T07/PRD-30：手工与多维表格编辑（web_manual/base_form）。一个事务内完成：回执幂等判定 → 行锁版本比对 →
// 实质/元数据分流（实质=标题/描述/产品/边界：新版本+快照+审计+分析任务+推送重置；
// 元数据=渠道/链接/类型：仅更新投影并入队非实质推送）；无变化不新建版本。
// base_form 编辑只改平台侧、不回写收集表；source_payload 原样保留（含 formRecordId 与原始表单投影）用于溯源。
async updateManualRequirement(p:{requirementId:string;expectedSourceVersion:number;idempotencyKey:string;actorId:string;requestHash:string;title?:string;description?:string;sourceChannel?:string;productModel?:string|null;requirementType?:string|null;constraintNotes?:string|null;supplementUrl?:string|null;}){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    // 先查回执：同键跨需求复用立即返回 key_conflict，不先抢无关需求的行锁；并发竞态由下方 23505 兜底。
    const preReceipt=await c.query("SELECT requirement_id,request_hash,outcome,substantive_changed,source_version FROM requirement_edit_receipts WHERE idempotency_key=$1",[p.idempotencyKey]);
    if(preReceipt.rows[0]){
      const hit=preReceipt.rows[0];
      await c.query("COMMIT");
      if(String(hit.requirement_id)!==p.requirementId||String(hit.request_hash)!==p.requestHash) return{outcome:"key_conflict" as const};
      return{outcome:"replay" as const,sourceVersion:Number(hit.source_version),substantiveChanged:Boolean(hit.substantive_changed)};
    }
    const row=(await c.query("SELECT id,source_type,source_version,title,description,source_channel,product_model,requirement_type,constraint_notes,supplement_url,intake_module,source_payload,proposer_name,source_hash,substantive_hash FROM requirements WHERE id=$1 FOR UPDATE",[p.requirementId])).rows[0];
    const receipt=await c.query("SELECT requirement_id,request_hash,outcome,substantive_changed,source_version FROM requirement_edit_receipts WHERE idempotency_key=$1",[p.idempotencyKey]);
    if(receipt.rows[0]){
      const hit=receipt.rows[0];
      await c.query("COMMIT");
      // 幂等键必须绑定同一需求：同键复用到另一条需求时不能把旧回执当成这条的编辑结果。
      if(String(hit.requirement_id)!==p.requirementId||String(hit.request_hash)!==p.requestHash) return{outcome:"key_conflict" as const};
      return{outcome:"replay" as const,sourceVersion:Number(hit.source_version),substantiveChanged:Boolean(hit.substantive_changed)};
    }
    if(!row){await c.query("COMMIT");return{outcome:"not_found" as const};}
    const sourceType=String(row.source_type);
    if(sourceType!=="web_manual"&&sourceType!=="base_form"){await c.query("COMMIT");return{outcome:"not_manual" as const};}
    const currentVersion=Number(row.source_version);
    if(currentVersion!==p.expectedSourceVersion){await c.query("COMMIT");return{outcome:"version_conflict" as const,currentSourceVersion:currentVersion};}
    const nextTitle=p.title!==undefined?p.title.trim():String(row.title);
    const nextDescription=p.description!==undefined?p.description:(row.description===null?null:String(row.description));
    const nextChannel=p.sourceChannel!==undefined?p.sourceChannel:String(row.source_channel);
    const nextProduct=p.productModel!==undefined?p.productModel:row.product_model===null?null:String(row.product_model);
    const nextType=p.requirementType!==undefined?p.requirementType:row.requirement_type===null?null:String(row.requirement_type);
    const nextNotes=p.constraintNotes!==undefined?p.constraintNotes:row.constraint_notes===null?null:String(row.constraint_notes);
    const nextUrl=p.supplementUrl!==undefined?p.supplementUrl:row.supplement_url===null?null:String(row.supplement_url);
    // 编辑不改来源标记与提出人：重建 source_payload 时原样带过来，否则详情「提出人」与 5c 的来源徽标会在第一次编辑后丢失。
    const preservedProvenance=row.source_payload&&typeof row.source_payload==="object"?row.source_payload as Record<string,unknown>:{};
    // base_form：编辑只改平台侧，收集表原文与溯源键（formRecordId、原始表单投影）原样保留，不写回收集表。
    // web_manual：沿用原逻辑重建投影，保留 intakeOrigin/proposerName。
    const payload=sourceType==="base_form"
      ? preservedProvenance
      : {sourceType:"web_manual",title:nextTitle,description:nextDescription,sourceChannel:nextChannel,productModel:nextProduct,requirementType:nextType,constraintNotes:nextNotes,supplementUrl:nextUrl,intakeModule:row.intake_module===null||row.intake_module===undefined?null:String(row.intake_module),...(typeof preservedProvenance.intakeOrigin==="string"?{intakeOrigin:preservedProvenance.intakeOrigin}:{}),...(row.proposer_name?{proposerName:String(row.proposer_name)}:{})};
    const nextSubstantive=substantiveHash({title:nextTitle,description:nextDescription,scope:null,acceptanceCriteria:null,attachmentRefs:[]});
    const metadataChanged=(nextChannel!==String(row.source_channel))||(nextUrl!==(row.supplement_url===null?null:String(row.supplement_url)))||(nextType!==(row.requirement_type===null?null:String(row.requirement_type)));
    const definitionChanged=(nextSubstantive!==String(row.substantive_hash))||(nextProduct!==(row.product_model===null?null:String(row.product_model)))||(nextNotes!==(row.constraint_notes===null?null:String(row.constraint_notes)));
    if(!definitionChanged&&!metadataChanged){
      await c.query("INSERT INTO requirement_edit_receipts(idempotency_key,actor_id,request_hash,requirement_id,outcome,substantive_changed,source_version) VALUES($1,$2,$3,$4,'unchanged',false,$5)",[p.idempotencyKey,p.actorId,p.requestHash,p.requirementId,currentVersion]);
      await c.query("COMMIT");
      return{outcome:"unchanged" as const,sourceVersion:currentVersion,replay:false as const};
    }
    const hash=stableHash(payload);
    const latestAnalysis=(await c.query("SELECT COALESCE(MAX(analysis_version),0) AS v FROM analysis_runs WHERE requirement_id=$1",[p.requirementId])).rows[0];
    const analysisVersion=Number(latestAnalysis?.v??0);
    let newVersion=currentVersion;
    if(definitionChanged){
      newVersion=currentVersion+1;
      await c.query("UPDATE requirements SET title=$2,description=$3,source_channel=$4,product_model=$5,requirement_type=$6,constraint_notes=$7,supplement_url=$8,source_hash=$9,substantive_hash=$10,source_version=$11,source_payload=$12,analysis_state='pending',push_state='pending',updated_at=now() WHERE id=$1",[p.requirementId,nextTitle,nextDescription,nextChannel,nextProduct,nextType,nextNotes,nextUrl,hash,nextSubstantive,newVersion,JSON.stringify(payload)]);
      await c.query("INSERT INTO source_snapshots(id,requirement_id,source_version,source_hash,substantive_hash,payload,is_substantive_change,captured_at) VALUES($1,$2,$3,$4,$5,$6,true,now())",[randomUUID(),p.requirementId,newVersion,hash,nextSubstantive,JSON.stringify(payload)]);
      await c.query("INSERT INTO pipeline_jobs(id,job_type,dedupe_key,payload,available_at,max_attempts) VALUES($1,'analysis',$2,$3,now(),5) ON CONFLICT(dedupe_key) DO NOTHING",[randomUUID(),`analysis:${p.requirementId}:v${newVersion}`,JSON.stringify({requirementId:p.requirementId,sourceVersion:newVersion,substantiveHash:nextSubstantive,actorId:p.actorId})]);
    }else{
      await c.query("UPDATE requirements SET source_channel=$2,requirement_type=$3,supplement_url=$4,source_hash=$5,source_payload=$6,updated_at=now() WHERE id=$1",[p.requirementId,nextChannel,nextType,nextUrl,hash,JSON.stringify(payload)]);
      // 幂等键改成请求内容的确定性后缀：同内容重放不再生成新键。但 X→Y→X 时第三次的 requestHash
      // 与第一次相同，若只靠 ON CONFLICT DO NOTHING 会把这次推送吞掉、Base 停在 Y——所以对已结束
      // 的同键作业重新排队（排队中/执行中的保持去重），既挡住重复入队又不丢最后一次改动。
      await c.query("INSERT INTO pipeline_jobs(id,job_type,dedupe_key,payload,available_at,max_attempts) VALUES($1,'base_push',$2,$3,now(),5) ON CONFLICT(dedupe_key) DO UPDATE SET status='queued',attempt_count=0,available_at=now(),locked_until=NULL,last_error_code=NULL,last_error_summary=NULL,payload=EXCLUDED.payload,updated_at=now() WHERE pipeline_jobs.status IN ('succeeded','failed','cancelled')",[randomUUID(),`base-push:${p.requirementId}:sv${currentVersion}:av${analysisVersion}:meta:${p.requestHash.slice(0,16)}`,JSON.stringify({requirementId:p.requirementId,actorId:p.actorId,sourceVersion:currentVersion,analysisVersion})]);
    }
    await c.query("INSERT INTO audit_events(id,actor_id,event_type,entity_type,entity_id,result,safe_details,occurred_at) VALUES($1,$2,'intake.updated','requirement',$3,'succeeded',$4,now())",[randomUUID(),p.actorId,p.requirementId,JSON.stringify(redactSafeDetails({sourceVersion:newVersion,substantive:definitionChanged,sourceType}))]);
    await c.query("INSERT INTO requirement_edit_receipts(idempotency_key,actor_id,request_hash,requirement_id,outcome,substantive_changed,source_version) VALUES($1,$2,$3,$4,'updated',$5,$6)",[p.idempotencyKey,p.actorId,p.requestHash,p.requirementId,definitionChanged,newVersion]);
    await c.query("COMMIT");
    return{outcome:"updated" as const,sourceVersion:newVersion,substantiveChanged:definitionChanged,replay:false as const};
  }catch(error){
    try{await c.query("ROLLBACK");}catch{/* 连接失效由 release 兜底 */}
    if(isPgUniqueViolation(error,"requirement_edit_receipts_pkey")){
      const raced=await this.pool.query("SELECT requirement_id,request_hash,outcome,substantive_changed,source_version FROM requirement_edit_receipts WHERE idempotency_key=$1",[p.idempotencyKey]);
      const hit=raced.rows[0];
      if(hit){
        if(String(hit.requirement_id)!==p.requirementId||String(hit.request_hash)!==p.requestHash)return{outcome:"key_conflict" as const};
        return{outcome:"replay" as const,sourceVersion:Number(hit.source_version),substantiveChanged:Boolean(hit.substantive_changed)};
      }
      return{outcome:"key_conflict" as const};
    }
    throw error;
  }finally{c.release();}
}
// V02-T09：人工人群标签保存。多选（含明确空集）→ confirmed=true、版本递增；不改优先级/PM 状态、
// 不触发 AI/推送/通知（调用方仅落库与审计）。期望版本不匹配返回冲突供前端恢复。
async setAudienceTags(requirementId:string,p:{tags:("L1"|"L2"|"L3"|"L4"|"L5"|"L6")[];expectedVersion:number;actorId:string;}):Promise<{outcome:"updated";version:number}|{outcome:"version_conflict";currentVersion:number}|{outcome:"not_found"}>{
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    const{rows}=await c.query("SELECT audience_version FROM requirements WHERE id=$1 FOR UPDATE",[requirementId]);
    if(!rows[0]){await c.query("COMMIT");return{outcome:"not_found" as const};}
    const current=Number(rows[0].audience_version);
    if(current!==p.expectedVersion){await c.query("COMMIT");return{outcome:"version_conflict" as const,currentVersion:current};}
    const next=current+1;
    await c.query("UPDATE requirements SET audience_tags=$2,audience_confirmed=true,audience_version=$3,updated_at=now() WHERE id=$1",[requirementId,JSON.stringify([...new Set(p.tags)]),next]);
    await c.query("INSERT INTO audit_events(id,actor_id,event_type,entity_type,entity_id,result,safe_details,occurred_at) VALUES($1,$2,'audience.updated','requirement',$3,'succeeded',$4,now())",[randomUUID(),p.actorId,requirementId,JSON.stringify(redactSafeDetails({fromVersion:current,toVersion:next,tags:[...new Set(p.tags)]}))]);
    await c.query("COMMIT");
    return{outcome:"updated" as const,version:next};
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
private riceDraft(r:any):import("../../domain/persistence.js").RiceDraftRecord{return{requirementId:String(r.requirement_id),reachInput:r.reach_input??null,impactInput:r.impact_input??null,confidenceInput:r.confidence_input??null,effortInput:r.effort_input??null,notes:r.notes??null,sourceVersion:Number(r.source_version),editVersion:Number(r.edit_version),updatedBy:r.updated_by??"",updatedAt:(r.updated_at instanceof Date?r.updated_at.toISOString():String(r.updated_at))};}
// V02-T11：RICE Beta 草稿。乐观并发（edit_version）+ 历史追加，单事务；与主流程零耦合。
async getRiceDraft(requirementId:string){const{rows}=await this.pool.query("SELECT * FROM rice_drafts WHERE requirement_id=$1",[requirementId]);return rows[0]?this.riceDraft(rows[0]):null;}
async saveRiceDraft(p:{requirementId:string;expectedEditVersion:number;actorId:string;sourceVersion:number;reachInput?:string|null;impactInput?:string|null;confidenceInput?:string|null;effortInput?:string|null;notes?:string|null;}){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    const{rows}=await c.query("SELECT * FROM rice_drafts WHERE requirement_id=$1 FOR UPDATE",[p.requirementId]);
    const existing=rows[0];
    if(existing){
      const current=Number(existing.edit_version);
      if(current!==p.expectedEditVersion){await c.query("COMMIT");return{outcome:"version_conflict" as const,currentEditVersion:current};}
      // 源版本守卫：草稿以保存那一刻的源内容为基线。需求在编辑期间被同步/手工推进时，旧基线的草稿
      // 不能静默落库，否则会基于已过期的输入给出 RICE 分数。与源版本冲突走独立结果，便于前端提示刷新。
      if(Number(existing.source_version)!==p.sourceVersion){await c.query("COMMIT");return{outcome:"source_version_conflict" as const,currentSourceVersion:Number(existing.source_version)};}
      const merged={reachInput:p.reachInput!==undefined?p.reachInput:existing.reach_input,impactInput:p.impactInput!==undefined?p.impactInput:existing.impact_input,confidenceInput:p.confidenceInput!==undefined?p.confidenceInput:existing.confidence_input,effortInput:p.effortInput!==undefined?p.effortInput:existing.effort_input,notes:p.notes!==undefined?p.notes:existing.notes};
      // 改回原值（合并后与现有五列完全一致）不产生新版本：否则乐观锁版本号空转，
      // 并行编辑者看不到变化却会被判冲突。历史也不追加。
      if(merged.reachInput===existing.reach_input&&merged.impactInput===existing.impact_input&&merged.confidenceInput===existing.confidence_input&&merged.effortInput===existing.effort_input&&merged.notes===existing.notes){await c.query("COMMIT");return{outcome:"unchanged" as const,editVersion:current};}
      const next=current+1;
      await c.query("UPDATE rice_drafts SET reach_input=$2,impact_input=$3,confidence_input=$4,effort_input=$5,notes=$6,source_version=$7,edit_version=$8,updated_by=$9,updated_at=now() WHERE requirement_id=$1",[p.requirementId,merged.reachInput,merged.impactInput,merged.confidenceInput,merged.effortInput,merged.notes,p.sourceVersion,next,p.actorId]);
      await c.query("INSERT INTO rice_draft_history(id,requirement_id,edit_version,snapshot,actor_id) VALUES($1,$2,$3,$4,$5)",[randomUUID(),p.requirementId,next,JSON.stringify({...merged,sourceVersion:p.sourceVersion}),p.actorId]);
      await c.query("COMMIT");
      return{outcome:"saved" as const,editVersion:next};
    }
    if(p.expectedEditVersion!==0){await c.query("COMMIT");return{outcome:"version_conflict" as const,currentEditVersion:0};}
    const draft={reachInput:p.reachInput??null,impactInput:p.impactInput??null,confidenceInput:p.confidenceInput??null,effortInput:p.effortInput??null,notes:p.notes??null};
    await c.query("INSERT INTO rice_drafts(requirement_id,reach_input,impact_input,confidence_input,effort_input,notes,source_version,edit_version,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,1,$8)",[p.requirementId,draft.reachInput,draft.impactInput,draft.confidenceInput,draft.effortInput,draft.notes,p.sourceVersion,p.actorId]);
    await c.query("INSERT INTO rice_draft_history(id,requirement_id,edit_version,snapshot,actor_id) VALUES($1,$2,1,$3,$4)",[randomUUID(),p.requirementId,JSON.stringify({...draft,sourceVersion:p.sourceVersion}),p.actorId]);
    await c.query("COMMIT");
    return{outcome:"saved" as const,editVersion:1};
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
// V02-T13：Kano 资料版本。导入即不可变（新版本=MAX+1）；PII 检测在导入时落标记，批准时拒绝 flagged。
async listKanoEvidence(){const{rows}=await this.pool.query("SELECT * FROM kano_evidence_versions ORDER BY version DESC");return rows.map((r:any)=>kanoEvidence(r));}
async createKanoEvidence(p:{title:string;sourceUrl?:string|null;sourceSection?:string|null;summary:string;evidenceFragments:Array<{ref:string;text:string}>;coverageNotes?:string|null;knownAudiences?:string[];knownScenes?:string|null;interviewDate?:string|null;createdBy:string;}){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) IS NULL AS lock_acquired",["kano:evidence:version"]);
    const next=(await c.query("SELECT COALESCE(MAX(version),0)+1 AS v FROM kano_evidence_versions")).rows[0].v;
    // PII 检测覆盖摘要与全部证据片段：命中即标记，标记版本不能进入模型输入。
    const scannedText=[p.title,p.summary,...p.evidenceFragments.map((f)=>f.text),p.coverageNotes??null].filter((x):x is string=>typeof x==="string").join("\n");
    const piiFlagged=countPiiFindings(scannedText)>0;
    const{rows}=await c.query("INSERT INTO kano_evidence_versions(id,version,title,source_url,source_section,summary,evidence_fragments,coverage_notes,known_audiences,known_scenes,interview_date,status,pii_flagged,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'draft',$12,$13) RETURNING *",[randomUUID(),next,p.title,p.sourceUrl??null,p.sourceSection??null,p.summary,JSON.stringify(p.evidenceFragments),p.coverageNotes??null,JSON.stringify(p.knownAudiences??[]),p.knownScenes??null,p.interviewDate??null,piiFlagged,p.createdBy]);
    await c.query("COMMIT");
    return kanoEvidence(rows[0]);
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
async approveKanoEvidence(id:string,actorId:string){
  const{rows}=await this.pool.query("SELECT status,pii_flagged FROM kano_evidence_versions WHERE id=$1",[id]);
  if(!rows[0])return{outcome:"not_found" as const};
  if(rows[0].pii_flagged)return{outcome:"pii_flagged" as const};
  if(rows[0].status!=="draft")return{outcome:"approved" as const};
  await this.pool.query("UPDATE kano_evidence_versions SET status='approved',approved_by=$2,approved_at=now() WHERE id=$1",[id,actorId]);
  return{outcome:"approved" as const};
}
// V02-T14：Kano Beta 运行。创建含活动运行守卫（同需求同时只允许一个 running）+ 版本分配 + 作业入队，单事务。
async listKanoRuns(requirementId:string){const{rows}=await this.pool.query("SELECT * FROM kano_runs WHERE requirement_id=$1 ORDER BY run_version DESC",[requirementId]);return rows.map((r:any)=>kanoRun(r));}
async getKanoRun(id:string){const{rows}=await this.pool.query("SELECT * FROM kano_runs WHERE id=$1",[id]);return rows[0]?kanoRun(rows[0]):null;}
async createKanoRun(p:{requirementId:string;sourceVersion:number;audienceSnapshot:{tags:string[];confirmed:boolean};evidenceVersion:number;promptVersion:string;createdBy:string;}){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    // 同需求 Kano 运行串行化：check-then-insert 在并发下会同时通过检查（0016 只有 run_version 唯一约束）。
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) IS NULL AS lock_acquired",[`kano_runs:${p.requirementId}`]);
    const{rows}=await c.query("SELECT 1 FROM kano_runs WHERE requirement_id=$1 AND status='running' LIMIT 1",[p.requirementId]);
    if(rows[0]){await c.query("COMMIT");return{outcome:"active_run_exists" as const};}
    const next=(await c.query("SELECT COALESCE(MAX(run_version),0)+1 AS v FROM kano_runs WHERE requirement_id=$1",[p.requirementId])).rows[0].v;
    const id=randomUUID();
    const inserted=(await c.query("INSERT INTO kano_runs(id,requirement_id,run_version,source_version,audience_snapshot,evidence_version,prompt_version,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",[id,p.requirementId,next,p.sourceVersion,JSON.stringify(p.audienceSnapshot),p.evidenceVersion,p.promptVersion,p.createdBy])).rows[0];
    await c.query("INSERT INTO pipeline_jobs(id,job_type,dedupe_key,payload,available_at,max_attempts) VALUES($1,'kano_run',$2,$3,now(),1) ON CONFLICT(dedupe_key) DO NOTHING",[randomUUID(),`kano:${p.requirementId}:rv${next}`,JSON.stringify({kanoRunId:id,requirementId:p.requirementId})]);
    await c.query("INSERT INTO audit_events(id,actor_id,event_type,entity_type,entity_id,result,safe_details,occurred_at) VALUES($1,$2,'kano.run_requested','requirement',$3,'succeeded',$4,now())",[randomUUID(),p.createdBy,p.requirementId,JSON.stringify(redactSafeDetails({runVersion:next,evidenceVersion:p.evidenceVersion,sourceVersion:p.sourceVersion}))]);
    await c.query("COMMIT");
    return{outcome:"created" as const,run:kanoRun(inserted)};
  }catch(error){
    try{await c.query("ROLLBACK");}catch{/* 连接失效由 release 兜底 */}
    if(isPgUniqueViolation(error,"kano_runs_single_running"))return{outcome:"active_run_exists" as const};
    throw error;
  }finally{c.release();}
}
async completeKanoRun(id:string,result:unknown,model:string|null){const{rows}=await this.pool.query("UPDATE kano_runs SET status='succeeded',result=$2,model=$3,completed_at=now() WHERE id=$1 AND status='running' RETURNING *",[id,JSON.stringify(result),model]);return rows[0]?kanoRun(rows[0]):null;}
async failKanoRun(id:string,safeErrorCode:string,safeErrorSummary:string){const{rows}=await this.pool.query("UPDATE kano_runs SET status='failed',safe_error_code=$2,safe_error_summary=$3,completed_at=now() WHERE id=$1 AND status='running' RETURNING *",[id,safeErrorCode,safeErrorSummary]);return rows[0]?kanoRun(rows[0]):null;}
async findIntakeReceipt(key:string){const{rows}=await this.pool.query("SELECT requirement_id,request_hash,actor_id FROM requirement_intake_receipts WHERE idempotency_key=$1",[key]);return rows[0]?{requirementId:String(rows[0].requirement_id),requestHash:String(rows[0].request_hash),actorId:String(rows[0].actor_id)}:null;}
async createManualRequirement(p:{idempotencyKey:string;actorId:string;requestHash:string;title:string;description:string|null;sourceChannel:string;productModel?:string|null;requirementType?:string|null;constraintNotes?:string|null;supplementUrl?:string|null;intakeModule?:string|null;intakeOrigin?:"chat_paste"|null;proposerName?:string|null;owner?:{feishuUserId:string;feishuIdType:"open_id"|"user_id"|"union_id";name?:string|null};}){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    // 回执检查必须在事务锁之后：否则并发同键请求都在检查时落空，第二个撞回执唯一键变成 503，
    // 而不是正确的重放/键冲突（2026-10-25 复查发现）。
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) IS NULL AS lock_acquired",["rqsys:platform-requirement-id"]);
    const existing=await c.query("SELECT requirement_id,request_hash FROM requirement_intake_receipts WHERE idempotency_key=$1",[p.idempotencyKey]);
    if(existing.rows[0]){
      if(String(existing.rows[0].request_hash)!==p.requestHash){await c.query("COMMIT");return{outcome:"key_conflict" as const};}
      const replayRow=await c.query("SELECT platform_requirement_id FROM requirements WHERE id=$1",[existing.rows[0].requirement_id]);await c.query("COMMIT");return{requirementId:String(existing.rows[0].requirement_id),platformRequirementId:String(replayRow.rows[0]?.platform_requirement_id??""),replay:true};
    }
    // 0031：全局单调序列，跨池唯一、删除后不回收（nextval 自带并发原子性，不再需要 MAX+1 扫描）。
      const next=await c.query("SELECT nextval('requirement_platform_id_seq') AS next_number");
    const platformRequirementId=`RQ-${String(next.rows[0].next_number).padStart(6,"0")}`;
    const payload={sourceType:"web_manual",title:p.title,description:p.description,sourceChannel:p.sourceChannel,productModel:p.productModel??null,requirementType:p.requirementType??null,constraintNotes:p.constraintNotes??null,supplementUrl:p.supplementUrl??null,intakeModule:p.intakeModule??null,...(p.intakeOrigin?{intakeOrigin:p.intakeOrigin}:{}),...(p.proposerName?{proposerName:p.proposerName}:{})};
    const hash=stableHash(payload);
    const sub=substantiveHash({title:p.title,description:p.description,scope:null,acceptanceCriteria:null,attachmentRefs:[]});
    const id=randomUUID();
    const ownerState=p.owner?"manually_mapped":"not_required";
    await c.query("INSERT INTO requirements(id,source_type,source_channel,source_config_id,teambition_requirement_id,title,description,product_model,requirement_type,constraint_notes,supplement_url,intake_module,proposer_name,source_hash,substantive_hash,source_version,platform_requirement_id,pull_state,analysis_state,owner_state,push_state,manual_owner_feishu_user_id,manual_owner_feishu_id_type,manual_owner_name,manual_owner_assigned_by,manual_owner_assigned_at,source_payload) VALUES($1,'web_manual',$2,NULL,NULL,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1,$13,'collected','pending',$14,'pending',$15,$16,$17,$18,$19,$20)",[id,p.sourceChannel,p.title,p.description,p.productModel??null,p.requirementType??null,p.constraintNotes??null,p.supplementUrl??null,p.intakeModule??null,p.proposerName??null,hash,sub,platformRequirementId,ownerState,p.owner?.feishuUserId??null,p.owner?.feishuIdType??null,p.owner?.name??null,p.owner?p.actorId:null,p.owner?new Date().toISOString():null,JSON.stringify(payload)]);
    await c.query("INSERT INTO source_snapshots(id,requirement_id,source_version,source_hash,substantive_hash,payload,is_substantive_change,captured_at) VALUES($1,$2,1,$3,$4,$5,true,now())",[randomUUID(),id,hash,sub,JSON.stringify(payload)]);
    await c.query("INSERT INTO requirement_intake_receipts(idempotency_key,actor_id,request_hash,requirement_id) VALUES($1,$2,$3,$4)",[p.idempotencyKey,p.actorId,p.requestHash,id]);
    await c.query("INSERT INTO pipeline_jobs(id,job_type,dedupe_key,payload,available_at,max_attempts) VALUES($1,'analysis',$2,$3,now(),5) ON CONFLICT(dedupe_key) DO NOTHING",[randomUUID(),`analysis:${id}:v1`,JSON.stringify({requirementId:id,sourceVersion:1,substantiveHash:sub,actorId:p.actorId})]);
    // 审计与需求同事务提交（V02-T04-AC04）：入库失败时整笔回滚，不留无审计的收录。
    await c.query("INSERT INTO audit_events(id,actor_id,event_type,entity_type,entity_id,result,safe_details,occurred_at) VALUES($1,$2,'intake.created','requirement',$3,'succeeded',$4,now())",[randomUUID(),p.actorId,id,JSON.stringify(redactSafeDetails({sourceType:"web_manual",sourceChannel:p.sourceChannel,...(p.intakeOrigin?{intakeOrigin:p.intakeOrigin}:{})}))]);
    await c.query("COMMIT");
    return{requirementId:id,platformRequirementId,replay:false};
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
async get(id:string){const{rows}=await this.pool.query("SELECT * FROM requirements WHERE id=$1",[id]);return rows[0]?requirement(rows[0]):null;}
async findForSync(sourceConfigId:string,teambitionRequirementId:string){const{rows}=await this.pool.query("SELECT id,source_version,source_hash,substantive_hash,analysis_state,deleted_at FROM requirements WHERE source_config_id=$1 AND teambition_requirement_id=$2",[sourceConfigId,teambitionRequirementId]);return rows[0]?{id:String(rows[0].id),sourceVersion:Number(rows[0].source_version),sourceHash:String(rows[0].source_hash),substantiveHash:String(rows[0].substantive_hash),analysisState:String(rows[0].analysis_state) as AnalysisState,deleted:rows[0].deleted_at!==null&&rows[0].deleted_at!==undefined}:null;}
// 5b：收集表行 → 需求。来源身份是 Base record_id：同一行重复读取只建一次，平台编号与手工/TB 共用同一把事务锁。
async findBaseFormRequirement(sourceExternalId:string){
  const{rows}=await this.pool.query("SELECT id,platform_requirement_id FROM requirements WHERE source_type='base_form' AND source_external_id=$1",[sourceExternalId]);
  return rows[0]?{id:String(rows[0].id),platformRequirementId:String(rows[0].platform_requirement_id??"")}:null;
}
async createBaseFormRequirement(p:BaseFormRequirementInput){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    // 同一 Base 行串行处理：多实例并发时不会为同一行各建一条需求。
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) IS NULL AS lock_acquired",[`rqsys:base-form:${p.sourceExternalId}`]);
    const existing=await c.query("SELECT id,platform_requirement_id FROM requirements WHERE source_type='base_form' AND source_external_id=$1",[p.sourceExternalId]);
    if(existing.rows[0]){await c.query("COMMIT");return{requirementId:String(existing.rows[0].id),platformRequirementId:String(existing.rows[0].platform_requirement_id??""),created:false};}
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) IS NULL AS lock_acquired",["rqsys:platform-requirement-id"]);
    // 0031：全局单调序列，跨池唯一、删除后不回收（nextval 自带并发原子性，不再需要 MAX+1 扫描）。
      const next=await c.query("SELECT nextval('requirement_platform_id_seq') AS next_number");
    const platformRequirementId=`RQ-${String(next.rows[0].next_number).padStart(6,"0")}`;
    const payload={...p.sourcePayload,formRecordId:p.sourceExternalId};
    const hash=stableHash(payload);
    const sub=substantiveHash({title:p.title,description:p.description,scope:null,acceptanceCriteria:null,attachmentRefs:[]});
    const id=randomUUID();
    const inserted=await c.query("INSERT INTO requirements(id,source_type,source_channel,source_config_id,teambition_requirement_id,source_external_id,title,description,product_model,requirement_type,constraint_notes,supplement_url,intake_module,proposer_name,source_hash,substantive_hash,source_version,platform_requirement_id,pull_state,analysis_state,owner_state,push_state,source_payload) VALUES($1,'base_form',$2,NULL,NULL,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,$14,'collected','pending','not_required','pending',$15) ON CONFLICT (source_external_id) WHERE source_external_id IS NOT NULL DO NOTHING RETURNING id",[id,p.sourceChannel,p.sourceExternalId,p.title,p.description,p.productModel??null,p.requirementType??null,p.constraintNotes??null,p.supplementUrl??null,p.intakeModule??null,p.proposerName??null,hash,sub,platformRequirementId,JSON.stringify(payload)]);
    if(!inserted.rows[0]){
      // 并发实例先插入了同一行：读回已存在需求，不重复建快照/作业/审计。
      const raced=await c.query("SELECT id,platform_requirement_id FROM requirements WHERE source_type='base_form' AND source_external_id=$1",[p.sourceExternalId]);
      await c.query("COMMIT");
      return{requirementId:String(raced.rows[0].id),platformRequirementId:String(raced.rows[0]?.platform_requirement_id??""),created:false};
    }
    const savedId=String(inserted.rows[0].id);
    await c.query("INSERT INTO source_snapshots(id,requirement_id,source_version,source_hash,substantive_hash,payload,is_substantive_change,captured_at) VALUES($1,$2,1,$3,$4,$5,true,$6)",[randomUUID(),savedId,hash,sub,JSON.stringify(payload),p.capturedAt]);
    await c.query("INSERT INTO pipeline_jobs(id,job_type,dedupe_key,payload,available_at,max_attempts) VALUES($1,'analysis',$2,$3,$4,5) ON CONFLICT(dedupe_key) DO NOTHING",[randomUUID(),`analysis:${savedId}:v1`,JSON.stringify({requirementId:savedId,sourceVersion:1,substantiveHash:sub,actorId:null}),p.capturedAt]);
    await c.query("INSERT INTO audit_events(id,actor_id,event_type,entity_type,entity_id,result,safe_details,occurred_at) VALUES($1,NULL,'intake.created','requirement',$2,'succeeded',$3,$4)",[randomUUID(),savedId,JSON.stringify(redactSafeDetails({sourceType:"base_form",sourceChannel:p.sourceChannel,sourceExternalId:p.sourceExternalId})),p.capturedAt]);
    await c.query("COMMIT");
    return{requirementId:savedId,platformRequirementId,created:true};
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
async getPipelineCounts(pool?:SourcePool){
  // 只统计活跃需求（验收 #27）：已压制（重复/忽略）单独计数，不计入各阶段与优先级分布，
  // 否则总览的失败/待推送/分级数字会把不参与处理链路的需求算进去。
  // 0031：总览固定产品池（Chief 决定）；缺省 product，集团池显式传参才计入。
  const{rows}=await this.pool.query(`WITH scoped AS (
    SELECT r.* FROM requirements r LEFT JOIN source_configs sc ON sc.id=r.source_config_id
    WHERE (r.teambition_requirement_id IS NULL OR r.teambition_requirement_id NOT LIKE $1)
      AND r.deleted_at IS NULL
      AND (($2::text='product' AND (r.source_config_id IS NULL OR sc.pool='product')) OR ($2::text='group' AND sc.pool='group'))
  ), latest_score AS (
    SELECT DISTINCT ON (sv.requirement_id) sv.requirement_id, sv.priority
    FROM requirement_score_versions sv
    WHERE sv.status IN ('current','confirmed')
    ORDER BY sv.requirement_id, sv.version DESC
  ), latest_analysis AS (
    SELECT DISTINCT ON (ar.requirement_id) ar.requirement_id, ar.priority
    FROM analysis_runs ar
    WHERE ar.status='analyzed' AND ar.priority IS NOT NULL
    ORDER BY ar.requirement_id, ar.analysis_version DESC
  )
  SELECT
    COUNT(*) FILTER (WHERE r.processing_state='active')::int AS total,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND r.pull_state IN ('synced','collected'))::int AS pull_synced,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND r.pull_state='failed')::int AS pull_failed,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND r.analysis_state='analyzed')::int AS analysis_analyzed,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND r.owner_state IN ('auto_mapped','manually_mapped','not_required'))::int AS owner_resolved,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND r.push_state='pushed')::int AS push_pushed,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND (r.pull_state='failed' OR r.analysis_state='failed_retryable' OR r.push_state='failed'))::int AS failed,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND r.push_state='failed')::int AS push_failed,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND r.push_state='pending')::int AS push_pending,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND COALESCE(r.priority_override,ls.priority,la.priority)='P0')::int AS priority_p0,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND COALESCE(r.priority_override,ls.priority,la.priority)='P1')::int AS priority_p1,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND COALESCE(r.priority_override,ls.priority,la.priority)='P2')::int AS priority_p2,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND COALESCE(r.priority_override,ls.priority,la.priority)='P3')::int AS priority_p3,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND ls.priority IS NOT NULL)::int AS priority_scored,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND r.priority_override IS NULL AND ls.priority IS NULL AND la.priority IS NOT NULL)::int AS priority_legacy,
    COUNT(*) FILTER (WHERE r.processing_state='active' AND COALESCE(r.priority_override,ls.priority,la.priority) IS NULL)::int AS priority_unscored,
    COUNT(*) FILTER (WHERE r.processing_state<>'active')::int AS suppressed
  FROM scoped r
  LEFT JOIN latest_score ls ON ls.requirement_id=r.id
  LEFT JOIN latest_analysis la ON la.requirement_id=r.id`,["rqsys-fixture-%",pool??"product"]);
  const row=rows[0]??{};
  return{
    total:Number(row.total??0),pullSynced:Number(row.pull_synced??0),pullFailed:Number(row.pull_failed??0),analysisAnalyzed:Number(row.analysis_analyzed??0),
    ownerResolved:Number(row.owner_resolved??0),pushPushed:Number(row.push_pushed??0),failed:Number(row.failed??0),
    pushFailed:Number(row.push_failed??0),pushPending:Number(row.push_pending??0),suppressed:Number(row.suppressed??0),
    priority:{
      P0:Number(row.priority_p0??0),P1:Number(row.priority_p1??0),P2:Number(row.priority_p2??0),P3:Number(row.priority_p3??0),
      scored:Number(row.priority_scored??0),legacy:Number(row.priority_legacy??0),unscored:Number(row.priority_unscored??0),
    },
  };
}
async getDashboardStats(pool:SourcePool,months:number,now:Date):Promise<RequirementDashboardStats>{
  const monthKeys=recentShanghaiMonths(now,months);
  const currentMonth=monthKeys[monthKeys.length-1]!;
  const scopedCte=`WITH scoped AS (
    SELECT r.* FROM requirements r LEFT JOIN source_configs sc ON sc.id=r.source_config_id
    WHERE (r.teambition_requirement_id IS NULL OR r.teambition_requirement_id NOT LIKE $1)
      AND r.deleted_at IS NULL AND r.processing_state='active'
      AND (($2::text='product' AND (r.source_config_id IS NULL OR sc.pool='product')) OR ($2::text='group' AND sc.pool='group'))
  )`;
  const [statusRes,monthlyRes,ownerRes]=await Promise.all([
    this.pool.query(`${scopedCte} SELECT
      COUNT(*) FILTER (WHERE work_status='pending_analysis')::int AS pending_analysis,
      COUNT(*) FILTER (WHERE work_status='analyzing')::int AS analyzing,
      COUNT(*) FILTER (WHERE work_status='deferred')::int AS deferred,
      COUNT(*) FILTER (WHERE work_status='analysis_done')::int AS analysis_done,
      COUNT(*) FILTER (WHERE work_status='in_development')::int AS in_development,
      COUNT(*) FILTER (WHERE work_status='dev_done')::int AS dev_done,
      COUNT(*) FILTER (WHERE work_status='launched')::int AS launched
    FROM scoped`,["rqsys-fixture-%",pool]),
    this.pool.query(`${scopedCte} SELECT
      to_char(COALESCE(source_created_at, created_at) AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM') AS month_key,
      COUNT(*)::int AS cnt
    FROM scoped
    GROUP BY month_key`,["rqsys-fixture-%",pool]),
    this.pool.query(`${scopedCte}, resolved AS (
      SELECT r.work_status,
        ${effectiveOwnerNameSql("r")} AS effective_owner_name
      FROM scoped r
    )
    SELECT
      effective_owner_name,
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE work_status='pending_analysis')::int AS pending_analysis,
      COUNT(*) FILTER (WHERE work_status='analyzing')::int AS analyzing,
      COUNT(*) FILTER (WHERE work_status='deferred')::int AS deferred,
      COUNT(*) FILTER (WHERE work_status='analysis_done')::int AS analysis_done,
      COUNT(*) FILTER (WHERE work_status='in_development')::int AS in_development,
      COUNT(*) FILTER (WHERE work_status='dev_done')::int AS dev_done,
      COUNT(*) FILTER (WHERE work_status='launched')::int AS launched
    FROM resolved
    GROUP BY effective_owner_name`,["rqsys-fixture-%",pool]),
  ]);
  const s=statusRes.rows[0]??{};
  const pendingAnalysis=Number(s.pending_analysis??0);
  const analyzing=Number(s.analyzing??0);
  const deferred=Number(s.deferred??0);
  const analysisDone=Number(s.analysis_done??0);
  const inDevelopment=Number(s.in_development??0);
  const devDone=Number(s.dev_done??0);
  const launched=Number(s.launched??0);
  const monthMap=new Map<string,number>();
  for(const row of monthlyRes.rows){
    if(typeof row.month_key==="string")monthMap.set(row.month_key,Number(row.cnt??0));
  }
  const monthlyNew=monthKeys.map((month)=>({month,count:monthMap.get(month)??0}));
  const currentMonthNew=monthMap.get(currentMonth)??0;
  const assignedRows:RequirementDashboardStats["ownerFlow"]=[];
  let unassignedRow:RequirementDashboardStats["ownerFlow"][number]|null=null;
  for(const row of ownerRes.rows){
    const rawName=typeof row.effective_owner_name==="string"&&row.effective_owner_name.trim()?row.effective_owner_name.trim():null;
    const total=Number(row.total??0);
    const rowDeferred=Number(row.deferred??0);
    const rowLaunched=Number(row.launched??0);
    const denom=Math.max(0,total-rowDeferred);
    const entry={
      ownerKey:rawName??"__unassigned__",
      ownerName:rawName??"未分配负责人",
      unassigned:rawName===null,
      total,
      pendingAnalysis:Number(row.pending_analysis??0),
      analyzing:Number(row.analyzing??0),
      deferred:rowDeferred,
      analysisDone:Number(row.analysis_done??0),
      inDevelopment:Number(row.in_development??0),
      devDone:Number(row.dev_done??0),
      launched:rowLaunched,
      completionRate:denom>0?Math.round((rowLaunched/denom)*1000)/10:0,
    };
    if(entry.unassigned)unassignedRow=entry;
    else assignedRows.push(entry);
  }
  assignedRows.sort((a,b)=>b.total-a.total||a.ownerName.localeCompare(b.ownerName,"zh-CN"));
  if(unassignedRow)assignedRows.push(unassignedRow);
  return{
    pool,
    workStatusCounts:{
      pendingAnalysis,analyzing,deferred,analysisDone,inDevelopment,devDone,launched,
      analyzingGroup:pendingAnalysis+analyzing,
      executingGroup:analysisDone+inDevelopment+devDone,
      implementedGroup:launched,
      currentMonthNew,
    },
    monthlyNew,
    ownerFlow:assignedRows,
  };
}
async search(q:{q?:string;executorName?:string;pullState?:PullState;analysisState?:AnalysisState;ownerState?:OwnerState;unassigned?:boolean;pushState?:PushState;processingState?:string;workStatuses?:WorkStatus[];priority?:PriorityLevel;source?:"teambition"|"web_manual"|"base_form"|"chat_paste";ownerFeishuUserId?:string;deleted?:boolean;deletedBy?:string;pool?:SourcePool|"all";sort?:"created_desc"|"priority_asc";batchId?:string;since?:string;until?:string;limit:number;cursor?:RequirementSearchCursor;deletedCursor?:{deletedAt:string;id:string}}){
// 0034：回收站固定按 deleted_at DESC,id DESC 分页（跨池聚合时 created_at 排序会乱），其它列表保持原排序。
const recycle=q.deleted===true,prioritySort=!recycle&&q.sort==='priority_asc',limit=prioritySort?Math.min(q.limit,100):q.limit,cursor=prioritySort||recycle?undefined:q.cursor;const values:unknown[]=[q.q===undefined?null:escapeIlikePattern(q.q),q.executorName??null,q.pullState??null,q.analysisState??null,q.ownerState??null,q.pushState??null,q.batchId??null,q.since??null,q.until??null,cursor?.createdAt??null,cursor?.id??null,limit+1,q.processingState??null,q.priority??null,...(recycle?[]:[prioritySort?"priority_asc":null])];let sourceFilter="";
if(q.source!==undefined){values.push(q.source);sourceFilter=` AND ${sourceFilterSql(`$${values.length}`)}`;}// pool="all" 时整段不追加参数：SQL 里没有占位符的绑定参数会让 PostgreSQL 报 could not determine data type。
let poolFilter="";if(q.pool!=="all"){values.push(q.pool??"product");poolFilter=` AND ${poolFilterSql(`$${values.length}`)}`;}
let workStatusFilter="";if(q.workStatuses&&q.workStatuses.length>0){values.push(q.workStatuses);const wsParam=values.length;workStatusFilter=` AND r.work_status = ANY($${wsParam}::text[])`;}
let unassignedFilter="";if(q.unassigned!==undefined){unassignedFilter=` AND ${effectiveOwnerNameSql("r")} ${q.unassigned?"IS NULL":"IS NOT NULL"}`;}
// 0034：我的需求（人工负责人优先；否则 TB 执行人映射，无 TB 映射时回落规范化姓名）/ 回收站（只看本人删除，deleted_by=妙搭 userId）。
let ownerFilter="";if(q.ownerFeishuUserId!==undefined){values.push(q.ownerFeishuUserId);const ownerParam=values.length;ownerFilter=` AND (${ownerMatchSql(`$${ownerParam}`)})`;}
values.push(q.deleted===true);const deletedFilter=` AND ${deletedFilterSql(`$${values.length}`)}`;
values.push(q.deletedBy??null);const deletedByParam=values.length;const deletedByFilter=` AND ($${deletedByParam}::text IS NULL OR r.deleted_by=$${deletedByParam}::text)`;
// 回收站游标：与 ORDER BY (date_trunc('milliseconds', deleted_at AT TIME ZONE 'UTC') DESC,id DESC) 同一组键，避免微秒截断导致跨页重复/漏行。
values.push(q.deletedCursor?.deletedAt??null);const deletedCursorAt=values.length;values.push(q.deletedCursor?.id??null);const deletedCursorId=values.length;const deletedCursorFilter=` AND ($${deletedCursorAt}::timestamptz IS NULL OR (date_trunc('milliseconds', r.deleted_at AT TIME ZONE 'UTC'),r.id)<(date_trunc('milliseconds',$${deletedCursorAt}::timestamptz AT TIME ZONE 'UTC'),$${deletedCursorId}::uuid))`;
const countSelect=(!cursor&&!q.deletedCursor)?", COUNT(*) OVER()::int AS matched_total":"";
const{rows}=await this.pool.query(`SELECT ${REQUIREMENT_LIST_COLUMNS}, sv.priority AS current_score_priority${countSelect} FROM requirements r LEFT JOIN requirement_score_versions sv ON sv.id=r.current_score_version_id LEFT JOIN source_configs sc ON sc.id=r.source_config_id WHERE ($1::text IS NULL OR r.title ILIKE '%'||$1||'%') AND ($2::text IS NULL OR ${executorNameFilterSql("$2")}) AND ($3::text IS NULL OR r.pull_state=$3) AND ($4::text IS NULL OR r.analysis_state=$4) AND ($5::text IS NULL OR r.owner_state=$5) AND ($6::text IS NULL OR r.push_state=$6) AND ($7::uuid IS NULL OR r.latest_batch_id=$7) AND ($8::timestamptz IS NULL OR r.last_seen_at >= $8) AND ($9::timestamptz IS NULL OR r.last_seen_at <= $9) AND ($10::timestamptz IS NULL OR (date_trunc('milliseconds', r.created_at AT TIME ZONE 'UTC'),r.id)<(date_trunc('milliseconds',$10::timestamptz AT TIME ZONE 'UTC'),$11::uuid)) AND ($13::text IS NULL OR ${processingStateFilterSql("$13")}) AND ($14::text IS NULL OR COALESCE(r.priority_override, sv.priority)=$14::text)`+sourceFilter+poolFilter+workStatusFilter+unassignedFilter+ownerFilter+deletedFilter+deletedByFilter+deletedCursorFilter+(recycle?" ORDER BY date_trunc('milliseconds', r.deleted_at AT TIME ZONE 'UTC') DESC,r.id DESC LIMIT $12":" ORDER BY CASE WHEN $15::text='priority_asc' THEN CASE COALESCE(r.priority_override, sv.priority) WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 WHEN 'P3' THEN 3 ELSE 4 END ELSE 0 END, date_trunc('milliseconds', r.created_at AT TIME ZONE 'UTC') DESC,r.id DESC LIMIT $12"),values);const more=rows.length>limit,page=rows.slice(0,limit);const last=page.at(-1);const total=(!cursor&&!q.deletedCursor)?(rows.length===0?0:(rows[0]?.matched_total!==undefined&&rows[0]?.matched_total!==null?Number(rows[0].matched_total):undefined)):undefined;return{items:page.map(requirement),nextCursor:!more||!last||prioritySort?null:(recycle?encodeDeletedRequirementCursor({deletedAt:asDate(last.deleted_at)!,id:String(last.id)}):encodeRequirementCursor({createdAt:asDate(last.created_at)!,id:String(last.id)})),...(total===undefined?{}:{total})};}
// 0034：我的需求计数（含已压制、不含已删除），按池拆分；owner=人工负责人或 TB 执行人映射（含姓名回落）。
async mineCounts(ownerFeishuUserId:string){
  // 口径：人工负责人优先；否则按 TB 执行人 user_id 或规范化姓名要求唯一活跃映射；已压制计入、已删除不计。
  const owner=ownerMatchSql("$1");
  const{rows}=await this.pool.query(`SELECT COUNT(*) FILTER (WHERE r.source_config_id IS NULL OR sc.pool='product')::int AS product,COUNT(*) FILTER (WHERE sc.pool='group')::int AS group_pool,COUNT(*) FILTER (WHERE r.processing_state<>'active')::int AS suppressed FROM requirements r LEFT JOIN source_configs sc ON sc.id=r.source_config_id WHERE r.deleted_at IS NULL AND (${owner})`,[ownerFeishuUserId]);
  const product=Number(rows[0]?.product??0),group=Number(rows[0]?.group_pool??0);
  return{product,group,total:product+group,suppressed:Number(rows[0]?.suppressed??0)};
}
// 0034 / PRD-40：逻辑删除（PRD-40 起所有登录用户均可删除；deleted_by 存操作人妙搭 userId）；删除与审计同一事务。
// M8：重放（同一个人重复删除）不产生新审计。
async markDeleted(p:{requirementId:string;ownerFeishuUserId?:string;deletedBy:string;at:string;audit?:{actorId:string;occurredAt:string}}){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    const{rows}=await c.query(`UPDATE requirements r SET deleted_at=$2,deleted_by=$3,updated_at=now() WHERE r.id=$1 AND r.deleted_at IS NULL RETURNING r.*`,[p.requirementId,p.at,p.deletedBy]);
    if(rows[0]){
      const rec=requirement(rows[0]);
      if(p.audit)await appendAuditInTransaction(c,{id:randomUUID(),...p.audit,eventType:"requirement.deleted",entityType:"requirement",result:"succeeded",safeDetails:{sourceVersion:rec.sourceVersion,pool:await sourcePoolInTransaction(c,rec.sourceConfigId),processingState:rec.processingState??"active",hasBaseRecord:rec.baseRecordId!==null}},p.requirementId);
      await c.query("COMMIT");
      return{outcome:"deleted" as const,requirement:rec};
    }
    const{rows:existing}=await c.query("SELECT * FROM requirements WHERE id=$1",[p.requirementId]);
    await c.query("COMMIT");
    if(!existing[0])return{outcome:"not_found" as const};
    if(existing[0].deleted_at!==null&&existing[0].deleted_at!==undefined){
      return String(existing[0].deleted_by)===p.deletedBy?{outcome:"replayed" as const,requirement:requirement(existing[0])}:{outcome:"forbidden" as const};
    }
    return{outcome:"forbidden" as const};
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
// PRD-40 (0038)：更新平台内 7 态业务处理状态；已删除返回 deleted；不改 pipeline/processing_state，不触碰 Base/通知。
async updateWorkStatus(p:{requirementId:string;workStatus:WorkStatus;at:string;audit?:{actorId:string;occurredAt:string}}){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    const{rows:existing}=await c.query("SELECT * FROM requirements WHERE id=$1 FOR UPDATE",[p.requirementId]);
    if(!existing[0]){await c.query("COMMIT");return{outcome:"not_found" as const};}
    if(existing[0].deleted_at!==null&&existing[0].deleted_at!==undefined){await c.query("COMMIT");return{outcome:"deleted" as const};}
    const previousStatus:WorkStatus=isWorkStatus(existing[0].work_status)?existing[0].work_status:"pending_analysis";
    const{rows:updated}=await c.query("UPDATE requirements SET work_status=$2,work_status_updated_at=$3,updated_at=now() WHERE id=$1 RETURNING *",[p.requirementId,p.workStatus,p.at]);
    const rec=requirement(updated[0]);
    if(p.audit&&previousStatus!==p.workStatus){
      await appendAuditInTransaction(c,{id:randomUUID(),...p.audit,eventType:"requirement.work_status_changed",entityType:"requirement",result:"succeeded",safeDetails:{from:previousStatus,to:p.workStatus,pool:await sourcePoolInTransaction(c,rec.sourceConfigId)}},p.requirementId);
    }
    await c.query("COMMIT");
    return{outcome:"updated" as const,requirement:rec,previousStatus};
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
// 0034：还原（只有删除人能还原）；事务与审计口径同 markDeleted。
async restoreDeleted(p:{requirementId:string;deleterUserId:string;audit?:{actorId:string;occurredAt:string}}){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    const{rows}=await c.query("UPDATE requirements SET deleted_at=NULL,deleted_by=NULL,updated_at=now() WHERE id=$1 AND deleted_at IS NOT NULL AND deleted_by=$2 RETURNING *",[p.requirementId,p.deleterUserId]);
    if(rows[0]){
      const rec=requirement(rows[0]);
      if(p.audit)await appendAuditInTransaction(c,{id:randomUUID(),...p.audit,eventType:"requirement.restored",entityType:"requirement",result:"succeeded",safeDetails:{sourceVersion:rec.sourceVersion,pool:await sourcePoolInTransaction(c,rec.sourceConfigId),processingState:rec.processingState??"active"}},p.requirementId);
      await c.query("COMMIT");
      return{outcome:"restored" as const,requirement:rec};
    }
    const{rows:existing}=await c.query("SELECT * FROM requirements WHERE id=$1",[p.requirementId]);
    await c.query("COMMIT");
    if(!existing[0])return{outcome:"not_found" as const};
    if(existing[0].deleted_at===null||existing[0].deleted_at===undefined)return{outcome:"not_deleted" as const,requirement:requirement(existing[0])};
    return{outcome:"forbidden" as const};
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
async sourceCounts(input?:SourcePool|RequirementSourceCountsQuery){
const query:RequirementSourceCountsQuery=typeof input==="string"?{pool:input}:(input??{});
const values:unknown[]=[];
const processingState=query.processingState??"active";
const conds:string[]=[
  processingState==="active"?"r.processing_state='active'":(() => {values.push(processingState);return processingStateFilterSql(`$${values.length}`);})(),
  query.deleted===true?"r.deleted_at IS NOT NULL":"r.deleted_at IS NULL",
];
if(query.deletedBy!==undefined){values.push(query.deletedBy);conds.push(`r.deleted_by=$${values.length}::text`);}
if(query.pool!=="all"){values.push(query.pool??"product");conds.push(poolFilterSql(`$${values.length}`));}
if(query.q!==undefined){values.push(escapeIlikePattern(query.q));conds.push(`r.title ILIKE '%'||$${values.length}||'%'`);}
if(query.executorName!==undefined){values.push(query.executorName);conds.push(executorNameFilterSql(`$${values.length}`));}
if(query.pullState!==undefined){values.push(query.pullState);conds.push(`r.pull_state=$${values.length}`);}
if(query.analysisState!==undefined){values.push(query.analysisState);conds.push(`r.analysis_state=$${values.length}`);}
if(query.ownerState!==undefined){values.push(query.ownerState);conds.push(`r.owner_state=$${values.length}`);}
if(query.unassigned!==undefined){conds.push(`${effectiveOwnerNameSql("r")} ${query.unassigned?"IS NULL":"IS NOT NULL"}`);}
if(query.pushState!==undefined){values.push(query.pushState);conds.push(`r.push_state=$${values.length}`);}
if(query.workStatuses&&query.workStatuses.length>0){values.push(query.workStatuses);conds.push(`r.work_status = ANY($${values.length}::text[])`);}
if(query.priority!==undefined){values.push(query.priority);conds.push(`COALESCE(r.priority_override, sv.priority)=$${values.length}::text`);}
if(query.ownerFeishuUserId!==undefined){values.push(query.ownerFeishuUserId);conds.push(`(${ownerMatchSql(`$${values.length}`)})`);}
if(query.batchId!==undefined){values.push(query.batchId);conds.push(`r.latest_batch_id=$${values.length}::uuid`);}
if(query.since!==undefined){values.push(query.since);conds.push(`r.last_seen_at >= $${values.length}::timestamptz`);}
if(query.until!==undefined){values.push(query.until);conds.push(`r.last_seen_at <= $${values.length}::timestamptz`);}
const joinScore=query.priority!==undefined?" LEFT JOIN requirement_score_versions sv ON sv.id=r.current_score_version_id":"";
const{rows}=await this.pool.query(`SELECT COUNT(*) FILTER (WHERE r.source_type='teambition')::int AS teambition, COUNT(*) FILTER (WHERE r.source_type='web_manual' AND COALESCE(r.source_payload->>'intakeOrigin','')<>'chat_paste')::int AS web_manual, COUNT(*) FILTER (WHERE r.source_type='base_form')::int AS base_form, COUNT(*) FILTER (WHERE r.source_type='web_manual' AND r.source_payload->>'intakeOrigin'='chat_paste')::int AS chat_paste, COUNT(*)::int AS total FROM requirements r LEFT JOIN source_configs sc ON sc.id=r.source_config_id${joinScore} WHERE ${conds.join(" AND ")}`,values);const row=rows[0]??{};return{teambition:Number(row.teambition??0),web_manual:Number(row.web_manual??0),base_form:Number(row.base_form??0),chat_paste:Number(row.chat_paste??0),all:Number(row.total??0)};}
async updateAnalysisState(requirementId:string,to:AnalysisState){
    // CAS：并发迁移只允许一个写入成功；重读后若仍合法则重试，否则按原 transition 规则抛错。
    for(let attempt=0;attempt<3;attempt+=1){
      const{rows}=await this.pool.query("SELECT analysis_state FROM requirements WHERE id=$1",[requirementId]);
      if(!rows[0])throw new Error(`Requirement not found: ${requirementId}`);
      const from=String(rows[0].analysis_state) as AnalysisState;
      assertTransition("analysis",from,to);
      const updated=await this.pool.query("UPDATE requirements SET analysis_state=$2,updated_at=now() WHERE id=$1 AND analysis_state=$3 RETURNING id",[requirementId,to,from]);
      if(updated.rowCount)return;
    }
    throw new Error("Requirement analysis state changed concurrently; retry the operation.");
  }
async setOwner(requirementId:string,feishuUserId:string|null,state:OwnerState){
    // CAS：负责人状态被并发修改时避免后写覆盖。
    for(let attempt=0;attempt<3;attempt+=1){
      const{rows}=await this.pool.query("SELECT owner_state FROM requirements WHERE id=$1",[requirementId]);
      if(!rows[0])throw new Error(`Requirement not found: ${requirementId}`);
      const from=String(rows[0].owner_state) as OwnerState;
      assertTransition("owner",from,state);
      const updated=await this.pool.query("UPDATE requirements SET owner_state=$2,updated_at=now() WHERE id=$1 AND owner_state=$3 RETURNING id",[requirementId,state,from]);
      if(updated.rowCount)return;
    }
    throw new Error("Requirement owner state changed concurrently; retry the operation.");
  }
async assignManualOwner(requirementId:string,owner:Omit<RequirementManualOwner,"pushedFeishuUserId"|"assignmentVersion">,auditEvent?:AuditEventInput){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    const{rows}=await c.query("SELECT owner_state,manual_owner_feishu_user_id,manual_owner_feishu_id_type FROM requirements WHERE id=$1 FOR UPDATE",[requirementId]);
    if(!rows[0])throw new Error(`Requirement not found: ${requirementId}`);
    assertTransition("owner",String(rows[0].owner_state) as OwnerState,"manually_mapped");
    // 重复分配同一负责人（同一 id 类型）是幂等操作：不递增 assignmentVersion，也不产生新的推送事件。
    const unchanged=rows[0].manual_owner_feishu_user_id===owner.feishuUserId&&rows[0].manual_owner_feishu_id_type===owner.feishuIdType;
    await c.query("UPDATE requirements SET owner_state='manually_mapped',manual_owner_feishu_user_id=$2,manual_owner_feishu_id_type=$3,manual_owner_name=$4,manual_owner_assigned_by=$5,manual_owner_assigned_at=$6,manual_owner_assignment_version=manual_owner_assignment_version+$7,updated_at=now() WHERE id=$1",[requirementId,owner.feishuUserId,owner.feishuIdType,owner.name,owner.assignedBy,owner.assignedAt,unchanged?0:1]);
    if(auditEvent)await appendAuditInTransaction(c,auditEvent,requirementId);
    await c.query("COMMIT");
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
async markManualOwnerPushed(requirementId:string,feishuUserId:string){await this.pool.query("UPDATE requirements SET manual_owner_pushed_feishu_user_id=$2,updated_at=now() WHERE id=$1 AND manual_owner_feishu_user_id=$2",[requirementId,feishuUserId]);}
async releaseManualOwner(requirementId:string,state:OwnerState,auditEvent?:AuditEventInput){const c=await this.pool.connect();try{await c.query("BEGIN");const{rows}=await c.query("SELECT owner_state FROM requirements WHERE id=$1 FOR UPDATE",[requirementId]);if(!rows[0])throw new Error(`Requirement not found: ${requirementId}`);const from=String(rows[0].owner_state) as OwnerState;if(from!==state&&!canTransition("owner",from,state)){assertTransition("owner",from,"pending_mapping");assertTransition("owner","pending_mapping",state);}await c.query("UPDATE requirements SET owner_state=$2,manual_owner_feishu_user_id=NULL,manual_owner_feishu_id_type=NULL,manual_owner_name=NULL,manual_owner_assigned_by=NULL,manual_owner_assigned_at=NULL,manual_owner_pushed_feishu_user_id=NULL,updated_at=now() WHERE id=$1",[requirementId,state]);if(auditEvent)await appendAuditInTransaction(c,auditEvent,requirementId);await c.query("COMMIT");}catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}}
async clearManualOwner(requirementId:string){await this.pool.query("UPDATE requirements SET manual_owner_feishu_user_id=NULL,manual_owner_feishu_id_type=NULL,manual_owner_name=NULL,manual_owner_assigned_by=NULL,manual_owner_assigned_at=NULL,manual_owner_pushed_feishu_user_id=NULL,updated_at=now() WHERE id=$1",[requirementId]);}
async markLastPushedOwner(requirementId:string,owner:{feishuUserId:string;feishuIdType:"open_id"|"user_id"|"union_id"}|null){await this.pool.query("UPDATE requirements SET last_pushed_owner_feishu_user_id=$2,last_pushed_owner_feishu_id_type=$3,updated_at=now() WHERE id=$1",[requirementId,owner?.feishuUserId??null,owner?.feishuIdType??null]);}
async setCollaborators(requirementId:string,collaborators:RequirementCollaborator[],auditEvent?:AuditEventInput){
  const c=await this.pool.connect();
  try{
    await c.query("BEGIN");
    const{rows}=await c.query("UPDATE requirements SET collaborators=$2::jsonb,updated_at=now() WHERE id=$1 RETURNING *",[requirementId,JSON.stringify(collaborators)]);
    if(!rows[0]){await c.query("ROLLBACK");return null;}
    if(auditEvent)await appendAuditInTransaction(c,auditEvent,requirementId);
    await c.query("COMMIT");
    return requirement(rows[0]);
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
async getResolution(requirementId:string){
    const{rows}=await this.pool.query("SELECT rr.decision,rr.review_state,rr.canonical_requirement_id,cr.platform_requirement_id AS canonical_platform_requirement_id,rr.canonical_tb_requirement_id,rr.reason,rr.version,rr.decided_by,rr.decided_at FROM requirement_resolutions rr JOIN requirements r ON r.source_config_id=rr.source_config_id AND r.teambition_requirement_id=rr.teambition_requirement_id LEFT JOIN requirements cr ON cr.id=rr.canonical_requirement_id WHERE r.id=$1",[requirementId]);
    return rows[0]?resolution(rows[0]):null;
  }
  async decideResolution(p:{requirementId:string;decision:"duplicate"|"ignored"|"confirmed_unique";canonicalRequirementId:string|null;reason:string|null;actorId:string;expectedVersion:number;now:string;auditEvent?:AuditEventInput}){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const reqRow=await c.query("SELECT source_config_id,teambition_requirement_id FROM requirements WHERE id=$1 FOR UPDATE",[p.requirementId]);
      if(!reqRow.rows[0]||!reqRow.rows[0].source_config_id||!reqRow.rows[0].teambition_requirement_id){await c.query("ROLLBACK");return{outcome:"not_found" as const};}
      const sourceConfigId=String(reqRow.rows[0].source_config_id),tbId=String(reqRow.rows[0].teambition_requirement_id);
      let canonicalTbId:string|null=null;
      if(p.canonicalRequirementId){const canonical=await c.query("SELECT source_config_id,teambition_requirement_id FROM requirements WHERE id=$1",[p.canonicalRequirementId]);canonicalTbId=canonical.rows[0]?.teambition_requirement_id??null;}
      const current=await c.query("SELECT version FROM requirement_resolutions WHERE source_config_id=$1 AND teambition_requirement_id=$2 FOR UPDATE",[sourceConfigId,tbId]);
      const currentVersion=current.rows[0]?Number(current.rows[0].version):0;
      if(currentVersion!==p.expectedVersion){await c.query("ROLLBACK");return{outcome:"version_conflict" as const,version:currentVersion};}
      const{rows}=await c.query("INSERT INTO requirement_resolutions(id,source_config_id,teambition_requirement_id,decision,canonical_requirement_id,canonical_tb_requirement_id,review_state,reason,decided_by,decided_at,version) VALUES($1,$2,$3,$4,$5,$6,'confirmed',$7,$8,$9,1) ON CONFLICT(source_config_id,teambition_requirement_id) DO UPDATE SET decision=EXCLUDED.decision,canonical_requirement_id=EXCLUDED.canonical_requirement_id,canonical_tb_requirement_id=EXCLUDED.canonical_tb_requirement_id,review_state='confirmed',reason=EXCLUDED.reason,decided_by=EXCLUDED.decided_by,decided_at=EXCLUDED.decided_at,version=requirement_resolutions.version+1,updated_at=now() RETURNING version",[randomUUID(),sourceConfigId,tbId,p.decision,p.canonicalRequirementId??null,canonicalTbId,p.reason,p.actorId,p.now]);
      const nextVersion=Number(rows[0].version);
      // 触发 BEFORE UPDATE 触发器，按决策表重算 processing_state（单一事实源）。
      await c.query("UPDATE requirements SET updated_at=now() WHERE id=$1",[p.requirementId]);
      if(p.auditEvent)await appendAuditInTransaction(c,{...p.auditEvent,safeDetails:{...p.auditEvent.safeDetails,version:nextVersion}},p.requirementId);
      await c.query("COMMIT");
      return{outcome:"saved" as const,version:nextVersion};
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async clearResolution(p:{requirementId:string;expectedVersion:number;auditEvent?:AuditEventInput}){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const reqRow=await c.query("SELECT source_config_id,teambition_requirement_id FROM requirements WHERE id=$1 FOR UPDATE",[p.requirementId]);
      if(!reqRow.rows[0]||!reqRow.rows[0].source_config_id||!reqRow.rows[0].teambition_requirement_id){await c.query("ROLLBACK");return{outcome:"not_found" as const};}
      const sourceConfigId=String(reqRow.rows[0].source_config_id),tbId=String(reqRow.rows[0].teambition_requirement_id);
      const current=await c.query("SELECT version FROM requirement_resolutions WHERE source_config_id=$1 AND teambition_requirement_id=$2 FOR UPDATE",[sourceConfigId,tbId]);
      if(!current.rows[0]){await c.query("ROLLBACK");return{outcome:"not_found" as const};}
      if(Number(current.rows[0].version)!==p.expectedVersion){await c.query("ROLLBACK");return{outcome:"version_conflict" as const,version:Number(current.rows[0].version)};}
      await c.query("DELETE FROM requirement_resolutions WHERE source_config_id=$1 AND teambition_requirement_id=$2",[sourceConfigId,tbId]);
      await c.query("UPDATE requirements SET updated_at=now() WHERE id=$1",[p.requirementId]);
      if(p.auditEvent)await appendAuditInTransaction(c,p.auditEvent,p.requirementId);
      await c.query("COMMIT");
      return{outcome:"cleared" as const};
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  // V02-T26：人工优先级覆盖。null=清除（四列一起置空，CHECK 约束保证完整性）；带 auditEvent 时同事务落审计。
  async setPriorityOverride(requirementId:string,p:{priority:PriorityLevel|null;reason:string|null;actorId:string;at:string;auditEvent?:AuditEventInput}){
    if(!p.auditEvent){
      const{rows}=p.priority===null
        ?await this.pool.query("UPDATE requirements SET priority_override=NULL,priority_override_reason=NULL,priority_override_actor_id=NULL,priority_override_at=NULL,updated_at=now() WHERE id=$1 RETURNING *",[requirementId])
        :await this.pool.query("UPDATE requirements SET priority_override=$2,priority_override_reason=$3,priority_override_actor_id=$4,priority_override_at=$5,updated_at=now() WHERE id=$1 RETURNING *",[requirementId,p.priority,p.reason,p.actorId,p.at]);
      if(!rows[0])return{outcome:"not_found" as const};
      return{outcome:"saved" as const,override:requirement(rows[0]).priorityOverride??null};
    }
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const{rows}=p.priority===null
        ?await c.query("UPDATE requirements SET priority_override=NULL,priority_override_reason=NULL,priority_override_actor_id=NULL,priority_override_at=NULL,updated_at=now() WHERE id=$1 RETURNING *",[requirementId])
        :await c.query("UPDATE requirements SET priority_override=$2,priority_override_reason=$3,priority_override_actor_id=$4,priority_override_at=$5,updated_at=now() WHERE id=$1 RETURNING *",[requirementId,p.priority,p.reason,p.actorId,p.at]);
      if(!rows[0]){await c.query("COMMIT");return{outcome:"not_found" as const};}
      await appendAuditInTransaction(c,p.auditEvent,requirementId);
      await c.query("COMMIT");
      return{outcome:"saved" as const,override:requirement(rows[0]).priorityOverride??null};
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  // V02-T26：分析补充上下文。null=清除（三列一起置空）；带 auditEvent 时同事务落审计。
  async setAnalysisContext(requirementId:string,p:{context:string|null;actorId:string;at:string;auditEvent?:AuditEventInput}){
    if(!p.auditEvent){
      const{rows}=p.context===null
        ?await this.pool.query("UPDATE requirements SET analysis_context_note=NULL,analysis_context_updated_at=NULL,analysis_context_updated_by=NULL,updated_at=now() WHERE id=$1 RETURNING *",[requirementId])
        :await this.pool.query("UPDATE requirements SET analysis_context_note=$2,analysis_context_updated_at=$3,analysis_context_updated_by=$4,updated_at=now() WHERE id=$1 RETURNING *",[requirementId,p.context,p.at,p.actorId]);
      if(!rows[0])return{outcome:"not_found" as const};
      return{outcome:"updated" as const,context:requirement(rows[0]).analysisContext??null};
    }
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const{rows}=p.context===null
        ?await c.query("UPDATE requirements SET analysis_context_note=NULL,analysis_context_updated_at=NULL,analysis_context_updated_by=NULL,updated_at=now() WHERE id=$1 RETURNING *",[requirementId])
        :await c.query("UPDATE requirements SET analysis_context_note=$2,analysis_context_updated_at=$3,analysis_context_updated_by=$4,updated_at=now() WHERE id=$1 RETURNING *",[requirementId,p.context,p.at,p.actorId]);
      if(!rows[0]){await c.query("COMMIT");return{outcome:"not_found" as const};}
      await appendAuditInTransaction(c,p.auditEvent,requirementId);
      await c.query("COMMIT");
      return{outcome:"updated" as const,context:requirement(rows[0]).analysisContext??null};
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async markSourceMissing(p:{sourceConfigId:string;seenTeambitionIds:string[];now:string}){
    // 已标记的行不覆盖首次缺失时间；JSON 数组参数在妙搭 Drizzle 传输下与 pg 行为一致。
    const updated=await this.pool.query("UPDATE requirements SET source_missing_since=$3::timestamptz,updated_at=now() WHERE source_config_id=$1 AND source_missing_since IS NULL AND teambition_requirement_id IS NOT NULL AND teambition_requirement_id NOT LIKE 'rqsys-fixture-%' AND teambition_requirement_id NOT IN (SELECT jsonb_array_elements_text($2::jsonb))",[p.sourceConfigId,JSON.stringify(p.seenTeambitionIds),p.now]);
    return updated.rowCount??0;
  }
  async listDuplicates(requirementId:string){const{rows}=await this.pool.query("SELECT id,title,teambition_requirement_id FROM requirements WHERE duplicate_of_requirement_id=$1 AND deleted_at IS NULL ORDER BY source_created_at NULLS LAST,teambition_requirement_id",[requirementId]);return rows.map((r:any)=>({id:String(r.id),title:String(r.title),teambitionRequirementId:String(r.teambition_requirement_id)}));}
async listKnownTeambitionIds(sourceConfigId:string){const{rows}=await this.pool.query("SELECT teambition_requirement_id FROM requirements WHERE source_config_id=$1 AND teambition_requirement_id IS NOT NULL",[sourceConfigId]);return rows.map((r:any)=>String(r.teambition_requirement_id));}
async listDuplicateCandidates(p:{requirementId:string;sourceConfigId:string|null;titleKey?:string}){const values:unknown[]=[p.requirementId,p.sourceConfigId];const titleClause=p.titleKey!==undefined?(values.push(p.titleKey),` AND lower(regexp_replace(btrim(normalize(title,NFKC)),'\\s+',' ','g'))=$${values.length}::text`):"";const{rows}=await this.pool.query(`SELECT id,title,platform_requirement_id,teambition_requirement_id FROM requirements WHERE id<>$1 AND deleted_at IS NULL AND COALESCE(processing_state,'active')='active' AND (($2::uuid IS NOT NULL AND source_config_id=$2::uuid) OR ($2::uuid IS NULL AND source_config_id IS NULL))${titleClause} ORDER BY source_created_at NULLS LAST,platform_requirement_id`,values);return rows.map((r:any)=>({id:String(r.id),title:String(r.title),platformRequirementId:String(r.platform_requirement_id),teambitionRequirementId:r.teambition_requirement_id??null}));}
async listSimilarRequirements(p:{requirementId:string;sourceConfigId:string|null;title:string;days?:number;minSimilarity?:number;limit?:number}){const title=p.title.trim();if(!title)return[];const days=Math.max(1,Math.min(365,p.days??90));const minSim=p.minSimilarity??0.35;const limit=Math.max(1,Math.min(20,p.limit??10));const since=new Date(Date.now()-days*24*60*60*1000).toISOString();const{rows}=await this.pool.query("SELECT id,platform_requirement_id,title,similarity(title,$3::text) AS sim,created_at FROM requirements WHERE id<>$1::uuid AND deleted_at IS NULL AND COALESCE(processing_state,'active')='active' AND (($2::uuid IS NOT NULL AND source_config_id=$2::uuid) OR ($2::uuid IS NULL AND source_config_id IS NULL)) AND created_at>=$5::timestamptz AND similarity(title,$3::text)>=$4::real ORDER BY sim DESC,created_at DESC LIMIT $6::int",[p.requirementId,p.sourceConfigId,title,minSim,since,limit]);return rows.map((r:any)=>({id:String(r.id),platformRequirementId:String(r.platform_requirement_id),title:String(r.title),similarity:Math.round(Number(r.sim)*100)/100,createdAt:asDate(r.created_at)??""}));}
async listTitleCandidates(sourceConfigId:string){const{rows}=await this.pool.query("SELECT id,teambition_requirement_id,title,source_created_at,duplicate_of_requirement_id FROM requirements WHERE source_config_id=$1 AND deleted_at IS NULL",[sourceConfigId]);return rows.map((r:any)=>({id:String(r.id),teambitionRequirementId:String(r.teambition_requirement_id),title:String(r.title),sourceCreatedAt:asDate(r.source_created_at),duplicateOfRequirementId:r.duplicate_of_requirement_id??null}));}
async setDuplicateOf(requirementId:string,canonicalRequirementId:string|null){await this.pool.query("UPDATE requirements SET duplicate_of_requirement_id=$2,updated_at=now() WHERE id=$1 AND duplicate_of_requirement_id IS DISTINCT FROM $2",[requirementId,canonicalRequirementId]);}
async setBaseRecord(requirementId:string,baseRecordId:string,pushedAt:string){await this.pool.query("UPDATE requirements SET base_record_id=$2,last_pushed_at=$3,updated_at=now() WHERE id=$1",[requirementId,baseRecordId,pushedAt]);}
async setPushState(requirementId:string,state:PushState){
    // CAS：推送状态迁移串行化，同一需求不会被两个 worker 同时推进。
    for(let attempt=0;attempt<3;attempt+=1){
      const{rows}=await this.pool.query("SELECT push_state FROM requirements WHERE id=$1",[requirementId]);
      if(!rows[0])throw new Error(`Requirement not found: ${requirementId}`);
      const from=String(rows[0].push_state) as PushState;
      assertTransition("push",from,state);
      const updated=await this.pool.query("UPDATE requirements SET push_state=$2,updated_at=now() WHERE id=$1 AND push_state=$3 RETURNING id",[requirementId,state,from]);
      if(updated.rowCount)return;
    }
    throw new Error("Requirement push state changed concurrently; retry the operation.");
  }
// 同一需求的推送串行化（无连接池自死锁）：
// 1. 进程内按 requirementId 串行队列，避免同进程重复轮询 DB；
// 2. 跨实例使用 system_flags 原子租约（单条短 SQL 抢占 + 心跳续约 + finally 释放），
//    外部 HTTP I/O 与 fn() 内部查询期间不占用任何连接池事务连接，兼容 pg.Pool 与妙搭 DrizzlePool。
private async withLocalRequirementLock<T>(requirementId:string,fn:()=>Promise<T>):Promise<T>{
  const previous=this.localLocks.get(requirementId)??Promise.resolve();
  let release!:()=>void;
  const current=new Promise<void>((resolve)=>{release=resolve;});
  const tail=previous.then(()=>current);
  this.localLocks.set(requirementId,tail);
  await previous;
  try{return await fn();}
  finally{
    release();
    if(this.localLocks.get(requirementId)===tail)this.localLocks.delete(requirementId);
  }
}
async withRequirementLock<T>(requirementId:string,fn:()=>Promise<T>):Promise<T>{
  return this.withLocalRequirementLock(requirementId,async()=>{
    const lockName=`lock:requirement:${requirementId}`;
    const owner=randomUUID();
    const deadline=Date.now()+REQUIREMENT_LOCK_WAIT_TIMEOUT_MS;
    let acquired=false;
    while(!acquired){
      const nowMs=Date.now();
      const nowIso=new Date(nowMs).toISOString();
      const expiresAt=new Date(nowMs+REQUIREMENT_LOCK_TTL_MS).toISOString();
      const{rows}=await this.pool.query(
        "INSERT INTO system_flags(name,value,updated_at) VALUES($1,$2::jsonb,$3::timestamptz) ON CONFLICT(name) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at WHERE (system_flags.value->>'expiresAt') IS NULL OR (system_flags.value->>'expiresAt')::timestamptz <= $3::timestamptz RETURNING name",
        [lockName,JSON.stringify({owner,expiresAt}),nowIso],
      );
      if(rows.length>0){acquired=true;break;}
      if(Date.now()>=deadline)throw new Error(`Requirement lock wait timed out for ${requirementId}`);
      await new Promise((resolve)=>setTimeout(resolve,50));
    }
    const renewTimer=setInterval(()=>{
      const nowMs=Date.now();
      const nowIso=new Date(nowMs).toISOString();
      const expiresAt=new Date(nowMs+REQUIREMENT_LOCK_TTL_MS).toISOString();
      void this.pool.query(
        "UPDATE system_flags SET value=$3::jsonb,updated_at=$4::timestamptz WHERE name=$1 AND value->>'owner'=$2",
        [lockName,owner,JSON.stringify({owner,expiresAt}),nowIso],
      ).catch(()=>{/* 续约失败由租约过期与调用方兜底 */});
    },REQUIREMENT_LOCK_RENEW_MS);
    renewTimer.unref?.();
    try{return await fn();}
    finally{
      clearInterval(renewTimer);
      try{await this.pool.query("DELETE FROM system_flags WHERE name=$1 AND value->>'owner'=$2",[lockName,owner]);}
      catch{/* 释放失败不掩盖原始错误，租约 TTL 自动回收 */}
    }
  });
}}
export { PostgresAnalysisRunRepository };
import { PostgresAnalysisRunRepository } from "./analysis-run-repository.js";
import { PostgresRequirementAssessmentRepository } from "./requirement-assessment-repository.js";
import { PostgresRequirementPrdPromptRepository } from "./prd-prompt-repository.js";

/** 人工映射冲突：目标飞书账号已绑定到另一位人员。HTTP 层据此返回 409，不伪装成依赖故障。 */
export class PersonMappingConflict extends Error {
  constructor(message = "The Feishu account is already mapped to another person.") { super(message); this.name = "PersonMappingConflict"; }
}
export class PostgresPersonMappingRepository implements PersonMappingRepository {
  constructor(private readonly pool: Pool) {}
  async upsertManual(p: { sourceConfigId: string; teambitionUserId: string | null; teambitionDisplayName: string | null; feishuUserId: string; feishuIdType: "open_id" | "user_id" | "union_id"; createdBy: string | null; now: string }) {
    const normalized = p.teambitionDisplayName?.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase() ?? null;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query("SELECT * FROM person_mappings WHERE source_config_id=$1 AND active AND match_method='manual' AND teambition_user_id IS NOT DISTINCT FROM $2 AND feishu_user_id=$3 AND feishu_id_type=$4 LIMIT 1 FOR UPDATE", [p.sourceConfigId, p.teambitionUserId, p.feishuUserId, p.feishuIdType]);
      if (existing.rows[0]) { await client.query("COMMIT"); return mapping(existing.rows[0]); }
      // 人员页绑定与需求详情的人工映射共用 person_mappings：同一飞书账号不能同时指向两位人员，
      // 否则按姓名自动匹配会出现两个人抢一个账号。冲突交给 HTTP 层返回 409。
      if (p.teambitionUserId === null) {
        const taken = await client.query("SELECT teambition_display_name FROM person_mappings WHERE source_config_id=$1 AND active AND feishu_user_id=$2 AND feishu_id_type=$3 AND normalized_name IS DISTINCT FROM $4 LIMIT 1 FOR UPDATE", [p.sourceConfigId, p.feishuUserId, p.feishuIdType, normalized]);
        if (taken.rows[0]) throw new PersonMappingConflict(`该飞书账号已绑定到「${String(taken.rows[0].teambition_display_name ?? "其他人员")}」，请先解除那边的人员绑定。`);
      }
      // 人员维度（无 TB user ID）按规范化姓名去重，且不限制 match_method：
      // 人员页绑定是 unique_name、需求详情人工映射是 manual，两者同时活跃会让按姓名解析变成歧义。
      await client.query("UPDATE person_mappings SET active=false,updated_at=$2 WHERE source_config_id=$1 AND active AND teambition_user_id IS NOT DISTINCT FROM $3 AND ($3::text IS NOT NULL OR normalized_name IS NOT DISTINCT FROM $4)", [p.sourceConfigId, p.now, p.teambitionUserId, normalized]);
      const { rows } = await client.query("INSERT INTO person_mappings(id,source_config_id,teambition_user_id,teambition_display_name,normalized_name,feishu_user_id,feishu_id_type,match_method,created_by,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,'manual',$8,$9,$9) RETURNING *", [randomUUID(), p.sourceConfigId, p.teambitionUserId, p.teambitionDisplayName, normalized, p.feishuUserId, p.feishuIdType, p.createdBy, p.now]);
      await client.query("COMMIT");
      return mapping(rows[0]);
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async resolveActive(s: string, b: { tbUserId?: string; normalizedName?: string }) {
    // 同名多条不同身份是歧义；同名同身份（人员页绑定 + 需求详情映射指向同一账号）不算歧义。
    const sql = b.tbUserId
      ? "SELECT * FROM person_mappings WHERE source_config_id=$1 AND active AND teambition_user_id=$2 ORDER BY updated_at DESC,id"
      : "SELECT * FROM person_mappings WHERE source_config_id=$1 AND active AND normalized_name=$2 ORDER BY updated_at DESC,id";
    const { rows } = await this.pool.query(sql, [s, b.tbUserId ?? b.normalizedName]);
    if (rows.length === 0) return null;
    return new Set(rows.map((row) => `${row.feishu_user_id}|${row.feishu_id_type}`)).size === 1 ? mapping(rows[0]) : null;
  }
  async listActive(sourceConfigId: string) {
    const { rows } = await this.pool.query("SELECT * FROM person_mappings WHERE source_config_id=$1 AND active ORDER BY updated_at DESC,id", [sourceConfigId]);
    return rows.map(mapping);
  }
}
export class PostgresPmSnapshotRepository implements PmSnapshotRepository{constructor(private readonly pool:Pool){}async append(p:{requirementId:string;sourceVersion:number;baseRecordId:string;pmValues:Record<string,unknown>;capturedAt:string}){const{rows}=await this.pool.query("INSERT INTO pm_snapshots(id,requirement_id,source_version,base_record_id,pm_values,captured_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[randomUUID(),p.requirementId,p.sourceVersion,p.baseRecordId,p.pmValues,p.capturedAt]);return pmSnapshot(rows[0]);}async latest(id:string){const{rows}=await this.pool.query("SELECT * FROM pm_snapshots WHERE requirement_id=$1 ORDER BY source_version DESC,captured_at DESC LIMIT 1",[id]);return rows[0]?pmSnapshot(rows[0]):null;}}
export class PostgresBasePushRunRepository implements BasePushRunRepository{constructor(private readonly pool:Pool){}async append(p:{requirementId:string;sourceVersion:number;pushVersion:number;idempotencyKey:string;startedAt:string}){const{rows}=await this.pool.query("INSERT INTO base_push_runs(id,requirement_id,source_version,push_version,status,idempotency_key,started_at) VALUES($1,$2,$3,$4,'running',$5,$6) ON CONFLICT(idempotency_key) DO NOTHING RETURNING *",[randomUUID(),p.requirementId,p.sourceVersion,p.pushVersion,p.idempotencyKey,p.startedAt]);if(rows[0])return basePush(rows[0]);const q=await this.pool.query("SELECT * FROM base_push_runs WHERE idempotency_key=$1",[p.idempotencyKey]);return basePush(q.rows[0]);}async findByIdempotencyKey(key:string){const{rows}=await this.pool.query("SELECT * FROM base_push_runs WHERE idempotency_key=$1",[key]);return rows[0]?basePush(rows[0]):null;}async latest(requirementId:string){const{rows}=await this.pool.query("SELECT * FROM base_push_runs WHERE requirement_id=$1 ORDER BY started_at DESC,id DESC LIMIT 1",[requirementId]);return rows[0]?basePush(rows[0]):null;}async latestSuccessful(requirementId:string){const{rows}=await this.pool.query("SELECT * FROM base_push_runs WHERE requirement_id=$1 AND status='pushed' ORDER BY source_version DESC,push_version DESC LIMIT 1",[requirementId]);return rows[0]?basePush(rows[0]):null;}async restart(id:string,startedAt:string){const{rows}=await this.pool.query("UPDATE base_push_runs SET status='running',started_at=$2,completed_at=NULL,safe_error_code=NULL,safe_error_summary=NULL WHERE id=$1 AND status IN ('failed','running') RETURNING *",[id,startedAt]);return rows[0]?basePush(rows[0]):null;}async updateResult(id:string,r:{status:"pushed"|"failed";baseRecordId?:string;safeErrorCode?:string;safeErrorSummary?:string;completedAt:string}){const{rows}=await this.pool.query("UPDATE base_push_runs SET status=$2,base_record_id=$3,safe_error_code=$4,safe_error_summary=$5,completed_at=$6 WHERE id=$1 RETURNING *",[id,r.status,r.baseRecordId??null,r.safeErrorCode??null,r.safeErrorSummary??null,r.completedAt]);return rows[0]?basePush(rows[0]):null;}}
export class PostgresPipelineJobRepository implements PipelineJobRepository{constructor(private readonly pool:Pool){}async enqueue(p:{jobType:PipelineJobType;dedupeKey:string;payload:Record<string,unknown>;availableAt:string;maxAttempts?:number}){
  const inserted=await this.pool.query("INSERT INTO pipeline_jobs(id,job_type,dedupe_key,payload,available_at,max_attempts) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(dedupe_key) DO UPDATE SET payload=excluded.payload,available_at=excluded.available_at,status='queued',attempt_count=0,locked_until=NULL,last_error_code=NULL,last_error_summary=NULL,updated_at=now() WHERE pipeline_jobs.status IN ('failed','cancelled') RETURNING *",[randomUUID(),p.jobType,p.dedupeKey,p.payload,p.availableAt,p.maxAttempts??5]);
  if(inserted.rows[0])return job(inserted.rows[0]);
  const existing=await this.pool.query("SELECT * FROM pipeline_jobs WHERE dedupe_key=$1",[p.dedupeKey]);
  if(!existing.rows[0])throw new Error("Pipeline job enqueue did not return or find a persisted job");
  return job(existing.rows[0]);
}async findByDedupeKey(key:string){const{rows}=await this.pool.query("SELECT * FROM pipeline_jobs WHERE dedupe_key=$1",[key]);return rows[0]?job(rows[0]):null;}async listExhaustedRunning(now:string,limit:number,pool?:SourcePool){const{rows}=await this.pool.query("SELECT j.* FROM pipeline_jobs j WHERE j.status='running' AND j.attempt_count >= j.max_attempts AND (j.locked_until IS NULL OR j.locked_until <= $1::timestamptz) AND j.job_type IN ('base_push','kano_run') AND (((j.payload->>'sourceId' IS NOT NULL AND EXISTS (SELECT 1 FROM source_configs sc WHERE sc.id::text=j.payload->>'sourceId' AND sc.pool=$3::text)) OR (j.payload->>'requirementId' IS NOT NULL AND EXISTS (SELECT 1 FROM requirements rq LEFT JOIN source_configs sc ON sc.id=rq.source_config_id WHERE rq.id::text=j.payload->>'requirementId' AND (($3::text='product' AND (rq.source_config_id IS NULL OR sc.pool='product')) OR ($3::text='group' AND sc.pool='group')))) OR (j.payload->>'sourceId' IS NULL AND j.payload->>'requirementId' IS NULL AND $3::text='product') OR ($3::text='product' AND (j.payload->>'sourceId' IS NULL OR NOT EXISTS (SELECT 1 FROM source_configs sc WHERE sc.id::text=j.payload->>'sourceId')) AND (j.payload->>'requirementId' IS NULL OR NOT EXISTS (SELECT 1 FROM requirements rq WHERE rq.id::text=j.payload->>'requirementId'))))) ORDER BY j.updated_at, j.created_at LIMIT $2",[now,limit,pool??"product"]);return rows.map(job);}async listFailed(limit:number,pool?:SourcePool){const{rows}=await this.pool.query("SELECT j.* FROM pipeline_jobs j WHERE j.status='failed' AND (((j.payload->>'sourceId' IS NOT NULL AND EXISTS (SELECT 1 FROM source_configs sc WHERE sc.id::text=j.payload->>'sourceId' AND sc.pool=$2::text)) OR (j.payload->>'requirementId' IS NOT NULL AND EXISTS (SELECT 1 FROM requirements rq LEFT JOIN source_configs sc ON sc.id=rq.source_config_id WHERE rq.id::text=j.payload->>'requirementId' AND (($2::text='product' AND (rq.source_config_id IS NULL OR sc.pool='product')) OR ($2::text='group' AND sc.pool='group')))) OR (j.payload->>'sourceId' IS NULL AND j.payload->>'requirementId' IS NULL AND $2::text='product') OR ($2::text='product' AND (j.payload->>'sourceId' IS NULL OR NOT EXISTS (SELECT 1 FROM source_configs sc WHERE sc.id::text=j.payload->>'sourceId')) AND (j.payload->>'requirementId' IS NULL OR NOT EXISTS (SELECT 1 FROM requirements rq WHERE rq.id::text=j.payload->>'requirementId'))))) ORDER BY j.updated_at DESC, j.id DESC LIMIT $1",[limit,pool??"product"]);return rows.map(job);}async renewLease(id:string,p:{expectedAttempt:number;leaseMs:number;now:string}){const{rowCount}=await this.pool.query("UPDATE pipeline_jobs SET locked_until=$3::timestamptz + ($4::text||' milliseconds')::interval, updated_at=$3 WHERE id=$1 AND status='running' AND attempt_count=$2",[id,p.expectedAttempt,p.now,p.leaseMs]);return (rowCount??0)>0;}async claimNext(_worker:string,lease:number,now:string){const c=await this.pool.connect();try{await c.query("BEGIN");const{rows}=await c.query("SELECT id FROM pipeline_jobs WHERE ((status='queued' AND available_at <= $1) OR (status='running' AND locked_until <= $1)) AND attempt_count<max_attempts ORDER BY available_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1",[now]);if(!rows[0]){await c.query("COMMIT");return null;}const claimed=await c.query("UPDATE pipeline_jobs SET status='running',attempt_count=attempt_count+1,locked_until=$2::timestamptz + ($3::text||' milliseconds')::interval,updated_at=$2 WHERE id=$1 RETURNING *",[rows[0].id,now,lease]);await c.query("COMMIT");return job(claimed.rows[0]);}catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}}async reschedule(id:string,r:{expectedAttempt:number;backoffMs:number;errorCode?:string;errorSummary?:string;now:string}){const{rows}=await this.pool.query("UPDATE pipeline_jobs SET status='queued',available_at=$2::timestamptz + ($3::text||' milliseconds')::interval,locked_until=NULL,last_error_code=$4,last_error_summary=$5,updated_at=$2 WHERE id=$1 AND status='running' AND attempt_count=$6 RETURNING *",[id,r.now,String(r.backoffMs),r.errorCode??null,r.errorSummary??null,r.expectedAttempt]);return rows[0]?job(rows[0]):null;}async complete(id:string,r:{expectedAttempt:number;status:"succeeded"|"failed"|"cancelled";errorCode?:string;errorSummary?:string;now:string;settleSyncBatch?:boolean}){const{rows}=await this.pool.query(r.settleSyncBatch?"WITH completed AS (UPDATE pipeline_jobs SET status=$2,last_error_code=$3,last_error_summary=$4,locked_until=NULL,updated_at=$5 WHERE id=$1 AND status='running' AND attempt_count=$6 RETURNING *), settled AS (UPDATE sync_batches b SET status='failed',error_summary=$4,completed_at=$5 FROM completed WHERE completed.job_type='sync' AND completed.status='failed' AND b.id::text=(completed.payload->>'batchId') AND b.status='running' RETURNING b.id) SELECT * FROM completed":"UPDATE pipeline_jobs SET status=$2,last_error_code=$3,last_error_summary=$4,locked_until=NULL,updated_at=$5 WHERE id=$1 AND status='running' AND attempt_count=$6 RETURNING *",[id,r.status,r.errorCode??null,r.errorSummary??null,r.now,r.expectedAttempt]);return rows[0]?job(rows[0]):null;}}
export class PostgresAuditEventRepository implements AuditEventRepository{constructor(private readonly pool:Pool){}async append(e:AuditEventRecord){await this.pool.query("INSERT INTO audit_events(id,actor_id,event_type,entity_type,entity_id,result,safe_details,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[e.id,e.actorId,e.eventType,e.entityType,e.entityId,e.result,redactSafeDetails(e.safeDetails),e.occurredAt]);}async search(q:{entityId?:string;eventType?:string;since?:string;until?:string;limit:number}){const{rows}=await this.pool.query("SELECT * FROM audit_events WHERE ($1::text IS NULL OR entity_id=$1) AND ($2::timestamptz IS NULL OR occurred_at >= $2) AND ($3::timestamptz IS NULL OR occurred_at <= $3) AND ($5::text IS NULL OR event_type=$5) ORDER BY occurred_at DESC,id DESC LIMIT $4",[q.entityId??null,q.since??null,q.until??null,q.limit,q.eventType??null]);return rows.map(audit);}
// 总览 AI 区计数：事件类型逐个占位（$2,$3,…），不用数组参数也不用 FILTER；妙搭的 Drizzle 传输层
// 会把数组参数按 chunk 展开成 ANY(($2,$3)::text[])（2026-11-18 线上 42809）。entity_type 前缀保留以走 audit_events_entity_idx。
// 将 total 与 today 合并为单条条件求和查询，并和最近一条并发执行（3 次查询 → 2 次并发）。
async countByEntityType(q:{entityType:string;eventTypes:readonly string[];since:string}){
  const types=[...q.eventTypes];
  if(types.length===0)return{total:0,today:0,lastAt:null,lastEventType:null};
  const placeholders=types.map((_,i)=>`$${i+2}`).join(",");
  const typeArgs=[q.entityType,...types];
  const sinceParam=types.length+2;
  const[agg,last]=await Promise.all([
    this.pool.query(`SELECT count(*)::int AS total,COALESCE(SUM(CASE WHEN occurred_at>=$${sinceParam}::timestamptz THEN 1 ELSE 0 END),0)::int AS today FROM audit_events WHERE entity_type=$1 AND event_type IN (${placeholders})`,[...typeArgs,q.since]),
    this.pool.query(`SELECT event_type,occurred_at FROM audit_events WHERE entity_type=$1 AND event_type IN (${placeholders}) ORDER BY occurred_at DESC,id DESC LIMIT 1`,typeArgs),
  ]);
  const lastRow=last.rows[0];
  return{total:Number(agg.rows[0]?.total??0),today:Number(agg.rows[0]?.today??0),lastAt:lastRow?.occurred_at?new Date(lastRow.occurred_at).toISOString():null,lastEventType:lastRow?.event_type===null||lastRow?.event_type===undefined?null:String(lastRow.event_type)};
}}
export class PostgresModuleDictionaryRepository implements ModuleDictionaryRepository{
  constructor(private readonly pool:Pool){}
  async list(){const{rows}=await this.pool.query("SELECT * FROM module_dictionary_versions ORDER BY version DESC");return rows.map(dictionary);}
  async get(v:number){const{rows}=await this.pool.query("SELECT * FROM module_dictionary_versions WHERE version=$1",[v]);return rows[0]?dictionary(rows[0]):null;}
  async create(p:{entries:unknown[];createdBy:string;now:string;auditEvent?:AuditEventInput}){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(hashtextextended('module_dictionary_versions',0)) IS NULL AS lock_acquired");
      const{rows}=await c.query("INSERT INTO module_dictionary_versions(version,status,entries,created_by,created_at) SELECT COALESCE(MAX(version),0)+1,'draft',$1,$2,$3 FROM module_dictionary_versions RETURNING *",[JSON.stringify(p.entries),p.createdBy,p.now]);
      if(p.auditEvent)await appendAuditInTransaction(c,p.auditEvent,String(rows[0]!.version));
      await c.query("COMMIT");return dictionary(rows[0]!);
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async publish(v:number,publishedAt:string,auditEvent?:AuditEventInput){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(hashtextextended('module_dictionary_versions',0)) IS NULL AS lock_acquired");
      await c.query("UPDATE module_dictionary_versions SET status='retired' WHERE status='published' AND version<>$1",[v]);
      const{rows}=await c.query("UPDATE module_dictionary_versions SET status='published',published_at=$2 WHERE version=$1 AND status='draft' RETURNING *",[v,publishedAt]);
      if(!rows[0])throw new Error("Dictionary publish requires an existing draft version");
      if(auditEvent)await appendAuditInTransaction(c,auditEvent,String(v));
      await c.query("COMMIT");return dictionary(rows[0]);
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
}
function moduleDirectoryEntries(value: unknown): FunctionModuleEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): FunctionModuleEntry[] => {
    if (typeof entry === "string" && entry.trim()) return [{ name: entry.trim(), personName: null }];
    if (typeof entry !== "object" || entry === null || typeof (entry as { name?: unknown }).name !== "string") return [];
    const row = entry as { name: string; personName?: unknown };
    return row.name.trim() ? [{ name: row.name.trim(), personName: typeof row.personName === "string" && row.personName.trim() ? row.personName.trim() : null }] : [];
  });
}
function directoryNames(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean) : [];
}
function duplicateName(names: string[], candidate: string): boolean {
  return names.some((name) => name.toLocaleLowerCase() === candidate.toLocaleLowerCase());
}
// 人员页绑定读取的映射列：只需要“姓名 → 飞书身份”的关系，不读取任何联系方式。
// 归并规则在 domain/team-directory.ts（两仓共享），这里只负责取列。
const TEAM_MAPPING_COLUMNS = "normalized_name,feishu_user_id,feishu_id_type,updated_at";
export class TeamDirectoryConflict extends Error {
  constructor(message = "The team directory changed; refresh and retry.") { super(message); this.name = "TeamDirectoryConflict"; }
}
export class PostgresTeamDirectoryRepository implements TeamDirectoryRepository {
  constructor(private readonly pool: Pool) {}
  async listPeople(): Promise<TeamPersonRecord[]> {
    const { rows } = await this.pool.query("SELECT id,owner_names,EXISTS(SELECT 1 FROM module_dictionary_versions WHERE status='published') AS has_dictionary FROM source_configs WHERE pool='product' ORDER BY created_at,id LIMIT 1");
    if (!rows[0]) return [];
    return this.peopleWithBindings(this.pool, String(rows[0].id), this.effectiveRoster(rows[0]!));
  }
  async addPerson(name: string, event: AuditEventInput) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const source = await this.lockSource(client);
      if (duplicateName(source.people, name)) throw new TeamDirectoryConflict("该人员已存在。");
      const updated = [...source.people, name];
      await client.query("UPDATE source_configs SET owner_names=$2::jsonb,updated_at=now() WHERE id=$1", [source.id, JSON.stringify(updated)]);
      await appendAuditInTransaction(client, event, name);
      const people = await this.peopleWithBindings(client, source.id, updated);
      await client.query("COMMIT");
      return people;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async renamePerson(from: string, to: string, event: AuditEventInput) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('module_dictionary_versions',0)) IS NULL AS lock_acquired");
      const source = await this.lockSource(client);
      if (!source.people.includes(from)) throw new TeamDirectoryConflict("人员不存在或已被修改。");
      if (from !== to && duplicateName(source.people.filter((name) => name !== from), to)) throw new TeamDirectoryConflict("该人员已存在。");
      const updatedPeople = source.people.map((name) => name === from ? to : name);
      const modules = await this.lockedModules(client);
      const updatedModules = modules.map((module) => module.personName === from ? { ...module, personName: to } : module);
      await client.query("UPDATE source_configs SET owner_names=$2::jsonb,updated_at=now() WHERE id=$1", [source.id, JSON.stringify(updatedPeople)]);
      // 绑定按规范化姓名关联：改名必须同步迁移，否则人员页显示“未绑定”、旧姓名仍占着映射。
      if (from !== to) await this.migrateBindingsOnRename(client, source.id, from, to, event.occurredAt);
      if (JSON.stringify(modules) !== JSON.stringify(updatedModules)) await this.publishModules(client, updatedModules, event.actorId ?? "system", event.occurredAt, { ...event, id: randomUUID(), eventType: "module_dictionary.updated", entityType: "module_dictionary", safeDetails: { entryCount: updatedModules.length } });
      await appendAuditInTransaction(client, event, from);
      const people = await this.peopleWithBindings(client, source.id, updatedPeople);
      await client.query("COMMIT");
      return people;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async deletePerson(name: string, event: AuditEventInput) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('module_dictionary_versions',0)) IS NULL AS lock_acquired");
      const source = await this.lockSource(client);
      if (!source.people.includes(name)) throw new TeamDirectoryConflict("人员不存在或已被删除。");
      const updatedPeople = source.people.filter((person) => person !== name);
      const modules = await this.lockedModules(client);
      const updatedModules = modules.map((module) => module.personName === name ? { ...module, personName: null } : module);
      await client.query("UPDATE source_configs SET owner_names=$2::jsonb,updated_at=now() WHERE id=$1", [source.id, JSON.stringify(updatedPeople)]);
      // 删除人员同时解除其飞书绑定，避免已离开的人继续被自动匹配到新需求。
      await client.query("UPDATE person_mappings SET active=false,updated_at=$3 WHERE source_config_id=$1 AND active AND normalized_name=$2", [source.id, normalizeOwnerName(name), event.occurredAt]);
      if (JSON.stringify(modules) !== JSON.stringify(updatedModules)) await this.publishModules(client, updatedModules, event.actorId ?? "system", event.occurredAt, { ...event, id: randomUUID(), eventType: "module_dictionary.updated", entityType: "module_dictionary", safeDetails: { entryCount: updatedModules.length } });
      await appendAuditInTransaction(client, event, name);
      const people = await this.peopleWithBindings(client, source.id, updatedPeople);
      await client.query("COMMIT");
      return people;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async bindPersonFeishu(name: string, binding: TeamPersonBindingInput, event: AuditEventInput) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const source = await this.lockSource(client);
      if (!source.people.includes(name)) throw new TeamDirectoryConflict("人员不存在或已被修改。");
      const normalized = normalizeOwnerName(name);
      const existing = await client.query("SELECT teambition_user_id,feishu_user_id,feishu_id_type FROM person_mappings WHERE source_config_id=$1 AND active AND normalized_name=$2 FOR UPDATE", [source.id, normalized]);
      const rows = existing.rows as Array<{ teambition_user_id: string | null; feishu_user_id: string; feishu_id_type: string }>;
      // 同一个姓名若已指向多个不同飞书账号，先人工核对，不用“绑定”动作替人拍板。
      if (new Set(rows.map((row) => `${row.feishu_user_id}|${row.feishu_id_type}`)).size > 1) throw new TeamDirectoryConflict("该姓名存在多条指向不同飞书账号的映射，请先在「负责人映射」中核对后再绑定。");
      const alreadyBound = rows.length > 0 && rows.every((row) => row.feishu_user_id === binding.feishuUserId && row.feishu_id_type === binding.feishuIdType);
      if (!alreadyBound) {
        // 同一飞书账号只能对应一位人员。先看这个账号现有的活跃映射：
        // - 已属于另一位有姓名的人员：必须人工先解绑，绑定时不替人改归属。
        // - 只有 TB user ID、没有姓名（历史需求级映射没取到执行人姓名）：这种行不属于“另一个人”，
        //   绑定时补全姓名并复用，避免管理员卡在“已绑定到「其他人员」”。
        const owned = await client.query("SELECT id,normalized_name,teambition_display_name FROM person_mappings WHERE source_config_id=$1 AND active AND feishu_user_id=$2 AND feishu_id_type=$3 FOR UPDATE", [source.id, binding.feishuUserId, binding.feishuIdType]);
        const ownerRows = owned.rows as Array<{ id: string; normalized_name: string | null; teambition_display_name: string | null }>;
        const differentPerson = ownerRows.find((row) => row.normalized_name !== null && row.normalized_name !== normalized);
        if (differentPerson) throw new TeamDirectoryConflict(`该飞书账号已绑定到「${String(differentPerson.teambition_display_name ?? "其他人员")}」，请先解除那边的人员绑定。`);
        const canAdopt = (row: { normalized_name: string | null; teambition_display_name: string | null }) => row.normalized_name === null && (row.teambition_display_name === null || normalizeOwnerName(row.teambition_display_name) === normalized);
        const unnamedOther = ownerRows.find((row) => row.normalized_name === null && !canAdopt(row));
        if (unnamedOther) throw new TeamDirectoryConflict(`该飞书账号已绑定到「${String(unnamedOther.teambition_display_name ?? "其他人员")}」，请先解除那边的人员绑定。`);
        const adoptable = ownerRows.filter(canAdopt);
        if (rows.length > 0) {
          // 同一姓名已有映射（例如需求详情里的人工映射）：原地改绑，避免新增同姓名映射把自动匹配变成歧义。
          await client.query("UPDATE person_mappings SET feishu_user_id=$3,feishu_id_type=$4,updated_at=$5 WHERE source_config_id=$1 AND active AND normalized_name=$2", [source.id, normalized, binding.feishuUserId, binding.feishuIdType, event.occurredAt]);
        } else if (adoptable.length === 0) {
          // 人员页绑定按“姓名唯一匹配”生效，不是逐条需求的人工分配：首推保持静默，owner 状态落 auto_mapped。
          await client.query("INSERT INTO person_mappings(id,source_config_id,teambition_user_id,teambition_display_name,normalized_name,feishu_user_id,feishu_id_type,match_method,created_by,created_at,updated_at) VALUES($1,$2,NULL,$3,$4,$5,$6,'unique_name',$7,$8,$8)", [randomUUID(), source.id, name, normalized, binding.feishuUserId, binding.feishuIdType, event.actorId, event.occurredAt]);
        }
        for (const row of adoptable) {
          // 复用原行（保留 TB user ID 和 match_method），只补姓名；不新增同账号映射。
          await client.query("UPDATE person_mappings SET teambition_display_name=$2,normalized_name=$3,updated_at=$4 WHERE id=$1 AND active", [row.id, name, normalized, event.occurredAt]);
        }
        await appendAuditInTransaction(client, event, name);
      }
      const people = await this.peopleWithBindings(client, source.id, source.people);
      await client.query("COMMIT");
      return people;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async unbindPersonFeishu(name: string, event: AuditEventInput) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const source = await this.lockSource(client);
      if (!source.people.includes(name)) throw new TeamDirectoryConflict("人员不存在或已被删除。");
      const result = await client.query("UPDATE person_mappings SET active=false,updated_at=$3 WHERE source_config_id=$1 AND active AND normalized_name=$2 RETURNING id", [source.id, normalizeOwnerName(name), event.occurredAt]);
      if (result.rows.length > 0) await appendAuditInTransaction(client, event, name);
      const people = await this.peopleWithBindings(client, source.id, source.people);
      await client.query("COMMIT");
      return people;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async listModules() {
    const { rows } = await this.pool.query("SELECT version,entries FROM module_dictionary_versions WHERE status='published' ORDER BY version DESC LIMIT 1");
    return rows[0] ? { version: Number(rows[0].version), items: moduleDirectoryEntries(rows[0].entries) } : { version: 0, items: [...DEFAULT_FUNCTION_MODULES] };
  }
  async saveModules(expectedVersion: number, items: FunctionModuleEntry[], createdBy: string, now: string, event: AuditEventInput) {
    // Defence in depth for the HTTP boundary (see TeamModulesSaveSchema): publishing
    // an empty dictionary would retire the active taxonomy in favour of nothing,
    // which is strictly worse than having no published version at all.
    if (items.length === 0) throw new TeamDirectoryConflict("模块列表不能为空。");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('module_dictionary_versions',0)) IS NULL AS lock_acquired");
      const source = await client.query("SELECT id,owner_names FROM source_configs WHERE pool='product' ORDER BY created_at,id LIMIT 1 FOR UPDATE");
      if (!source.rows[0]) throw new TeamDirectoryConflict("请先配置 Teambition 数据源。");
      const dictionary = await client.query("SELECT version FROM module_dictionary_versions WHERE status='published' ORDER BY version DESC LIMIT 1 FOR UPDATE");
      const currentVersion = dictionary.rows[0] ? Number(dictionary.rows[0].version) : 0;
      if (currentVersion !== expectedVersion) throw new TeamDirectoryConflict();
      const people = await this.effectivePeople(client, source.rows[0].owner_names);
      if (items.some((item) => item.personName !== null && !people.includes(item.personName))) throw new TeamDirectoryConflict("模块负责人必须来自人员字典。");
      // Before the first published dictionary, an empty owner_names value means
      // the built-in roster is active. Persist that roster with the first save
      // so publishing the dictionary does not make the people list disappear.
      if (currentVersion === 0 && directoryNames(source.rows[0].owner_names).length === 0) {
        await client.query("UPDATE source_configs SET owner_names=$2::jsonb,updated_at=now() WHERE id=$1", [source.rows[0].id, JSON.stringify(people)]);
      }
      const updated = await this.publishModules(client, items, createdBy, now, event);
      await client.query("COMMIT");
      return { version: updated.version, items };
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  private async publishModules(client: PoolClient, items: FunctionModuleEntry[], createdBy: string, now: string, event: AuditEventInput) {
    await client.query("UPDATE module_dictionary_versions SET status='retired' WHERE status='published'");
    const { rows } = await client.query("INSERT INTO module_dictionary_versions(version,status,entries,created_by,created_at,published_at) SELECT COALESCE(MAX(version),0)+1,'published',$1,$2,$3,$3 FROM module_dictionary_versions RETURNING version", [JSON.stringify(items), createdBy, now]);
    await appendAuditInTransaction(client, event, String(rows[0]!.version));
    return { version: Number(rows[0]!.version) };
  }
  private effectiveRoster(row: { owner_names?: unknown; has_dictionary?: unknown }) {
    const names = directoryNames(row.owner_names);
    return names.length || row.has_dictionary ? names : [...DEFAULT_TEAM_MEMBERS];
  }
  private async lockSource(client: PoolClient) {
    const { rows } = await client.query("SELECT id,owner_names FROM source_configs WHERE pool='product' ORDER BY created_at,id LIMIT 1 FOR UPDATE");
    if (!rows[0]) throw new TeamDirectoryConflict("请先配置 Teambition 数据源。");
    return { id: String(rows[0].id), people: await this.effectivePeople(client, rows[0].owner_names) };
  }
  private async lockedModules(client: PoolClient) {
    const dictionary = await client.query("SELECT version,entries FROM module_dictionary_versions WHERE status='published' ORDER BY version DESC LIMIT 1 FOR UPDATE");
    return moduleDirectoryEntries(dictionary.rows[0]?.entries ?? DEFAULT_FUNCTION_MODULES);
  }
  /**
   * 改名时迁移该姓名的活跃映射。目标姓名已有同一飞书身份时合并（停用目标行），
   * 已有不同身份时拒绝：同一姓名出现多条不同账号会让自动匹配退化为“待匹配”。
   */
  private async migrateBindingsOnRename(client: PoolClient, sourceConfigId: string, from: string, to: string, occurredAt: string) {
    const fromNormalized = normalizeOwnerName(from);
    const toNormalized = normalizeOwnerName(to);
    if (fromNormalized === toNormalized) {
      await client.query("UPDATE person_mappings SET teambition_display_name=$3,updated_at=$4 WHERE source_config_id=$1 AND active AND normalized_name=$2", [sourceConfigId, fromNormalized, to, occurredAt]);
      return;
    }
    const { rows: renameRows } = await client.query("SELECT normalized_name,feishu_user_id,feishu_id_type FROM person_mappings WHERE source_config_id=$1 AND active AND normalized_name IN ($2,$3) FOR UPDATE", [sourceConfigId, fromNormalized, toNormalized]);
    const rows = renameRows as Array<{ normalized_name: string | null; feishu_user_id: string; feishu_id_type: string }>;
    const moved = rows.filter((row) => row.normalized_name === fromNormalized);
    const occupied = rows.filter((row) => row.normalized_name === toNormalized);
    const identity = (row: { feishu_user_id: string; feishu_id_type: string }) => `${row.feishu_user_id}|${row.feishu_id_type}`;
    const movedIdentities = new Set(moved.map(identity));
    if (occupied.some((row) => !movedIdentities.has(identity(row)))) throw new TeamDirectoryConflict("目标姓名已有指向其他飞书账号的映射，请先在「负责人映射」中核对后再改名。");
    if (occupied.length > 0) await client.query("UPDATE person_mappings SET active=false,updated_at=$3 WHERE source_config_id=$1 AND active AND normalized_name=$2", [sourceConfigId, toNormalized, occurredAt]);
    await client.query("UPDATE person_mappings SET teambition_display_name=$3,normalized_name=$4,updated_at=$5 WHERE source_config_id=$1 AND active AND normalized_name=$2", [sourceConfigId, fromNormalized, to, toNormalized, occurredAt]);
  }
  private async peopleWithBindings(client: Pool | PoolClient, sourceConfigId: string, people: string[]): Promise<TeamPersonRecord[]> {
    const { rows } = await client.query(`SELECT ${TEAM_MAPPING_COLUMNS} FROM person_mappings WHERE source_config_id=$1 AND active AND normalized_name IS NOT NULL`, [sourceConfigId]);
    return mergeTeamBindings(people, rows as TeamMappingRow[]);
  }
  private async effectivePeople(client: PoolClient, ownerNames: unknown) {
    const names = directoryNames(ownerNames);
    if (names.length) return names;
    const { rows } = await client.query("SELECT EXISTS(SELECT 1 FROM module_dictionary_versions WHERE status='published') AS has_dictionary");
    return rows[0]?.has_dictionary ? [] : [...DEFAULT_TEAM_MEMBERS];
  }
}
export class PostgresPriorityRuleRepository implements PriorityRuleRepository{
  constructor(private readonly pool:Pool){}
  async get(id:string){const{rows}=await this.pool.query("SELECT * FROM priority_rule_versions WHERE id=$1",[id]);return rows[0]?priorityRule(rows[0]):null;}
  async getPublished(){const{rows}=await this.pool.query("SELECT * FROM priority_rule_versions WHERE status='published' ORDER BY version DESC LIMIT 1");return rows[0]?priorityRule(rows[0]):null;}
  async list(){const{rows}=await this.pool.query("SELECT * FROM priority_rule_versions ORDER BY version DESC");return rows.map(priorityRule);}
  async create(p:{rules:Record<string,unknown>;validationEvidence:unknown[];createdBy:string;now:string;auditEvent?:AuditEventInput}){
    const c=await this.pool.connect(),id=randomUUID();
    try{
      await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(hashtextextended('priority_rule_versions',0)) IS NULL AS lock_acquired");
      const{rows}=await c.query("INSERT INTO priority_rule_versions(id,version,status,rules,validation_evidence,created_by,created_at) SELECT $1,COALESCE(MAX(version),0)+1,'draft',$2,$3,$4,$5 FROM priority_rule_versions RETURNING *",[id,JSON.stringify(p.rules),JSON.stringify(p.validationEvidence),p.createdBy,p.now]);
      if(p.auditEvent)await appendAuditInTransaction(c,p.auditEvent,id);
      await c.query("COMMIT");return priorityRule(rows[0]!);
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async publish(id:string,publishedAt:string,auditEvent?:AuditEventInput){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(hashtextextended('priority_rule_versions',0)) IS NULL AS lock_acquired");
      await c.query("UPDATE priority_rule_versions SET status='retired' WHERE status='published' AND id<>$1",[id]);
      const{rows}=await c.query("UPDATE priority_rule_versions SET status='published',published_at=$2 WHERE id=$1 AND status='draft' RETURNING *",[id,publishedAt]);
      if(!rows[0])throw new Error("Priority rule publish requires an existing draft version");
      if(auditEvent)await appendAuditInTransaction(c,auditEvent,id);
      await c.query("COMMIT");return priorityRule(rows[0]);
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async rollback(id:string,publishedAt:string,auditEvent?:AuditEventInput){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(hashtextextended('priority_rule_versions',0)) IS NULL AS lock_acquired");
      const current=await c.query("SELECT version FROM priority_rule_versions WHERE status='published' ORDER BY version DESC LIMIT 1");
      const fromVersion=current.rows[0]?.version===undefined?null:Number(current.rows[0].version);
      await c.query("UPDATE priority_rule_versions SET status='retired' WHERE status='published' AND id<>$1",[id]);
      const{rows}=await c.query("UPDATE priority_rule_versions SET status='published',published_at=$2 WHERE id=$1 AND status='retired' RETURNING *",[id,publishedAt]);
      if(!rows[0])throw new Error("Priority rule rollback requires an existing retired version");
      const rolledBack=priorityRule(rows[0]);
      if(auditEvent){
        await appendAuditInTransaction(c,{...auditEvent,safeDetails:{...auditEvent.safeDetails,fromVersion,toVersion:rolledBack.version}},id);
      }
      await c.query("COMMIT");return rolledBack;
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
}
const scoreVersion=(r:any):RequirementScoreVersionRecord=>({
  id:String(r.id),requirementId:String(r.requirement_id),version:Number(r.version),status:r.status,origin:r.origin,
  sourceVersion:Number(r.source_version),analysisVersion:r.analysis_version===null?null:Number(r.analysis_version),
  ruleVersionId:r.rule_version_id??null,inputs:(r.inputs??{}) as Record<string,unknown>,alpha:Number(r.alpha),score:Number(r.score),
  priority:r.priority,scoreConfidence:r.score_confidence??null,scoreConfidenceReason:r.score_confidence_reason??null,
  safetyFlag:Boolean(r.safety_flag),basis:(r.basis??{}) as Record<string,unknown>,rationale:r.rationale??null,
  actorId:r.actor_id??null,changeReason:r.change_reason??null,createdAt:asDate(r.created_at)!,
});
export class PostgresRequirementScoringRepository implements RequirementScoringRepository{
  constructor(private readonly pool:Pool){}
  async current(requirementId:string){
    const{rows}=await this.pool.query("SELECT v.* FROM requirement_score_versions v JOIN requirements r ON r.current_score_version_id=v.id WHERE r.id=$1",[requirementId]);
    if(rows[0])return scoreVersion(rows[0]);
    const fallback=await this.pool.query("SELECT * FROM requirement_score_versions WHERE requirement_id=$1 AND status IN ('current','confirmed') ORDER BY version DESC LIMIT 1",[requirementId]);
    return fallback.rows[0]?scoreVersion(fallback.rows[0]):null;
  }
  async aiSuggestion(requirementId:string){
    const{rows}=await this.pool.query("SELECT * FROM requirement_score_versions WHERE requirement_id=$1 AND status='ai_suggested' ORDER BY version DESC LIMIT 1",[requirementId]);
    return rows[0]?scoreVersion(rows[0]):null;
  }
  async list(requirementId:string){
    const{rows}=await this.pool.query("SELECT * FROM requirement_score_versions WHERE requirement_id=$1 ORDER BY version DESC",[requirementId]);
    return rows.map(scoreVersion);
  }
  private async nextVersion(client:PoolClient,requirementId:string){
    const{rows}=await client.query("SELECT COALESCE(MAX(version),0)+1 AS next FROM requirement_score_versions WHERE requirement_id=$1",[requirementId]);
    return Number(rows[0]?.next??1);
  }
  async createAi(input:Parameters<RequirementScoringRepository["createAi"]>[0]){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const locked=await c.query("SELECT id,source_version FROM requirements WHERE id=$1 FOR UPDATE",[input.requirementId]);
      if(!locked.rows[0])throw new Error("Scoring requirement was not found");
      const existing=await c.query("SELECT version FROM requirement_score_versions WHERE requirement_id=$1 AND status IN ('current','confirmed') ORDER BY version DESC LIMIT 1",[input.requirementId]);
      const status=existing.rows[0]?"ai_suggested":"current";
      // 评分版本必须绑定当时生效的规则；旧 worker/旧分析指针可能为空时回退到当前 published 规则。
      let ruleVersionId=input.ruleVersionId;
      if(!ruleVersionId){const rule=await c.query("SELECT id FROM priority_rule_versions WHERE status='published' ORDER BY version DESC LIMIT 1");ruleVersionId=rule.rows[0]?.id??null;}
      const version=await this.nextVersion(c,input.requirementId);
      const id=randomUUID();
      const{rows}=await c.query("INSERT INTO requirement_score_versions(id,requirement_id,version,status,origin,source_version,analysis_version,rule_version_id,inputs,alpha,score,priority,score_confidence,score_confidence_reason,safety_flag,basis,rationale) VALUES($1,$2,$3,$4,'ai',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *",[id,input.requirementId,version,status,input.sourceVersion,input.analysisVersion,ruleVersionId,JSON.stringify(input.inputs),input.alpha,input.score,input.priority,input.scoreConfidence,input.scoreConfidenceReason,input.safetyFlag,JSON.stringify(input.basis),input.rationale]);
      if(status==="current")await c.query("UPDATE requirements SET current_score_version_id=$2 WHERE id=$1",[input.requirementId,id]);
      if(input.auditEvent)await appendAuditInTransaction(c,input.auditEvent,input.requirementId);
      await c.query("COMMIT");return scoreVersion(rows[0]!);
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async saveManual(input:Parameters<RequirementScoringRepository["saveManual"]>[0]){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const locked=await c.query("SELECT id FROM requirements WHERE id=$1 FOR UPDATE",[input.requirementId]);
      if(!locked.rows[0])throw new Error("Scoring requirement was not found");
      const current=await c.query("SELECT id,version FROM requirement_score_versions WHERE requirement_id=$1 AND status IN ('current','confirmed') ORDER BY version DESC LIMIT 1 FOR UPDATE",[input.requirementId]);
      const currentVersion=current.rows[0]?Number(current.rows[0].version):0;
      if(currentVersion!==input.expectedVersion){await c.query("ROLLBACK");return{outcome:"version_conflict" as const,currentVersion};}
      if(current.rows[0])await c.query("UPDATE requirement_score_versions SET status='superseded' WHERE id=$1",[current.rows[0].id]);
      const version=await this.nextVersion(c,input.requirementId);const id=randomUUID();
      const{rows}=await c.query("INSERT INTO requirement_score_versions(id,requirement_id,version,status,origin,source_version,analysis_version,rule_version_id,inputs,alpha,score,priority,score_confidence,score_confidence_reason,safety_flag,basis,rationale,actor_id,change_reason) VALUES($1,$2,$3,'confirmed','manual',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *",[id,input.requirementId,version,input.sourceVersion,input.analysisVersion,input.ruleVersionId,JSON.stringify(input.inputs),input.alpha,input.score,input.priority,input.scoreConfidence,input.scoreConfidenceReason,input.safetyFlag,JSON.stringify(input.basis),input.rationale,input.actorId,input.reason]);
      await c.query("UPDATE requirements SET current_score_version_id=$2 WHERE id=$1",[input.requirementId,id]);
      await appendAuditInTransaction(c,input.auditEvent,input.requirementId);
      await c.query("COMMIT");return{outcome:"saved" as const,version:scoreVersion(rows[0]!)};
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
  async applyAi(input:Parameters<RequirementScoringRepository["applyAi"]>[0]){
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      const locked=await c.query("SELECT id,source_version FROM requirements WHERE id=$1 FOR UPDATE",[input.requirementId]);
      if(!locked.rows[0])throw new Error("Scoring requirement was not found");
      const current=await c.query("SELECT id,version FROM requirement_score_versions WHERE requirement_id=$1 AND status IN ('current','confirmed') ORDER BY version DESC LIMIT 1 FOR UPDATE",[input.requirementId]);
      const currentVersion=current.rows[0]?Number(current.rows[0].version):0;
      if(currentVersion!==input.expectedVersion){await c.query("ROLLBACK");return{outcome:"version_conflict" as const,currentVersion};}
      const ai=await c.query("SELECT * FROM requirement_score_versions WHERE requirement_id=$1 AND version=$2 AND status='ai_suggested' FOR UPDATE",[input.requirementId,input.aiVersion]);
      if(!ai.rows[0]){await c.query("ROLLBACK");return{outcome:"ai_not_found" as const};}
      // 新鲜度校验：需求升版/重分析后，旧 AI 建议不再代表当前来源，不能直接采纳为当前评分。
      const aiSourceVersion=Number(ai.rows[0].source_version),currentSourceVersion=Number(locked.rows[0].source_version);
      if(aiSourceVersion!==currentSourceVersion){await c.query("ROLLBACK");return{outcome:"ai_not_found" as const};}
      if(current.rows[0])await c.query("UPDATE requirement_score_versions SET status='superseded' WHERE id=$1",[current.rows[0].id]);
      const source=scoreVersion(ai.rows[0]);const version=await this.nextVersion(c,input.requirementId);const id=randomUUID();
      const{rows}=await c.query("INSERT INTO requirement_score_versions(id,requirement_id,version,status,origin,source_version,analysis_version,rule_version_id,inputs,alpha,score,priority,score_confidence,score_confidence_reason,safety_flag,basis,rationale,actor_id,change_reason) VALUES($1,$2,$3,'confirmed','ai_applied',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *",[id,input.requirementId,version,source.sourceVersion,source.analysisVersion,source.ruleVersionId,JSON.stringify(source.inputs),source.alpha,source.score,source.priority,source.scoreConfidence,source.scoreConfidenceReason,source.safetyFlag,JSON.stringify(source.basis),source.rationale,input.actorId,input.reason]);
      await c.query("UPDATE requirements SET current_score_version_id=$2 WHERE id=$1",[input.requirementId,id]);
      await appendAuditInTransaction(c,input.auditEvent,input.requirementId);
      await c.query("COMMIT");return{outcome:"saved" as const,version:scoreVersion(rows[0]!)};
    }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  }
}
export class PostgresOpsMetricsRepository implements OpsMetricsRepository{constructor(private readonly pool:Pool){}
async getOpsMetrics(p:{days:number;now:string;pool?:SourcePool}){
  const since=new Date(new Date(p.now).getTime()-p.days*24*60*60*1000).toISOString();
  // 0031：按池作用域统计；缺省 product，集团池数字不混入产品池运维视图。
  const pool=p.pool??"product";
  const{rows}=await this.pool.query(`WITH w AS (SELECT $1::timestamptz AS since),
  scoped_source AS (SELECT id FROM source_configs WHERE pool=$2::text),
  scoped_req AS (
    SELECT r.id FROM requirements r LEFT JOIN source_configs sc ON sc.id=r.source_config_id
    WHERE r.deleted_at IS NULL
      AND (($2::text='product' AND (r.source_config_id IS NULL OR sc.pool='product')) OR ($2::text='group' AND sc.pool='group'))
  ),
  last_push AS (
    -- 推送口径按需求取窗口内最后一次尝试：重试成功的那条不再记失败（attempt 口径会把历史失败计入）。
    SELECT DISTINCT ON (r.requirement_id) r.requirement_id, r.status, r.started_at, r.completed_at
    FROM base_push_runs r, w
    WHERE r.started_at>=w.since AND r.requirement_id IN (SELECT id FROM scoped_req)
    ORDER BY r.requirement_id, r.started_at DESC, r.id DESC
  )
  SELECT
    (SELECT count(*) FROM sync_batches b, w WHERE b.created_at>=w.since AND b.source_config_id IN (SELECT id FROM scoped_source))::int AS sync_total,
    (SELECT count(*) FROM sync_batches b, w WHERE b.created_at>=w.since AND b.status='succeeded' AND b.source_config_id IN (SELECT id FROM scoped_source))::int AS sync_succeeded,
    (SELECT count(*) FROM sync_batches b, w WHERE b.created_at>=w.since AND b.status='partial_failure' AND b.source_config_id IN (SELECT id FROM scoped_source))::int AS sync_partial,
    (SELECT count(*) FROM sync_batches b, w WHERE b.created_at>=w.since AND b.status='failed' AND b.source_config_id IN (SELECT id FROM scoped_source))::int AS sync_failed,
    (SELECT avg(EXTRACT(EPOCH FROM (b.completed_at-b.started_at))) FROM sync_batches b, w WHERE b.created_at>=w.since AND b.completed_at IS NOT NULL AND b.source_config_id IN (SELECT id FROM scoped_source))::float AS sync_avg_seconds,
    (SELECT max(b.completed_at) FROM sync_batches b WHERE b.source_config_id IN (SELECT id FROM scoped_source)) AS sync_last_completed_at,
    (SELECT count(*) FROM analysis_runs r, w WHERE r.started_at>=w.since AND r.requirement_id IN (SELECT id FROM scoped_req))::int AS analysis_total,
    (SELECT count(*) FROM analysis_runs r, w WHERE r.started_at>=w.since AND r.status='analyzed' AND r.requirement_id IN (SELECT id FROM scoped_req))::int AS analysis_analyzed,
    (SELECT count(*) FROM analysis_runs r, w WHERE r.started_at>=w.since AND r.status='failed_retryable' AND r.requirement_id IN (SELECT id FROM scoped_req))::int AS analysis_failed,
    (SELECT count(*) FROM analysis_runs r, w WHERE r.started_at>=w.since AND r.status='running' AND r.requirement_id IN (SELECT id FROM scoped_req))::int AS analysis_running,
    (SELECT avg(EXTRACT(EPOCH FROM (r.completed_at-r.started_at))) FROM analysis_runs r, w WHERE r.started_at>=w.since AND r.completed_at IS NOT NULL AND r.requirement_id IN (SELECT id FROM scoped_req))::float AS analysis_avg_seconds,
    (SELECT count(*) FROM analysis_runs r, w WHERE r.started_at>=w.since AND r.status='analyzed' AND r.confidence='low' AND r.requirement_id IN (SELECT id FROM scoped_req))::int AS analysis_low_confidence,
    (SELECT count(*) FROM requirements r WHERE r.processing_state='active' AND r.owner_state='auto_mapped' AND r.id IN (SELECT id FROM scoped_req))::int AS owner_auto,
    (SELECT count(*) FROM requirements r WHERE r.processing_state='active' AND r.owner_state='manually_mapped' AND r.id IN (SELECT id FROM scoped_req))::int AS owner_manual,
    (SELECT count(*) FROM requirements r WHERE r.processing_state='active' AND r.owner_state='pending_mapping' AND r.id IN (SELECT id FROM scoped_req))::int AS owner_pending,
    (SELECT count(*) FROM requirements r WHERE r.processing_state='active' AND r.owner_state='not_required' AND r.id IN (SELECT id FROM scoped_req))::int AS owner_not_required,
    (SELECT count(*) FROM last_push)::int AS push_total,
    (SELECT count(*) FROM last_push WHERE status='pushed')::int AS push_pushed,
    (SELECT count(*) FROM last_push WHERE status='failed')::int AS push_failed,
    (SELECT avg(EXTRACT(EPOCH FROM (completed_at-started_at))) FROM last_push WHERE completed_at IS NOT NULL)::float AS push_avg_seconds,
    (SELECT count(*) FROM requirement_resolutions rr WHERE rr.review_state='confirmed' AND rr.decision IN ('duplicate','ignored') AND rr.source_config_id IN (SELECT id FROM scoped_source))::int AS duplicate_confirmed,
    (SELECT count(*) FROM requirements r WHERE r.processing_state='active' AND r.duplicate_of_requirement_id IS NOT NULL AND r.id IN (SELECT id FROM scoped_req))::int AS duplicate_suspected,
    (SELECT count(*) FROM requirement_score_versions v, w WHERE v.created_at>=w.since AND v.origin='ai' AND v.requirement_id IN (SELECT id FROM scoped_req))::int AS score_ai,
    (SELECT count(*) FROM requirement_score_versions v, w WHERE v.created_at>=w.since AND v.origin='manual' AND v.requirement_id IN (SELECT id FROM scoped_req))::int AS score_manual,
    (SELECT count(*) FROM requirement_score_versions v, w WHERE v.created_at>=w.since AND v.origin='ai_applied' AND v.requirement_id IN (SELECT id FROM scoped_req))::int AS score_ai_applied`,[since,pool]);
  const failures=await this.pool.query("SELECT COALESCE(r.safe_error_code,'unknown') AS code,count(*)::int AS count FROM analysis_runs r WHERE r.started_at>=$1::timestamptz AND r.status='failed_retryable' AND EXISTS (SELECT 1 FROM requirements rq LEFT JOIN source_configs sc ON sc.id=rq.source_config_id WHERE rq.id=r.requirement_id AND rq.deleted_at IS NULL AND (($2::text='product' AND (rq.source_config_id IS NULL OR sc.pool='product')) OR ($2::text='group' AND sc.pool='group'))) GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 5",[since,pool]);
  const row=rows[0]??{};const n=(v:unknown)=>Number(v??0);
  const rate=(num:number,den:number)=>den>0?Math.round((num/den)*1000)/10:null;
  const syncTotal=n(row.sync_total),analysisTotal=n(row.analysis_total),pushTotal=n(row.push_total);
  const scoreAi=n(row.score_ai),scoreManual=n(row.score_manual),scoreApplied=n(row.score_ai_applied);
  return{
    window:{days:p.days,since},
    sync:{total:syncTotal,succeeded:n(row.sync_succeeded),partialFailure:n(row.sync_partial),failed:n(row.sync_failed),successRate:rate(n(row.sync_succeeded),syncTotal),avgDurationSeconds:row.sync_avg_seconds==null?null:Math.round(Number(row.sync_avg_seconds)*10)/10,lastCompletedAt:row.sync_last_completed_at?new Date(row.sync_last_completed_at).toISOString():null},
    analysis:{total:analysisTotal,analyzed:n(row.analysis_analyzed),failedRetryable:n(row.analysis_failed),running:n(row.analysis_running),successRate:rate(n(row.analysis_analyzed),analysisTotal),avgDurationSeconds:row.analysis_avg_seconds==null?null:Math.round(Number(row.analysis_avg_seconds)*10)/10,lowConfidence:n(row.analysis_low_confidence),lowConfidenceRate:rate(n(row.analysis_low_confidence),n(row.analysis_analyzed)),failureCodes:failures.rows.map((r:any)=>({code:String(r.code),count:Number(r.count)}))},
    owner:{autoMapped:n(row.owner_auto),manuallyMapped:n(row.owner_manual),pendingMapping:n(row.owner_pending),notRequired:n(row.owner_not_required)},
    push:{total:pushTotal,pushed:n(row.push_pushed),failed:n(row.push_failed),successRate:rate(n(row.push_pushed),pushTotal),avgDurationSeconds:row.push_avg_seconds==null?null:Math.round(Number(row.push_avg_seconds)*10)/10},
    duplicate:{confirmedSuppressed:n(row.duplicate_confirmed),suspected:n(row.duplicate_suspected)},
    scoring:{aiSuggested:scoreAi,manual:scoreManual,aiApplied:scoreApplied,adoptionRate:rate(scoreApplied,scoreApplied+scoreManual)},
  };
}
}

export class PostgresSystemFlagRepository implements SystemFlagRepository{constructor(private readonly pool:Pool){}async get(name:string){const{rows}=await this.pool.query("SELECT value,updated_at FROM system_flags WHERE name=$1",[name]);return rows[0]?{value:(rows[0].value??{}) as Record<string,unknown>,updatedAt:asDate(rows[0].updated_at)!}:null;}async set(name:string,value:Record<string,unknown>,at:string){await this.pool.query("INSERT INTO system_flags(name,value,updated_at) VALUES($1,$2::jsonb,$3::timestamptz) ON CONFLICT(name) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",[name,JSON.stringify(value),at]);}async listByPrefix(prefix:string){const{rows}=await this.pool.query("SELECT name,value,updated_at FROM system_flags WHERE name LIKE $1||'%' ORDER BY name",[escapeIlikePattern(prefix)]);return rows.map((r:any)=>({name:String(r.name),value:(r.value??{}) as Record<string,unknown>,updatedAt:asDate(r.updated_at)!}));}}

export class PostgresRepositories{readonly sources:PostgresSourceConfigRepository;readonly batches:PostgresSyncBatchRepository;readonly items:PostgresSyncItemRepository;readonly audit:PostgresAuditEventRepository;readonly jobs:PostgresPipelineJobRepository;readonly sourceSnapshots:PostgresSourceSnapshotRepository;readonly requirements:PostgresRequirementRepository;readonly analyses:PostgresAnalysisRunRepository;readonly assessments:PostgresRequirementAssessmentRepository;readonly prdPrompts:PostgresRequirementPrdPromptRepository;readonly people:PostgresPersonMappingRepository;readonly pmSnapshots:PostgresPmSnapshotRepository;readonly basePushes:PostgresBasePushRunRepository;readonly dictionaries:PostgresModuleDictionaryRepository;readonly directory:PostgresTeamDirectoryRepository;readonly priorityRules:PostgresPriorityRuleRepository;readonly scoring:PostgresRequirementScoringRepository;readonly ops:PostgresOpsMetricsRepository;readonly flags:PostgresSystemFlagRepository;constructor(pool:Pool){this.sources=new PostgresSourceConfigRepository(pool);this.batches=new PostgresSyncBatchRepository(pool);this.items=new PostgresSyncItemRepository(pool);this.audit=new PostgresAuditEventRepository(pool);this.jobs=new PostgresPipelineJobRepository(pool);this.sourceSnapshots=new PostgresSourceSnapshotRepository(pool);this.requirements=new PostgresRequirementRepository(pool);this.analyses=new PostgresAnalysisRunRepository(pool);this.assessments=new PostgresRequirementAssessmentRepository(pool);this.prdPrompts=new PostgresRequirementPrdPromptRepository(pool);this.people=new PostgresPersonMappingRepository(pool);this.pmSnapshots=new PostgresPmSnapshotRepository(pool);this.basePushes=new PostgresBasePushRunRepository(pool);this.dictionaries=new PostgresModuleDictionaryRepository(pool);this.directory=new PostgresTeamDirectoryRepository(pool);this.priorityRules=new PostgresPriorityRuleRepository(pool);this.scoring=new PostgresRequirementScoringRepository(pool);this.ops=new PostgresOpsMetricsRepository(pool);this.flags=new PostgresSystemFlagRepository(pool);}}
