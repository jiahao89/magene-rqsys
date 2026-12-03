# 视觉排查报告：控件压字 / 文字被裁切（1440 / 1000 / 暗色）

日期：2026-12-03
范围：Chief 指定的七块（详情页折叠头与吸顶栏、列表操作栏三项与批量条、快速预览抽屉、筛选区与来源 Tab 计数、总览健康度卡与图表切换、帮助中心三 Tab、产品介绍页），外加全部 12 个路由与合并页页签。
**未改任何后端代码、未写任何业务数据**，只改了前端样式与一条样式回归用例。

## 一、方法

在线上环境（`https://ecn8egz1lhkq.feishuapp.com/app/app_17fqkjwyx1u`，登录态）用 ego-browser 逐页跑几何检测，而不是只靠肉眼：

1. **绝对定位图标 × 文字矩形求交**：找出 `position: absolute/fixed`、尺寸 ≤56px 的图标（Arco 折叠箭头、输入框后缀等），与同一控件内的文本节点矩形求交，重叠 >2px 即报。这一条先在线上验证过能抓到 Chief 刚修的折叠头问题，确认检测器有效。
2. **ellipsis 实际裁切**：`text-overflow: ellipsis` 且 `scrollWidth > clientWidth` 且无 `title`/`aria-label` → 信息被截断。
3. **整页横向溢出**：元素右边界超过 `documentElement.clientWidth`，且祖先没有 `overflow-x: auto/scroll/hidden`。
4. 截图对照 1440 / 1000 / 暗色，用来判断检测器抓不到的观感问题（拥挤、错位）。

覆盖：12 个路由（总览、需求池、我的需求、集团需求池、回收站、功能模块、优先级规则、作业运维、数据源与计划、团队管理、同步记录、帮助与文档）+ 4 个页签（负责人映射、审计日志、SOP 与培训、产品介绍）+ 交互态（批量条、快速预览抽屉、需求详情、优先级分级卡）。
宽度：1440 / 1280 / 1000；暗色：总览、需求池、详情、帮助。

## 二、最严重问题（第二轮补充）：详情页「需求信息」TB 表格整列被裁

- 位置：需求详情 → 核心信息与定级 → 「需求信息（来自 Teambition）」的 `ArcoDescriptions`（`requirements-page.tsx`）。
- 实测（修复前）：表格宽 **877px**，容器只有 **629px**（1440）/ **700px**（1000），右侧「TB 执行人 / TB 创建时间 / TB 更新时间」整列被上层 `.arco-tabs-content-item { overflow: hidden }` 裁掉，且没有任何横向滚动可达。
  - **1440 宽同样中招**（溢出 248px），不是只在 1000 宽出现——1440 下左栏被右侧「AI 初筛与 PM 一键定级」卡挤到 629px。测试报的「1440 正常」不成立。
- 根因是两层：
  1. `ArcoDescriptions` 的响应式 `column` 在未命中的断点上会回退成 3 列（内部实现 `column[screen] || 3`）。原来写 `{ xs: 1, sm: 2, md: 3 }`，1440 命中 `xl`、1000 命中 `lg`，都落到回退值 3；只写 `{ xs: 1, sm: 2 }` 同样会在 ≥768 变回 3 列（「录入上下文」正是如此）。
  2. 表格是 `table-layout: auto` + `width: 100%`，值里出现不可断行的长串（TB 链接 58 字符）时按 min-content 撑到 877px，`width: 100%` 也压不回来。
- 修复：
  1. 新增 `NARROW_DESCRIPTIONS_COLUMNS = { xs: 1, sm: 2, md: 2, lg: 2, xl: 2, xxl: 2 }`（断点写全，≥sm 恒为 2 列），用在「需求信息」与「录入上下文」两处（同一窄栏）。
  2. `.arco-descriptions-item-value { overflow-wrap: anywhere; }`，让长链接在需要时断行；「最近一次同步」等其它描述列表共用，实测它们本来就没溢出。
- 复验（把最终 `styles.css` 注入线上页面，按目标列数重排同一批单元格后测量）：

| 视口 | 容器 | 表格 | 表格溢出 | 单元格距卡片右边界 | 字段数 | 行数 |
| --- | --- | --- | --- | --- | --- | --- |
| 1440 | 629 | 629 | 0 | -20 | 6 | 3 |
| 1200 | 491 | 491 | 0 | -20 | 6 | 3 |
| 1000 | 700 | 700 | 0 | -20 | 6 | 3 |
| 900 | 600 | 600 | 0 | -20 | 6 | 3 |

6 个标签全部在 DOM 中，无任何后代元素右边界超出卡片内容区（-20px 即停在卡片内边距内）。截图：`tb-block-1440.png`（修复前，整列被裁）/ `tb-fixed-1440.png`、`tb-fixed-1000.png`（修复后）。

