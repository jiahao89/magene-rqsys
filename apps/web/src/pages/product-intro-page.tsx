// 产品介绍页面：面向产品经理与团队负责人，客观说明系统定位、架构、迭代历程、日常用法与能力边界。
import { Card as ArcoCard, Descriptions as ArcoDescriptions, Divider as ArcoDivider, Grid as ArcoGrid, Space as ArcoSpace, Table as ArcoTable, Tag as ArcoTag, Typography as ArcoTypography } from "@arco-design/web-react";

const SCALE_METRICS = [
  { label: "立项与周期", value: "2026-10-08 启动，持续迭代至今（450+ 次代码提交）" },
  { label: "数据与存储", value: "PostgreSQL 24 张业务表、38 个版本化数据库迁移" },
  { label: "接入来源", value: "Teambition（只读同步）、飞书多维表格收集表、Web 手工录入、聊天粘贴 AI 抽取" },
  { label: "隔离与协同", value: "产品需求池 / 集团需求池双池隔离，对接飞书 Base 协作表与飞书消息通知" },
];

const CORE_MODULES = [
  { module: "需求看板（首页）", capability: "按产品池 / 集团池切换，展示本月新增、分析中、执行中、已实现 4 项指标、近 6/12 个月趋势及按负责人流转进展。" },
  { module: "需求池与集团池", capability: "统一编号（RQ-######）、多条件检索、CSV 导出（上限 5000 条）、快捷修改负责人并推送飞书、软删除进个人回收站。" },
  { module: "7 态业务处理状态", capability: "待分析、分析中、暂不处理、分析完成、开发中、开发完成、已上线；独立于技术流水线，全员可自由切换并记录审计。" },
  { module: "AI 初筛与评分（v4）", capability: "基于受控功能模块词典与 0–100 务实评分规则生成模块建议、P0–P3 分级及依据；支持人工覆盖并保留历史版本。" },
  { module: "按需评估与 PRD 提示词", capability: "在需求详情按需补充背景/目标生成可行性评估（落独立表），并基于评估结果生成可复制的 Investigation / PRD 提示词。" },
  { module: "个人工作台与回收站", capability: "「我的需求」按当前有效负责人聚合个人名下需求；支持单条逻辑删除与本人一键还原，TB 同步不会复活已删记录。" },
  { module: "运维与审计", capability: "同步批次明细、失败/卡住作业只读排查、AI 调用次数与配额状态监控、全链路操作审计日志。" },
];

const ITERATION_TIMELINE = [
  { date: "2026-10-08 ~ 10-23", milestone: "MVP 基线与线上切换", detail: "完成 TB 只读同步、AI 结构化分析、负责人匹配、飞书 Base 幂等推送、单收件人两步通知（D-12）及 RQ-###### 编号体系。" },
  { date: "2026-10-24 ~ 11-06", milestone: "V0.2 评分、手工录入与生产就绪", detail: "新增 Web 手工录入与编辑、U/M/S/C 评分与人工覆盖、重复/忽略判定排除机制，并完成向正式飞书 Base 的切换。" },
  { date: "2026-11-16 ~ 11-21", milestone: "多来源接入、需求评估与集团池", detail: "上线聊天一键粘贴 AI 抽取、多维表格收集表收录、按需需求评估与 PRD 提示词生成，并上线数据隔离的「集团需求池」。" },
  { date: "2026-11-25 ~ 11-28", milestone: "个人工作台、回收站与评分 v4", detail: "上线「我的需求」与个人回收站（迁移 0034）、重复术语统一及 0–100 制务实评分规则 v4（P0=80 / P1=60 / P2=40）。" },
  { date: "2026-11-30", milestone: "首页看板重构与 7 态流转（PRD-40）", detail: "将技术流水线状态收敛至详情页，引入独立 7 态业务处理状态（迁移 0038），补齐列表快捷指派/删除及按人流转看板。" },
];

