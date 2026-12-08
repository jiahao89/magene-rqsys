import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Activity, ArrowLeft, ArrowRight, Blocks, BookOpen, Building2, Check, CircleHelp, Clock3, Database, FolderSync, Gauge, Layers3, ListChecks, Menu, Moon, PanelLeftClose, PanelLeftOpen, Play, RefreshCw, Settings2, ShieldCheck, Sparkles, Sun, Trash2, UserRoundCheck, Users } from "lucide-react";
import { Alert as ArcoAlert, Badge as ArcoBadge, Breadcrumb as ArcoBreadcrumb, Button as ArcoButton, Card as ArcoCard, Collapse as ArcoCollapse, Divider as ArcoDivider, Drawer as ArcoDrawer, Dropdown as ArcoDropdown, Empty as ArcoEmpty, Form as ArcoForm, Grid as ArcoGrid, Input as ArcoInput, InputNumber as ArcoInputNumber, Layout as ArcoLayout, Menu as ArcoMenu, Progress as ArcoProgress, Radio as ArcoRadio, Result as ArcoResult, Space as ArcoSpace, Statistic as ArcoStatistic, Table as ArcoTable, Tag as ArcoTag, Tooltip as ArcoTooltip, Typography as ArcoTypography } from "@arco-design/web-react";
import { ApiError, createPriorityRuleDraft, getMyRequirementCounts, getRequirement, getOverviewMetrics, isAbortError, listBatches, listPriorityRules, listSources, onUnauthorized, publishPriorityRule, rollbackPriorityRule, runSync, type BatchSummary, type MonthlyNewPoint, type MyRequirementCounts, type OverviewMetrics, type OwnerFlowRow, type PriorityRuleVersion, type RequirementPool, type SourceConfig, type SyncExecutionMode } from "./api";
import { CACHE_KEYS, invalidateQueryCache } from "./cache";
import { ConfirmModal } from "./confirm-modal";
import { API_ERROR_TEXT, PanelErrorBoundary, PublishStatusChip, type LoadState } from "./panel-shared";
import { SkeletonBlock, SkeletonCards, SkeletonTableRows } from "./skeleton";
import { readRequirementDeepLink } from "./deep-link";
import { readWorkbenchPage, readWorkbenchRoute, workbenchUrl, type WorkbenchPage, type WorkbenchTab } from "./workbench-routing";
import type { RequirementListFilters } from "./requirements-url";
import { stateLabel } from "./state-labels";
import { checkScheduleHealth, describeCountdown, formatInZone, nextRunAt, type WeeklySchedule } from "./schedule";

// 路由级代码分割：次级页面按需加载，缩小首屏总览 JS 包体积。
const RequirementsPanel = lazy(() => import("./pages/requirements-page").then((m) => ({ default: m.RequirementsPanel })));
const MyRequirementsPanel = lazy(() => import("./pages/requirements-page").then((m) => ({ default: m.MyRequirementsPanel })));
const RecycleBinPanel = lazy(() => import("./pages/requirements-page").then((m) => ({ default: m.RecycleBinPanel })));
const SourcesPanel = lazy(() => import("./pages/sources-page"));
const TeamPanel = lazy(() => import("./pages/team-page"));
const ModulesPanel = lazy(() => import("./pages/modules-page"));
const SyncRecordsPanel = lazy(() => import("./pages/sync-records-page"));
const OpsPanel = lazy(() => import("./pages/ops-page"));
const HelpCenterPanel = lazy(() => import("./pages/help-center-page"));

type Batch = BatchSummary;
type Page = WorkbenchPage;
type Theme = "light" | "dark";

function readStoredTheme(): Theme {
  try { return window.localStorage?.getItem("rq-sys-theme") === "dark" ? "dark" : "light"; }
  catch { return "light"; }
}

// 菜单收敛：人员与负责人映射合并为团队管理，同步批次与审计日志合并为同步记录，
// 使用指南 / SOP 与培训 / 产品介绍收敛为「帮助与文档」（保留顶栏快捷入口与历史深链）。
const navigationGroups: { title: string; items: { label: Page; icon: typeof Gauge }[] }[] = [
  { title: "工作台", items: [
    { label: "Overview", icon: Gauge }, { label: "Requirements", icon: ListChecks }, { label: "MyRequirements", icon: UserRoundCheck }, { label: "GroupRequirements", icon: Building2 }, { label: "SyncRecords", icon: FolderSync },
  ] },
  { title: "管理", items: [
    { label: "Team", icon: Users }, { label: "Modules", icon: Blocks },
  ] },
  { title: "设置", items: [
    { label: "Sources", icon: Database }, { label: "Rules", icon: Settings2 }, { label: "Ops", icon: Activity }, { label: "HelpCenter", icon: BookOpen },
  ] },
];
const pageTitles: Record<Page, string> = { Overview: "总览", MyRequirements: "我的需求", Requirements: "需求池", GroupRequirements: "集团需求池", RecycleBin: "回收站", Team: "团队管理", Modules: "功能模块", SyncRecords: "同步记录", Sources: "数据源与计划", Rules: "优先级规则", Ops: "作业运维", HelpCenter: "帮助与文档" };

function formatRetrySeconds(seconds: number): string {
  if (seconds >= 3600) return `${Math.ceil(seconds / 3600)} 小时`;
  if (seconds >= 60) return `${Math.ceil(seconds / 60)} 分钟`;
  return `${seconds} 秒`;
}

function formatApiError(cause: unknown): string {
  if (isAbortError(cause)) return "";
  if (cause instanceof ApiError) {
    if (cause.status === 401) return API_ERROR_TEXT.UNAUTHORIZED!;
    if (cause.status === 413) return API_ERROR_TEXT.PAYLOAD_TOO_LARGE!;
    if (cause.status === 429) {
      const base = /[\u4e00-\u9fff]/.test(cause.message) ? cause.message : API_ERROR_TEXT.RATE_LIMITED!;
      return cause.retryAfterSeconds ? `${base}（请约 ${formatRetrySeconds(cause.retryAfterSeconds)} 后重试）` : base;
    }
    if (/[\u4e00-\u9fff]/.test(cause.message)) return cause.message;
    return API_ERROR_TEXT[cause.code] ?? `操作失败（${cause.code}）。`;
  }
  return "服务暂不可用，请稍后重试。";
}

const stageLabels = { pull: "拉取", analysis: "AI 分析", owner: "负责人", push: "推送" } as const;

function StagePill({ stage, value }: { stage: keyof typeof stageLabels; value: string }) {
  const color = value === "failed" || value === "failed_retryable"
    ? "red"
    : value === "pending" || value === "pending_mapping"
      ? "orange"
      : value === "running"
        ? "arcoblue"
        : "green";
  return <ArcoTag size="small" color={color}>{stageLabels[stage]} · {stateLabel(value)}</ArcoTag>;
}

/**
 * 调度状态卡片：展示计划配置是否可用与下次计划时刻。
 * 只描述「已配置的计划」，不代表目标环境已执行或能够执行——绝对时刻来自本地纯计算。
 */
export function SchedulerHealthPanel({ schedule, now: externalNow, loadState, onConfigure }: { schedule?: WeeklySchedule; now?: Date; loadState: LoadState; onConfigure: () => void }) {
  // 30s 倒计时时钟收口在本卡片内，避免每 30 秒触发根 App 及其他页面整树重渲染。
  const [internalNow, setInternalNow] = useState(() => externalNow ?? new Date());
  useEffect(() => {
    if (externalNow) return;
    const timer = window.setInterval(() => setInternalNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, [externalNow]);
  const now = externalNow ?? internalNow;
  const health = checkScheduleHealth(schedule);
  const next = health.active ? nextRunAt(schedule, now) : null;
  const badgeStatus = loadState === "loading" ? "processing" : health.active ? "success" : "default";
  const badgeLabel = loadState === "loading" ? "读取中" : health.active ? "计划已配置" : "未生效";
  return (
    <ArcoCard
      bordered={false}
      className="rq-card scheduler-panel"
      title={<h2>调度状态</h2>}
      extra={<ArcoBadge status={badgeStatus} text={badgeLabel} />}
    >
      <ArcoTypography.Text type="secondary" className="rail-card-subtitle">周计划配置与下次计划时刻 · 不代表目标环境已执行</ArcoTypography.Text>
      <div className="scheduler-body">
        {loadState === "loading" && <ArcoTypography.Text type="secondary">正在读取来源配置与计划设置。</ArcoTypography.Text>}
        {loadState !== "loading" && !health.active && (
          <ArcoSpace size={4} wrap>
            <ArcoTypography.Text type="secondary">{health.reason}。</ArcoTypography.Text>
            <ArcoButton type="text" size="small" onClick={onConfigure} htmlType="button">前往数据源与计划 <ArrowRight size={13} /></ArcoButton>
          </ArcoSpace>
        )}
        {loadState !== "loading" && health.active && (
          <div className="scheduler-next">
            {/* 计划由来源配置与服务端调度共同决定；执行结果以同步批次记录为准。 */}
            <ArcoTypography.Text type="secondary" className="rq-caption">下次计划同步</ArcoTypography.Text>
            <strong className="rq-tabular">{next ? formatInZone(next, schedule!.timezone!) : "无法计算"}</strong>
            {next && <ArcoTag color="arcoblue" size="small"><Clock3 size={12} /> {describeCountdown(next, now)}</ArcoTag>}
          </div>
        )}
      </div>
    </ArcoCard>
  );
}

/**
 * 「高级操作」下拉：Arco Dropdown 自身不加 aria-haspopup/aria-expanded，也不把焦点移入弹出菜单、
 * 默认不响应 Esc（Trigger.escToClose=false）。这里做受控包装补齐无障碍行为。
 */
function AdvancedActions({ busy, health, onRunSourceOnly }: { busy: boolean; health: string; onRunSourceOnly: () => void }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // 打开后把焦点移入第一个可用菜单项；关闭后把焦点还给触发按钮。
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      const timer = window.setTimeout(() => {
        document.querySelector<HTMLElement>(".arco-dropdown-menu-item:not(.arco-dropdown-menu-item-disabled)")?.focus();
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      triggerRef.current?.focus();
    }
  }, [open]);
  // Arco Trigger 的 escToClose 默认关闭；这里显式处理 Esc，同时阻止事件继续冒泡。
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);
  return (
    <ArcoDropdown
      position="br"
      trigger="click"
      popupVisible={open}
      onVisibleChange={setOpen}
      triggerProps={{ escToClose: true }}
      droplist={
        <ArcoMenu onClickMenuItem={(key: string) => { setOpen(false); if (key === "source-only") onRunSourceOnly(); }}>
          <ArcoMenu.Item key="source-only" disabled={busy || health !== "ready"}>
            <span title="只导入 Teambition 源数据；不触发 AI、负责人匹配、Base 推送或通知">仅同步源数据</span>
          </ArcoMenu.Item>
        </ArcoMenu>
      }
    >
      <ArcoButton ref={triggerRef} type="secondary" htmlType="button" aria-haspopup="menu" aria-expanded={open}>高级操作</ArcoButton>
    </ArcoDropdown>
  );
}