### 月度图那 24px（测试第 4 条）：不构成裁切，不修

- 1440：stage 804px、`scrollWidth 828`；1000：stage 700px、`scrollWidth 724`。
- 多出的 24px 来自**非激活面板的切换位移** `.monthly-chart-pane.is-monthly.is-inactive { transform: translate3d(24px, 0, 0) }`——transform 不改变布局，但会计入容器的可滚动区域，与内容无关。
- 最后一根柱子：1440 距 stage 右边界 **44px**，1000 距 **4px**，都在可视区内；柱宽有 `min 54 / max 84`，负责人再多也是横向滚动，不会裁切。

## 三、第一轮发现的问题（3 个真实问题 + 1 个已由 Chief 修复的复验）

### 1. 总览 KPI 卡：标题折行、补充说明被裁（1440 也中招）

- 位置：`.workplace-kpi-grid` / `.workplace-kpi-item` / `.todo-hint`（`App.tsx` 需求看板顶部四张卡）。
- 实测（修复前）：
  - 1000 宽：卡片正文只有 **71px**，「本月新增需求」被压成两行（`本月新增需 / 求`）；4 条说明全部被省略号截断（`未排除总数…`、`待分析 …`、`分析完…`、`已上线 0 …`）。
  - 1440 宽：第 3 张卡「分析完成 0 · 开发中 0 · 开发完成 0」仍被截（`scrollWidth 185 > clientWidth 174`）。
  - 根因：4 列布局只在 ≤960px 才切 2 列，但侧栏 220px 占掉后，1000 视口的内容区只有 780px，4 列每卡 175px；`.todo-hint` 又是单行 `nowrap + ellipsis`。
- 修复：
  - `.todo-hint` 改为最多两行（`-webkit-line-clamp: 2`），并加 `word-break: keep-all`，让断行只落在「·」两侧的空格上，避免中文按字断行把「开发完成 0」拆成「开发完 / 成 0」。
  - KPI 栅格（含分隔线、内边距）断点由 960px 提到 **1360px**：4 列需要约 1360 视口才放得下完整文案，低于此值用 2 列。
- 复验（把改完的整份 `styles.css` 注入线上页面后实测）：
  - 1440：仍 4 列，标题 1 行，第 3 张说明 2 行且 `scrollWidth == clientWidth`（165 = 165），无截断。
  - 1280 / 1000：2 列，4 条说明全部 1 行，标题全部 1 行。
  - 检测器：`clipped = 0`、`overflow = 0`。

### 2. 优先级分级卡：窄宽下「无评分记录」被截成「无评…」

- 位置：`.priority-grade-head .rq-caption`（总览「优先级分级与评分规则」的 5 张卡）。
- 实测（修复前，1000 宽）：「待评分」卡的说明 `clientWidth 36 / scrollWidth 60`，显示成「无评…」。
- 根因：卡片头是 `flex + space-between + nowrap + ellipsis`，5 列变窄后说明直接省略。
- 修复：`.priority-grade-head` 允许 `flex-wrap`（行间距 2px），`.rq-caption` 改为 `white-space: normal` 换行显示。
- 复验：1000 宽下「待评分 / 无评分记录」两行完整显示，`clientWidth == scrollWidth == 60`；5 张卡仍在一行，卡高一致。

### 3. 暗色下总览「需求流转情况」表格露出系统白色滚动条

- 位置：`.table-scroll .arco-table-content-inner` 的滚动条样式（只覆盖了包 `.table-scroll` 的表格）。
- 实测（修复前，1000 宽暗色）：该表格 `scrollWidth 960 / clientWidth 700`，横向滚动条未被上色，露出系统浅色轨道（截图里是一条白色横条）；同一页面里包了 `.table-scroll` 的表格是正常的细灰条。
- 修复：把 5 条滚动条规则的作用域从 `.table-scroll .arco-table-content-inner` 提到 `.arco-table-content-inner`（颜色仍走 `--color-fill-4` / `--color-text-4` token，不写死颜色）。
- 复验：暗色下该元素 `scrollbar-color: rgba(255, 255, 255, 0.16) transparent`，截图里是细灰条，与其它表格一致。

### 4. 复验 Chief 已修的详情页折叠头

- 注入改完的整份样式后，在 1440 / 1000 / 暗色详情页跑检测器：折叠头「同步与推送状态」的 `icon-over-text` 命中 **0**（修复前每个详情页命中 1 次，图标矩形 14×14 与「同」字重叠）；截图中箭头已落在文字左侧。
- 同时确认第二个折叠区「查看依据与历史」（`.req-audit`，没有自定义 header padding）本来就没问题。

## 四、检查过、未发现问题的区域

