# 后端只读审计：代码事实 vs PRD（2026-12-03）

> 范围：`apps/api`、`database/migrations`、`specs/rq-sys-mvp/openapi.yaml`、CI 脚本。
> 只读审计，未改任何代码。基线：`7439f39`（工作区仅 PRD 文档有他人未提交改动）。
> 结论先行：§4.14（PRD-40）与代码大体一致；真正的缺口集中在 **批量操作、协作人、source-counts 筛选、CSV 处理状态列、未指派口径**。

## 0. 一句话结论（给 Chief）

- **批量指派负责人会走完整推送链路**：每条入队 1 个 `base_push`，推送侧按行写通知字段，Base 自动化逐条发 D-12 通知；最多 N 条通知、无合并。同一负责人重复指派不产生通知，但仍会入队一次推送。
- **三处代码与 PRD 明文冲突**（详见 §7）：批量操作、`source-counts` 筛选、CSV「处理状态」列。
- **PRD 完全没写协作人**：只有一句人数徽标，而代码已有完整读写 + Base 多人字段 + 新通知类型 + 审计。

## 1. 协作人（0037）

| # | 代码事实 | PRD 位置 | 差异 |
|---|---|---|---|
| 1.1 | `database/migrations/0037_requirement_collaborators.sql:2` 仅 `ALTER TABLE requirements ADD COLUMN collaborators jsonb NOT NULL DEFAULT '[]'`：**不是独立表**，无索引、无 `jsonb_typeof` CHECK | 无 0037 章节；§4.14.3（PRD:1555）只有「协作人数量徽标（`+N`）」 | PRD 无数据模型；`0037` 命名为「协作人表」不准确 |
| 1.2 | `apps/api/src/contracts/pipeline.ts:22-30`：`PUT /api/requirements/{id}/collaborators` 请求体 `{collaborators:[{feishuUserId ≤128, feishuIdType, name?}]}`，最多 20 人 | 无 | PRD/openapi 均无此接口；openapi 里只有 `PUT /{id}/owner`（1423） |
| 1.3 | `apps/api/src/http/app.ts:2319-2366`：按 `feishuUserId` 去重（2328-2335）；审计 `requirement.collaborators_updated`，`safeDetails={sourceVersion,count}`（2336-2341）；仓储事务写库（`repositories.ts:786-793`）；随后入队 `base_push`（`syncCollaborators:true`、`collaboratorsChanged=len>0`，2343-2361）；响应 `{requirementId,collaborators,status:"queued"}`（2366） | 无 | 无规格；未说明「改协作人=触发一次推送」 |
| 1.4 | 门槛：需求不存在→404；已删除→全局写闸口先拦成 **409 `REQUIREMENT_DELETED`**（`app.ts:831-833`）；同步未完成→**409 CONFLICT**（2326） | §4.14/§4.13 未提 | 未写 |
| 1.5 | Base 写入：`base/field-map.ts:23` 默认字段「关联参与人」，集团池继承默认（`42-44`）；`base/client.ts:406-440` 独立请求写多人字段，按第一人 `idType` 分组，混合类型丢弃并记 `collaborators_write_failed`，字段缺失（1254045）不阻断主推送；`syncCollaborators=true` 时空列表也写 `[]` 清空 | 无 | PRD 没说会写 Base |
| 1.6 | 通知：`base/push-service.ts:322-323` 新增事件 `collaborators_updated`（标签「关联参与人变更」，66）；收件人 358-360：负责人优先→首参与人→（产品池）Base 负责人/PM Leader，集团池不回落；`eventId` 含排序后的参与人集合（368-374）用于去重 | 无 | PRD 没写新通知类型与收件人规则 |
| 1.7 | 首次推送静默优先：`!hadSuccessfulPush` 走 `first_push`/`owner_assigned`（301-315），所以未推送过的需求改协作人**不会**发参与人通知；仅已有成功推送、且无更高优先级事件时才发 | 无 | 未写 |
| 1.8 | 副作用：每次 PUT 必入队一次 `base_push`；未推送过的需求会因此**新建 Base 行**；已排除/已删除行由 worker 跳过（`requirements/processing.ts:411-414`），接口仍返回 `queued` | 无 | 未写；是否为预期需产品确认 |
| 1.9 | 审计事件 `requirement.collaborators_updated` **不在** `apps/api/src/audit/event.ts:12-36` 的 `AuditActionSchema`（写入白名单）里；该事件由 `app.ts:2337` 直接构造、走仓储 SQL（`repositories.ts:790`），绕过 `createAuditEvent`/`AuditEventSchema` | 无 | **内部一致性缺陷**：白名单不再覆盖实际写事件 |