const PRIORITY_TAG_COLORS: Record<string, string> = { p0: "red", p1: "orange", p2: "arcoblue", p3: "gray", unscored: "gray" };

function App() {
  // 通知按钮深链只在启动时读取一次：`?requirement=<requirements.id>`。
  // 缺失/无效时保持默认总览页；命中时直接进入需求池并打开该需求详情。
  const [deepLinkRequirementId, setDeepLinkRequirementId] = useState(() => readRequirementDeepLink(window.location.search));
  // 集团池页头条数：由列表面板拿到 source-counts 的 all 后回填，避免同一数字拉两次。
  const [groupRequirementCount, setGroupRequirementCount] = useState<number | null>(null);
  const [page, setPageState] = useState<Page>(() => readWorkbenchPage(window.location.hash, window.location.search));
  // 离开集团池时清掉条数，避免下次进入先闪一帧旧数字。
  useEffect(() => { if (page !== "GroupRequirements") setGroupRequirementCount(null); }, [page]);
  // 合并页签（团队管理：人员/负责人映射；同步记录：批次/审计）。旧链接解析出的页签也在这里落地。
  const [tab, setTabState] = useState<WorkbenchTab | null>(() => readWorkbenchRoute(window.location.hash, window.location.search).tab);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [siderCollapsed, setSiderCollapsed] = useState(false);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [theme, setTheme] = useState<Theme>(readStoredTheme);
  const [health, setHealth] = useState<LoadState>("loading");
  const [sources, setSources] = useState<SourceConfig[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [dashboardPool, setDashboardPool] = useState<RequirementPool>("product");
  const [dashboardMonths, setDashboardMonths] = useState<6 | 12>(6);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sourcesLoadedRef = useRef(false);
  const overviewLoadedRef = useRef(false);

  const setPage = useCallback((nextPage: Page, requirementFilters?: Partial<RequirementListFilters>, nextTab: WorkbenchTab | null = null) => {
    setPageState(nextPage);
    setTabState(nextTab);
    setMobileNavOpen(false);
    const nextUrl = workbenchUrl(window.location.pathname, window.location.search, nextPage, requirementFilters);
    setDeepLinkRequirementId(readRequirementDeepLink(new URL(nextUrl, window.location.origin).search));
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) window.history.pushState(null, "", nextUrl);
    // 已在需求池时点侧栏「需求池」：URL 已无 requirement，但面板内部还停在详情，
    // 广播一次 popstate 让面板按 URL 收起详情回到列表。
    if (nextPage === "Requirements" && !requirementFilters) window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);

  // ?requirement=<UUID> 深链不带池信息：先按 UUID 反查所属池，再切到对应页，
  // 否则集团需求分享链接会落在产品池页被判 404（此前只能从集团列表点进去）。
  const resolvedDeepLinkPool = useRef<string | null>(null);
  useEffect(() => {
    const id = deepLinkRequirementId;
    if (!id) return;
    if (page !== "Requirements" && page !== "GroupRequirements") return;
    if (resolvedDeepLinkPool.current === id) return;
    let cancelled = false;
    void getRequirement(id).then((detail) => {
      if (cancelled) return;
      resolvedDeepLinkPool.current = id;
      if (!detail.pool) return;
      const target: Page = detail.pool === "group" ? "GroupRequirements" : "Requirements";
      if (target === page) return;
      setPageState(target);
      // 只换分页 hash，保留 ?requirement= 深链参数：刷新或复制链接仍直达详情。
      const next = new URL(workbenchUrl(window.location.pathname, window.location.search, target), window.location.origin);
      next.searchParams.set("requirement", id);
      window.history.replaceState(null, "", `${next.pathname}${next.search}${next.hash}`);
    }).catch(() => { resolvedDeepLinkPool.current = id; });
    return () => { cancelled = true; };
  }, [deepLinkRequirementId, page]);

  const pageHref = (target: Page) => workbenchUrl(window.location.pathname, window.location.search, target);
  const navigateLink = (event: ReactMouseEvent<HTMLAnchorElement>, target: Page) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setPage(target);
  };

  // 总览优先级卡片 → 需求池分诊视图。与侧栏链接一致：普通左键走应用内导航，修饰键/中键保留浏览器默认行为。
  const priorityLinkProps = (priority: string) => {
    const filters = { priority, sort: "priority_asc" };
    return {
      href: workbenchUrl(window.location.pathname, window.location.search, "Requirements", filters),
      onClick: (event: ReactMouseEvent<HTMLAnchorElement>) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        setPage("Requirements", filters);
      },
    };
  };

  useEffect(() => {
    const onPopState = () => {
      const route = readWorkbenchRoute(window.location.hash, window.location.search);
      setPageState(route.page);
      setTabState(route.tab);
      setDeepLinkRequirementId(readRequirementDeepLink(window.location.search));
      setMobileNavOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 860px)");
    const onViewportChange = (event: MediaQueryListEvent) => {
      if (!event.matches) setMobileNavOpen(false);
    };
    media.addEventListener("change", onViewportChange);
    return () => media.removeEventListener("change", onViewportChange);
  }, []);

  const loadVersionRef = useRef(0);
  const loadControllerRef = useRef<AbortController | null>(null);
  const batchesVersionRef = useRef(0);

  // 订阅全局 401 会话失效事件：展示重新登录引导并暂停后台 5 秒轮询。
  useEffect(() => onUnauthorized(() => setSessionExpired(true)), []);

  // 首页需求看板数据拉取：聚焦看板指标与统计，支持产品池/集团池与近 6/12 个月切换。
  const loadData = useCallback(async (force = false) => {
    if (force) invalidateQueryCache(CACHE_KEYS.sources, CACHE_KEYS.myRequirementCounts);
    const version = ++loadVersionRef.current;
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    setHealth((prev) => (prev === "ready" ? "ready" : "loading")); setError(null);
    const [sourcesResult, batchPage, metricsResult] = await Promise.allSettled([
      listSources(undefined, force ? controller.signal : undefined),
      listBatches({ limit: 10, signal: controller.signal }),
      getOverviewMetrics(undefined, controller.signal, { pool: dashboardPool, months: dashboardMonths }),
    ]);
    if (version !== loadVersionRef.current || controller.signal.aborted) return;
    if (metricsResult.status === "rejected" && sourcesResult.status === "rejected" && batchPage.status === "rejected") {
      if (isAbortError(metricsResult.reason)) return;
      setHealth("error");
      setError(formatApiError(metricsResult.reason));
      return;
    }
    if (sourcesResult.status === "fulfilled") {
      sourcesLoadedRef.current = true;
      setSources(sourcesResult.value);
    }
    setBatches(batchPage.status === "fulfilled" ? batchPage.value.items : []);
    setMetrics(metricsResult.status === "fulfilled" ? metricsResult.value : null);
    overviewLoadedRef.current = true;
    setHealth("ready");
  }, [dashboardPool, dashboardMonths]);

  // 仅在 Sources / SyncRecords 需要来源列表但未加载总览时按需拉取 sources，避免次级深链触发总览请求。
  const loadSourcesOnly = useCallback(async (force = false) => {
    if (force) invalidateQueryCache(CACHE_KEYS.sources);
    try {
      const rows = await listSources();
      sourcesLoadedRef.current = true;
      setSources(rows);
      setHealth("ready");
    } catch (cause) {
      if (!isAbortError(cause)) setHealth("error");
    }
  }, []);

  useEffect(() => {
    if (page === "Overview") {
      void loadData();
    } else if (page === "Sources" || page === "SyncRecords") {
      if (!sourcesLoadedRef.current) void loadSourcesOnly();
    } else {
      setHealth((prev) => (prev === "loading" ? "ready" : prev));
    }
  }, [page, loadData, loadSourcesOnly]);

  useEffect(() => () => { loadControllerRef.current?.abort(); }, []);

  // 局部刷新：批次列表单独拉取。同步提交/运行中轮询只更新批次，需求与统计保持稳定，避免整页刷新。
  const refreshBatches = useCallback(async () => {
    const version = ++batchesVersionRef.current;
    try {
      const page = await listBatches({ limit: 10 });
      if (version !== batchesVersionRef.current) return;
      setBatches(page.items);
    } catch { /* 局部刷新失败保留旧数据，下一轮轮询或手动刷新恢复 */ }
  }, []);
  useEffect(() => {
    // Arco 暗色主题由 body[arco-theme="dark"] 统一驱动（同时保留 data-theme 供旧辅助检查兼容）。
    document.documentElement.dataset.theme = theme;
    document.body.setAttribute("arco-theme", theme === "dark" ? "dark" : "light");
    try { window.localStorage?.setItem("rq-sys-theme", theme); } catch { /* Storage can be disabled by the browser. */ }
  }, [theme]);

  const handleRunSync = async (mode: SyncExecutionMode = "full_pipeline") => {
    let currentSources = sources;
    if (!sourcesLoadedRef.current) {
      try {
        currentSources = await listSources();
        sourcesLoadedRef.current = true;
        setSources(currentSources);
      } catch (cause) {
        setActionError(formatApiError(cause));
        return;
      }
    }
    const source = currentSources.find((item) => item.enabled);
    if (!source) { setNotice("请先配置并启用一个数据源。"); return; }
    setBusy(true); setNotice(null); setActionError(null);
    try {
      const result = await runSync(source, mode);
      setNotice(mode === "source_only" ? `仅同步源数据批次 ${result.batchId} 已提交；不会触发 AI、负责人匹配、Base 推送或通知` : `批次 ${result.batchId} 已提交`);
      await refreshBatches();
    } catch (cause) {
      setActionError(formatApiError(cause));
    } finally { setBusy(false); }
  };

  const latestBatch = batches[0];
  // 运行中 → 终态时才补一次全量刷新；轮询期间只用 refreshBatches 更新进度，页面其余内容不重载。
  const previousBatchStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const previous = previousBatchStatus.current;
    previousBatchStatus.current = latestBatch?.status;
    if (previous === "running" && latestBatch && latestBatch.status !== "running") void loadData(true);
  }, [latestBatch?.status, loadData]);
  // 运行中的批次需要可见进度：只在前端做有界轮询，终态/页面隐藏/401 会话失效时停止。
  useEffect(() => {
    if (latestBatch?.status !== "running" || sessionExpired) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshBatches();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [latestBatch?.status, sessionExpired, refreshBatches]);
  const counts = { suppressed: metrics?.suppressed ?? 0 };
  const total = metrics?.total ?? 0;
  const workStatusCounts = metrics?.workStatusCounts ?? null;
  const monthlyNew = metrics?.monthlyNew ?? [];
  const ownerFlow = metrics?.ownerFlow ?? [];
  const priority = metrics?.priority ?? null;
  const priorityRule = metrics?.priorityRule ?? null;
  const targetPoolPage: Page = dashboardPool === "group" ? "GroupRequirements" : "Requirements";
  const priorityCards = [
    { key: "P0", tone: "p0", value: priority?.P0 ?? 0, range: priorityRule?.thresholds ? `≥ ${priorityRule.thresholds.p0}` : "规则未发布" },
    { key: "P1", tone: "p1", value: priority?.P1 ?? 0, range: priorityRule?.thresholds ? `${priorityRule.thresholds.p1}–${(priorityRule.thresholds.p0 - 0.01).toFixed(2)}` : "规则未发布" },
    { key: "P2", tone: "p2", value: priority?.P2 ?? 0, range: priorityRule?.thresholds ? `${priorityRule.thresholds.p2}–${(priorityRule.thresholds.p1 - 0.01).toFixed(2)}` : "规则未发布" },
    { key: "P3", tone: "p3", value: priority?.P3 ?? 0, range: priorityRule?.thresholds ? `< ${priorityRule.thresholds.p2}` : "规则未发布" },
  ] as const;
  const priorityGraded = priority ? priority.P0 + priority.P1 + priority.P2 + priority.P3 : null;
  const kpiItems = [
    {
      key: "monthlyNew",
      label: "本月新增需求",
      value: workStatusCounts ? workStatusCounts.currentMonthNew : null,
      hint: metrics ? `未排除总数 ${total} 条 · 已排除 ${counts.suppressed} 条` : "全量统计暂不可用",
      tone: "neutral",
      icon: Layers3,
      filters: undefined,
    },
    {
      key: "analyzing",
      label: "分析中需求",
      value: workStatusCounts ? workStatusCounts.analyzingGroup : null,
      hint: workStatusCounts ? `待分析 ${workStatusCounts.pendingAnalysis} · 分析中 ${workStatusCounts.analyzing}` : "含待分析与分析中",
      tone: "info",
      icon: Sparkles,
      filters: { workStatus: "analyzing_group" } as Partial<RequirementListFilters>,
    },
    {
      key: "executing",
      label: "执行中需求",
      value: workStatusCounts ? workStatusCounts.executingGroup : null,
      hint: workStatusCounts ? `分析完成 ${workStatusCounts.analysisDone} · 开发中 ${workStatusCounts.inDevelopment} · 开发完成 ${workStatusCounts.devDone}` : "含分析完成、开发中、开发完成",
      tone: "warn",
      icon: Clock3,
      filters: { workStatus: "executing_group" } as Partial<RequirementListFilters>,
    },
    {
      key: "implemented",
      label: "已实现需求",
      value: workStatusCounts ? workStatusCounts.implementedGroup : null,
      hint: workStatusCounts ? `已上线 ${workStatusCounts.launched} · 暂不处理 ${workStatusCounts.deferred}` : "已上线交付",
      tone: "ok",
      icon: Check,
      filters: { workStatus: "implemented_group" } as Partial<RequirementListFilters>,
    },
  ] as const;

  const renderBrand = () => (
    <a className="brand" href={pageHref("Overview")} onClick={(event) => navigateLink(event, "Overview")}>
      <span className="brand-mark"><Layers3 size={16} strokeWidth={2.2} /></span>
      <span className="brand-name">RQ-Sys</span>
    </a>
  );

  const renderSidebarNav = (collapsed = false) => (
    <nav className="main-nav" aria-label="主导航">
      <ArcoMenu
        className="rq-nav-menu"
        mode="vertical"
        collapse={collapsed}
        selectedKeys={[page]}
        onClickMenuItem={(key: string) => setPage(key as Page)}
      >
        {navigationGroups.map((group) => (
          <ArcoMenu.ItemGroup key={group.title} title={group.title}>
            {group.items.map(({ label, icon: Icon }) => (
              <ArcoMenu.Item key={label}>
                <a
                  className="nav-item-link"
                  href={pageHref(label)}
                  title={collapsed ? pageTitles[label] : undefined}
                  onClick={(event) => { event.stopPropagation(); navigateLink(event, label); }}
                  aria-current={page === label ? "page" : undefined}
                >
                  <span className="nav-item-icon"><Icon size={16} /></span>
                  <span className="nav-item-label">{pageTitles[label]}</span>
                </a>
              </ArcoMenu.Item>
            ))}
          </ArcoMenu.ItemGroup>
        ))}
      </ArcoMenu>
    </nav>
  );

  return (
    <ArcoLayout className="app-shell">
      <a className="skip-link" href="#main-content" onClick={(event) => {
        // 避免改写 location.hash 触发 hash 路由 popstate 把当前页重置回总览。
        event.preventDefault();
        const main = document.getElementById("main-content");
        main?.focus();
        main?.scrollIntoView?.({ block: "start" });
      }}>
        跳到主要内容
      </a>

      <ArcoLayout.Header className="navbar">
        <div className="navbar-left">
          <ArcoButton
            type="text"
            shape="circle"
            ref={mobileMenuButtonRef}
            htmlType="button"
            className="navbar-icon-btn mobile-menu-button"
            aria-label="打开主导航"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen(true)}
          >
            <Menu size={16} />
          </ArcoButton>
          {renderBrand()}
        </div>
        <ArcoSpace size={16} align="center" className="topbar-actions">
          <ArcoTag
            className={`connection-state ${health}`}
            color={health === "ready" ? "green" : health === "loading" ? "orange" : "red"}
          >
            <ArcoBadge status={health === "ready" ? "success" : health === "loading" ? "processing" : "error"} />
            <span>{health === "ready" ? "API 已连接" : health === "loading" ? "正在检查 API" : "API 未连接"}</span>
          </ArcoTag>
          <ArcoTooltip content={theme === "dark" ? "切换浅色主题" : "切换深色主题"}>
            <ArcoButton
              type="secondary"
              shape="circle"
              htmlType="button"
              className="navbar-icon-btn"
              aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
              aria-pressed={theme === "dark"}
              onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </ArcoButton>
          </ArcoTooltip>
          <ArcoTooltip content="使用指南">
            <ArcoButton
              type="secondary"
              shape="circle"
              className="navbar-icon-btn"
              aria-label="帮助"
              title="使用指南"
              href={pageHref("HelpCenter")}
              onClick={(event) => {
                const mouseEvent = event as unknown as ReactMouseEvent<HTMLAnchorElement>;
                if (mouseEvent.button !== 0 || mouseEvent.metaKey || mouseEvent.ctrlKey || mouseEvent.shiftKey || mouseEvent.altKey) return;
                mouseEvent.preventDefault();
                setPage("HelpCenter", undefined, "guide");
              }}
            >
              <CircleHelp size={16} />
            </ArcoButton>
          </ArcoTooltip>
        </ArcoSpace>
      </ArcoLayout.Header>

      <ArcoDrawer
        className="mobile-nav-drawer"
        placement="left"
        width={240}
        visible={mobileNavOpen}
        footer={null}
        headerStyle={{ display: "none" }}
        unmountOnExit
        onCancel={() => {
          setMobileNavOpen(false);
          mobileMenuButtonRef.current?.focus();
        }}
      >
        {mobileNavOpen ? (
          <div role="dialog" aria-label="主导航" aria-modal="true" className="mobile-nav-drawer-body">
            {renderBrand()}
            {renderSidebarNav(false)}
          </div>
        ) : null}
      </ArcoDrawer>

      <ArcoLayout className="app-body-layout">
        <ArcoLayout.Sider
          className={`sidebar${siderCollapsed ? " is-collapsed" : ""}`}
          width={siderCollapsed ? 48 : 220}
          collapsible
          collapsed={siderCollapsed}
          trigger={null}
        >
          <div
            className="sidebar-inner"
            aria-hidden={mobileNavOpen || undefined}
            inert={mobileNavOpen || undefined}
          >
            {renderSidebarNav(siderCollapsed)}
            <ArcoTooltip content={siderCollapsed ? "展开侧栏" : "收起侧栏"} position="right">
              <ArcoButton
                type="text"
                size="mini"
                htmlType="button"
                className="sidebar-collapse-btn"
                aria-label={siderCollapsed ? "展开侧栏" : "收起侧栏"}
                onClick={() => setSiderCollapsed((prev) => !prev)}
              >
                {siderCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
              </ArcoButton>
            </ArcoTooltip>
          </div>
        </ArcoLayout.Sider>

        <ArcoLayout className={`main-area-layout${siderCollapsed ? " is-sider-collapsed" : ""}`}>
          <ArcoLayout.Content id="main-content" className="main-area" tabIndex={-1} inert={mobileNavOpen || undefined}>
            <div className="content-area">
              <div className="canvas-breadcrumb">
                <ArcoBreadcrumb className="rq-breadcrumb">
                  <ArcoBreadcrumb.Item key="root">RQ-Sys</ArcoBreadcrumb.Item>
                  <ArcoBreadcrumb.Item key={page}>{pageTitles[page]}</ArcoBreadcrumb.Item>
                </ArcoBreadcrumb>
              </div>
              <PanelErrorBoundary resetKey={`${page}:${tab ?? ""}:${deepLinkRequirementId ?? ""}`}>
                {sessionExpired && (
                  <ArcoAlert
                    className="rq-page-alert"
                    type="warning"
                    showIcon
                    role="alert"
                    title="登录已失效"
                    content="当前飞书登录会话已过期，后台轮询已暂停；请重新登录后继续操作。"
                    action={<ArcoButton type="primary" size="small" htmlType="button" onClick={() => window.location.reload()}>重新登录</ArcoButton>}
                  />
                )}
                {error && page === "Overview" && (
                  <ArcoAlert
                    className="rq-page-alert"
                    type="error"
                    showIcon
                    role="alert"
                    title="服务暂不可用"
                    content={error}
                    action={<ArcoButton type="secondary" size="small" htmlType="button" onClick={() => void loadData(true)}><RefreshCw size={14} />重试连接</ArcoButton>}
                  />
                )}
                {actionError && (
                  <ArcoAlert
                    className="rq-page-alert"
                    type="error"
                    showIcon
                    closable
                    role="alert"
                    title="操作未完成"
                    content={actionError}
                    onClose={() => setActionError(null)}
                  />
                )}
                {notice && (
                  <ArcoAlert
                    className="rq-page-alert"
                    type="success"
                    showIcon
                    closable
                    role="status"
                    content={notice}
                    onClose={() => setNotice(null)}
                  />
                )}

                {page === "Overview" && (
                  <div className="overview-stack">
                    {/* 需求看板：追踪各月新增需求、需求分析与执行进展，以及每位负责人的处理情况。 */}
                    <ArcoCard
                      bordered={false}
                      className="rq-card workplace-banner"
                      title={<ArcoTypography.Title heading={1} className="rq-page-title" style={{ margin: 0 }}>需求看板</ArcoTypography.Title>}
                      extra={
                        <ArcoSpace size={10} wrap align="center" className="heading-actions">
                          <ArcoRadio.Group
                            type="button"
                            size="small"
                            aria-label="看板需求池切换"
                            value={dashboardPool}
                            onChange={(value: RequirementPool) => setDashboardPool(value)}
                            options={[
                              { label: "产品需求池", value: "product" },
                              { label: "集团需求池", value: "group" },
                            ]}
                          />
                          <ArcoButton type="secondary" htmlType="button" size="small" onClick={() => void loadData(true)} disabled={health === "loading"}>
                            <RefreshCw size={14} className={health === "loading" ? "spin" : ""} />刷新
                          </ArcoButton>
                        </ArcoSpace>
                      }
                    >
                      <ArcoGrid.Row gutter={[12, 12]} className="workplace-kpi-grid">
                        {kpiItems.map((item) => {
                          const Icon = item.icon;
                          const disabled = item.value === null;
                          const activate = () => { if (!disabled) setPage(targetPoolPage, item.filters); };
                          return (
                            <ArcoGrid.Col key={item.key} xs={24} sm={12} xl={6}>
                              <ArcoCard
                                size="small"
                                hoverable={!disabled}
                                className={`dashboard-subcard workplace-kpi-card is-${item.tone}${disabled ? " is-disabled" : ""}`}
                                role="button"
                                tabIndex={disabled ? -1 : 0}
                                aria-disabled={disabled || undefined}
                                onClick={activate}
                                onKeyDown={(event: React.KeyboardEvent) => {
                                  if (!disabled && (event.key === "Enter" || event.key === " ")) {
                                    event.preventDefault();
                                    activate();
                                  }
                                }}
                              >
                                <div className="workplace-kpi-btn">
                                  <span className="workplace-kpi-icon"><Icon size={20} /></span>
                                  <span className="workplace-kpi-body">
                                    <span className="todo-value">
                                      {item.value === null ? (
                                        health === "loading" ? <SkeletonBlock className="skeleton-num" /> : <ArcoStatistic title={item.label} value="—" />
                                      ) : (
                                        <ArcoStatistic title={item.label} value={item.value} />
                                      )}
                                    </span>
                                    <ArcoTypography.Text type="secondary" className="todo-hint">{item.hint}</ArcoTypography.Text>
                                  </span>
                                </div>
                              </ArcoCard>
                            </ArcoGrid.Col>
                          );
                        })}
                      </ArcoGrid.Row>
                    </ArcoCard>

                    <div className="dashboard-mid-grid">
                      <MonthlyTrendCard
                        items={monthlyNew}
                        ownerRows={ownerFlow}
                        months={dashboardMonths}
                        loading={health === "loading"}
                        onMonthsChange={setDashboardMonths}
                        onOwnerDrillDown={(filters) => setPage(targetPoolPage, filters)}
                      />
                      <MyRequirementsCard onOpen={() => setPage("MyRequirements")} />
                    </div>

                    <PipelineHealthCard
                      metrics={metrics}
                      total={total}
                      unassignedCount={metrics?.ownerFlow ? (ownerFlow.find((row) => row.unassigned)?.total ?? 0) : Math.max(0, total - (metrics?.ownerResolved ?? 0))}
                      loading={health === "loading"}
                      onDrillDown={(filters) => setPage(targetPoolPage, filters)}
                      onOpenOps={() => setPage("Ops")}
                    />

                    <OwnerFlowCard
                      rows={ownerFlow}
                      total={total}
                      loading={health === "loading"}
                      onDrillDown={(filters) => setPage(targetPoolPage, filters)}
                    />

                    <ArcoCard
                      bordered={false}
                      className="rq-card priority-grade-panel"
                      aria-labelledby="priority-grade-heading"
                      title={<ArcoTypography.Title heading={5} id="priority-grade-heading" style={{ margin: 0 }}>优先级分级与评分规则</ArcoTypography.Title>}
                      extra={<ArcoTypography.Text type="secondary">{priority ? `${priorityGraded} / ${total} 已分级` : "统计暂不可用"}</ArcoTypography.Text>}
                    >
                      <div className="priority-grade-grid" role="group" aria-label="优先级分级统计">
                        {priorityCards.map((card) => {
                          const body = (
                            <ArcoCard size="small" hoverable={Boolean(priority)} className={`dashboard-subcard priority-grade-card is-${card.tone}`}>
                              <div className="priority-grade-head">
                                <ArcoTag size="small" color={PRIORITY_TAG_COLORS[card.tone]}>{card.key}</ArcoTag>
                                <ArcoTypography.Text type="secondary" className="rq-caption">{card.range}</ArcoTypography.Text>
                              </div>
                              <div className="priority-grade-num">
                                {priority ? <ArcoStatistic value={card.value} suffix="条需求" /> : health === "loading" ? <SkeletonBlock className="skeleton-num" /> : <ArcoStatistic value="—" suffix="条需求" />}
                              </div>
                            </ArcoCard>
                          );
                          return priority
                            ? <a key={card.key} className="priority-grade-link" aria-label={`查看 ${card.key} 需求，共 ${card.value} 条`} {...priorityLinkProps(card.key)}>{body}</a>
                            : <div key={card.key}>{body}</div>;
                        })}
                        <ArcoCard size="small" className="dashboard-subcard priority-grade-card is-unscored">
                          <div className="priority-grade-head">
                            <ArcoTag size="small" color="gray">待评分</ArcoTag>
                            <ArcoTypography.Text type="secondary" className="rq-caption">无评分记录</ArcoTypography.Text>
                          </div>
                          <div className="priority-grade-num">
                            {priority ? <ArcoStatistic value={priority.unscored} suffix="条需求" /> : health === "loading" ? <SkeletonBlock className="skeleton-num" /> : <ArcoStatistic value="—" suffix="条需求" />}
                          </div>
                        </ArcoCard>
                      </div>

                      <div className="priority-rule-box">
                        <div className="priority-rule-heading">
                          <strong>分级规则</strong>
                          <ArcoTypography.Text type="secondary">{priorityRule ? `评分规则 v${priorityRule.version} · 固定公式` : "暂未发布有效评分规则"}</ArcoTypography.Text>
                        </div>
                        {priorityRule?.thresholds ? (
                          <ArcoSpace size={[16, 8]} wrap className="priority-rule-ranges" aria-label="评分范围与对应分级">
                            <span><ArcoTag size="small" color="red">P0</ArcoTag> 综合分 ≥ {priorityRule.thresholds.p0}</span>
                            <span><ArcoTag size="small" color="orange">P1</ArcoTag> {priorityRule.thresholds.p1}–{(priorityRule.thresholds.p0 - 0.01).toFixed(2)}</span>
                            <span><ArcoTag size="small" color="arcoblue">P2</ArcoTag> {priorityRule.thresholds.p2}–{(priorityRule.thresholds.p1 - 0.01).toFixed(2)}</span>
                            <span><ArcoTag size="small" color="gray">P3</ArcoTag> 综合分 &lt; {priorityRule.thresholds.p2}</span>
                          </ArcoSpace>
                        ) : (
                          <ArcoTypography.Paragraph type="secondary" className="priority-rule-empty">规则未发布时优先级保持为空，不使用模型自报 P 填充。</ArcoTypography.Paragraph>
                        )}
                        <code className="priority-rule-formula">{priorityRule?.formulaText ?? "U/M/S/C 固定公式"}</code>
                        <ArcoTypography.Paragraph type="secondary" className="priority-rule-note">
                          {priority ? (
                            <>已分级 {priorityGraded} 条，其中 <strong>{priority.legacy}</strong> 条来自历史分析优先级（v1，不套用上方 v2 分数范围）；<strong>{priority.unscored}</strong> 条待评分。人工优先级优先于评分；当前评分版本优先于历史分析优先级。</>
                          ) : "评分统计随总览指标加载；合成验收数据不计入。"}
                        </ArcoTypography.Paragraph>
                      </div>
                    </ArcoCard>

                    <footer className="page-footer">
                      <span>RQ-Sys</span>
                    </footer>
                  </div>
                )}

                {page !== "Overview" && (
                  <section className="secondary-page">
                    <div className="page-heading">
                      <div className="page-heading-copy">
                        <ArcoSpace size={8} align="center">
                          <ArcoTypography.Title heading={1} className="rq-page-title" style={{ margin: 0 }}>{pageTitles[page]}</ArcoTypography.Title>
                          {page === "GroupRequirements" && groupRequirementCount !== null ? <ArcoTag color="arcoblue">共 {groupRequirementCount} 条</ArcoTag> : null}
                        </ArcoSpace>
                      </div>
                      {page === "MyRequirements" && (
                        <div className="heading-actions">
                          <ArcoButton type="secondary" onClick={() => setPage("RecycleBin")} htmlType="button"><Trash2 size={14} />回收站</ArcoButton>
                        </div>
                      )}
                      {page === "RecycleBin" && (
                        <div className="heading-actions">
                          <ArcoButton type="secondary" onClick={() => setPage("MyRequirements")} htmlType="button"><ArrowLeft size={14} />返回我的需求</ArcoButton>
                        </div>
                      )}
                      {page === "SyncRecords" && (
                        <ArcoSpace size={8} className="heading-actions">
                          <AdvancedActions busy={busy} health={health} onRunSourceOnly={() => void handleRunSync("source_only")} />
                          <ArcoButton type="primary" htmlType="button" onClick={() => void handleRunSync()} disabled={busy || health !== "ready"}>
                            <Play size={14} fill="currentColor" />{busy ? "提交中…" : "立即同步"}
                          </ArcoButton>
                        </ArcoSpace>
                      )}
                    </div>
                    <Suspense fallback={<SkeletonCards count={2} />}>
                      <SecondaryContent page={page} tab={tab} sources={sources} loadState={health} deepLinkRequirementId={deepLinkRequirementId} onNavigate={setPage} onRefresh={() => { if (page === "Sources") void loadSourcesOnly(true); else void loadData(true); }} onGroupCountChange={setGroupRequirementCount} />
                    </Suspense>
                  </section>
                )}
              </PanelErrorBoundary>
            </div>
          </ArcoLayout.Content>
        </ArcoLayout>
      </ArcoLayout>
    </ArcoLayout>
  );
}

