// 优先级规则：确定性解释已发布的规则 JSON，从 U/M/S/C 建议计算优先级。
// 规则 JSON 契约（priority_rule_versions.rules）：
// {
//   scoring: { user: { <建议取值>: number }, market: {...}, business: {...}, technology: {...} },
//   thresholds: { p0: number; p1: number; p2: number }
// }
// 评分映射必须表达"已批准的 U/M/S/C 评分"——分数来自规则数据本身，代码不发明公式；
// 禁止把证据是否缺失（missing_evidence）计数为业务优先级分数（工单 13）。
// thresholds 把四维分数总和映射到 P0–P3（score >= p0 → P0；>= p1 → P1；>= p2 → P2；否则 P3）。
// 以下任一情况规则不得用于计算（buildPriorityRule 返回 null，优先级保持为空）：
//   1. 缺少 scoring 表或 thresholds；
//   2. 校准证据（validationEvidence）为空——未校准的规则不产生伪精确优先级；
//   3. 建议取值不在评分映射中（宁缺毋滥，不做默认值）。

import type { AnalysisPriorityRule, ValidatedAnalysis } from "./contract.js";
import type { PriorityLevel, PriorityRuleVersionRecord } from "../domain/persistence.js";
import { SCORING_FORMULA_TEXT, computeUmcScore, computeUmcScoreWithThresholds, type PriorityThresholds, type ScoringInputs } from "./scoring.js";
import { TRIAGE_V4_DEFAULT_THRESHOLDS, TRIAGE_V4_FORMULA_TEXT, TRIAGE_V4_FORMULA_TYPE, computeTriageScore } from "./scoring-v4.js";

type ScoringMap = Record<string, number>;
type RulePayload = {
  formulaType?: string;
  scoring?: Partial<Record<"user" | "market" | "business" | "technology", ScoringMap>>;
  thresholds?: { p0?: unknown; p1?: unknown; p2?: unknown };
  quarterlyFocus?: unknown;
};

function normalizeQuarterlyFocus(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 5);
}

// 从校验后的 U/M/S/C 建议提取各维建议取值（评分映射的查找键）。
export function recommendationValues(result: ValidatedAnalysis): { user: string; market: string; business: string; technology: string } | null {
  if (!result.recommendations) return null;
  return {
    user: result.recommendations.user.recommendation,
    market: result.recommendations.market.recommendation,
    business: result.recommendations.business.recommendation,
    technology: result.recommendations.technology.recommendation,
  };
}

