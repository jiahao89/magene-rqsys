// 产品介绍页面：采用 PPT 分块画布式视觉呈现，弱化长文表格，配合矢量架构图、交互微缩图解与柔和动效展示核心能力与演进边界。
import { Card as ArcoCard, Tag as ArcoTag, Typography as ArcoTypography } from "@arco-design/web-react";

const HERO_KPI_TILES = [
  { metric: "4", unit: "类来源", label: "TB · 收集表 · 手工 · 聊天", tone: "primary" },
  { metric: "2", unit: "隔离池", label: "产品池与集团池独立运行", tone: "arcoblue" },
  { metric: "7", unit: "态流转", label: "待分析 → 已上线全链路", tone: "success" },
  { metric: "460+", unit: "次提交", label: "24 张表 · 38 项迁移", tone: "warning" },
] as const;

const SOURCE_BENTO = [
  {
    key: "teambition",
    badge: "只读同步",
    color: "arcoblue",
    title: "Teambition 项目",
    point: "全量拉取原文，永不回写；集团池按执行人名单增量准入。",
  },
  {
    key: "chat_paste",
    badge: "AI 抽取",
    color: "purple",
    title: "从聊天粘贴",
    point: "粘贴聊天一键抽字段；PII 自动掩码，聊天原文不落库。",
  },
  {
    key: "base_form",
    badge: "表格收录",
    color: "cyan",
    title: "需求收集表",
    point: "外部提需自动校验编号；异常原因直接回写「同步说明」。",
  },
  {
    key: "web_manual",
    badge: "结构化",
    color: "orange",
    title: "Web 手工录入",
    point: "补录产品型号、约束与链接，保存后即入分析与推送队列。",
  },
] as const;

const WORK_STATUS_STEPS = [
  { label: "待分析", group: "analyzing" },
  { label: "分析中", group: "analyzing" },
  { label: "分析完成", group: "executing" },
  { label: "开发中", group: "executing" },
  { label: "开发完成", group: "executing" },
  { label: "已上线", group: "implemented" },
] as const;

const WORKBENCH_SCENES = [
  {
    key: "overview",
    title: "首页需求看板",
    summary: "产品池 / 集团池一键切换；按人员默认分布 + 4 项流程健康度下钻。",
    tag: "PM Leader",
  },
  {
    key: "pool",
    title: "需求池高效分诊",
    summary: "五来源联动计数、未分配筛选、右侧快速预览、批量改态/指派（50条/批）。",
    tag: "日常高频",
  },
  {
    key: "mine",
    title: "我的需求与回收站",
    summary: "聚合本人名下双池需求；误删进个人回收站可一键还原，TB 不复活。",
    tag: "个人工作台",
  },
  {
    key: "ops",
    title: "运维与全链路审计",
    summary: "7/14 天运营指标、多维表同步概览、AI 额度监控与失败作业只读排查。",
    tag: "可观测性",
  },
] as const;

const TIMELINE_NODES = [
  { date: "10月", title: "MVP 基线", caption: "TB 只读同步 · Base 推送 · 通知", tone: "normal" },
  { date: "11上", title: "V0.2 就绪", caption: "手工录入 · 评分覆盖 · 重复排除", tone: "normal" },
  { date: "11下", title: "多源 & 集团池", caption: "聊天抽取 · 收集表 · 评估/PRD", tone: "normal" },
  { date: "11底", title: "个人台 & v4", caption: "我的需求 · 回收站 · 7 态流转", tone: "normal" },
  { date: "12初", title: "当前版本", caption: "批量效率 · 健康度 · 口径统一", tone: "active" },
] as const;

const CAPABILITY_BOUNDARIES = [
  {
    area: "采集与隔离",
    done: ["TB 只读同步", "四源统一编码", "产品/集团双池隔离"],
    todo: ["TB 增量时间戳同步", "TB 动态自定义字段映射"],
  },
  {
    area: "协作与流转",
    done: ["7 态业务状态", "批量改态/指派/删除", "Base 推送与飞书通知"],
    todo: ["7 态与飞书 Base 双向同步", "业务状态变更自动发通知"],
  },
  {
    area: "AI 决策辅助",
    done: ["v4 务实评分规则", "按需可行性评估", "结构化 PRD 提示词"],
    todo: ["Token / 成本精细统计", "自动疑似重复一键合并"],
  },
  {
    area: "安全与权限",
    done: ["飞书登录全员可用", "个人回收站隔离还原", "全链路脱敏审计"],
    todo: ["角色权限矩阵（管理员代管）", "需求跨池迁移"],
  },
] as const;