## 2. work_status（0038）

| # | 代码事实 | PRD 位置 | 差异 |
|---|---|---|---|
| 2.1 | `0038_requirement_work_status.sql:4-23`：列 + 7 态 CHECK + `work_status_updated_at` + 部分索引 `idx_requirements_work_status (source_config_id, work_status) WHERE deleted_at IS NULL AND processing_state='active'` | §4.14.5（1595-1601） | 一致 |
| 2.2 | `app.ts:2120-2141` `PATCH /api/requirements/{id}/work-status`；登录即可（无角色）；成功 `{id,workStatus,workStatusUpdatedAt}`；非法枚举 400；已删除 409 `REQUIREMENT_DELETED` | §4.14.5（1603-1608） | **错误码命名**：PRD 写 `VALIDATION_ERROR`，代码 `VALIDATION_FAILED` |
| 2.3 | `repositories.ts:683-698`：事务 `FOR UPDATE`；仅状态变化时写审计 `requirement.work_status_changed`，`safeDetails={from,to,pool}`（693-695）；不动 pipeline/processing_state | §4.14.5（1607） | **审计键名**：PRD 写 `fromStatus/toStatus`，代码是 `from/to`（actorId 在顶层） |
| 2.4 | 隔离性成立：同步 upsert（`repositories.ts:224`）与 Base 推送都不写 `work_status`；worker 的推送闸口只看 `processing_state/deleted_at`（`processing.ts:411-414`） | §4.14.2（1539）、DB3 | 一致 |
| 2.5 | 列表筛选：`pipeline.ts:59` + `domain/workflow.ts:24-54`，支持单值、逗号多值、分组别名 `analyzing_group/executing_group/implemented_group`；非法值 400（如 `app.ts:1362-1363`） | §4.14.5（1611） | 一致（PRD 未列别名具体值，可补） |
| 2.6 | DTO：`app.ts:456-457` 含 `workStatus/workStatusUpdatedAt` | §4.14.5（1610） | 一致 |
| 2.7 | 批量改状态：`app.ts:1463-1487`，见 §3 | 无 | PRD 非目标明文禁止（见 §7） |

## 3. 批量操作

| # | 代码事实 | PRD 位置 | 差异 |
|---|---|---|---|
| 3.1 | 三个端点：`POST /api/requirements/batch-work-status`（`app.ts:1463`）、`/batch-owner`（1488）、`/batch-delete`（1511）；请求 schema `pipeline.ts:87-98`（`requirementIds` 1-50、去重）；openapi 909-985 已收录 | §4.14.3/DB5 只有单行快捷操作；§4.14 非目标（**PRD:1645**）「不做批量改状态、批量指派负责人或批量删除」 | **明文冲突** |
| 3.2 | 响应信封 `BatchMutationResult`：`{totalRequested, succeededIds, failedItems:[{id,message}]}`；**逐条独立、无事务、无批量级审计**；单条失败不阻断；HTTP 200 | 无 | 未定义接口/部分失败口径 |
| 3.3 | batch-work-status：逐条 `updateWorkStatus`（审计按条写）；已删除→`failedItems "该需求已删除"`、不存在→`"需求不存在"`；状态未变化也计入 `succeededIds`（不写审计） | 无 | 未定义 |
| 3.4 | **batch-owner（Chief 问的那条）**：逐条 `assignManualOwnerForRequirement`（`app.ts:550-578`）→ 写人工负责人+审计 `owner.manually_mapped`（562-564）→ 入队 `base_push`，幂等键含 `owner:av{assignmentVersion}:{userId}:{idType}`（570-575）。推送侧（`push-service.ts:301-380`）首推+人工指派→`owner_assigned`，已推送且换人→`owner_changed`，写 4 个通知系统字段（520-527），由 Base 自动化逐条发送 | §4.14.3/DB5 只写单行 | **批量=N 次推送+最多 N 条 D-12 通知，无合并**；PRD 需写副作用 |
| 3.5 | 相同负责人重复指派：不产生通知（previousOwner 相同），但幂等键因 `assignmentVersion` 变化而不同 → **仍入队一次推送**（写同值负责人、无通知） | 无 | 未写 |
| 3.6 | 部分失败不一致：负责人已保存、随后入队失败时，该条返回 `{message:"推送入队失败，请稍后重试。"}` 并计入 `failedItems`，但负责人实际已改（564-575）；接口不返回推送终态（异步） | 无 | **疑似缺陷/需产品定口径** |
| 3.7 | batch-delete：逐条 `markDeleted`；重复删除记为成功（`replayed`）；他人已删→`"该需求已被他人删除"`；**不校验负责人**（PRD-40 已放开为所有登录用户，`repositories.ts:662-681`） | §4.14.1（1516）、验收 1732 | 单条权限口径一致；批量本身无 PRD |
| 3.8 | 权限：只有登录校验（`actorFor`），无角色矩阵；上限 50；超过 50 直接 400 | 无 | 未写 |