const PM_WORKFLOW_STEPS = [
  { step: "1. 查看全局与个人待办", action: "打开「需求看板」查看本月新增与各负责人进展；进入「我的需求」集中查看分配到自己名下的需求。" },
  { step: "2. 认领与指派负责人", action: "在需求列表「操作」栏点击「指派负责人 / 修改负责人」，选中团队成员保存后自动同步至飞书 Base 并触发通知。" },
  { step: "3. 分析定级与状态推进", action: "在列表或详情页将状态切换为「分析中」；参考 AI 建议、人工覆盖优先级，必要时按需生成「需求评估」和「PRD 提示词」。" },
  { step: "4. 推进执行与清理冗余", action: "随研发节奏将状态更新为「分析完成 → 开发中 → 开发完成 → 已上线」；无效或重复需求可点「删除」移入回收站。" },
];

const BOUNDARY_ROWS = [
  { area: "需求采集与同步", done: "TB 全量同步（只读）、手工/聊天粘贴/收集表录入、实质变更识别", todo: "TB 字段动态自定义配置、增量时间戳同步、TB 反向回写状态" },
  { area: "需求状态与协作", done: "平台内 7 态业务处理状态、关联参与人、Base 推送与飞书通知", todo: "业务状态双向同步飞书 Base、状态变更自动通知、批量改状态/指派" },
  { area: "AI 辅助能力", done: "模块分类、评分 v4、按需需求评估、PRD 提示词、Kano/RICE（Beta）", todo: "Token/成本精细化统计、多轮对话式 PRD 编写、自动查重合并" },
  { area: "权限与组织架构", done: "飞书登录鉴权（D-04 全员可用）、个人回收站与操作审计", todo: "应用级角色/权限矩阵（管理员代删/代还原）、跨池移动" },
];

const MODULE_COLUMNS = [
  { title: "功能模块", dataIndex: "module", width: 180, render: (_v: unknown, r: (typeof CORE_MODULES)[number]) => <strong>{r.module}</strong> },
  { title: "当前实现内容", dataIndex: "capability" },
];

const TIMELINE_COLUMNS = [
  { title: "时间阶段", dataIndex: "date", width: 165, render: (_v: unknown, r: (typeof ITERATION_TIMELINE)[number]) => <span className="mono-cell">{r.date}</span> },
  { title: "迭代节点", dataIndex: "milestone", width: 220, render: (_v: unknown, r: (typeof ITERATION_TIMELINE)[number]) => <strong>{r.milestone}</strong> },
  { title: "核心修改内容", dataIndex: "detail" },
];

const BOUNDARY_COLUMNS = [
  { title: "领域", dataIndex: "area", width: 150, render: (_v: unknown, r: (typeof BOUNDARY_ROWS)[number]) => <strong>{r.area}</strong> },
  { title: "当前已实现", dataIndex: "done" },
  { title: "未实现 / 待迭代", dataIndex: "todo" },
];