// 已发布规则版本 → AnalysisPriorityRule；规则契约不完整或未经校准时返回 null（优先级留空）。
export function buildPriorityRule(record: PriorityRuleVersionRecord): AnalysisPriorityRule | null {
  const rules = record.rules as RulePayload | null;
  if (rules?.formulaType === TRIAGE_V4_FORMULA_TYPE) {
    const t = rules.thresholds;
    const p0 = typeof t?.p0 === "number" ? t.p0 : TRIAGE_V4_DEFAULT_THRESHOLDS.p0;
    const p1 = typeof t?.p1 === "number" ? t.p1 : TRIAGE_V4_DEFAULT_THRESHOLDS.p1;
    const p2 = typeof t?.p2 === "number" ? t.p2 : TRIAGE_V4_DEFAULT_THRESHOLDS.p2;
    if (![p0, p1, p2].every((value) => Number.isFinite(value) && value >= 0 && value <= 100)) return null;
    if (!(p0 >= p1 && p1 >= p2)) return null;
    const thresholds: PriorityThresholds = { p0, p1, p2 };
    const quarterlyFocus = normalizeQuarterlyFocus(rules.quarterlyFocus);
    return {
      id: record.id,
      version: record.version,
      formulaType: TRIAGE_V4_FORMULA_TYPE,
      quarterlyFocus,
      compute: () => null,
      computeTriageScore: (input) => computeTriageScore(input, thresholds),
    };
  }
  if (rules?.formulaType === "umsc_weighted_v2") {
    const thresholds = rules.thresholds;
    if (!Array.isArray(record.validationEvidence) || record.validationEvidence.length === 0) return null;
    if (!thresholds || thresholds.p0 !== 45 || thresholds.p1 !== 25 || thresholds.p2 !== 10) return null;
    return {
      id: record.id,
      version: record.version,
      formulaType: "umsc_weighted_v2",
      compute: () => null,
      computeScore: (inputs: ScoringInputs, alpha: number) => computeUmcScore(inputs, alpha),
    };
  }
  if (rules?.formulaType === "umsc_weighted_v3") {
    if (!Array.isArray(record.validationEvidence) || record.validationEvidence.length === 0) return null;
    const t = rules.thresholds;
    const p0 = typeof t?.p0 === "number" ? t.p0 : undefined;
    const p1 = typeof t?.p1 === "number" ? t.p1 : undefined;
    const p2 = typeof t?.p2 === "number" ? t.p2 : undefined;
    if (p0 === undefined || p1 === undefined || p2 === undefined) return null;
    if (![p0, p1, p2].every((value) => Number.isFinite(value) && value >= 0)) return null;
    if (!(p0 >= p1 && p1 >= p2)) return null;
    const thresholds: PriorityThresholds = { p0, p1, p2 };
    return {
      id: record.id,
      version: record.version,
      formulaType: "umsc_weighted_v3",
      compute: () => null,
      computeScore: (inputs: ScoringInputs, alpha: number) => computeUmcScoreWithThresholds(inputs, alpha, thresholds),
    };
  }
  const scoring = rules?.scoring;
  const thresholds = rules?.thresholds;
  if (!scoring || !thresholds) return null;
  // 校准证据：规则必须携带非空的校准证据才可用于计算。
  if (!Array.isArray(record.validationEvidence) || record.validationEvidence.length === 0) return null;
  const dimensions = ["user", "market", "business", "technology"] as const;
  const maps: Partial<Record<(typeof dimensions)[number], ScoringMap>> = {};
  for (const dimension of dimensions) {
    const map = scoring[dimension];
    if (!map || typeof map !== "object") return null;
    const entries = Object.entries(map);
    if (entries.length === 0) return null;
    const validated: ScoringMap = {};
    for (const [value, score] of entries) {
      if (typeof value !== "string" || value.length === 0) return null;
      if (typeof score !== "number" || !Number.isFinite(score)) return null;
      validated[value] = score;
    }
    maps[dimension] = validated;
  }
  const p0 = typeof thresholds.p0 === "number" ? thresholds.p0 : undefined;
  const p1 = typeof thresholds.p1 === "number" ? thresholds.p1 : undefined;
  const p2 = typeof thresholds.p2 === "number" ? thresholds.p2 : undefined;
  if (p0 === undefined || p1 === undefined || p2 === undefined) return null;
  if (!(p0 >= p1 && p1 >= p2)) return null;
  const userMap = maps.user!, marketMap = maps.market!, businessMap = maps.business!, technologyMap = maps.technology!;
  const dimensionScore = (map: ScoringMap, value: string): number | null => {
    if (!Object.hasOwn(map, value)) return null;
    const score = map[value];
    return typeof score === "number" ? score : null;
  };
  return {
    id: record.id,
    version: record.version,
    compute: (values): PriorityLevel | null => {
      const user = dimensionScore(userMap, values.user);
      const market = dimensionScore(marketMap, values.market);
      const business = dimensionScore(businessMap, values.business);
      const technology = dimensionScore(technologyMap, values.technology);
      if (user === null || market === null || business === null || technology === null) return null;
      const total = user + market + business + technology;
      return total >= p0 ? "P0" : total >= p1 ? "P1" : total >= p2 ? "P2" : "P3";
    },
  };
}

/** 已发布 v3 / v4 规则的分位阈值；v2/旧规则返回 null（调用方回落到固定阈值展示）。 */
export function priorityRuleThresholds(record: PriorityRuleVersionRecord | null | undefined): PriorityThresholds | null {
  const rules = record?.rules as RulePayload | null;
  if (rules?.formulaType !== "umsc_weighted_v3" && rules?.formulaType !== TRIAGE_V4_FORMULA_TYPE) return null;
  const t = rules.thresholds;
  const p0 = typeof t?.p0 === "number" ? t.p0 : undefined;
  const p1 = typeof t?.p1 === "number" ? t.p1 : undefined;
  const p2 = typeof t?.p2 === "number" ? t.p2 : undefined;
  if (p0 === undefined || p1 === undefined || p2 === undefined) return null;
  if (!(p0 >= p1 && p1 >= p2)) return null;
  return { p0, p1, p2 };
}

export function priorityRuleFormulaText(record: PriorityRuleVersionRecord | null | undefined): string {
  const rules = record?.rules as RulePayload | null;
  return rules?.formulaType === TRIAGE_V4_FORMULA_TYPE ? TRIAGE_V4_FORMULA_TEXT : SCORING_FORMULA_TEXT;
}
