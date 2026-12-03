# PR-17 CSV 导出「处理状态」列同名不同义

> **状态**：`draft`（2026-12-03 由后端开发按代码审计开票；未实现）
> **优先级**：P1（对账/汇报误读风险）
> **来源**：2026-12-03 代码审计；完整清单见 `.scratch/prd-sync-20261203/BACKEND-AUDIT.md` §2.7、§4.5、§7-3、§8-3。
> **范围**：`apps/api/src/http/app.ts`（CSV 导出）、PRD §4.9.5 / §4.14.3；**不改 Web 表格**。

## 1. 问题

PRD-40 起「处理状态」在界面上指 7 态业务状态 `work_status`（PRD §4.14.3，1550-1553），但 CSV 导出的「处理状态」列导出的仍是技术处理状态 `processingState`（`active` / `suppressed_*`），而且整份导出**没有 `workStatus` 列**。

- 代码：`apps/api/src/http/app.ts:1407` 表头含「处理状态」；`:1414` 该列取 `item.processingState`；导出查询复用列表筛选（`:1400-1404`），固定 5000 上限。
- 契约：`RequirementExportQuerySchema = RequirementListQuerySchema.omit({ limit: true, cursor: true })`（`apps/api/src/contracts/pipeline.ts:79`），不限制列集合。
- PRD：§4.9.5（592、668）写「导出列不变」；§4.14.3（1550-1553）把「处理状态」定义为 `work_status`。两处叠加后，同一个中文列名在界面和 CSV 里含义不同。

## 2. 影响面

- 只影响 CSV 导出文件；Web 列表/详情不受影响。
- PM 用导出的「处理状态」做筛选、周报或跨表比对时，会把「活跃/已排除」当成「待分析/开发中/已上线」。
- 已有的下游脚本若按列名解析，改列名会受影响（需公告）。

## 3. 建议方案（产品先定，二选一）

- **A（推荐）**：保留现有列并改名为「处理池状态」，同时在末尾**新增**「业务处理状态」列导出 `workStatus`；列顺序变化需在 PRD §4.9.5 明确修订并公告。
- **B**：不改列，只在表头加后缀（如「处理状态(活跃/已排除)」），仍不导出 7 态。
- 不建议直接把「处理状态」改成 `workStatus` 而不保留旧语义——会静默改变导出值。

## 4. 验收要点

1. 导出表头与每列取值一一对应，可肉眼核对；7 态内部值（`pending_analysis` … `launched`）原样输出，不翻译成中文。
2. 旧列不再与 7 态同名（改名或加后缀），验收时用一条 active + 一条 deferred 的测试数据覆盖。
3. `GET /api/requirements/export` 的既有筛选（含 `workStatus`、`unassigned`）不受影响；上限 5000 与 `x-rq-truncated` 行为不变。
4. PRD §4.9.5 与 §4.14 的列定义同步；若选 A，需在发布说明里公告列顺序变化。
5. 本地 `npm run typecheck` + API 导出用例通过；目标环境导出一次实际文件核对。

## 5. 非目标

- 不改 Web 列表列、不改详情页、不新增迁移。
- 不处理导出被忽略的 `mine` / `deleted` 参数（另见审计 §4.5，可并入本票或另开）。