/** PRD §4.13.4：首页「我的需求」卡，与左侧菜单同一路由；数量来自 /mine/counts。 */
function MyRequirementsCard({ onOpen }: { onOpen: () => void }) {
  const [counts, setCounts] = useState<MyRequirementCounts | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  useEffect(() => {
    let cancelled = false;
    void getMyRequirementCounts()
      .then((value) => { if (!cancelled) { setCounts(value); setLoadState("ready"); } })
      .catch(() => { if (!cancelled) { setCounts(null); setLoadState("error"); } });
    return () => { cancelled = true; };
  }, []);
  const href = workbenchUrl(window.location.pathname, window.location.search, "MyRequirements");
  const total = loadState === "error" ? "—" : loadState === "loading" ? null : counts?.identityResolved === false ? "—" : String(counts?.total ?? 0);
  const detail = loadState === "error"
    ? "数量暂不可用"
    : loadState === "loading"
      ? "正在读取分配给你的需求…"
      : counts && !counts.identityResolved
        ? "未绑定飞书身份"
        : counts && counts.total === 0
          ? "暂无分配给你的需求"
          : counts ? `产品池 ${counts.product} · 集团池 ${counts.group}（含已排除）` : "";
  return (
    <ArcoCard
      bordered={false}
      className="rq-card my-requirements-card"
      title={<ArcoTypography.Title heading={5} style={{ margin: 0 }}>我的需求</ArcoTypography.Title>}
      extra={<ArcoButton type="text" size="small" onClick={onOpen} htmlType="button">查看全部 <ArrowRight size={14} /></ArcoButton>}
    >
      <a
        className="my-requirements-card-link"
        href={href}
        onClick={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpen();
        }}
      >
        <div className="my-requirements-hero">
          <ArcoStatistic
            title="分配给我的需求"
            value={loadState === "loading" ? "—" : total ?? 0}
            suffix={total && total !== "—" ? "条" : undefined}
            className="my-requirements-stat"
          />
          <span className="my-requirements-card-icon"><UserRoundCheck size={22} /></span>
        </div>
        {counts && counts.identityResolved && counts.total > 0 && (
          <ArcoGrid.Row gutter={[10, 10]} className="my-requirements-pools">
            <ArcoGrid.Col span={12}>
              <div className="my-requirements-pool-tile">
                <ArcoTypography.Text type="secondary" className="rq-caption">产品池</ArcoTypography.Text>
                <strong className="rq-tabular">{counts.product}</strong>
              </div>
            </ArcoGrid.Col>
            <ArcoGrid.Col span={12}>
              <div className="my-requirements-pool-tile">
                <ArcoTypography.Text type="secondary" className="rq-caption">集团池</ArcoTypography.Text>
                <strong className="rq-tabular">{counts.group}</strong>
              </div>
            </ArcoGrid.Col>
          </ArcoGrid.Row>
        )}
        <ArcoTypography.Text type="secondary" className="my-requirements-summary">{detail}</ArcoTypography.Text>
      </a>
    </ArcoCard>
  );
}