| 区域 | 结论（1440 / 1000 / 暗色） |
| --- | --- |
| 列表操作栏（预览 / 指派·修改负责人 / 删除） | 无压字、无裁切；窄宽下随表格横向滚动，属既有设计 |
| 批量条（已选 N 项 / 批量改状态 / 批量指派 / 移入回收站 / 取消选择） | 无压字、无溢出 |
| 快速预览抽屉（上一条/下一条、全屏打开详情、抽屉内改状态） | 无压字、无裁切；1440 与 1000 均正常 |
| 筛选区与来源 Tab 计数（全部来源 / Teambition / 多维表格 / 手工 / 聊天粘贴） | 计数与 Tab 未碰撞、未截断 |
| 吸顶返回栏 | 标题按设计两处：按钮不重叠；长标题省略号截断，但下方详情有完整标题（见「已知限制」） |
| 总览健康度卡（4 项）与图表切换（按人员 / 按月） | 健康度卡 4→2 列断点 1080 正常；切换按钮无压字 |
| 帮助中心三 Tab（使用指南 / SOP 与培训 / 产品介绍） | 正常 |
| 产品介绍页 | 1440 / 1000 无溢出、无裁切 |
| 其余路由（我的需求、集团需求池、回收站、功能模块、优先级规则、作业运维、数据源与计划、团队管理、同步记录） | 无压字、无整页横向溢出 |

## 五、门禁

- `npx vitest run`（apps/web）：**276/276 通过**（16 个文件；新增 6 条样式回归用例，原 270 条）。
- 新增用例先在旧 `styles.css` 上验证会失败（5/5 失败），确保守卫有效：
  - 折叠头左内边距 ≥ 32px；
  - `.todo-hint` 两行 + `keep-all`、不得回到单行 ellipsis；
  - KPI 栅格 1360px 断点；
  - 优先级卡说明允许换行；
  - 滚动条规则必须是**不带 `.table-scroll` 前缀**的顶层规则；
  - `.arco-descriptions-item-value` 必须允许长链接断行。
- `npm run typecheck`：通过。
- `npm run check:alignment`：两仓无未声明漂移（前端共用文件 25/25 一致）。
- `npm run check:arco-styles`：两仓 35/35 组件已登记。
- 妙搭 `npm run stylelint`：通过。
- `git diff --check`：干净。

## 六、改动文件

- `apps/web/src/styles.css`（6 处：3 个修复 + 注释）
- `apps/web/src/pages/requirements-page.tsx`（新增 `NARROW_DESCRIPTIONS_COLUMNS` 常量，用于「需求信息」「录入上下文」）
- `apps/web/src/nav-styles.test.ts`（新增 1 个 describe / 6 条断言）
- `rq-sys-miaoda/client/src/rqsys/styles.css`（与根仓逐字一致；`nav-styles.test.ts` 是根仓独有用例，妙搭无镜像）

**未提交**（按约定由 Chief 判断提交与发版）。

## 七、已知限制 / 未覆盖

1. **吸顶栏长标题**仍用省略号截断，没有 `title` 悬浮提示；因为同一页面正文有完整标题，本轮未改（要改需动 TSX，两仓同步）。
2. **表格横向滚动**是既有设计（列多时滚动，不压缩列宽），本次只修滚动条配色，没改列宽策略。
3. `.arco-card-header` 在检测器里会报 `scrollHeight > clientHeight`（Arco 卡片头 `overflow: hidden` + flex 居中导致的计算值差异），逐张看截图与子元素矩形均未发生实际裁切，**属检测器假阳性**，未改。
4. 样式类改动是把最终 `styles.css` 注入线上页面（同一 DOM、同一份样式文件）测量；「需求信息」两列的改动按目标列数重排同一批真实单元格后测量（Arco 在 jsdom 里 `matchMedia` 一律不匹配，单元测试渲染不出真实断点）。**都不是发布后复验**，发版后需按 1440 / 1000 / 暗色各看一眼总览与详情。
5. 未覆盖：125% / 150% 浏览器缩放、Windows 字体回退、Firefox/Safari。

## 八、截图

- 修复前：`overview-1440.png`、`overview-1000.png`、`overview-mid-1000.png`、`detail-1440.png`、`detail-1000.png`、`preview-1440.png`、`list-batch-1000.png`、`intro-1000.png`、`dark-*.png`、`tb-block-1440.png`（TB 表格整列被裁）
- 修复后（注入最终样式）：`final-overview-1440.png`、`final-overview-1280.png`、`final-overview-1000.png`、`final-detail-1000.png`、`final-dark-overview-1000.png`、`final-dark-scrollbar-1000.png`、`tb-fixed-1440.png`、`tb-fixed-1000.png`、`sim-2col-1000.png`
- 按仓库约定 `.scratch/**/*.png` 不入库。
