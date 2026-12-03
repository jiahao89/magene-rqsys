// 使用指南页面：系统工作流、状态含义、通知规则与常见问题（纯静态说明）。
import { Card as ArcoCard, Descriptions as ArcoDescriptions, Divider as ArcoDivider, Grid as ArcoGrid, Space as ArcoSpace, Table as ArcoTable, Tag as ArcoTag, Typography as ArcoTypography } from "@arco-design/web-react";

const GUIDE_STAGES = [
  { name: "拉取 / 收录", from: "TB · 收集表 · 手工", desc: "按来源接入需求原文：Teambition 只读同步（产品池 / 集团池白名单）、多维表格收集表、Web 手工录入与聊天粘贴。", who: "系统自动 + 人工录入" },
  { name: "AI 分析", from: "应用", desc: "依据已发布模块词典与评分规则（v4 务实初筛及历史规则）给出模块、优先级建议与依据，独立版本化可重试。", who: "系统自动 / 手动重试" },
  { name: "负责人", from: "应用", desc: "按映射自动关联 TB 执行人到飞书账号，或在列表快捷操作、批量操作与详情页手动指派负责人及关联参与人。", who: "系统自动 + 人工指定" },
  { name: "推送", from: "飞书 Base", desc: "把产品字段与系统字段幂等写进对应池的多维表格；同版本重复推送不会重复写入，未指派负责人也能先推送。", who: "系统自动 / 手动重试" },
  { name: "通知", from: "Base 自动化", desc: "飞书多维表格检测到通知事件与收件人变化后，按规则发送飞书消息给当前或新任负责人。", who: "Base 自动化" },
];

const GUIDE_STATES = [
  {
    name: "同步状态（拉取）",
    values: "已同步 · 已收录 · 等待中 · 进行中 · 失败",
    when: "按周计划（支持周一至周日多选）或手动触发同步时从 TB 拉取，或通过收集表/手工/聊天粘贴收录。原文无变化不会新建版本。",
    stuck: "TB 同步失败多半是凭据、网络或项目配置问题，检查「数据源与计划」与「同步记录」后重试。",
  },
  {
    name: "AI 分析状态",
    values: "已分析 · 等待中 · 进行中 · 待重试 · 失败",
    when: "接入或产生实质变更时自动触发，也可在详情页手动点「重新分析」。它只产出建议与评分依据，不覆盖人工结论。",
    stuck: "「待重试」说明系统会在队列内自动重试最多 3 次；遇 AI 配额暂停或持续失败可在「作业运维」查看 AI 状态与错误码。分析失败不影响推送。",
  },
  {
    name: "负责人状态",
    values: "手动匹配 · 已匹配 · 待匹配 · 无需匹配",
    when: "系统按「团队管理 → 负责人映射」自动对应 TB 执行人；手工、聊天粘贴与收集表需求默认无需映射（无需匹配），人工指定后变为「手动匹配」。",
    stuck: "要找出所有尚未有负责人的需求（含待匹配 TB 需求与未分配的手工需求），可在「总览」点待分配数字，或在需求池 TB 负责人筛选中选择「未分配负责人」。",
  },
  {
    name: "推送状态",
    values: "已推送 · 等待中 · 进行中 · 失败",
    when: "把系统字段写进产品池或集团池对应的飞书多维表格。同一版本的重复推送不会重复建行。",
    stuck: "失败多数是 Base 字段缺失、权限或人员 ID 异常，在详情页查看最近失败原因后点「重试 Base 推送」。",
  },
];

const GUIDE_NOTICES: string[][] = [
  ["首次推送", "不发", "避免批量回填时刷屏"],
  ["分配或变更负责人", "发给新负责人", "负责人变更后由新负责人接手"],
  ["需求内容有实质变更", "发给当前负责人", "负责人为空时发给 PM Leader"],
  ["AI 分析失败后重试成功", "发给当前负责人", "同上"],
  ["改备注、改错别字、调整平台 7 态流转", "不发", "平台 7 态与元数据调整不触发消息"],
];