## 4. 列表筛选与游标

| # | 代码事实 | PRD 位置 | 差异 |
|---|---|---|---|
| 4.1 | 参数清单（`pipeline.ts:41-76`）：`q/executorName/pullState/analysisState/ownerState/unassigned/pushState/processingState/workStatus/priority/deleted/mine/source/sort/pool/batchId/since/until/limit(1-100,默认25)/cursor` | §4.14.5 只补了 `workStatus`；§4.13 补了 `deleted/mine` | `unassigned`、`batchId/since/until` 等未在 PRD 列出（openapi 有） |
| 4.2 | 游标：默认 `(created_at 毫秒, id)` 倒序；`sort=priority_asc` **不分页**（忽略 cursor，最多 100）；回收站 `(deleted_at,id)`；`total` 仅首屏返回（`app.ts:1377-1382`、`repositories.ts:637-651`） | §4.13.4（1431）只写回收站游标 | 主列表/优先级视图游标未写；无需改代码，PRD 可补一句 |
| 4.3 | `unassigned`（9dac507 新增）：`effectiveOwnerNameSql`（`repositories.ts:114-120`）= 人工负责人名 → 任一活跃 TB 映射的最新展示名 → `executor_name`；过滤用 `IS NULL`（643） | §4.14.1「未分配负责人」、§4.14.4 按负责人看板；归属写「沿用 §4.13.2」 | **口径差异**：§4.13.2（PRD:1260）要求映射**唯一**；此处只要有任何活跃映射名就算已分配。同一 TB 执行人多条映射时，看板/筛选会算已分配，而「我的需求」不算 |
| 4.4 | `GET /api/requirements/source-counts`（`app.ts:1532-1567`）：无附加筛选时按池统计；带筛选时把列表同口径筛选（**忽略 source**）传入 `sourceCounts`（`repositories.ts:719-741`，支持 q/负责人/流水线/unassigned/workStatus/priority/批次/时间） | §4.9.5（**PRD:645**）「除 pool 外无查询参数；不应用搜索/负责人/状态/优先级筛选」 | **明文冲突**（9dac507 为对齐未指派计数而扩展） |
| 4.5 | 导出 `GET /api/requirements/export`（`app.ts:1394-1421`）：复用列表筛选（含 workStatus/unassigned），固定 5000 上限；`RequirementExportQuerySchema=RequirementListQuerySchema.omit({limit,cursor})`（`pipeline.ts:79`）→ 也接受 `mine/deleted`，但实现不应用（始终 `deleted_at IS NULL`、不按 mine 过滤） | §4.9「导出列不变」 | 参数被静默忽略（小契约不一致） |

## 5. 总览与流转统计