function HeroArchitectureDiagram() {
  return (
    <div className="intro-hero-visual" role="img" aria-label="RQ-Sys 三层解耦架构动效图">
      <svg viewBox="0 0 460 256" className="intro-svg" fill="none">
        <rect x="8" y="8" width="444" height="240" rx="14" className="intro-svg-canvas" />

        {/* Flowing connector lines: sources -> core */}
        <path d="M126 48 C158 48, 162 114, 190 122" className="intro-svg-flow" />
        <path d="M126 98 C156 98, 162 120, 190 126" className="intro-svg-flow is-delay-1" />
        <path d="M126 154 C156 154, 162 132, 190 130" className="intro-svg-flow is-delay-2" />
        <path d="M126 204 C158 204, 162 138, 190 134" className="intro-svg-flow is-delay-3" />

        {/* Flowing connector lines: core -> outputs */}
        <path d="M286 120 C314 114, 316 84, 342 84" className="intro-svg-flow is-out" />
        <path d="M286 136 C314 142, 316 172, 342 172" className="intro-svg-flow is-out is-delay-2" />

        {/* Left column: 4 Sources */}
        <g>
          <rect x="24" y="30" width="102" height="36" rx="8" className="intro-svg-node" />
          <circle cx="38" cy="48" r="4" className="intro-svg-dot is-blue" />
          <text x="48" y="52" className="intro-svg-label">Teambition</text>

          <rect x="24" y="80" width="102" height="36" rx="8" className="intro-svg-node" />
          <circle cx="38" cy="98" r="4" className="intro-svg-dot is-purple" />
          <text x="48" y="102" className="intro-svg-label">聊天粘贴</text>

          <rect x="24" y="136" width="102" height="36" rx="8" className="intro-svg-node" />
          <circle cx="38" cy="154" r="4" className="intro-svg-dot is-cyan" />
          <text x="48" y="158" className="intro-svg-label">需求收集表</text>

          <rect x="24" y="186" width="102" height="36" rx="8" className="intro-svg-node" />
          <circle cx="38" cy="204" r="4" className="intro-svg-dot is-orange" />
          <text x="48" y="208" className="intro-svg-label">Web 手工</text>
        </g>

        {/* Center core engine */}
        <g>
          <circle cx="238" cy="128" r="56" className="intro-svg-pulse-ring" />
          <rect x="188" y="76" width="100" height="104" rx="14" className="intro-svg-core" />
          <text x="238" y="114" textAnchor="middle" className="intro-svg-core-title">RQ-Sys</text>
          <text x="238" y="133" textAnchor="middle" className="intro-svg-core-sub">RQ 编号 · 去重</text>
          <text x="238" y="150" textAnchor="middle" className="intro-svg-core-sub">AI 评分 · 7 态</text>
          <rect x="206" y="160" width="64" height="6" rx="3" className="intro-svg-bar-bg" />
          <rect x="206" y="160" width="46" height="6" rx="3" className="intro-svg-bar-fill" />
        </g>

        {/* Right column: Feishu Base & Notifications */}
        <g>
          <rect x="342" y="54" width="96" height="60" rx="10" className="intro-svg-node is-output" />
          <circle cx="358" cy="74" r="4" className="intro-svg-dot is-green" />
          <text x="368" y="78" className="intro-svg-label">飞书 Base</text>
          <text x="354" y="98" className="intro-svg-caption">产品表 / 集团表</text>

          <rect x="342" y="142" width="96" height="60" rx="10" className="intro-svg-node is-output" />
          <circle cx="358" cy="162" r="4" className="intro-svg-dot is-green" />
          <text x="368" y="166" className="intro-svg-label">飞书通知</text>
          <text x="354" y="186" className="intro-svg-caption">指派 · 实质变更</text>
        </g>
      </svg>
    </div>
  );
}