const STAGE_COLUMNS = [
  { title: "阶段", dataIndex: "name", width: 120, render: (_value: unknown, stage: (typeof GUIDE_STAGES)[number]) => <strong>{stage.name}</strong> },
  { title: "数据归属", dataIndex: "from", width: 160 },
  { title: "做什么", dataIndex: "desc" },
  { title: "谁触发", dataIndex: "who", width: 160 },
];

const NOTICE_COLUMNS = [
  { title: "事件", render: (_value: unknown, row: string[]) => row[0] },
  { title: "是否通知", width: 120, render: (_value: unknown, row: string[]) => <ArcoTag size="small" color={row[1] === "不发" ? "gray" : "green"}>{row[1]}</ArcoTag> },
  { title: "为什么", render: (_value: unknown, row: string[]) => row[2] },
];

const FAQ_DATA = [
  { label: "需求改了但 Base 没变？", value: "推送是异步排队执行的，通常几十秒内完成。若长期未更新，在需求池或详情页查看推送状态和最近失败原因。" },
  { label: "负责人是空的或想批量分配怎么办？", value: "TB 执行人可在「团队管理 → 负责人映射」建立长期映射；单条或批量需求可在需求池勾选后批量指派、在「操作」栏快捷指派或详情页指定，保存后自动排队推送并通知对方。空负责人需求仍可推送到 Base，不阻塞处理。" },
  { label: "手工或收集表需求为什么不在「待匹配」里？", value: "未单独指派负责人的手工、聊天粘贴和收集表需求状态为「无需匹配」。要一次性筛出所有无负责人需求，请在总览「流程健康度」点击「待分配」，或在需求池 TB 负责人筛选选「未分配负责人」。" },
  { label: "通知没收到？", value: "先确认是否发生过「分配负责人 / 内容实质变更 / AI 重试成功」之一——首次推送、改错别字与平台 7 态切换不会发消息。再确认 Base 里的「系统通知收件人」是否有值。" },
  { label: "AI 分析失败了怎么办？", value: "系统会自动重试最多 3 次；也可以在详情页点「重新分析」或调整模型无法识别的内容。可在「作业运维」看 AI 是否因额度暂停；分析失败不影响推送与 PM 处理。" },
  { label: "误删需求或发现重复怎么处理？", value: "任意已登录成员都可在列表、批量操作或详情页点击删除，移入「回收站」（本人可一键还原，TB 同步不会复活已删项，Base 历史行也会保留）。疑似重复可在详情页标记为重复或忽略以从默认视图排除。" },
  { label: "页面上的「已推送」等于消息已送达吗？", value: "不等于。已推送只表示 Base 数据写入成功；消息是否送达取决于 Base 自动化规则与开关状态，需在多维表格自动化运行记录里确认。" },
];