/** PRD-40：需求统计柱状图（支持「按月新增」与「按人员分布」切换）。 */
function MonthlyTrendCard({
  items,
  ownerRows,
  months,
  loading,
  onMonthsChange,
  onOwnerDrillDown,
}: {
  items: MonthlyNewPoint[];
  ownerRows: OwnerFlowRow[];
  months: 6 | 12;
  loading: boolean;
  onMonthsChange: (next: 6 | 12) => void;
  onOwnerDrillDown: (filters: Partial<RequirementListFilters>) => void;
}) {
  const [chartMode, setChartMode] = useState<"monthly" | "owner">("owner");
  const maxCount = Math.max(1, ...items.map((item) => item.count));
  const totalInRange = items.reduce((sum, item) => sum + item.count, 0);
  const maxOwnerCount = Math.max(1, ...ownerRows.map((row) => row.total));
  const totalOwnerCount = ownerRows.reduce((sum, row) => sum + row.total, 0);

  return (
    <ArcoCard
      bordered={false}
      className="rq-card monthly-trend-panel"
      title={
        <div className="rq-card-title monthly-trend-title" key={chartMode}>
          <ArcoTypography.Title heading={5} style={{ margin: 0 }}>{chartMode === "monthly" ? "月度新增需求" : "人员需求分布"}</ArcoTypography.Title>
          <ArcoTypography.Text type="secondary" className="rq-card-subtitle">
            {chartMode === "monthly"
              ? `近 ${months} 个月累计 ${totalInRange} 条`
              : `共 ${ownerRows.length} 位 · 合计 ${totalOwnerCount} 条`}
          </ArcoTypography.Text>
        </div>
      }
      extra={
        <div className="trend-card-controls">
          <div className={`trend-window-slot${chartMode === "monthly" ? " is-visible" : ""}`} aria-hidden={chartMode !== "monthly"}>
            <ArcoRadio.Group
              type="button"
              size="mini"
              aria-label="月度统计窗口"
              value={months}
              onChange={(value: 6 | 12) => onMonthsChange(value)}
              options={[
                { label: "近 6 月", value: 6 },
                { label: "近 12 月", value: 12 },
              ]}
            />
          </div>
          <ArcoRadio.Group
            type="button"
            size="mini"
            aria-label="统计维度切换"
            value={chartMode}
            onChange={(value: "monthly" | "owner") => setChartMode(value)}
            options={[
              { label: "按人员", value: "owner" },
              { label: "按月", value: "monthly" },
            ]}
          />
        </div>
      }
    >
      <div className="monthly-chart-stage">
        <div className={`monthly-chart-pane is-monthly ${chartMode === "monthly" ? "is-active" : "is-inactive"}`} aria-hidden={chartMode !== "monthly"}>
          {loading && items.length === 0 ? (
            <SkeletonCards count={1} />
          ) : items.length === 0 ? (
            <ArcoEmpty
              className="rq-empty"
              description={
                <div className="rq-empty-copy">
                  <strong>暂无月度统计数据</strong>
                  <span>连接 API 后自动展示各月新增需求趋势。</span>
                </div>
              }
            />
          ) : (
            <div className="monthly-chart" role="list" aria-label="每月新增需求柱状图">
              {items.map((point, index) => {
                const pct = point.count > 0 ? Math.max(8, Math.round((point.count / maxCount) * 100)) : 2;
                const label = point.month.slice(5) + "月";
                const delay = chartMode === "monthly" ? `${Math.min(index * 24, 180)}ms` : "0ms";
                return (
                  <div className="monthly-bar-col" key={point.month} role="listitem" title={`${point.month}：新增 ${point.count} 条`}>
                    <span className="monthly-bar-count rq-tabular" style={{ transitionDelay: delay }}>{point.count}</span>
                    <div className="monthly-bar-track">
                      <div
                        className={`monthly-bar-fill${point.count === 0 ? " is-zero" : ""}`}
                        style={{ height: `${pct}%`, transitionDelay: delay }}
                      />
                    </div>
                    <span className="monthly-bar-label">{label}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className={`monthly-chart-pane is-owner ${chartMode === "owner" ? "is-active" : "is-inactive"}`} aria-hidden={chartMode !== "owner"}>
          {loading && ownerRows.length === 0 ? (
            <SkeletonCards count={1} />
          ) : ownerRows.length === 0 ? (
            <ArcoEmpty
              className="rq-empty"
              description={
                <div className="rq-empty-copy">
                  <strong>暂无人员统计数据</strong>
                  <span>同步或新建需求后自动展示各负责人需求数量。</span>
                </div>
              }
            />
          ) : (
            <div className="monthly-chart is-owner" role="list" aria-label="按人员需求数量柱状图">
              {ownerRows.map((row, index) => {
                const pct = row.total > 0 ? Math.max(8, Math.round((row.total / maxOwnerCount) * 100)) : 2;
                const shortLabel = row.unassigned ? "未分配" : row.ownerName;
                const delay = chartMode === "owner" ? `${Math.min(index * 24, 180)}ms` : "0ms";
                const drillFilters: Partial<RequirementListFilters> = row.unassigned
                  ? { unassigned: "true" }
                  : { owner: row.ownerName };
                return (
                  <button
                    type="button"
                    tabIndex={chartMode === "owner" ? 0 : -1}
                    className="monthly-bar-col is-clickable"
                    key={row.ownerKey}
                    role="listitem"
                    title={`${row.ownerName}：共 ${row.total} 条（待分析 ${row.pendingAnalysis} · 分析中 ${row.analyzing} · 已上线 ${row.launched}）`}
                    onClick={() => onOwnerDrillDown(drillFilters)}
                  >
                    <span className="monthly-bar-count rq-tabular" style={{ transitionDelay: delay }}>{row.total}</span>
                    <div className="monthly-bar-track">
                      <div
                        className={`monthly-bar-fill${row.unassigned ? " is-unassigned" : ""}${row.total === 0 ? " is-zero" : ""}`}
                        style={{ height: `${pct}%`, transitionDelay: delay }}
                      />
                    </div>
                    <span className="monthly-bar-label is-owner-label">{shortLabel}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </ArcoCard>
  );
}

/** 总览四项流程健康度：拉取同步、AI 分析、负责人匹配与 Base 推送状态独立统计，置于趋势图下方。 */
function PipelineHealthCard({
  metrics,
  total,
  unassignedCount,
  loading,
  onDrillDown,
  onOpenOps,
}: {
  metrics: OverviewMetrics | null;
  total: number;
  unassignedCount: number;
  loading: boolean;
  onDrillDown: (filters: Partial<RequirementListFilters>) => void;
  onOpenOps: () => void;
}) {
  const pullSynced = metrics?.pullSynced ?? 0;
  const pullFailed = metrics?.pullFailed ?? 0;
  const pullPending = Math.max(0, total - pullSynced - pullFailed);
  const analysisAnalyzed = metrics?.analysisAnalyzed ?? 0;
  const ownerResolved = metrics?.ownerResolved ?? 0;
  const pushPushed = metrics?.pushPushed ?? 0;
  const pushFailed = metrics?.pushFailed ?? 0;
  const pushPending = metrics?.pushPending ?? 0;
  const calcPercent = (value: number) => (metrics && total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0);

  const items: Array<{
    key: string;
    name: string;
    detail: string;
    value: number;
    icon: typeof FolderSync;
    progressStatus: "success" | "error" | "normal" | "warning";
    action?: { label: string; tone?: "warn" | "danger"; filters: Partial<RequirementListFilters> } | undefined;
    okTag?: string | undefined;
  }> = [
    {
      key: "pull",
      name: "同步健康度",
      detail: "TB 与多来源收录",
      value: pullSynced,
      icon: FolderSync,
      progressStatus: metrics && pullFailed > 0 ? "error" : metrics && pullPending > 0 ? "warning" : metrics && total > 0 && pullSynced >= total ? "success" : "normal",
      action: metrics && pullFailed > 0
        ? { label: `同步异常 ${pullFailed}`, tone: "danger", filters: { pull: "failed" } }
        : metrics && pullPending > 0
          ? { label: `待同步 ${pullPending}`, tone: "warn", filters: { pull: "pending" } }
          : undefined,
      okTag: metrics && pullFailed === 0 && total > 0 && pullSynced >= total ? "全部正常" : undefined,
    },
    {
      key: "analysis",
      name: "AI 分析健康度",
      detail: "模块分类与评分",
      value: analysisAnalyzed,
      icon: Sparkles,
      progressStatus: metrics && total > 0 && analysisAnalyzed >= total ? "success" : "normal",
      action: metrics && analysisAnalyzed < total ? { label: "分析失败", filters: { analysis: "failed" } } : undefined,
      okTag: metrics && total > 0 && analysisAnalyzed >= total ? "全部已分析" : undefined,
    },
    {
      key: "owner",
      name: "负责人健康度",
      detail: "有效负责人分配",
      value: ownerResolved,
      icon: Users,
      progressStatus: metrics && unassignedCount > 0 ? "warning" : metrics && total > 0 ? "success" : "normal",
      action: metrics && unassignedCount > 0 ? { label: `待分配 ${unassignedCount}`, tone: "warn", filters: { unassigned: "true" } } : undefined,
      okTag: metrics && unassignedCount === 0 && total > 0 ? "已全分配" : undefined,
    },
    {
      key: "push",
      name: "Base 推送健康度",
      detail: "多维表格写入",
      value: pushPushed,
      icon: Check,
      progressStatus: metrics && pushFailed > 0 ? "error" : metrics && pushPending > 0 ? "warning" : metrics && total > 0 && pushPushed >= total ? "success" : "normal",
      action: metrics && pushFailed > 0
        ? { label: `推送失败 ${pushFailed}`, tone: "danger", filters: { push: "failed" } }
        : metrics && pushPending > 0
          ? { label: `待推送 ${pushPending}`, tone: "warn", filters: { push: "pending" } }
          : undefined,
      okTag: metrics && pushFailed === 0 && pushPending === 0 && total > 0 ? "已全推送" : undefined,
    },
  ];

  return (
    <ArcoCard
      bordered={false}
      className="rq-card pipeline-health-panel"
      aria-labelledby="pipeline-health-heading"
      title={<ArcoTypography.Title heading={5} id="pipeline-health-heading" style={{ margin: 0 }}>流程健康度</ArcoTypography.Title>}
      extra={
        <ArcoSpace size={10} align="center">
          <ArcoTooltip content="四项阶段互不阻塞：缺负责人或 AI 分析失败仍可先推送到 Base。">
            <span className="pipeline-help" role="img" aria-label="阶段说明"><CircleHelp size={15} /></span>
          </ArcoTooltip>
          <ArcoButton type="text" size="small" htmlType="button" onClick={onOpenOps}>
            作业运维 <ArrowRight size={14} />
          </ArcoButton>
        </ArcoSpace>
      }
    >
      <ArcoGrid.Row gutter={[12, 12]} className="pipeline-health-grid" role="group" aria-label="四项流程健康度">
        {items.map((item) => {
          const Icon = item.icon;
          const percent = calcPercent(item.value);
          return (
            <ArcoGrid.Col key={item.key} xs={24} sm={12} xl={6}>
              <ArcoCard size="small" className="dashboard-subcard pipeline-health-tile">
                <div className="pipeline-health-head">
                  <div className="pipeline-icon"><Icon size={16} /></div>
                  <div className="pipeline-health-title">
                    <strong>{item.name}</strong>
                    <ArcoTypography.Text type="secondary" className="rq-caption">{item.detail}</ArcoTypography.Text>
                  </div>
                </div>
                <ArcoProgress percent={percent} size="small" status={item.progressStatus} showText={false} />
                <div className="pipeline-health-foot">
                  <ArcoTypography.Text type="secondary" className="rq-caption rq-tabular">
                    {metrics ? `${item.value} / ${total}` : loading ? "加载中…" : "统计暂不可用"}
                  </ArcoTypography.Text>
                  {item.action ? (
                    <ArcoButton
                      type="text"
                      size="mini"
                      htmlType="button"
                      status={item.action.tone === "danger" ? "danger" : item.action.tone === "warn" ? "warning" : undefined}
                      className={`pipeline-health-action${item.action.tone ? ` is-${item.action.tone}` : ""}`}
                      onClick={() => onDrillDown(item.action!.filters)}
                    >
                      {item.action.label}
                    </ArcoButton>
                  ) : item.okTag ? (
                    <ArcoTag size="small" color="green">{item.okTag}</ArcoTag>
                  ) : null}
                </div>
              </ArcoCard>
            </ArcoGrid.Col>
          );
        })}
      </ArcoGrid.Row>
    </ArcoCard>
  );
}

/** PRD-40：按负责人维度的需求流转进展表；点击负责人或非 0 状态数字可下钻至需求列表。 */
function OwnerFlowCard({
  rows,
  total,
  loading,
  onDrillDown,
}: {
  rows: OwnerFlowRow[];
  total: number;
  loading: boolean;
  onDrillDown: (filters: Partial<RequirementListFilters>) => void;
}) {
  const drillCell = (row: OwnerFlowRow, count: number, workStatus?: string) => {
    if (count === 0) return <span className="req-empty-value">0</span>;
    const filters: Partial<RequirementListFilters> = row.unassigned
      ? { unassigned: "true", ...(workStatus ? { workStatus } : {}) }
      : { owner: row.ownerName, ...(workStatus ? { workStatus } : {}) };
    return (
      <ArcoButton type="text" size="mini" htmlType="button" className="owner-flow-num-btn rq-tabular" onClick={() => onDrillDown(filters)}>
        {count}
      </ArcoButton>
    );
  };

  const columns = [
    {
      title: "负责人",
      dataIndex: "ownerName",
      width: 148,
      render: (_value: unknown, row: OwnerFlowRow) => (
        <ArcoButton
          type="text"
          size="mini"
          htmlType="button"
          className={`owner-flow-name-btn${row.unassigned ? " is-unassigned" : ""}`}
          onClick={() => onDrillDown(row.unassigned ? { unassigned: "true" } : { owner: row.ownerName })}
        >
          {row.ownerName}
        </ArcoButton>
      ),
    },
    { title: "总数", dataIndex: "total", width: 72, render: (_v: unknown, row: OwnerFlowRow) => <strong className="rq-tabular">{row.total}</strong> },
    { title: "待分析", dataIndex: "pendingAnalysis", width: 78, render: (_v: unknown, row: OwnerFlowRow) => drillCell(row, row.pendingAnalysis, "pending_analysis") },
    { title: "分析中", dataIndex: "analyzing", width: 78, render: (_v: unknown, row: OwnerFlowRow) => drillCell(row, row.analyzing, "analyzing") },
    { title: "分析完成", dataIndex: "analysisDone", width: 88, render: (_v: unknown, row: OwnerFlowRow) => drillCell(row, row.analysisDone, "analysis_done") },
    { title: "开发中", dataIndex: "inDevelopment", width: 78, render: (_v: unknown, row: OwnerFlowRow) => drillCell(row, row.inDevelopment, "in_development") },
    { title: "开发完成", dataIndex: "devDone", width: 88, render: (_v: unknown, row: OwnerFlowRow) => drillCell(row, row.devDone, "dev_done") },
    { title: "已上线", dataIndex: "launched", width: 78, render: (_v: unknown, row: OwnerFlowRow) => drillCell(row, row.launched, "launched") },
    { title: "暂不处理", dataIndex: "deferred", width: 88, render: (_v: unknown, row: OwnerFlowRow) => drillCell(row, row.deferred, "deferred") },
    {
      title: "实现进度",
      dataIndex: "completionRate",
      width: 148,
      render: (_v: unknown, row: OwnerFlowRow) => (
        <div className="owner-flow-progress">
          <ArcoProgress percent={row.completionRate} size="small" showText={false} />
          <span className="rq-caption rq-tabular">{row.completionRate}%</span>
        </div>
      ),
    },
  ];

  return (
    <ArcoCard
      bordered={false}
      className="rq-card owner-flow-panel"
      title={<ArcoTypography.Title heading={5} style={{ margin: 0 }}>需求流转情况</ArcoTypography.Title>}
      extra={<ArcoTypography.Text type="secondary">{rows.length > 0 ? `${rows.length} 位 · ${total} 条` : "暂无流转数据"}</ArcoTypography.Text>}
    >
      {loading && rows.length === 0 ? (
        <SkeletonTableRows rows={5} columns={6} />
      ) : (
        <ArcoTable<OwnerFlowRow>
          rowKey="ownerKey"
          data={rows}
          pagination={false}
          border={false}
          scroll={{ x: 960 }}
          noDataElement={
            <ArcoEmpty
              className="rq-empty"
              description={
                <div className="rq-empty-copy">
                  <strong>暂无需求流转数据</strong>
                  <span>同步或新建需求后，这里会按负责人展示处理进展。</span>
                </div>
              }
            />
          }
          columns={columns}
        />
      )}
    </ArcoCard>
  );
}

function SecondaryContent({ page, tab, sources, loadState, deepLinkRequirementId, onNavigate, onRefresh, onGroupCountChange }: { page: Page; tab: WorkbenchTab | null; sources: SourceConfig[]; loadState: LoadState; deepLinkRequirementId: string | null; onNavigate: (page: Page) => void; onRefresh: () => void; onGroupCountChange: (count: number | null) => void }) {
  if (page === "MyRequirements") return <MyRequirementsPanel onRefresh={onRefresh} />;
  if (page === "RecycleBin") return <RecycleBinPanel onRefresh={onRefresh} />;
  if (page === "Requirements") return <RequirementsPanel onRefresh={onRefresh} initialRequirementId={deepLinkRequirementId} />;
  if (page === "GroupRequirements") return <RequirementsPanel scope="group" onRefresh={onRefresh} initialRequirementId={deepLinkRequirementId} onGroupCountChange={onGroupCountChange} />;
  if (page === "Team") return <TeamPanel initialTab={tab} onRefresh={onRefresh} />;
  if (page === "SyncRecords") return <SyncRecordsPanel initialTab={tab} onRefresh={onRefresh} />;
  if (page === "Sources") return <SourcesPanel sources={sources} loadState={loadState} onRefresh={onRefresh} />;
  if (page === "Modules") return <ModulesPanel />;
  if (page === "Rules") return <RulesPanel />;
  if (page === "Ops") return <OpsPanel />;
  if (page === "HelpCenter") return <HelpCenterPanel initialTab={tab} />;
  return (
    <ArcoCard className="rq-card">
      <ArcoResult
        status="404"
        title="页面未实现"
        subTitle="该页面尚未提供 API 契约。"
        extra={<ArcoButton type="primary" htmlType="button" onClick={() => onNavigate("Overview" as Page)}>返回总览 <ArrowRight size={14} /></ArcoButton>}
      />
    </ArcoCard>
  );
}

// 评分映射输入：每行「维度:取值=分数」；分数来自规则数据本身，UI 不代填公式
function parseScoringInput(text: string): Record<string, Record<string, number>> {
  const map: Record<string, Record<string, number>> = { user: {}, market: {}, business: {}, technology: {} };
  for (const line of text.split("\n")) {
    const match = line.trim().match(/^(user|market|business|technology)[:：]\s*(.+?)\s*=\s*(-?\d+(?:\.\d+)?)$/);
    if (match) map[match[1]!]![match[2]!.trim()] = Number(match[3]);
  }
  return map;
}

function RulesPanel() {
  const [rules, setRules] = useState<PriorityRuleVersion[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [thresholds, setThresholds] = useState<{ p0: number | undefined; p1: number | undefined; p2: number | undefined }>({ p0: 4, p1: 3, p2: 2 });
  const [scoringInput, setScoringInput] = useState("user:强=3\nuser:中=2\nuser:弱=1\nmarket:强=3\nmarket:中=2\nmarket:弱=1\nbusiness:强=3\nbusiness:中=2\nbusiness:弱=1\ntechnology:强=3\ntechnology:中=2\ntechnology:弱=1");
  const [evidenceInput, setEvidenceInput] = useState("");
  const [v4Thresholds, setV4Thresholds] = useState<{ p0: number | undefined; p1: number | undefined; p2: number | undefined }>({ p0: 80, p1: 60, p2: 40 });
  const [quarterlyFocusInput, setQuarterlyFocusInput] = useState("");
  const [rollbackTarget, setRollbackTarget] = useState<PriorityRuleVersion | null>(null);
  // v2/v3/v4 是已确认的校准公式：生效期间 API 拒绝发布任何 v1 草稿，界面必须提前说明而不是让人点了才收到 409。
  const activeCalibrated = rules.some((rule) => rule.status === "published" && (rule.rules.formulaType === "umsc_weighted_v2" || rule.rules.formulaType === "umsc_weighted_v3" || rule.rules.formulaType === "pragmatic_triage_v4"));
  const activeRuleVersion = rules.find((rule) => rule.status === "published")?.version ?? null;

  const loadControllerRef = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    setLoadError(null);
    try {
      const list = await listPriorityRules(undefined, controller.signal);
      if (!controller.signal.aborted) setRules(list);
    } catch (cause) {
      if (!controller.signal.aborted && !isAbortError(cause)) setLoadError(formatApiError(cause));
    }
  }, []);
  useEffect(() => {
    void load();
    return () => { loadControllerRef.current?.abort(); };
  }, [load]);

  const withFeedback = useCallback(async (action: () => Promise<string>) => {
    setBusy(true); setNotice(null); setActionError(null);
    try { setNotice(await action()); await load(); }
    catch (cause) { setActionError(formatApiError(cause)); }
    finally { setBusy(false); }
  }, [load]);

  const ruleColumns = useMemo(() => [
    { title: "版本", dataIndex: "version", width: 90, render: (_value: unknown, rule: PriorityRuleVersion) => <span className="mono-cell">v{rule.version}</span> },
    {
      title: "公式类型",
      dataIndex: "formulaType",
      width: 150,
      render: (_value: unknown, rule: PriorityRuleVersion) => {
        const ft = rule.rules.formulaType;
        if (ft === "pragmatic_triage_v4") return <ArcoTag size="small" color="arcoblue">务实初筛 v4</ArcoTag>;
        if (ft === "umsc_weighted_v3") return <ArcoTag size="small">U/M/S/C v3</ArcoTag>;
        if (ft === "umsc_weighted_v2") return <ArcoTag size="small">U/M/S/C v2</ArcoTag>;
        return <ArcoTag size="small" color="gray">v1 映射</ArcoTag>;
      },
    },
    { title: "状态", dataIndex: "status", width: 110, render: (_value: unknown, rule: PriorityRuleVersion) => <PublishStatusChip status={rule.status} /> },
    { title: "阈值 (P0/P1/P2)", dataIndex: "rules", width: 160, render: (_value: unknown, rule: PriorityRuleVersion) => <span className="mono-cell">{[rule.rules.thresholds?.p0, rule.rules.thresholds?.p1, rule.rules.thresholds?.p2].map((value) => value ?? "—").join(" / ")}</span> },
    {
      title: "本季重点",
      dataIndex: "quarterlyFocus",
      width: 180,
      render: (_value: unknown, rule: PriorityRuleVersion) => rule.rules.quarterlyFocus?.length
        ? rule.rules.quarterlyFocus.join("、")
        : <span className="subtle-text">—</span>,
    },
    { title: "创建时间", dataIndex: "createdAt", width: 180, render: (_value: unknown, rule: PriorityRuleVersion) => new Date(rule.createdAt).toLocaleString("zh-CN") },
    { title: "发布时间", dataIndex: "publishedAt", width: 180, render: (_value: unknown, rule: PriorityRuleVersion) => rule.publishedAt ? new Date(rule.publishedAt).toLocaleString("zh-CN") : "—" },
    {
      title: "操作",
      dataIndex: "id",
      width: 130,
      render: (_value: unknown, rule: PriorityRuleVersion) => {
        const isCalibrated = rule.rules.formulaType === "umsc_weighted_v2" || rule.rules.formulaType === "umsc_weighted_v3" || rule.rules.formulaType === "pragmatic_triage_v4";
        const blocked = activeCalibrated && !isCalibrated;
        if (rule.status === "draft") {
          return (
            <ArcoTooltip content={blocked ? "v2/v3/v4 公式生效期间不能发布 v1 规则" : ""} disabled={!blocked}>
              <ArcoButton
                type="primary"
                htmlType="button"
                size="small"
                onClick={() => void withFeedback(async () => { await publishPriorityRule(rule.id); return `规则 v${rule.version} 已发布`; })}
                disabled={busy || blocked}
              >
                发布
              </ArcoButton>
            </ArcoTooltip>
          );
        }
        if (rule.status === "retired") {
          return (
            <ArcoTooltip content={blocked ? "v2/v3/v4 公式生效期间不能回滚到 v1 规则" : ""} disabled={!blocked}>
              <ArcoButton
                type="secondary"
                htmlType="button"
                size="small"
                onClick={() => setRollbackTarget(rule)}
                disabled={busy || blocked}
              >
                回退到此版
              </ArcoButton>
            </ArcoTooltip>
          );
        }
        return null;
      },
    },
  ], [activeCalibrated, busy, withFeedback]);
  const handleCreateV4Rule = () => withFeedback(async () => {
    if (v4Thresholds.p0 === undefined || v4Thresholds.p1 === undefined || v4Thresholds.p2 === undefined) {
      throw new ApiError("请填写完整的 P0 / P1 / P2 阈值。", 400, "INVALID_THRESHOLDS");
    }
    if (!(v4Thresholds.p0 >= v4Thresholds.p1 && v4Thresholds.p1 >= v4Thresholds.p2)) {
      throw new ApiError("阈值需满足 P0 ≥ P1 ≥ P2。", 400, "INVALID_THRESHOLDS");
    }
    const quarterlyFocus = quarterlyFocusInput
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (quarterlyFocus.length > 5) {
      throw new ApiError("本季度重点方向最多填写 5 条。", 400, "INVALID_QUARTERLY_FOCUS");
    }
    const created = await createPriorityRuleDraft({
      formulaType: "pragmatic_triage_v4",
      thresholds: { p0: v4Thresholds.p0, p1: v4Thresholds.p1, p2: v4Thresholds.p2 },
      ...(quarterlyFocus.length > 0 ? { quarterlyFocus } : {}),
    });
    return `务实初筛 v4 规则（v${created.version}）草稿已创建`;
  });
  const handleCreateRule = () => withFeedback(async () => {
    if (thresholds.p0 === undefined || thresholds.p1 === undefined || thresholds.p2 === undefined) {
      throw new ApiError("请填写完整的 P0 / P1 / P2 阈值。", 400, "INVALID_THRESHOLDS");
    }
    if (!(thresholds.p0 >= thresholds.p1 && thresholds.p1 >= thresholds.p2)) throw new ApiError("阈值需满足 P0 ≥ P1 ≥ P2。", 400, "INVALID_THRESHOLDS");
    const scoring = parseScoringInput(scoringInput);
    if (Object.values(scoring).some((map) => Object.keys(map).length === 0)) throw new ApiError("每个维度至少需要一条「取值=分数」的已批准评分。", 400, "INVALID_SCORING");
    let validationEvidence: unknown[] = [];
    try { validationEvidence = evidenceInput.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => JSON.parse(line) as unknown); }
    catch { throw new ApiError("校准证据每行必须是一个合法 JSON 对象。", 400, "INVALID_EVIDENCE"); }
    const created = await createPriorityRuleDraft({ scoring, thresholds: { p0: thresholds.p0, p1: thresholds.p1, p2: thresholds.p2 } }, undefined, validationEvidence);
    return `规则 v${created.version} 草稿已创建`;
  });

  return (
    <ArcoCard bordered={false} className="rq-card requirements-panel">
      <div className="req-action-row" style={{ justifyContent: "flex-end" }}>
        {/* 规则版本经历史案例校准；发布前需求优先级保持为空。 */}
        <ArcoButton type="secondary" htmlType="button" size="small" onClick={() => void load()} disabled={busy}><RefreshCw size={14} />刷新</ArcoButton>
      </div>
      {activeCalibrated && <ArcoAlert className="rq-inline-alert" type="info" showIcon role="status" content="当前生效的是已确认的 v2/v3/v4 评分公式。v1 四维求和规则不能再发布覆盖它。" />}
      {loadError && <ArcoAlert className="rq-inline-alert" type="error" showIcon role="alert" title="配置加载失败" content={loadError} action={<ArcoButton type="secondary" size="mini" htmlType="button" onClick={() => void load()}>重试</ArcoButton>} />}
      {actionError && <ArcoAlert className="rq-inline-alert" type="error" showIcon closable role="alert" title="操作未完成" content={actionError} onClose={() => setActionError(null)} />}
      {notice && <ArcoAlert className="rq-inline-alert" type="success" showIcon closable role="status" content={notice} onClose={() => setNotice(null)} />}

      <ArcoCard size="small" className="rq-subcard" style={{ marginBottom: 16 }} title="创建务实初筛规则 v4 草稿" extra={<ArcoTag color="arcoblue">推荐 · 2维线性 + 护栏</ArcoTag>}>
        <ArcoTypography.Paragraph type="secondary" className="detail-note">
          公式：影响严重度(1–5)×12 + 紧迫频次(1–5)×8 + 成本微调(+5/0/-10) + 本季重点(+10)；缺失项中性按 3 分估算；安全红警→P0，严重缺陷(影响≥4)→保底 P1。
        </ArcoTypography.Paragraph>
        <ArcoForm layout="vertical" className="rq-compact-form">
          <ArcoGrid.Row gutter={[12, 0]}>
            {(["p0", "p1", "p2"] as const).map((key) => (
              <ArcoGrid.Col key={`v4-${key}`} xs={8} sm={6} md={4}>
                <ArcoForm.Item label={`v4 ${key.toUpperCase()} 阈值`}>
                  <ArcoInputNumber
                    min={0}
                    max={100}
                    step={5}
                    precision={0}
                    value={v4Thresholds[key]}
                    aria-label={`v4 ${key.toUpperCase()} 阈值`}
                    onChange={(value: number | undefined) => setV4Thresholds((prev) => ({ ...prev, [key]: typeof value === "number" && Number.isFinite(value) ? value : undefined }))}
                  />
                </ArcoForm.Item>
              </ArcoGrid.Col>
            ))}
          </ArcoGrid.Row>
          <ArcoForm.Item label="本季度重点方向（可选，每行一条，最多 5 条；命中时 AI 初筛 +10 分）">
            <ArcoInput.TextArea
              aria-label="本季度重点方向"
              rows={3}
              placeholder={"例如：\n导航稳定性\n功率计生态"}
              value={quarterlyFocusInput}
              onChange={(value: string) => setQuarterlyFocusInput(value)}
            />
          </ArcoForm.Item>
          <div className="rq-action-bar">
            <ArcoButton type="primary" htmlType="button" size="small" onClick={() => void handleCreateV4Rule()} disabled={busy}>
              创建 v4 规则草稿
            </ArcoButton>
          </div>
        </ArcoForm>
      </ArcoCard>

      <ArcoCollapse className="advanced-settings" defaultActiveKey={[]}>
        <ArcoCollapse.Item name="rule-advanced-settings" header="高级设置：创建历史 v1 规则草稿（U/M/S/C 评分映射与校准证据）">
          {/* 这些输入直接决定规则 JSON；未校准证据的规则发布后不会用于优先级计算。 */}
          <ArcoForm layout="vertical" className="rq-compact-form">
            <ArcoGrid.Row gutter={[12, 0]}>
              {(["p0", "p1", "p2"] as const).map((key) => (
                <ArcoGrid.Col key={key} xs={8} sm={6} md={4}>
                  <ArcoForm.Item label={`${key.toUpperCase()} 阈值`}>
                    <ArcoInputNumber
                      min={0}
                      max={4}
                      step={1}
                      precision={0}
                      value={thresholds[key]}
                      aria-label={`${key.toUpperCase()} 阈值`}
                      onChange={(value: number | undefined) => setThresholds((prev) => ({ ...prev, [key]: typeof value === "number" && Number.isFinite(value) ? value : undefined }))}
                    />
                  </ArcoForm.Item>
                </ArcoGrid.Col>
              ))}
            </ArcoGrid.Row>
            <ArcoForm.Item label="U/M/S/C 已批准评分映射（每行「维度:取值=分数」；未校准证据的规则不会用于计算）">
              <ArcoInput.TextArea aria-label="评分映射" rows={3} value={scoringInput} onChange={(value: string) => setScoringInput(value)} />
            </ArcoForm.Item>
            <ArcoForm.Item label="校准证据（每行一个 JSON 对象；为空的规则发布后不会用于优先级计算）">
              <ArcoInput.TextArea aria-label="校准证据" rows={2} placeholder='例如：{"cohort":"2026-Q3","cases":12}' value={evidenceInput} onChange={(value: string) => setEvidenceInput(value)} />
            </ArcoForm.Item>
            <div className="rq-action-bar">
              <ArcoTooltip content={activeCalibrated ? "v2/v3/v4 公式生效期间不能发布 v1 规则" : ""} disabled={!activeCalibrated}>
                <ArcoButton type="primary" htmlType="button" size="small" onClick={() => void handleCreateRule()} disabled={busy || activeCalibrated}>创建草稿</ArcoButton>
              </ArcoTooltip>
            </div>
          </ArcoForm>
        </ArcoCollapse.Item>
      </ArcoCollapse>

      <ArcoTable<PriorityRuleVersion>
        rowKey="id"
        data={rules}
        pagination={false}
        border={false}
        noDataElement={
          <ArcoEmpty
            className="rq-empty"
            description={
              <div className="rq-empty-copy">
                <strong>{loadError ? "配置不可用" : "还没有规则版本"}</strong>
                <span>{loadError ? "请检查 API 连接后重试。" : "在高级设置中创建阈值规则草稿并发布后，AI 建议才会生成 P0–P3 优先级。"}</span>
              </div>
            }
          />
        }
        columns={ruleColumns}
      />
      <ConfirmModal
        visible={rollbackTarget !== null}
        title="确认回退评分规则？"
        description={rollbackTarget
          ? `确认将规则回退到 v${rollbackTarget.version}？${activeRuleVersion !== null ? `当前生效的 v${activeRuleVersion} 将转为已停用；` : ""}回退仅影响后续新分析，历史评分与优先级保持不变。`
          : ""}
        okText="确认回退"
        onOk={() => {
          const target = rollbackTarget;
          setRollbackTarget(null);
          if (!target) return;
          void withFeedback(async () => {
            await rollbackPriorityRule(target.id);
            return `已回退并启用规则 v${target.version}`;
          });
        }}
        onCancel={() => setRollbackTarget(null)}
      />
    </ArcoCard>
  );
}

/* 页面定位说明（仅保留代码注释，不在页面暴露）：
 * Overview: 同步流程的当前健康状态与执行概况。
 * Requirements: 按需求标题、TB负责人和处理状态检索需求；负责人分配在需求详情页完成。
 * GroupRequirements: 集团需求池：仅同步执行人名单内的集团需求，数据与产品池完全隔离。
 * Team: 维护组内人员、飞书账号绑定和 Teambition 负责人映射。
 * Modules: 维护 AI 分类使用的功能模块、责任人员及词典版本历史。
 * SyncRecords: 检查同步批次、失败项与可追踪的审计操作。
 * Sources: 两个需求池的数据源、周计划、收集表与飞书 Base 地址。
 * MyRequirements: 分配给你的需求；删除后进入回收站，可随时还原；含已排除。
 * RecycleBin: 你删除的需求保留在这里，可一键还原；不做物理删除。
 * Rules: 管理已校准的优先级规则；评分映射与校准证据在高级设置中维护。
 * Ops: 只读查看失败与卡住的作业，辅助定位同步、分析和推送中断。
 * HelpCenter: 使用指南、团队 SOP 与培训议程，以及系统架构与产品介绍。
 */

export default App;