| # | 代码事实 | PRD 位置 | 差异 |
|---|---|---|---|
| 5.1 | `GET /api/overview/metrics`：`pipeline.ts:102-105` 支持 `pool`、`months(6|12)`；`app.ts:841-868` 返回原 counts + `pool` + `workStatusCounts/monthlyNew/ownerFlow`（dashboard 不可用时缺省） | §4.14.5（1617-1626） | 一致 |
| 5.2 | `repositories.ts:544-635`：限定 `deleted_at IS NULL AND processing_state='active'`、按池；排除夹具前缀 `rqsys-fixture-%`；`workStatusCounts` 11 键（含 `analyzingGroup/executingGroup/implementedGroup/currentMonthNew`）；`monthlyNew` 按 `Asia/Shanghai` 补 0；`ownerFlow` 每人 12 字段，`completionRate=launched/(total-deferred)`（分母 0→0），未分配行置底 | §4.14.4/§4.14.5（1620-1626） | 基本一致；PRD 公式写 `max(1, 总数-暂不处理)`，代码 `max(0,…)`+0 保护——数学等价 |
| 5.3 | `ownerFlow` 的负责人名同样用 `effectiveOwnerNameSql` | §4.14.1 写「沿用 §4.13.2」 | 同 4.3 的口径差异 |
| 5.4 | 前端「趋势图切 by-owner」纯前端切换，数据来自同一个 `ownerFlow`；后端无新端点 | §4.14.4 只写「表格+进度条」，无柱状/切换描述 | PRD 缺前端交互（前端清单负责） |

## 6. 0038 索引与 expected-migration

| # | 代码事实 | PRD 位置 | 差异 |
|---|---|---|---|
| 6.1 | 索引见 2.1 | §4.14.5（1600） | 一致 |
| 6.2 | `apps/api/src/db/expected-migration.ts:3` `EXPECTED_LATEST_MIGRATION="0038_requirement_work_status.sql"`；`scripts/check-migrations.mjs:85-95` 强制与磁盘最新迁移一致，不一致 CI 红 | 无 | 基础设施不变量；发布/验收记录应写（0037→0038 两次变更） |
| 6.3 | `/api/health/ready` 返回 `{latest,expected,upToDate}`（`app.ts:314-327`），运维页据此提示库结构落后 | 无 | 同上 |
| 6.4 | `0037` 只改 expected 到 0037、`f60cc71` 改到 0038（两次提交分别改） | 无 | 建议 PRD 的实施切分写「0037/0038 两个迁移」 |

## 7. 代码与 PRD 明文冲突（先别写成新口径）

1. **批量操作**：PRD §4.14 非目标（1645）「不做批量改状态、批量指派负责人或批量删除」←→ 代码三个端点 + openapi（909-985）。按代码为准改 PRD，并补：权限（仅登录）、上限 50、部分失败信封、批量统计口径、批量指派的推送/通知副作用。
2. **source-counts 筛选**：PRD §4.9.5（645）「无查询参数、不应用筛选」←→ 代码接受全套列表筛选（`app.ts:1532-1567`、`repositories.ts:719-741`）。需产品确认是「计数随筛选联动」为新口径（代码现实）还是算回归。
3. **CSV「处理状态」列**：`app.ts:1407/1414` 表头「处理状态」仍导出 `processingState`（active/suppressed），且无 `workStatus` 列；PRD §4.14.3（1550-1553）已把「处理状态」定义为 7 态业务状态。同一中文列名两种含义，**疑似缺陷**，建议产品先裁定列语义再改 PRD。
4. **未指派/ownerFlow 口径**：§4.13.2（PRD:1260）要求唯一活跃映射；代码用「有映射展示名即算已分配」（`repositories.ts:114-120`、643）。不是字面冲突，但会让「未分配负责人」行与「我的需求」口径不一致，需产品定。
5. **PRD 笔误**：§4.12.6（1178）「按 `ownerState=unassigned` 可查」——`OwnerState` 枚举无 `unassigned`（`domain/workflow.ts:7-11`），接口会 400；实际可查的是 `unassigned=true` 或 `ownerState=pending_mapping`。

## 8. 疑似缺陷（内部一致性，不属 PRD 新口径）

1. `requirement.collaborators_updated` 不在审计写入白名单（1.9）。
2. 批量指派「负责人已改、入队失败」仍报 failed（3.6）。
3. 导出接受 `mine/deleted` 但忽略（4.5）。
4. 协作人修改会为未推送需求新建 Base 行、无「是否已推送」门槛（1.8）——若产品认为协作人只应影响已推送行，这是缺陷。

## 9. 附：本次未改代码

只读审计。工作区新增仅本文件（`.scratch/prd-sync-20261203/BACKEND-AUDIT.md`）。