function SourceMiniIllustration({ kind }: { kind: (typeof SOURCE_BENTO)[number]["key"] }) {
  if (kind === "teambition") {
    return (
      <svg viewBox="0 0 180 76" className="intro-mini-svg" aria-hidden="true" fill="none">
        <rect x="10" y="14" width="64" height="48" rx="8" className="intro-svg-node" />
        <rect x="20" y="26" width="38" height="6" rx="3" className="intro-svg-bar-fill" />
        <rect x="20" y="38" width="44" height="5" rx="2.5" className="intro-svg-bar-bg" />
        <rect x="20" y="48" width="28" height="5" rx="2.5" className="intro-svg-bar-bg" />
        <path d="M80 38 H106" className="intro-svg-flow" />
        <rect x="112" y="18" width="58" height="40" rx="8" className="intro-svg-node is-output" />
        <text x="141" y="36" textAnchor="middle" className="intro-svg-caption">只读快照</text>
        <text x="141" y="50" textAnchor="middle" className="intro-svg-caption">白名单准入</text>
      </svg>
    );
  }
  if (kind === "chat_paste") {
    return (
      <svg viewBox="0 0 180 76" className="intro-mini-svg" aria-hidden="true" fill="none">
        <rect x="10" y="14" width="62" height="22" rx="6" className="intro-svg-node" />
        <rect x="18" y="22" width="44" height="5" rx="2.5" className="intro-svg-dot is-purple" />
        <rect x="18" y="42" width="54" height="20" rx="6" className="intro-svg-node" />
        <path d="M78 38 H106" className="intro-svg-flow" />
        <rect x="112" y="14" width="58" height="48" rx="8" className="intro-svg-core" />
        <text x="141" y="35" textAnchor="middle" className="intro-svg-core-sub">AI 抽取</text>
        <text x="141" y="50" textAnchor="middle" className="intro-svg-core-sub">PII 掩码</text>
      </svg>
    );
  }
  if (kind === "base_form") {
    return (
      <svg viewBox="0 0 180 76" className="intro-mini-svg" aria-hidden="true" fill="none">
        <rect x="10" y="14" width="64" height="48" rx="8" className="intro-svg-node" />
        <line x1="10" y1="30" x2="74" y2="30" className="intro-svg-divider" />
        <line x1="10" y1="46" x2="74" y2="46" className="intro-svg-divider" />
        <circle cx="22" cy="22" r="3" className="intro-svg-dot is-cyan" />
        <circle cx="22" cy="38" r="3" className="intro-svg-dot is-cyan" />
        <circle cx="22" cy="54" r="3" className="intro-svg-dot is-green" />
        <path d="M80 38 H106" className="intro-svg-flow" />
        <rect x="112" y="18" width="58" height="40" rx="8" className="intro-svg-node is-output" />
        <text x="141" y="36" textAnchor="middle" className="intro-svg-caption">校验入池</text>
        <text x="141" y="50" textAnchor="middle" className="intro-svg-caption">回写说明</text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 180 76" className="intro-mini-svg" aria-hidden="true" fill="none">
      <rect x="14" y="14" width="76" height="48" rx="8" className="intro-svg-node" />
      <rect x="24" y="24" width="56" height="6" rx="3" className="intro-svg-dot is-orange" />
      <rect x="24" y="36" width="44" height="5" rx="2.5" className="intro-svg-bar-bg" />
      <rect x="24" y="46" width="32" height="5" rx="2.5" className="intro-svg-bar-bg" />
      <path d="M94 38 H114" className="intro-svg-flow" />
      <rect x="118" y="22" width="52" height="32" rx="8" className="intro-svg-node is-output" />
      <text x="144" y="42" textAnchor="middle" className="intro-svg-caption">RQ 编号</text>
    </svg>
  );
}

function WorkbenchSceneWireframe({ scene }: { scene: (typeof WORKBENCH_SCENES)[number]["key"] }) {
  if (scene === "overview") {
    return (
      <svg viewBox="0 0 220 96" className="intro-wireframe-svg" aria-hidden="true" fill="none">
        <rect x="6" y="6" width="208" height="84" rx="8" className="intro-svg-canvas" />
        <rect x="14" y="14" width="44" height="18" rx="4" className="intro-svg-node" />
        <rect x="64" y="14" width="44" height="18" rx="4" className="intro-svg-node" />
        <rect x="114" y="14" width="44" height="18" rx="4" className="intro-svg-node" />
        <rect x="164" y="14" width="42" height="18" rx="4" className="intro-svg-node" />
        {/* Animated miniature bar chart */}
        <rect x="14" y="38" width="128" height="44" rx="6" className="intro-svg-node" />
        <rect x="26" y="54" width="12" height="22" rx="2" className="intro-svg-bar-fill is-anim-1" />
        <rect x="46" y="46" width="12" height="30" rx="2" className="intro-svg-bar-fill is-anim-2" />
        <rect x="66" y="58" width="12" height="18" rx="2" className="intro-svg-bar-fill is-anim-3" />
        <rect x="86" y="50" width="12" height="26" rx="2" className="intro-svg-bar-fill is-anim-1" />
        <rect x="106" y="62" width="12" height="14" rx="2" className="intro-svg-dot is-orange" />
        {/* Health tiles */}
        <rect x="148" y="38" width="58" height="44" rx="6" className="intro-svg-node is-output" />
        <rect x="156" y="48" width="42" height="5" rx="2.5" className="intro-svg-dot is-green" />
        <rect x="156" y="59" width="36" height="5" rx="2.5" className="intro-svg-bar-fill" />
        <rect x="156" y="70" width="28" height="5" rx="2.5" className="intro-svg-dot is-orange" />
      </svg>
    );
  }
  if (scene === "pool") {
    return (
      <svg viewBox="0 0 220 96" className="intro-wireframe-svg" aria-hidden="true" fill="none">
        <rect x="6" y="6" width="208" height="84" rx="8" className="intro-svg-canvas" />
        <rect x="14" y="14" width="36" height="10" rx="4" className="intro-svg-bar-fill" />
        <rect x="54" y="14" width="36" height="10" rx="4" className="intro-svg-bar-bg" />
        <rect x="94" y="14" width="36" height="10" rx="4" className="intro-svg-bar-bg" />
        {/* Table + Drawer */}
        <rect x="14" y="30" width="122" height="52" rx="6" className="intro-svg-node" />
        <rect x="22" y="38" width="106" height="8" rx="2" className="intro-svg-bar-bg" />
        <rect x="22" y="52" width="90" height="8" rx="2" className="intro-svg-bar-bg" />
        <rect x="22" y="66" width="98" height="8" rx="2" className="intro-svg-bar-bg" />
        <rect x="142" y="14" width="64" height="68" rx="6" className="intro-svg-core" />
        <rect x="150" y="24" width="44" height="6" rx="3" className="intro-svg-bar-fill" />
        <rect x="150" y="36" width="48" height="16" rx="4" className="intro-svg-node" />
        <rect x="150" y="58" width="36" height="14" rx="4" className="intro-svg-dot is-green" />
      </svg>
    );
  }
  if (scene === "mine") {
    return (
      <svg viewBox="0 0 220 96" className="intro-wireframe-svg" aria-hidden="true" fill="none">
        <rect x="6" y="6" width="208" height="84" rx="8" className="intro-svg-canvas" />
        <rect x="14" y="14" width="92" height="68" rx="8" className="intro-svg-node" />
        <circle cx="32" cy="32" r="9" className="intro-svg-bar-fill" />
        <rect x="48" y="27" width="46" height="6" rx="3" className="intro-svg-bar-bg" />
        <rect x="24" y="50" width="70" height="8" rx="3" className="intro-svg-bar-bg" />
        <rect x="24" y="64" width="52" height="8" rx="3" className="intro-svg-dot is-green" />
        <path d="M110 48 H126" className="intro-svg-flow" />
        <rect x="130" y="20" width="76" height="56" rx="8" className="intro-svg-node is-output" />
        <text x="168" y="45" textAnchor="middle" className="intro-svg-label">回收站</text>
        <text x="168" y="61" textAnchor="middle" className="intro-svg-caption">本人一键还原</text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 220 96" className="intro-wireframe-svg" aria-hidden="true" fill="none">
      <rect x="6" y="6" width="208" height="84" rx="8" className="intro-svg-canvas" />
      <rect x="14" y="14" width="94" height="32" rx="6" className="intro-svg-node is-output" />
      <text x="24" y="28" className="intro-svg-caption">7天成功率</text>
      <text x="24" y="41" className="intro-svg-label">99.2%</text>
      <rect x="114" y="14" width="92" height="32" rx="6" className="intro-svg-node" />
      <text x="124" y="28" className="intro-svg-caption">AI 配额状态</text>
      <circle cx="130" cy="38" r="4" className="intro-svg-dot is-green" />
      <text x="140" y="41" className="intro-svg-caption">运行正常</text>
      <rect x="14" y="52" width="192" height="30" rx="6" className="intro-svg-node" />
      <rect x="24" y="63" width="60" height="6" rx="3" className="intro-svg-bar-fill" />
      <rect x="92" y="63" width="44" height="6" rx="3" className="intro-svg-dot is-green" />
      <rect x="144" y="63" width="48" height="6" rx="3" className="intro-svg-bar-bg" />
    </svg>
  );
}

export function ProductIntroPanel() {
  return (
    <div className="intro-deck">
      {/* Slide 01 · Hero 封面 */}
      <ArcoCard bordered={false} className="rq-card intro-slide is-hero" style={{ animationDelay: "0ms" }}>
        <div className="intro-hero-grid">
          <div className="intro-hero-copy">
            <div className="intro-slide-kicker">
              <ArcoTag size="small" color="arcoblue">01 · 产品定位</ArcoTag>
              <ArcoTypography.Text type="secondary" className="rq-caption">产品经理需求汇聚与分诊协作台</ArcoTypography.Text>
            </div>
            <h2 className="intro-hero-title">把散落的需求收进来，让每条都有人跟、有依据、可追踪</h2>
            <ArcoTypography.Paragraph type="secondary" className="intro-slide-lead">
              Teambition 只读接入、四源统一编码、AI 初筛评估与飞书多维表格协同闭环。
            </ArcoTypography.Paragraph>
            <div className="intro-kpi-strip">
              {HERO_KPI_TILES.map((item) => (
                <div className={`intro-kpi-pill is-${item.tone}`} key={item.label}>
                  <div className="intro-kpi-num rq-tabular">
                    <strong>{item.metric}</strong>
                    <span>{item.unit}</span>
                  </div>
                  <span className="intro-kpi-desc">{item.label}</span>
                </div>
              ))}
            </div>
          </div>
          <HeroArchitectureDiagram />
        </div>
      </ArcoCard>

      {/* Slide 02 · 四大来源接入 */}
      <ArcoCard bordered={false} className="rq-card intro-slide" style={{ animationDelay: "60ms" }}>
        <div className="intro-slide-head">
          <div className="intro-slide-kicker">
            <ArcoTag size="small" color="purple">02 · 四源汇聚</ArcoTag>
            <h2>四大需求来源，统一编号入池</h2>
          </div>
          <ArcoTypography.Text type="secondary">入池后自动分配唯一 RQ-###### 编号，后续共走同一条分析与推送链路</ArcoTypography.Text>
        </div>
        <div className="intro-bento-4">
          {SOURCE_BENTO.map((item) => (
            <div className="intro-visual-card" key={item.key}>
              <SourceMiniIllustration kind={item.key} />
              <div className="intro-visual-meta">
                <div className="intro-visual-title">
                  <strong>{item.title}</strong>
                  <ArcoTag size="small" color={item.color}>{item.badge}</ArcoTag>
                </div>
                <p>{item.point}</p>
              </div>
            </div>
          ))}
        </div>
      </ArcoCard>

      {/* Slide 03 · 双层独立状态与流转图解 */}
      <ArcoCard bordered={false} className="rq-card intro-slide" style={{ animationDelay: "120ms" }}>
        <div className="intro-slide-head">
          <div className="intro-slide-kicker">
            <ArcoTag size="small" color="green">03 · 双层状态设计</ArcoTag>
            <h2>技术流水线 vs 业务流转，互不阻塞</h2>
          </div>
          <ArcoTypography.Text type="secondary">AI 异常或暂缺负责人，永不卡死 Base 协作写入</ArcoTypography.Text>
        </div>
        <div className="intro-split-2">
          <div className="intro-diagram-panel">
            <div className="intro-panel-title">技术阶段健康度（4 项独立推进）</div>
            <svg viewBox="0 0 380 120" className="intro-svg" role="img" aria-label="四项独立技术阶段示意图" fill="none">
              <path d="M84 48 H108" className="intro-svg-flow" />
              <path d="M180 48 H204" className="intro-svg-flow is-delay-1" />
              <path d="M276 48 H300" className="intro-svg-flow is-delay-2" />
              {[
                { x: 12, label: "1. 拉取收录", sub: "TB/收集表", dot: "is-blue" },
                { x: 108, label: "2. AI 分析", sub: "失败可重试", dot: "is-purple" },
                { x: 204, label: "3. 负责人", sub: "空人仍推送", dot: "is-orange" },
                { x: 300, label: "4. Base 推送", sub: "幂等写入", dot: "is-green" },
              ].map((node) => (
                <g key={node.label}>
                  <rect x={node.x} y="22" width="72" height="52" rx="10" className="intro-svg-node" />
                  <circle cx={node.x + 14} cy="38" r="4" className={`intro-svg-dot ${node.dot}`} />
                  <text x={node.x + 22} y="41" className="intro-svg-caption">{node.label}</text>
                  <text x={node.x + 36} y="60" textAnchor="middle" className="intro-svg-caption">{node.sub}</text>
                </g>
              ))}
              <rect x="64" y="88" width="252" height="22" rx="11" className="intro-svg-pill" />
              <text x="190" y="103" textAnchor="middle" className="intro-svg-caption">每项独立记账 · AI 分析失败不阻断 Base 写入</text>
            </svg>
          </div>

          <div className="intro-diagram-panel">
            <div className="intro-panel-title">平台 7 态业务处理进度（全员可切换 · 审计追踪）</div>
            <div className="intro-flow-pills">
              {WORK_STATUS_STEPS.map((step, index) => (
                <div className="intro-flow-step" key={step.label}>
                  <span className={`intro-step-chip is-${step.group}`}>{step.label}</span>
                  {index < WORK_STATUS_STEPS.length - 1 ? <span className="intro-step-arrow" aria-hidden="true">→</span> : null}
                </div>
              ))}
              <span className="intro-step-chip is-deferred">暂不处理</span>
            </div>
            <p className="intro-panel-footnote">支持列表行内直接切换、批量变更（50 条/批），在首页按核心分组与负责人维度实时统计。</p>
          </div>
        </div>
      </ArcoCard>

      {/* Slide 04 · AI 智能引擎 */}
      <ArcoCard bordered={false} className="rq-card intro-slide" style={{ animationDelay: "180ms" }}>
        <div className="intro-slide-head">
          <div className="intro-slide-kicker">
            <ArcoTag size="small" color="orange">04 · AI 智能辅助</ArcoTag>
            <h2>务实初筛评分 v4 + 按需评估与 PRD 提示词</h2>
          </div>
          <ArcoTypography.Text type="secondary">所有 AI 产出独立版本化，人工覆盖与 Base 终审始终优先</ArcoTypography.Text>
        </div>
        <div className="intro-split-2">
          <div className="intro-diagram-panel">
            <div className="intro-panel-title">0–100 制务实初筛阈值（支持季度重点加权）</div>
            <svg viewBox="0 0 360 92" className="intro-svg" role="img" aria-label="P0 到 P3 评分梯度图" fill="none">
              <rect x="16" y="24" width="328" height="14" rx="7" className="intro-svg-bar-bg" />
              <rect x="16" y="24" width="84" height="14" rx="7" className="intro-svg-dot is-green" />
              <rect x="104" y="24" width="78" height="14" rx="4" className="intro-svg-dot is-cyan" />
              <rect x="186" y="24" width="76" height="14" rx="4" className="intro-svg-dot is-orange" />
              <rect x="266" y="24" width="78" height="14" rx="7" className="intro-svg-dot is-red" />
              <text x="58" y="56" textAnchor="middle" className="intro-svg-caption">P3 &lt; 40</text>
              <text x="143" y="56" textAnchor="middle" className="intro-svg-caption">P2 · 40–59</text>
              <text x="224" y="56" textAnchor="middle" className="intro-svg-caption">P1 · 60–79</text>
              <text x="305" y="56" textAnchor="middle" className="intro-svg-caption">P0 ≥ 80</text>
              <text x="180" y="78" textAnchor="middle" className="intro-svg-caption">详情页支持一键采纳 AI 建议或 PM 人工定级覆盖</text>
            </svg>
          </div>

          <div className="intro-diagram-panel">
            <div className="intro-panel-title">详情页按需辅助链路（点击触发，不自动消耗额度）</div>
            <div className="intro-mini-pipeline">
              <div className="intro-mini-step">
                <strong>1. 补充背景与场景</strong>
                <span>限流/单飞保护</span>
              </div>
              <span className="intro-step-arrow" aria-hidden="true">→</span>
              <div className="intro-mini-step is-highlight">
                <strong>2. 生成可行性评估</strong>
                <span>推进 / 暂缓 / 待调查</span>
              </div>
              <span className="intro-step-arrow" aria-hidden="true">→</span>
              <div className="intro-mini-step">
                <strong>3. 生成 PRD 提示词</strong>
                <span>填调研结论一键复制</span>
              </div>
            </div>
          </div>
        </div>
      </ArcoCard>

      {/* Slide 05 · 核心工作台速览 */}
      <ArcoCard bordered={false} className="rq-card intro-slide" style={{ animationDelay: "240ms" }}>
        <div className="intro-slide-head">
          <div className="intro-slide-kicker">
            <ArcoTag size="small" color="cyan">05 · 核心工作台</ArcoTag>
            <h2>四大高频场景视觉速览</h2>
          </div>
          <ArcoTypography.Text type="secondary">围绕 PM Leader、执行 PM 与运维日常动作设计</ArcoTypography.Text>
        </div>
        <div className="intro-bento-4">
          {WORKBENCH_SCENES.map((scene) => (
            <div className="intro-visual-card" key={scene.key}>
              <WorkbenchSceneWireframe scene={scene.key} />
              <div className="intro-visual-meta">
                <div className="intro-visual-title">
                  <strong>{scene.title}</strong>
                  <ArcoTag size="small">{scene.tag}</ArcoTag>
                </div>
                <p>{scene.summary}</p>
              </div>
            </div>
          ))}
        </div>
      </ArcoCard>

      {/* Slide 06 · 迭代里程碑与能力边界 */}
      <ArcoCard bordered={false} className="rq-card intro-slide" style={{ animationDelay: "300ms" }}>
        <div className="intro-slide-head">
          <div className="intro-slide-kicker">
            <ArcoTag size="small" color="green">06 · 演进与边界</ArcoTag>
            <h2>版本演进路径与能力边界</h2>
          </div>
          <ArcoTypography.Text type="secondary">诚实区分「当前已就绪」与「后续规划」，不提前承诺未上线特性</ArcoTypography.Text>
        </div>

        <div className="intro-timeline-rail" role="list" aria-label="关键迭代里程碑">
          {TIMELINE_NODES.map((node) => (
            <div className={`intro-timeline-item is-${node.tone}`} key={node.date} role="listitem">
              <div className="intro-timeline-head">
                <span className="intro-timeline-dot" aria-hidden="true" />
                <span className="mono-cell">{node.date}</span>
              </div>
              <strong>{node.title}</strong>
              <span>{node.caption}</span>
            </div>
          ))}
        </div>

        <div className="intro-boundary-grid">
          {CAPABILITY_BOUNDARIES.map((item) => (
            <div className="intro-boundary-card" key={item.area}>
              <div className="intro-boundary-title">{item.area}</div>
              <div className="intro-boundary-row">
                <span className="intro-boundary-label is-done">已就绪</span>
                <div className="intro-boundary-tags">
                  {item.done.map((tag) => <ArcoTag size="small" color="green" key={tag}>{tag}</ArcoTag>)}
                </div>
              </div>
              <div className="intro-boundary-row">
                <span className="intro-boundary-label is-todo">待演进</span>
                <div className="intro-boundary-tags">
                  {item.todo.map((tag) => <ArcoTag size="small" color="gray" key={tag}>{tag}</ArcoTag>)}
                </div>
              </div>
            </div>
          ))}
        </div>
      </ArcoCard>
    </div>
  );
}

export default ProductIntroPanel;
