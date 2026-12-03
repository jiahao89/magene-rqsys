# PR-19 协作人契约缺口与副作用

> **状态**：`draft`（2026-12-03 由后端开发按代码审计开票；未实现）
> **优先级**：P1（契约源缺失 + 审计白名单失真；有非预期 Base 写入风险）
> **来源**：2026-12-03 代码审计；完整清单见 `.scratch/prd-sync-20261203/BACKEND-AUDIT.md` §1.5–1.9、§7-5、§8-1、§8-4。
> **范围**：`specs/rq-sys-mvp/openapi.yaml`、`apps/api/src/audit/event.ts`、`apps/api/src/http/app.ts`、`apps/api/src/base/*`、`database/migrations/`（仅评估）、PRD 新增 §4.15。

## 1. 问题

协作人（关联参与人）已实现完整链路，但契约与内部一致性有三处缺口：

1. **openapi 未收录**：`PUT /api/requirements/{id}/collaborators` 与 DTO 的 `collaborators` 字段在 `specs/rq-sys-mvp/openapi.yaml` 中出现 **0 次**（`grep -n collaborators` 无命中；相邻的 owner 接口在 1423 行）。前端已在调用（`apps/web/src/api.ts:625-642`），契约源落后于实现，`check:contract` 无法守护。
2. **审计白名单缺事件**：接口写 `requirement.collaborators_updated`（`apps/api/src/http/app.ts:2337`），但该事件不在 `AuditActionSchema`（`apps/api/src/audit/event.ts:12-36`）中；审计对象由 `app.ts` 直接构造，绕过 `createAuditEvent`/`AuditEventSchema`（`repositories.ts:790` 直接落库）。白名单不再覆盖实际写入的事件集合。
3. **未推送需求会被编辑协作人「新建 Base 行」**：PUT 成功后必入队一次 `base_push`（`app.ts:2343-2361`），推送服务对没有 Base 记录的需求会新建行；PRD 尚未声明这一副作用。
4. 次要：`0037` 只加列（`database/migrations/0037_requirement_collaborators.sql:2`），无 `jsonb_typeof='array'` CHECK、无索引；`collaborators` 无唯一约束，去重仅在接口层按 `feishuUserId` 做（`app.ts:2328-2335`）。

## 2. 影响面

- 前端/其他调用方无法从契约确认请求/响应形状（最多 20 人、`feishuIdType` 枚举、`name` 可空）。
- 审计查询/导出可能遇到白名单外事件；后续若有人改用 `createAuditEvent` 会直接抛错。
- PM 在未推送过的需求上改协作人，会看到 Base 多出一行（且可能触发首推相关通知）；容易被当成重复数据。
- 混合 `idType` 的参与人会被丢弃并记 `collaborators_write_failed`（`apps/api/src/base/client.ts:406-440`），当前无 UI 提示；Base 字段缺失时不阻断主推送。

## 3. 建议方案

1. **补契约**：openapi 增加 `PUT /api/requirements/{id}/collaborators`（请求体 `{ collaborators: [{ feishuUserId, feishuIdType, name? }] }`，1-20 条）、响应 `{ requirementId, collaborators, status: "queued" }`、列表/详情 DTO 的 `collaborators` 数组；错误码 404 / 409 `CONFLICT`（同步未完成）/ 409 `REQUIREMENT_DELETED`（全局写闸口）/ 400 / 503。
2. **注册审计**：把 `requirement.collaborators_updated` 加入 `AuditActionSchema`，并在接口改为通过 `createAuditEvent` 或等价校验构造。
3. **产品定副作用**：二选一——(a) 明确「编辑协作人 = 触发一次推送，未推送需求会新建 Base 行」，在 PRD/UI 提示；(b) 仅对已有 `base_record_id` 或已成功推送过的需求同步 Base，未推送需求只落库不建行。倾向前者成本低，但需产品确认。
4. **数据约束（可选）**：新增加法迁移 `0039` 给 `collaborators` 加 `CHECK (jsonb_typeof(collaborators)='array')`；索引待查询需求出现后再评估。
5. UI 对 `collaborators_write_failed` / 混合 idType 给出可解释提示（前端配合）。

## 4. 验收要点

1. `npm run check:contract` 覆盖新路径；openapi 与实现字段/枚举/上限一致；两仓 DTO 对齐通过 `check:alignment`。
2. 审计写入后能在 `GET /api/audit` 查询到 `requirement.collaborators_updated`，且 `AuditActionSchema` 通过校验；不再有白名单外事件。
3. 目标环境验证：对一条未推送需求编辑协作人，观察是否新建 Base 行，并与定稿口径一致；对已推送需求验证多人字段写入与清空（空数组）。
4. 混合 `idType` / Base 缺字段时不阻断主推送，且 omit 原因可查（`omittedFields`）。
5. PRD §4.15 与本票定稿口径一致（含「未推送会新建行」或「不同步未推送行」的明确表述）。

## 5. 非目标

- 不改通知收件人优先级（负责人 → 首参与人 → 产品池兜底，集团池不兜底）。
- 不做协作人权限矩阵（沿用登录即全权限）。
- 不新增独立协作人表（继续用 `requirements.collaborators` jsonb）。