export function ProductIntroPanel() {
  return (
    <ArcoCard bordered={false} className="rq-card requirements-panel guide-panel">
      <div className="guide-section">
        <h2>一、项目概况与工程规模</h2>
        <ArcoTypography.Paragraph type="secondary" className="guide-lead">
          RQ-Sys 是面向产品团队的需求汇聚、AI 辅助初筛与流转跟踪平台，用于打通 Teambition 需求池、AI 分析评估与飞书多维表格协作链路。
        </ArcoTypography.Paragraph>
        <ArcoDescriptions
          border
          column={{ xs: 1, sm: 1, md: 2 }}
          data={SCALE_METRICS}
          className="rq-descriptions"
        />
      </div>

      <ArcoDivider />

      <div className="guide-section">
        <h2>二、系统架构与工作流程</h2>
        <ArcoTypography.Paragraph type="secondary" className="guide-lead">
          系统采用“来源只读接入 → 平台独立状态与分析 → 飞书 Base 协作推送”三层解耦架构：Teambition 保留需求原文，RQ-Sys 数据库承载业务流转、版本化 AI 评估与审计，飞书多维表格负责通知触发。
        </ArcoTypography.Paragraph>
        <div className="product-arch-diagram" role="region" aria-label="RQ-Sys 系统架构图">
          <div className="arch-layer">
            <div className="arch-layer-title">1. 数据接入层（多来源汇聚）</div>
            <div className="arch-nodes">
              <ArcoTag color="arcoblue">Teambition 项目（产品池 / 集团池）</ArcoTag>
              <ArcoTag color="purple">聊天粘贴（AI 抽取草稿）</ArcoTag>
              <ArcoTag color="orange">Web 手工录入</ArcoTag>
              <ArcoTag color="cyan">飞书多维表格收集表</ArcoTag>
            </div>
          </div>
          <div className="arch-arrow" aria-hidden="true">↓ 规范化投影 · RQ-###### 编号 · 实质变更哈希校验</div>
          <div className="arch-layer is-core">
            <div className="arch-layer-title">2. RQ-Sys 应用核心层（PostgreSQL + 异步队列）</div>
            <div className="arch-nodes">
              <ArcoTag>双池隔离（Product / Group）</ArcoTag>
              <ArcoTag color="arcoblue">7 态业务处理流转</ArcoTag>
              <ArcoTag color="green">AI 初筛 / 评分 v4 / 按需评估</ArcoTag>
              <ArcoTag>负责人映射与队列重试</ArcoTag>
              <ArcoTag>个人回收站与全链路审计</ArcoTag>
            </div>
          </div>
          <div className="arch-arrow" aria-hidden="true">↓ 幂等 Upsert · 独立推送状态（AI 失败不阻塞推送）</div>
          <div className="arch-layer">
            <div className="arch-layer-title">3. 协作与通知层</div>
            <div className="arch-nodes">
              <ArcoTag color="green">飞书多维表格（产品表 / 集团表）</ArcoTag>
              <ArcoTag color="green">飞书自动化消息通知（指派 / 实质变更 / AI 重试）</ArcoTag>
            </div>
          </div>
        </div>
      </div>

      <ArcoDivider />

      <div className="guide-section">
        <h2>三、主要功能清单</h2>
        <ArcoTable<(typeof CORE_MODULES)[number]>
          rowKey="module"
          data={CORE_MODULES}
          columns={MODULE_COLUMNS}
          pagination={false}
          border={false}
          scroll={{ x: 680 }}
        />
      </div>

      <ArcoDivider />

      <div className="guide-section">
        <h2>四、关键迭代节点与修改内容</h2>
        <ArcoTable<(typeof ITERATION_TIMELINE)[number]>
          rowKey="milestone"
          data={ITERATION_TIMELINE}
          columns={TIMELINE_COLUMNS}
          pagination={false}
          border={false}
          scroll={{ x: 720 }}
        />
      </div>

      <ArcoDivider />

      <div className="guide-section">
        <h2>五、产品经理日常使用方式</h2>
        <ArcoGrid.Row gutter={[12, 12]}>
          {PM_WORKFLOW_STEPS.map((item) => (
            <ArcoGrid.Col key={item.step} xs={24} md={12}>
              <ArcoCard size="small" className="rq-subcard" title={item.step}>
                <ArcoTypography.Text type="secondary">{item.action}</ArcoTypography.Text>
              </ArcoCard>
            </ArcoGrid.Col>
          ))}
        </ArcoGrid.Row>
      </div>

      <ArcoDivider />

      <div className="guide-section">
        <h2>六、当前能力边界与后续迭代方向</h2>
        <ArcoTable<(typeof BOUNDARY_ROWS)[number]>
          rowKey="area"
          data={BOUNDARY_ROWS}
          columns={BOUNDARY_COLUMNS}
          pagination={false}
          border={false}
          scroll={{ x: 720 }}
        />
      </div>
    </ArcoCard>
  );
}

export default ProductIntroPanel;