export function GuidePanel() {
  return <ArcoCard bordered={false} className="rq-card requirements-panel guide-panel">
    <div className="guide-section">
      <h2>一、数据从哪里来，到哪里去</h2>
      <ArcoTypography.Paragraph type="secondary" className="guide-lead">Teambition 与多来源保留需求事实，RQ-Sys 承载双池（产品池 / 集团池）状态流转、版本化 AI 评估与审计，飞书多维表格承担 PM 终审与通知触发。</ArcoTypography.Paragraph>
      <ArcoSpace size={8} wrap align="center">
        <ArcoTag color="arcoblue">多来源输入（TB 只读 · 收集表 · 手工 · 聊天粘贴）</ArcoTag>
        <span>→</span>
        <ArcoTag>应用数据库（7 态流转 · 快照 · AI 评估 · 映射）</ArcoTag>
        <span>→</span>
        <ArcoTag>飞书多维表格（PM 字段 · 通知）</ArcoTag>
        <span>→</span>
        <ArcoTag color="green">飞书消息（发给负责人）</ArcoTag>
      </ArcoSpace>
      <p className="guide-note">系统只读 Teambition，从不回写 TB；也不会把多维表格里的 PM 终审结果反向写回 Web。</p>
    </div>

    <ArcoDivider />

    <div className="guide-section">
      <h2>二、五个阶段各自在做什么</h2>
      <ArcoTable<(typeof GUIDE_STAGES)[number]>
        rowKey="name"
        data={GUIDE_STAGES}
        pagination={false}
        border={false}
        columns={STAGE_COLUMNS}
      />
      <p className="guide-note">四个技术阶段（拉取/AI 分析/负责人/推送）与平台内「7 态业务处理状态」（待分析 · 分析中 · 分析完成 · 开发中 · 开发完成 · 已上线 · 暂不处理）彼此独立、互不阻塞。</p>
    </div>

    <ArcoDivider />

    <div className="guide-section">
      <h2>三、状态怎么读</h2>
      <ArcoGrid.Row gutter={[12, 12]}>
        {GUIDE_STATES.map((stage) => (
          <ArcoGrid.Col key={stage.name} xs={24} md={12}>
            <ArcoCard size="small" className="rq-subcard" title={stage.name}>
              <div style={{ marginBottom: 6 }}><ArcoTag size="small" color="arcoblue">{stage.values}</ArcoTag></div>
              <p className="detail-note" style={{ marginTop: 0 }}><strong>什么时候变：</strong>{stage.when}</p>
              <p className="detail-note"><strong>卡住了怎么办：</strong>{stage.stuck}</p>
            </ArcoCard>
          </ArcoGrid.Col>
        ))}
      </ArcoGrid.Row>
      <p className="guide-note">技术流水线状态与平台 7 态业务状态均支持中文展示；技术详情收在需求详情页「技术处理状态」折叠区与「查看依据与历史」中。</p>
    </div>

    <ArcoDivider />

    <div className="guide-section">
      <h2>四、每天该做什么</h2>
      <ol className="guide-steps">
        <li><strong>先看总览与「流程健康度」。</strong>在首页查看本月新增/分析中/执行中/已实现四项进展、「按人员 / 按月」分布柱状图，以及图表下方的同步、AI 分析、负责人匹配、Base 推送四项健康度，可直接切换「产品需求池 / 集团需求池」。</li>
        <li><strong>跟进「待分配」与「推送失败」。</strong>在「流程健康度」点击「待分配」或「推送失败」下钻，或在需求池使用 TB 负责人「未分配负责人」与更多筛选「推送失败」。支持行内快捷指派、多选批量指派/改状态/移入回收站（单批最多 50 条）与右侧快速预览抽屉。</li>
        <li><strong>推进 7 态处理与处理个人待办。</strong>可在「我的需求」集中查看自己名下的产品池/集团池需求；随时在列表或详情页更新业务处理状态。</li>
        <li><strong>核对 AI 依据与按需评估。</strong>在详情页可展开「查看依据与历史」核对 AI 评分依据与人工覆盖，并按需生成「需求评估」和可复制的「PRD 提示词」。</li>
      </ol>
      <p className="guide-note">可在「数据源与计划」勾选每周多天自动同步（无需每日手工同步）；多维表格收集表会按调度自动收录新增校验通过的行。</p>
    </div>

    <ArcoDivider />

    <div className="guide-section">
      <h2>五、什么时候会收到通知</h2>
      <ArcoTable<string[]>
        rowKey={(row: string[]) => row[0] ?? ""}
        data={GUIDE_NOTICES}
        pagination={false}
        border={false}
        columns={NOTICE_COLUMNS}
      />
      <p className="guide-note">同一事件重复推送不会重复通知：事件 ID 是确定性的，Base 只有看到变化才会发消息。</p>
    </div>

    <ArcoDivider />

    <div className="guide-section">
      <h2>六、常见问题</h2>
      <ArcoDescriptions
        size="small"
        layout="vertical"
        column={1}
        data={FAQ_DATA}
      />
    </div>
  </ArcoCard>;
}

export default GuidePanel;
