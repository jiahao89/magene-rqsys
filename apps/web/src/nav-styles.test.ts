// 左侧菜单与 Arco Design (Target B) 样式回归：
// 1. 左侧菜单使用原生 Arco Menu（.rq-nav-menu），图标+文字同行、标签单行省略、窄侧栏 215px 不折行；
// 2. 样式完全由 Arco token 驱动：禁止硬编码 hex、禁止手写 html[data-theme="dark"]、禁止 !important 覆盖 .arco-*。
import { describe, expect, it } from "vitest";
import styles from "./styles.css?raw";
import appSource from "./App.tsx?raw";

function ruleBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? "";
}

function px(css: string, property: string): number {
  const match = css.match(new RegExp(`${property}:\\s*(-?[\\d.]+)px`));
  return match ? Number(match[1]) : Number.NaN;
}

describe("左侧菜单与 Arco Target B 样式", () => {
  it("菜单项度量与 Arco Design Pro 2.0 规范一致（40px 行高、8px 间距、4px 圆角 token）", () => {
    const item = ruleBlock(styles, ".rq-nav-menu .arco-menu-item");
    expect(item).toContain("height: 40px");
    expect(item).toContain("border-radius: var(--rq-radius-sm)");
    expect(styles).toMatch(/--rq-radius-sm:\s*var\(--border-radius-medium\)/);

    const link = ruleBlock(styles, ".nav-item-link");
    expect(link).toContain("display: flex");
    expect(link).toContain("align-items: center");
    expect(link).toContain("gap: 8px");
  });

  it("图标 16px、默认 text-3 语义色、悬停与激活用主色", () => {
    const icon = ruleBlock(styles, ".nav-item-icon");
    expect(icon).toContain("width: 16px");
    expect(icon).toContain("height: 16px");
    expect(icon).toContain("flex: none");
    expect(icon).toContain("color: var(--color-text-3)");

    expect(styles).toMatch(/\.rq-nav-menu \.arco-menu-selected \.nav-item-icon\s*\{[^}]*color:\s*rgb\(var\(--primary-6\)\)/);

    const hover = ruleBlock(styles, ".rq-nav-menu .arco-menu-item:hover");
    expect(hover).toContain("background: var(--color-fill-2)");
  });

  it("标签单行省略：nowrap + ellipsis + 可收缩，不允许折行", () => {
    const label = ruleBlock(styles, ".nav-item-label");
    expect(label).toContain("min-width: 0");
    expect(label).toContain("overflow: hidden");
    expect(label).toContain("white-space: nowrap");
    expect(label).toContain("text-overflow: ellipsis");
    expect(label).toMatch(/flex:\s*1 1 (auto|0)/);
  });

  it("侧栏 220px 下标签仍有 120px 以上单行空间（长标题靠省略号截断）", () => {
    const sidebar = ruleBlock(styles, ".sidebar");
    const item = ruleBlock(styles, ".rq-nav-menu .arco-menu-item");
    const link = ruleBlock(styles, ".nav-item-link");
    const icon = ruleBlock(styles, ".nav-item-icon");

    const horizontalPadding = (block: string) => {
      const shorthand = /padding:\s*([^;]+);/.exec(block);
      if (!shorthand) return Number.NaN;
      const tokens = shorthand[1].trim().replace(/calc\([^)]+\)/g, "0").split(/\s+/);
      const parts = tokens.map((value) => (value === "0" ? 0 : Number.parseFloat(value)));
      if (parts.some((value) => !Number.isFinite(value))) return Number.NaN;
      if (parts.length === 1) return parts[0] * 2;
      if (parts.length <= 3) return parts[1] * 2;
      return parts[1] + parts[3];
    };

    const sidebarPadding = horizontalPadding(sidebar);
    const itemPadding = horizontalPadding(item);
    const gap = px(link, "gap");
    const iconWidth = px(icon, "width");

    expect([sidebarPadding, itemPadding, gap, iconWidth].every(Number.isFinite)).toBe(true);
    const labelBox = 220 - sidebarPadding - itemPadding - gap - iconWidth;
    expect(labelBox).toBeGreaterThanOrEqual(120);
    expect(labelBox / 14).toBeGreaterThanOrEqual(6);
  });

  it("遵循 Arco Design Target B 样式约束（无硬编码 hex、无 html[data-theme] 覆盖、无 !important、--rq-* 声明在 body 而非 :root）", () => {
    expect(styles).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(styles).not.toMatch(/html\[data-theme=/);
    expect(styles).not.toMatch(/!important/);
    // Arco Design 将 --color-* / --primary-* / --border-radius-* 声明在 body 上，不能在 :root 中引用。
    expect(styles).not.toMatch(/:root\s*\{[^}]*var\(--(?:color-|primary-|border-radius-)/);
    const body = ruleBlock(styles, "body");
    expect(body).toContain("--rq-surface: var(--color-bg-2)");
    expect(body).toContain("--rq-border: var(--color-border-2)");
    expect(body).toContain("--rq-primary: rgb(var(--primary-6))");
    expect(body).toContain("--rq-radius-sm: var(--border-radius-medium)");
    expect(body).toContain("background: var(--color-fill-2)");
    expect(styles).toMatch(/body\[arco-theme="dark"\]\s*\{\s*background:\s*var\(--color-bg-1\);\s*\}/);
    expect(ruleBlock(styles, ".arco-btn")).toContain("display: inline-flex");
    // 窄屏（1000px）表格不撑破内容区：外层只做宽度约束，横向滚动交给表格自身的滚动容器。
    expect(styles).toMatch(/\.table-scroll\s*\{[^}]*max-width:\s*100%/);
    expect(styles).toMatch(/\.table-scroll\s*\{[^}]*min-width:\s*0/);
  });
});

// 「控件压字 / 文字被裁切」回归：这些样式都在真实页面上出过问题，用静态断言锁住。
describe("控件压字与文字裁切回归", () => {
  function paddingLeftOf(block: string): number {
    const shorthand = /padding:\s*([^;]+);/.exec(block);
    expect(shorthand).not.toBeNull();
    const parts = shorthand![1].trim().split(/\s+/).map((value) => Number.parseFloat(value));
    // 4 值简写：上 右 下 左
    expect(parts).toHaveLength(4);
    return parts[3];
  }

  it("详情页折叠头给 Arco 绝对定位箭头留位（左内边距 ≥ 32px）", () => {
    // Arco 把展开箭头绝对定位在 left:13px、宽 14px；头部若用简写 padding 把左内边距压回 12px，箭头会压住第一个字。
    const header = ruleBlock(styles, ".req-pipeline-collapse .arco-collapse-item-header");
    expect(paddingLeftOf(header)).toBeGreaterThanOrEqual(32);
  });

  it("看板 KPI 说明最多两行、按分隔符断行，不再单行省略裁掉数字", () => {
    const hint = ruleBlock(styles, ".todo-hint");
    expect(hint).toContain("-webkit-line-clamp: 2");
    expect(hint).toContain("word-break: keep-all");
    expect(hint).not.toContain("text-overflow: ellipsis");
    expect(hint).not.toContain("white-space: nowrap");
  });

  it("总览 KPI 使用 ArcoGrid 响应式断点（窄屏自动切两列/单列，避免 4 列挤爆标题）", () => {
    expect(appSource).toMatch(/<ArcoGrid\.Col key=\{item\.key\} xs=\{24\} sm=\{12\} xl=\{6\}>/);
  });

  it("优先级卡片说明允许换行，不截成「无评…」", () => {
    const caption = ruleBlock(styles, ".priority-grade-head .rq-caption");
    expect(caption).toContain("white-space: normal");
    expect(caption).not.toContain("text-overflow: ellipsis");
  });

  it("描述列表里的长链接可断行（否则 3 列表格会把窄容器的整列顶出去）", () => {
    // Arco Descriptions 是 table-layout:auto + width:100%：值里出现不可断行的长串（如 TB 链接）时，
    // 表格按 min-content 撑到比容器宽，右侧整列被上层 overflow 裁掉。
    expect(ruleBlock(styles, ".arco-descriptions-item-value")).toContain("overflow-wrap: anywhere");
  });

  it("表格横向滚动条对所有 Arco 表格生效（暗色下不露出系统白色滚动条）", () => {
    // 必须是不带 .table-scroll 前缀的顶层规则：只给需求列表那种包了 .table-scroll 的表格上色时，
    // 总览「需求流转情况」等表格会退回系统滚动条，暗色下就是一条白色横条。
    const scroller = ruleBlock(styles, ".arco-table-content-inner");
    expect(scroller).toContain("scrollbar-width: thin");
    expect(scroller).toContain("scrollbar-color: var(--color-fill-4) transparent");
    expect(ruleBlock(styles, ".arco-table-content-inner::-webkit-scrollbar-thumb")).toContain("var(--color-fill-4)");
  });
});
