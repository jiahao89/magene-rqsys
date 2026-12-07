import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  // 深链测试会改写地址栏：恢复默认路径，避免影响其它用例。
  window.history.replaceState(null, "", "/");
});

describe("RQ-Sys local workbench", () => {
  it("shows the AI status block on the Ops page (migrated from Overview in PRD-40)", async () => {
    window.history.replaceState(null, "", "/#ops");
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path.startsWith("/api/ops/jobs")) return Response.json({ items: { failed: [], stuck: [] } });
      if (path.startsWith("/api/ops/metrics")) return Response.json({ windowDays: 7, syncBatches: { total: 0, succeeded: 0, partialFailure: 0, failed: 0, successRate: null }, pushAttempts: { total: 0, pushed: 0, failed: 0, successRate: null }, aiAnalysis: { total: 0, analyzed: 0, failed: 0, successRate: null }, duplicate: { suppressed: 0, suspected: 0 }, baseForm: null });
      if (path === "/api/ops/gates") return Response.json({ ready: true, gates: [] });
      if (path.startsWith("/api/overview/metrics")) return Response.json({
        counts: { total: 12, pullSynced: 12, analysisAnalyzed: 8, ownerResolved: 9, pushPushed: 6, failed: 2 },
        ai: { status: "ok", statsAvailable: true, pausedUntil: null, pauseReason: null, analysis: { total: 44, today: 3 }, chatIntake: { total: 9, today: 1 }, lastCall: { at: "2026-11-18T07:30:00.000Z", kind: "chat_intake", result: "failed" } },
      });
      return Response.json({ items: [] });
    });

    render(<App />);
    expect(await screen.findByRole("heading", { name: "AI 状态" })).toBeInTheDocument();
    expect(await screen.findByText("正常")).toBeInTheDocument();
    expect(screen.getByText("44")).toBeInTheDocument();
    expect(screen.getByText("聊天抽取 · 失败")).toBeInTheDocument();
  });

  it("renders PRD-40 dashboard sections, removes pipeline/recent/ops cards, and supports pool/months switching", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path.startsWith("/api/overview/metrics")) return Response.json({
        counts: {
          total: 20, pullSynced: 20, analysisAnalyzed: 18, ownerResolved: 16, pushPushed: 15, pushFailed: 0, pushPending: 5, failed: 0, suppressed: 2,
          pool: path.includes("pool=group") ? "group" : "product",
          workStatusCounts: { pendingAnalysis: 5, analyzing: 3, deferred: 1, analysisDone: 2, inDevelopment: 4, devDone: 1, launched: 4, analyzingGroup: 8, executingGroup: 7, implementedGroup: 4, currentMonthNew: 6 },
          monthlyNew: [{ month: "2026-10", count: 14 }, { month: "2026-11", count: 6 }],
          ownerFlow: [
            { ownerKey: "张三", ownerName: "张三", unassigned: false, total: 12, pendingAnalysis: 2, analyzing: 2, deferred: 0, analysisDone: 1, inDevelopment: 3, devDone: 1, launched: 3, completionRate: 25 },
            { ownerKey: "__unassigned__", ownerName: "未分配负责人", unassigned: true, total: 8, pendingAnalysis: 3, analyzing: 1, deferred: 1, analysisDone: 1, inDevelopment: 1, devDone: 0, launched: 1, completionRate: 14.3 },
          ],
        },
      });
      if (path === "/api/requirements/mine/counts") return Response.json({ identityResolved: true, total: 3, product: 2, group: 1, suppressed: 0 });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);
    expect(await screen.findByRole("heading", { name: "需求看板" })).toBeInTheDocument();
    expect(screen.getByText("本月新增需求")).toBeInTheDocument();
    expect(screen.getByText("分析中需求")).toBeInTheDocument();
    expect(screen.getByText("执行中需求")).toBeInTheDocument();
    expect(screen.getByText("已实现需求")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "人员需求分布" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "按人员需求数量柱状图" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "流程健康度" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "四项流程健康度" })).toBeInTheDocument();
    expect(screen.getByText("20 / 20")).toBeInTheDocument();
    expect(screen.getByText("18 / 20")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "待分配 8" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "待推送 5" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "需求流转情况" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "张三" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "未分配负责人" })).toBeInTheDocument();
    // PRD-40：首页仍不展示旧版「处理阶段」「最近处理的需求」「AI 状态」「当前同步来源」「最近同步」
    expect(screen.queryByRole("heading", { name: "处理阶段" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "最近处理的需求" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "AI 状态" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "当前同步来源" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "最近同步" })).not.toBeInTheDocument();

    // 在流程健康度中点击「待分配 8」应直接下钻 unassigned=true
    fireEvent.click(screen.getByRole("button", { name: "待分配 8" }));
    await waitFor(() => expect(window.location.hash).toBe("#requirements"));
    expect(new URLSearchParams(window.location.search).get("unassigned")).toBe("true");
    fireEvent.click(screen.getByRole("link", { name: "总览" }));
    expect(await screen.findByRole("heading", { name: "需求看板" })).toBeInTheDocument();

    // 切换集团需求池与按月趋势（近 12 月窗口），再切回「按人员」分布
    fireEvent.click(screen.getByText("集团需求池", { selector: ".arco-radio-button-inner" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/overview/metrics?pool=group&months=6"), expect.anything()));
    fireEvent.click(screen.getByText("按月"));
    expect(await screen.findByRole("heading", { name: "月度新增需求" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "每月新增需求柱状图" })).toBeInTheDocument();
    const windowSwitch = screen.getByRole("radiogroup", { name: "月度统计窗口" });
    const modeSwitch = screen.getByRole("radiogroup", { name: "统计维度切换" });
    expect(Boolean(windowSwitch.compareDocumentPosition(modeSwitch) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(document.querySelector(".monthly-chart-pane.is-monthly")).toHaveClass("is-active");
    expect(document.querySelector(".monthly-chart-pane.is-owner")).toHaveClass("is-inactive");
    fireEvent.click(screen.getByText("近 12 月"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/overview/metrics?pool=group&months=12"), expect.anything()));

    fireEvent.click(screen.getByText("按人员"));
    expect(await screen.findByRole("heading", { name: "人员需求分布" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "按人员需求数量柱状图" })).toBeInTheDocument();
    expect(document.querySelector(".monthly-chart-pane.is-owner")).toHaveClass("is-active");
    expect(document.querySelector(".monthly-chart-pane.is-monthly")).toHaveClass("is-inactive");

    // 点击「未分配负责人」应下钻 unassigned=true（包含无负责人的手工/未匹配需求），而非只查 ownerState=pending_mapping
    fireEvent.click(screen.getByRole("button", { name: "未分配负责人" }));
    await waitFor(() => expect(window.location.hash).toBe("#group-requirements"));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("unassigned")).toBe("true");
    expect(params.get("ownerState")).toBeNull();
  });

  it("distinguishes pending pull from actual pull failures in PipelineHealthCard", async () => {
    let pullFailed = 0;
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path.startsWith("/api/overview/metrics")) {
        return Response.json({
          counts: { total: 10, pullSynced: 8, pullFailed, analysisAnalyzed: 10, ownerResolved: 10, pushPushed: 10, pushFailed: 0, pushPending: 0, failed: pullFailed, suppressed: 0 },
        });
      }
      return Response.json({ items: [], nextCursor: null });
    });

    const first = render(<App />);
    expect(await screen.findByRole("button", { name: "待同步 2" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /同步异常/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "待同步 2" }));
    await waitFor(() => expect(window.location.hash).toBe("#requirements"));
    expect(new URLSearchParams(window.location.search).get("pull")).toBe("pending");
    first.unmount();

    window.history.replaceState(null, "", "/#overview");
    pullFailed = 2;
    render(<App />);
    expect(await screen.findByRole("button", { name: "同步异常 2" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "同步异常 2" }));
    await waitFor(() => expect(window.location.hash).toBe("#requirements"));
    expect(new URLSearchParams(window.location.search).get("pull")).toBe("failed");
  });

  it("keeps the overview rendered when the metrics request fails", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path.startsWith("/api/overview/metrics")) return Response.json({ error: { code: "UNAVAILABLE", message: "temporarily unavailable" } }, { status: 503 });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);
    expect(await screen.findByRole("heading", { name: "需求看板" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "需求流转情况" })).toBeInTheDocument();
  });

  it("shows priority grade counts and scoring ranges at the bottom of the overview", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources") return Response.json({ items: [] });
      if (path.startsWith("/api/batches")) return Response.json({ items: [] });
      if (path.startsWith("/api/requirements")) return Response.json({ items: [] });
      if (path.startsWith("/api/overview/metrics")) return Response.json({ counts: { total: 315, pullSynced: 315, analysisAnalyzed: 315, ownerResolved: 315, pushPushed: 312, pushFailed: 0, pushPending: 3, failed: 0, suppressed: 0, priority: { P0: 2, P1: 3, P2: 4, P3: 5, scored: 6, legacy: 8, unscored: 301 }, priorityRule: { version: 2, thresholds: { p0: 45, p1: 25, p2: 10 }, formulaText: "U=pain×frequency; ..." } } });
      return Response.json({ items: [] });
    });
    render(<App />);

    expect(await screen.findByRole("heading", { name: "优先级分级与评分规则" })).toBeInTheDocument();
    const group = screen.getByRole("group", { name: "优先级分级统计" });
    expect(within(group).getByText("P0")).toBeInTheDocument();
    expect(within(group).getAllByText("2").length).toBeGreaterThanOrEqual(1);
    expect(within(group).getByText("P3")).toBeInTheDocument();
    expect(within(group).getByText("301")).toBeInTheDocument();
    const ranges = screen.getByLabelText("评分范围与对应分级");
    expect(ranges).toHaveTextContent("P0");
    expect(ranges).toHaveTextContent("≥ 45");
    expect(ranges).toHaveTextContent("25–44.99");
    expect(ranges).toHaveTextContent("< 10");
    expect(screen.getByText(/其中/)).toHaveTextContent("8");
  });

  it("drills a priority card down into the requirement pool triage view", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources") return Response.json({ items: [] });
      if (path.startsWith("/api/batches")) return Response.json({ items: [] });
      if (path.startsWith("/api/overview/metrics")) return Response.json({ counts: { total: 315, pullSynced: 315, analysisAnalyzed: 315, ownerResolved: 315, pushPushed: 312, pushFailed: 0, pushPending: 3, failed: 0, suppressed: 0, priority: { P0: 2, P1: 3, P2: 4, P3: 5, scored: 6, legacy: 8, unscored: 301 }, priorityRule: { version: 2, thresholds: { p0: 45, p1: 25, p2: 10 }, formulaText: "U=pain×frequency; ..." } } });
      return Response.json({ items: [], nextCursor: null });
    });
    render(<App />);

    const group = await screen.findByRole("group", { name: "优先级分级统计" });
    const link = await within(group).findByRole("link", { name: /查看 P0 需求，共 2 条/ });
    fireEvent.click(link);

    expect(window.location.hash).toBe("#requirements");
    const params = new URLSearchParams(window.location.search);
    expect(params.get("priority")).toBe("P0");
    expect(params.get("sort")).toBe("priority_asc");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("priority=P0"), expect.anything()));
  });

  it("does not render priority cards as links when grade statistics are unavailable", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources") return Response.json({ items: [] });
      if (path.startsWith("/api/batches")) return Response.json({ items: [] });
      if (path === "/api/overview/metrics") return Response.json({ counts: { total: 12, pullSynced: 12, analysisAnalyzed: 8, ownerResolved: 9, pushPushed: 6, failed: 2 } });
      return Response.json({ items: [], nextCursor: null });
    });
    render(<App />);

    const group = await screen.findByRole("group", { name: "优先级分级统计" });
    expect(within(group).queryAllByRole("link")).toHaveLength(0);
  });

  it("shows a recoverable service error instead of claiming the API is configured", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent("服务暂不可用，请稍后重试。");
    expect(screen.getByRole("button", { name: "重试连接" })).toBeInTheDocument();
  });

  it("opens the HelpCenter SOP tab via legacy #sop fragment and renders role checklists", async () => {
    window.history.replaceState(null, "", "/#sop");
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/overview/metrics") return Response.json({ counts: { total: 0, pullSynced: 0, analysisAnalyzed: 0, ownerResolved: 0, pushPushed: 0, failed: 0 } });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "帮助与文档" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 3, name: /30 分钟培训议程/ })).toBeInTheDocument();
    expect(screen.getByText(/PM Leader · 每日 \/ 每周 SOP/)).toBeInTheDocument();
    expect(window.location.hash).toBe("#sop");
  });

  it("opens HelpCenter ProductIntro tab via #product-intro while preserving HelpCenter tab layout", async () => {
    window.history.replaceState(null, "", "/#product-intro");
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      return Response.json({ items: [] });
    });

    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "帮助与文档" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "使用指南" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "SOP 与培训" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "产品介绍" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("img", { name: "RQ-Sys 三层解耦架构动效图" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "四大需求来源，统一编号入池" })).toBeInTheDocument();
    expect(screen.getByText("批量改态/指派/删除")).toBeInTheDocument();
  });

  it("loads source configuration and can request a manual sync from SyncRecords", async () => {
    window.history.replaceState(null, "", "/#sync-records");
    fetchMock.mockImplementation(async (input) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources") return Response.json({ items: [{
        id: "source-1", projectId: "project-1", projectName: "产品需求", requirementTypeId: "req-type",
        enabled: true, schedule: { enabled: false, weekday: null, time: null, timezone: null },
      }] });
      return Response.json({ items: [] });
    });

    render(<App />);
    const syncBtn = await screen.findByRole("button", { name: "立即同步" });
    await waitFor(() => expect(syncBtn).not.toBeDisabled());

    fetchMock.mockResolvedValueOnce(Response.json({ batchId: "batch-42", status: "running" }, { status: 202 }));
    fireEvent.click(syncBtn);

    expect(await screen.findByText("批次 batch-42 已提交")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/sync/run", expect.objectContaining({ method: "POST" })));
  });

  it("renders an honest empty state on the dashboard when metrics have no monthly or owner data", async () => {
    fetchMock.mockImplementation(async () => Response.json({ items: [] }));

    render(<App />);

    expect(await screen.findByText("暂无人员统计数据")).toBeInTheDocument();
    expect(screen.getByText("暂无需求流转数据")).toBeInTheDocument();
    fireEvent.click(screen.getByText("按月"));
    expect(await screen.findByText("暂无月度统计数据")).toBeInTheDocument();
  });

  it("surfaces the server rejection on source save without inventing a local role model", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources") {
        if (init?.method === "POST") return Response.json({ error: { code: "FORBIDDEN", message: "Denied." } }, { status: 403 });
        return Response.json({ items: [] });
      }
      return Response.json({ items: [] });
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "数据源与计划" }));
    fireEvent.change(await screen.findByLabelText("项目名称"), { target: { value: "产品需求池" } });
    fireEvent.click(screen.getByRole("button", { name: "创建来源" }));

    // 目标环境曾出现服务端拒绝；工作台必须原样暴露，且不声称存在本地角色矩阵。
    expect(await screen.findByText(/服务端拒绝了此操作（FORBIDDEN）/)).toBeInTheDocument();
  });

  it("opens the function module directory and shows its current owners", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources" || path === "/api/batches" || path === "/api/requirements" || path === "/api/rules/priority" || path === "/api/rules/dictionary") return Response.json({ items: [] });
      if (path === "/api/modules") return Response.json({ version: 4, items: [{ name: "地图", personName: "盛永帮" }] });
      if (path === "/api/people") return Response.json({ items: [{ name: "盛永帮" }] });
      return Response.json({ items: [] });
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "功能模块" }));

    expect(await screen.findAllByRole("heading", { name: "功能模块" })).toHaveLength(1);
    expect(await screen.findByText("地图")).toBeInTheDocument();
    expect(screen.getAllByText("盛永帮").length).toBeGreaterThanOrEqual(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/modules", expect.anything());
  });

  it("opens the requirement detail from a ?requirement= notification deep link", async () => {
    window.history.replaceState(null, "", "/?requirement=req-1");
    const row = { id: "req-1", sourceRequirementId: "tb-1", title: "需要报表", sourceVersion: 2, pipeline: { pull: "synced", analysis: "analyzed", owner: "auto_mapped", push: "pushed" } };
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources" || path.startsWith("/api/batches")) return Response.json({ items: [] });
      if (path === "/api/requirements/req-1") return Response.json({ ...row, analysis: null, analyses: [] });
      if (path.startsWith("/api/requirements")) return Response.json({ items: [row], nextCursor: null });
      return Response.json({ items: [] });
    });

    render(<App />);

    // 深链进入需求池并直接打开详情页，不需要用户再点列表行。
    expect(await screen.findByRole("heading", { name: "需求池" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "需要报表" })).toBeInTheDocument();
    expect(screen.getByText("REQ-tb-1 · v2")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/requirements/req-1", expect.anything());
  });

  it("resolves a group requirement deep link into the group pool instead of a 404", async () => {
    // P3（2026-11-23）：?requirement=<集团UUID> 不带池信息时按 UUID 反查所属池，切到集团池页，
    // 否则分享链接会落在产品池页、被跨池守卫判成 404，只能从集团列表点进去。
    window.history.replaceState(null, "", "/?requirement=group-req-1");
    const row = { id: "group-req-1", sourceRequirementId: "tb-9", title: "集团需求", sourceVersion: 1, pipeline: { pull: "synced", analysis: "analyzed", owner: "auto_mapped", push: "pushed" }, pool: "group" };
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources" || path.startsWith("/api/batches")) return Response.json({ items: [] });
      if (path.startsWith("/api/requirements/source-counts")) return Response.json({ counts: { all: 191 } });
      if (path === "/api/requirements/group-req-1") return Response.json({ ...row, analysis: null, analyses: [] });
      if (path.startsWith("/api/requirements")) return Response.json({ items: [row], nextCursor: null });
      return Response.json({ items: [] });
    });

    render(<App />);

    expect((await screen.findAllByRole("heading", { name: "集团需求池" })).length).toBeGreaterThan(0);
    // 详情摘要标题带「集团池」标签（h2 的可读名会连同标签一起变长），用标签本身断言详情已打开。
    expect(await screen.findByText("集团池", { selector: ".pool-chip" })).toBeInTheDocument();
    expect(screen.getByText("REQ-tb-9 · v1")).toBeInTheDocument();
    expect(window.location.hash).toBe("#group-requirements");
    expect(window.location.search).toContain("requirement=group-req-1");
  });

  it("keeps the default overview when the deep-link parameter is missing or empty", async () => {
    window.history.replaceState(null, "", "/?requirement=");
    fetchMock.mockImplementation(async () => Response.json({ items: [] }));

    render(<App />);

    expect(await screen.findByRole("heading", { name: "需求看板" })).toBeInTheDocument();
  });

  it("stores the selected workbench page in the URL", async () => {
    fetchMock.mockImplementation(async () => Response.json({ items: [] }));
    render(<App />);

    fireEvent.click(await screen.findByRole("link", { name: "需求池" }));

    expect(window.location.hash).toBe("#requirements");
    expect(await screen.findByRole("heading", { name: "需求池" })).toBeInTheDocument();
  });

  it("opens a functional help page from the topbar", async () => {
    fetchMock.mockImplementation(async () => Response.json({ items: [] }));
    render(<App />);

    fireEvent.click(await screen.findByRole("link", { name: "帮助" }));

    expect(window.location.hash).toBe("#help");
    expect(await screen.findByRole("heading", { level: 1, name: "帮助与文档" })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: "使用指南" })).toHaveAttribute("aria-selected", "true");
  });

  it("opens the responsive navigation as a dialog and closes it after selection", async () => {
    fetchMock.mockImplementation(async () => Response.json({ items: [] }));
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "打开主导航" }));
    expect(screen.getByRole("dialog", { name: "主导航" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "团队管理" }));

    expect(window.location.hash).toBe("#team");
    expect(screen.queryByRole("dialog", { name: "主导航" })).not.toBeInTheDocument();
  });

  it("consolidates people and owner mappings into one team page with tabs", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/people") return Response.json({ items: [{ name: "贾浩", feishuUserId: null, feishuIdType: null, boundAt: null, bindingConflict: false }] });
      if (path === "/api/mappings") return Response.json({ items: [] });
      if (path.startsWith("/api/requirements")) return Response.json({ items: [], nextCursor: null });
      return Response.json({ items: [] });
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "团队管理" }));
    const peopleTab = await screen.findByRole("tab", { name: "人员" });
    expect(peopleTab).toHaveAttribute("aria-selected", "true");
    // ARCO-06 收尾：Arco Tabs 自身不渲染 role=tablist，AccessibleTabs 挂载后补齐并保留可访问名称。
    expect(await screen.findByRole("tablist", { name: "团队管理" })).toBeInTheDocument();
    expect(await screen.findByText("贾浩")).toBeInTheDocument();
    // ARCO-06：Arco Tabs 生成 tab→tabpanel 关联，面板通过 aria-controls 指向。
    const peoplePanelId = peopleTab.getAttribute("aria-controls");
    expect(peoplePanelId).toBeTruthy();
    expect(document.getElementById(peoplePanelId as string)?.getAttribute("role")).toBe("tabpanel");

    fireEvent.click(screen.getByRole("tab", { name: "负责人映射" }));
    expect(await screen.findByRole("heading", { name: "负责人映射" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#team");

    // 键盘切换：Arco tab 响应 Enter 键
    fireEvent.keyDown(screen.getByRole("tab", { name: "人员" }), { key: "Enter", keyCode: 13 });
    await waitFor(() => expect(screen.getByRole("tab", { name: "人员" })).toHaveAttribute("aria-selected", "true"));
  });

  it("keeps batches and audit under one sync records page with tabs", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "同步记录" }));
    expect(await screen.findByRole("tab", { name: "同步批次" })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("tab", { name: "审计日志" }));
    expect(await screen.findByRole("heading", { name: "审计日志" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#sync-records");
  });

  it("keeps the advanced sync item disabled and inert while the API is unavailable on SyncRecords", async () => {
    window.history.replaceState(null, "", "/#sync-records");
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    render(<App />);
    const advanced = await screen.findByRole("button", { name: "高级操作" });
    fireEvent.click(advanced);
    const item = await screen.findByRole("menuitem", { name: "仅同步源数据" });
    expect(item.className).toMatch(/disabled/);
    fireEvent.click(item);
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/api/sync"), expect.anything());
  });

  it("keeps one help entry and hides low-frequency actions behind advanced disclosures on SyncRecords", async () => {
    window.history.replaceState(null, "", "/#sync-records");
    fetchMock.mockImplementation(async () => Response.json({ items: [] }));
    render(<App />);

    // 使用指南不再出现在侧栏（只有顶栏一个入口）。
    expect(screen.queryByRole("link", { name: "使用指南" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "帮助" })).toHaveAttribute("title", "使用指南");
    // 仅同步源数据属于低频高级操作，收在「高级操作」下拉里，默认不可见。
    const advanced = await screen.findByRole("button", { name: "高级操作" });
    expect(advanced).toHaveAttribute("aria-haspopup", "menu");
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("仅同步源数据")).not.toBeInTheDocument();
    fireEvent.click(advanced);
    const advancedItem = await screen.findByRole("menuitem", { name: "仅同步源数据" });
    await waitFor(() => expect(advanced).toHaveAttribute("aria-expanded", "true"));
    // 打开后焦点进入菜单，Esc 关闭并把焦点还给触发按钮。
    await waitFor(() => expect(advancedItem).toHaveFocus());
    fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "仅同步源数据" })).not.toBeInTheDocument());
    await waitFor(() => expect(advanced).toHaveFocus());
    // 选择菜单项后菜单关闭、焦点归还触发按钮。
    fireEvent.click(advanced);
    fireEvent.click(await screen.findByRole("menuitem", { name: "仅同步源数据" }));
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "仅同步源数据" })).not.toBeInTheDocument());
    await waitFor(() => expect(advanced).toHaveFocus());
    // 无功能的工作区下拉、固定头像和原型工作区文案都已移除。
    expect(document.querySelector(".workspace-switch")).toBeNull();
    expect(document.querySelector(".top-avatar")).toBeNull();
    expect(screen.queryByText("本地工作区")).not.toBeInTheDocument();
  });

  it("drills down from analyzing KPI card and owner flow row to filtered requirements", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path.startsWith("/api/overview/metrics")) return Response.json({
        counts: {
          total: 12, pullSynced: 12, analysisAnalyzed: 8, ownerResolved: 9, pushPushed: 6, failed: 0, suppressed: 0,
          workStatusCounts: { pendingAnalysis: 3, analyzing: 2, deferred: 0, analysisDone: 2, inDevelopment: 3, devDone: 0, launched: 2, analyzingGroup: 5, executingGroup: 5, implementedGroup: 2, currentMonthNew: 4 },
          monthlyNew: [{ month: "2026-11", count: 4 }],
          ownerFlow: [{ ownerKey: "李四", ownerName: "李四", unassigned: false, total: 5, pendingAnalysis: 2, analyzing: 1, deferred: 0, analysisDone: 1, inDevelopment: 1, devDone: 0, launched: 0, completionRate: 0 }],
        },
      });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /分析中需求/ }));

    expect(window.location.hash).toBe("#requirements");
    expect(new URLSearchParams(window.location.search).get("workStatus")).toBe("analyzing_group");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("workStatus=analyzing_group"), expect.anything()));
  });

  it("opens the group requirements pool from the sidebar with its own scope and count", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources") return Response.json({ items: [] });
      if (path.startsWith("/api/batches")) return Response.json({ items: [] });
      if (path === "/api/overview/metrics") return Response.json({ counts: { total: 12, pullSynced: 12, analysisAnalyzed: 8, ownerResolved: 9, pushPushed: 6, failed: 2 } });
      if (path === "/api/people") return Response.json({ items: [] });
      if (path === "/api/requirements/source-counts?pool=group") return Response.json({ counts: { teambition: 7, web_manual: 0, base_form: 0, chat_paste: 0, all: 7 } });
      if (path.startsWith("/api/requirements")) return Response.json({ items: [], nextCursor: null });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "集团需求池" }));

    expect(window.location.hash).toBe("#group-requirements");
    expect(await screen.findByRole("heading", { name: /集团需求池/ })).toBeInTheDocument();
    // 页头条数来自 source-counts?pool=group 的 all。
    expect(await screen.findByText("共 7 条")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock.mock.calls.map((call) => String(call[0])).some((path) => path.startsWith("/api/requirements?") && path.includes("pool=group"))).toBe(true));
  });

  it("does not keep a product detail when the sidebar switches to the group pool", async () => {
    const row = { id: "req-1", sourceRequirementId: "tb-1", title: "产品池需求标题", sourceVersion: 2, pipeline: { pull: "synced", analysis: "analyzed", owner: "auto_mapped", push: "pushed" }, ownerName: "Ada", updatedAt: "2026-10-09T00:00:00.000Z", source: { created: "2026-10-08T00:00:00.000Z" } };
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/sources") return Response.json({ items: [] });
      if (path.startsWith("/api/batches")) return Response.json({ items: [] });
      if (path === "/api/overview/metrics") return Response.json({ counts: { total: 1, pullSynced: 1, analysisAnalyzed: 1, ownerResolved: 1, pushPushed: 1, failed: 0 } });
      if (path === "/api/people") return Response.json({ items: [] });
      if (path.startsWith("/api/requirements/source-counts")) return Response.json({ counts: { teambition: 1, web_manual: 0, base_form: 0, chat_paste: 0, all: 1 } });
      if (path === "/api/requirements/req-1") return Response.json({ ...row, pool: "product", analysis: null, analyses: [] });
      if (path.startsWith("/api/requirements")) return Response.json({ items: [row], nextCursor: null });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "需求池" }));
    fireEvent.click(await screen.findByText("产品池需求标题"));
    expect(await screen.findByRole("heading", { name: "产品池需求标题" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "集团需求池" }));

    expect(await screen.findByText("请求的资源不存在或已被删除。")).toBeInTheDocument();
    expect(screen.getByText("无法载入需求详情")).toBeInTheDocument();
    expect(screen.queryByText("产品池需求标题")).toBeNull();
  });

  it("does not present unavailable dashboard counts as zero", async () => {
    fetchMock.mockImplementation(async (input: Parameters<typeof fetch>[0]) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path.startsWith("/api/overview/metrics")) return Response.json({ error: { code: "UNAVAILABLE", message: "temporarily unavailable" } }, { status: 503 });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);

    const analyzingCard = await screen.findByRole("button", { name: /分析中需求/ });
    expect(analyzingCard.querySelector(".todo-value")).toHaveTextContent("—");
    expect(analyzingCard).toHaveAttribute("aria-disabled", "true");
  });

  it("shows the my-requirements card with pool counts, links it to the same route as the menu, and opens the page", async () => {
    fetchMock.mockImplementation(async (input) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/requirements/mine/counts") return Response.json({ identityResolved: true, product: 8, group: 4, total: 12, suppressed: 2 });
      if (path.startsWith("/api/requirements/mine?")) return Response.json({ items: [], nextCursor: null, identityResolved: true });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);
    expect(await screen.findByText("产品池 8 · 集团池 4（含已排除）")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "主导航" });
    const navLabels = within(nav).getAllByRole("link").map((link) => link.textContent ?? "");
    expect(navLabels.indexOf("我的需求")).toBe(navLabels.indexOf("需求池") + 1);
    expect(within(nav).getByRole("link", { name: "我的需求" })).toHaveAttribute("href", "/#my-requirements");

    fireEvent.click(screen.getByText("产品池 8 · 集团池 4（含已排除）").closest("a")!);
    expect(await screen.findByRole("heading", { level: 1, name: "我的需求" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#my-requirements");
    expect(await screen.findByRole("tab", { name: /产品需求池/ })).toHaveAttribute("aria-selected", "true");
  });

  it("restores the group tab from a stage=mine deep link and hides the count when unavailable", async () => {
    window.history.replaceState(null, "", "/?stage=mine&pool=group#my-requirements");
    fetchMock.mockImplementation(async (input) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path === "/api/requirements/mine/counts") return Response.json({ error: { code: "DEPENDENCY_UNAVAILABLE", message: "upstream" } }, { status: 503 });
      if (path.startsWith("/api/requirements/mine?")) return Response.json({ items: [], nextCursor: null, identityResolved: false });
      return Response.json({ items: [], nextCursor: null });
    });

    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "我的需求" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /集团需求池/ })).toHaveAttribute("aria-selected", "true");
    // 计数失败只降级数字，不显示 0，也不阻塞列表。
    expect(await screen.findByText("数量暂不可用")).toBeInTheDocument();
    expect(screen.queryByText("含已排除 · 共 0 条")).not.toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/requirements/mine?pool=group&limit=25", expect.anything()));
  });

  it("opens the recycle bin route with the deleted=true list payload", async () => {
    fetchMock.mockImplementation(async (input) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ok", service: "rq-sys-api" });
      if (path.startsWith("/api/requirements?deleted=true")) return Response.json({ items: [], nextCursor: null, identityResolved: true });
      if (path === "/api/requirements/mine/counts") return Response.json({ identityResolved: true, product: 0, group: 0, total: 0, suppressed: 0 });
      return Response.json({ items: [], nextCursor: null });
    });
    render(<App />);
    fireEvent.click(within(screen.getByRole("navigation", { name: "主导航" })).getByRole("link", { name: "我的需求" }));
    fireEvent.click(await screen.findByRole("button", { name: "回收站" }));

    expect(await screen.findByRole("heading", { level: 1, name: "回收站" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#recycle-bin");
    expect(await screen.findByText("回收站是空的")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/requirements?deleted=true&limit=25"), expect.anything()));

    fireEvent.click(screen.getByRole("button", { name: "返回我的需求" }));
    expect(await screen.findByRole("heading", { level: 1, name: "我的需求" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#my-requirements");
  });

  it("keeps the current hash route when clicking the skip-link", async () => {
    window.history.replaceState(null, "", "/#sources");
    fetchMock.mockImplementation(async (input) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ready" });
      if (path === "/api/overview/metrics") return Response.json({ counts: { total: 0, pullSynced: 0, analysisAnalyzed: 0, ownerResolved: 0, pushPushed: 0, failed: 0, pushFailed: 0, pushPending: 0 } });
      return Response.json({ items: [], nextCursor: null });
    });
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "数据源与计划" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "跳到主要内容" }));
    expect(window.location.hash).toBe("#sources");
    expect(screen.getByRole("heading", { level: 1, name: "数据源与计划" })).toBeInTheDocument();
  });

  it("drills down from an owner flow row to the filtered requirement list", async () => {
    fetchMock.mockImplementation(async (input) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ready" });
      if (path.startsWith("/api/overview/metrics")) return Response.json({
        counts: {
          total: 10, pullSynced: 10, analysisAnalyzed: 7, ownerResolved: 10, pushPushed: 10, failed: 0, pushFailed: 0, pushPending: 0, suppressed: 0,
          workStatusCounts: { pendingAnalysis: 4, analyzing: 2, deferred: 0, analysisDone: 1, inDevelopment: 1, devDone: 0, launched: 2, analyzingGroup: 6, executingGroup: 2, implementedGroup: 2, currentMonthNew: 3 },
          monthlyNew: [{ month: "2026-11", count: 3 }],
          ownerFlow: [{ ownerKey: "王五", ownerName: "王五", unassigned: false, total: 10, pendingAnalysis: 4, analyzing: 2, deferred: 0, analysisDone: 1, inDevelopment: 1, devDone: 0, launched: 2, completionRate: 20 }],
        },
      });
      return Response.json({ items: [], nextCursor: null });
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "王五" }));
    expect(window.location.hash).toBe("#requirements");
    expect(new URLSearchParams(window.location.search).get("owner")).toBe("王五");
  });

  it("opens the HelpCenter page from the Settings sidebar group and switches to ProductIntro tab", async () => {
    fetchMock.mockImplementation(async (input) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ready" });
      return Response.json({ items: [], nextCursor: null });
    });
    render(<App />);
    // 侧栏收敛为单一「帮助与文档」入口，不再拆成多个独立文档菜单项。
    expect(screen.queryByRole("link", { name: "SOP 与培训" })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("link", { name: "帮助与文档" }));
    expect(window.location.hash).toBe("#help");
    expect(await screen.findByRole("heading", { level: 1, name: "帮助与文档" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("tab", { name: "产品介绍" }));
    expect(await screen.findByRole("heading", { name: "把散落的需求收进来，让每条都有人跟、有依据、可追踪" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "RQ-Sys 三层解耦架构动效图" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "版本演进路径与能力边界" })).toBeInTheDocument();
  });

  it("allows rolling back to a retired calibrated priority rule from the Rules page", async () => {
    let rulesState = [
      {
        id: "rule-4",
        version: 4,
        status: "published",
        rules: { formulaType: "pragmatic_triage_v4", thresholds: { p0: 80, p1: 60, p2: 40 } },
        validationEvidence: [],
        createdBy: "pm",
        createdAt: "2026-11-28T00:00:00.000Z",
        publishedAt: "2026-11-28T00:00:00.000Z",
      },
      {
        id: "rule-3",
        version: 3,
        status: "retired",
        rules: { formulaType: "umsc_weighted_v3", thresholds: { p0: 45, p1: 25, p2: 10 } },
        validationEvidence: [{ case: "c1" }],
        createdBy: "pm",
        createdAt: "2026-11-01T00:00:00.000Z",
        publishedAt: "2026-11-01T00:00:00.000Z",
      },
    ];
    let rollbackCalled = false;
    fetchMock.mockImplementation(async (input, init) => {
      const path = typeof input === "string" ? input : new Request(input).url;
      if (path === "/api/health/ready") return Response.json({ status: "ready" });
      if (path === "/api/rules/priority" && (!init?.method || init.method === "GET")) {
        return Response.json({ items: rulesState });
      }
      if (path === "/api/rules/priority/rule-3/rollback" && init?.method === "POST") {
        rollbackCalled = true;
        rulesState = rulesState.map((r) => (r.id === "rule-3" ? { ...r, status: "published" } : { ...r, status: "retired" }));
        return Response.json(rulesState[1]);
      }
      return Response.json({ items: [], nextCursor: null });
    });

    window.location.hash = "#rules";
    render(<App />);
    const rollbackBtn = await screen.findByRole("button", { name: "回退到此版" });
    fireEvent.click(rollbackBtn);
    expect(await screen.findByText("确认回退评分规则？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认回退" }));
    await waitFor(() => expect(rollbackCalled).toBe(true));
    expect(await screen.findByText("已回退并启用规则 v3")).toBeInTheDocument();
  });
});