# PR-18 批量指派负责人：通知无合并 + 部分失败语义

> **状态**：`draft`（2026-12-03 由后端开发按代码审计开票；未实现）
> **优先级**：P1（批量越大通知噪声越大；部分失败会被误判）
> **来源**：2026-12-03 代码审计；完整清单见 `.scratch/prd-sync-20261203/BACKEND-AUDIT.md` §3.4、§3.6、§7-1、§8-2。
> **范围**：`apps/api/src/http/app.ts`（batch-owner / 单条指派）、`apps/api/src/base/push-service.ts`、PRD §4.14 / 新增 §4.15 之外的批量章节。

## 1. 问题

批量指派负责人逐条复用单条 `PUT /api/requirements/{id}/owner` 的链路：

- `apps/api/src/http/app.ts:1488-1509` 循环调用 `assignManualOwnerForRequirement`（`:550-578`）；
- 每条：写人工负责人 + 审计 `owner.manually_mapped`（`:562-564`）→ 入队 `base_push`，幂等键含 `owner:av{assignmentVersion}:{userId}:{idType}`（`:570-575`）；
- 推送侧按行判 `owner_assigned` / `owner_changed` 并写 4 个通知系统字段（`apps/api/src/base/push-service.ts:301-380`、`:520-527`），Base 自动化逐条发送。

结果：**50 条批量指派 = 最多 50 次 Base 推送 + 最多 50 条 D-12 通知，无合并、无摘要**；同一负责人重复指派不产生通知，但仍会入队一次推送（幂等键随 assignment version 变化）。

部分失败还有一处状态不一致：负责人已保存、随后入队失败时，该条返回 `{ message: "推送入队失败，请稍后重试。" }` 并进入 `failedItems`（`app.ts:564-575`），即「负责人实际已改，但接口报 failed」。响应只有 `totalRequested / succeededIds / failedItems`（openapi 937-964），**不包含**推送终态。

## 2. 影响面

- 被指派人的飞书消息量随批量条数线性增长；50 条场景会刷屏，且无法从通知看出是同一批操作。
- 值班/验收按 `failedItems` 判断「这条没改成功」会误判；真实状态需再查详情或 `push_state`。
- 接口返回时推送尚未完成，前端提示「已加入推送队列」是唯一可见信息（`requirements-page.tsx:832` 附近）。

## 3. 建议方案（分两层）

1. **立即修语义（小）**：
   - 失败项区分两类：`owner_not_saved`（写负责人失败）与 `push_enqueue_failed`（负责人已保存、推送未入队）；或在响应增加 `pushQueuedIds` / `pushFailedIds`，保留现有字段向后兼容。
   - 前端提示按两类分别展示，不把「已改负责人但未入队」显示成整条失败。
   - 入队失败可自动重试一次或提供「重新入队」入口。
2. **合并通知（需产品定，成本较高）**：按「操作批次 + 目标负责人」聚合为一条摘要（例如「本次批量指派 12 条给 A」），需要新的通知事件类型与 Base 自动化配合；先评估是否值得，不在本票默认实施。
3. 文档口径：PRD 把「50 条 = 最多 50 次推送/50 条通知、无合并」写为**已知限制**，合并通知列为待评估，不写成「设计如此、无需改进」。

## 4. 验收要点

1. 批量 10 条可观察：`base_push_runs` 增加 ≤10、通知系统字段按行写入；同一人重复指派不新增通知但仍入队一次。
2. 构造「负责人写入成功、入队失败」场景（依赖注入或夹具），响应能区分 `owner_not_saved` 与 `push_enqueue_failed`；前端提示与真实状态一致。
3. 响应兼容：旧客户端仍能读 `totalRequested / succeededIds / failedItems`。
4. PRD-41 与 §4.14 写明副作用、部分失败语义与「接口只保证入队、推送异步」。
5. 若做合并通知，另行验收消息条数与内容；未做时明确记「未实施」。

## 5. 非目标

- 不改单条 `PUT /owner` 的既有语义（仍立即入队一次推送）。
- 不做批量操作的事务化（当前逐条、部分成功是设计）。
- 不改 D-12 通知的既有收件人规则。
