import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryAuditStorage } from "./storage.js";
import { AuditEventSchema, createAuditEvent, parseAuditEvent, redactSafeDetails } from "./event.js";

test("评分与人群审计的细节键不会被白名单清空", () => {
  // 此前 fromVersion/score/priority/aiVersion/version 不在白名单，评分变更的审计只剩空对象。
  const scoring = redactSafeDetails({ fromVersion: 2, score: 31.5, priority: "P1", aiVersion: 3 });
  assert.deepEqual(scoring, { fromVersion: 2, score: 31.5, priority: "P1", aiVersion: 3 });
  assert.deepEqual(redactSafeDetails({ fromVersion: 1, toVersion: 3, version: 4, scoreVersion: 5, decision: "duplicate" }), { fromVersion: 1, toVersion: 3, version: 4, scoreVersion: 5, decision: "duplicate" });
  // 白名单仍然拦住密钥/联系方式类键
  assert.deepEqual(redactSafeDetails({ apiKey: "k", email: "a@b.c", score: 1 }), { score: 1 });
});

test("PRD-26 聊天抽取审计保留字符数、兜底标记与 AI 填充数", () => {
  // 这三个键在写入前会再过一次白名单；漏登记会让接口测试通过、线上审计却是空对象。
  assert.deepEqual(
    redactSafeDetails({ textLength: 120, fallback: true, aiFilledCount: 3, email: "a@b.c" }),
    { textLength: 120, fallback: true, aiFilledCount: 3 },
  );
});

test("评估修复层的 repairs/model 不会被白名单清空（不含模型输出）", () => {
  assert.deepEqual(
    redactSafeDetails({ version: 3, promptVersion: "rq-assessment-v1", repairs: "trailing_comma,keys", model: "deepseek-flash", content: "模型正文" }),
    { version: 3, promptVersion: "rq-assessment-v1", repairs: "trailing_comma,keys", model: "deepseek-flash" },
  );
});

test("人工重试的 force 标记不会被白名单清空", () => {
  // force 决定这次重试是否真的调用模型；被清掉就无法从审计判断钱花在了哪次重试上。
  assert.deepEqual(
    redactSafeDetails({ sourceVersion: 3, priorAnalysisVersion: 2, analysisStatus: "queued_new_job", force: true }),
    { sourceVersion: 3, priorAnalysisVersion: 2, analysisStatus: "queued_new_job", force: true },
  );
});

test("不变量5：审计事件捕获 actor/entity/result/timestamp（DDL 对齐形状）", () => {
  const event = createAuditEvent({
    actor: "worker:abc",
    action: "stage.succeeded",
    entityType: "run",
    entityId: "123",
    result: "succeeded",
    occurredAt: "2026-01-01T00:00:00.000Z",
    safeDetails: { stage: "pull", attempt: 1 },
  });

  assert.equal(event.actorId, "worker:abc");
  assert.equal(event.eventType, "stage.succeeded");
  assert.equal(event.entityType, "run");
  assert.equal(event.entityId, "123");
  assert.equal(event.result, "succeeded");
  assert.equal(event.occurredAt, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(event.safeDetails, { stage: "pull", attempt: 1 });
});

test("不变量5：result 枚举与 DDL CHECK 对齐（succeeded/failed/denied）", () => {
  assert.equal(
    createAuditEvent({
      actor: "system",
      action: "run.failed",
      entityType: "run",
      entityId: "1",
      result: "failed",
      occurredAt: "2026-01-01T00:00:00.000Z",
    }).result,
    "failed",
  );
  assert.equal(
    createAuditEvent({
      actor: "system",
      action: "source.pushed_to_base",
      entityType: "requirement",
      entityId: "1",
      result: "denied",
      occurredAt: "2026-01-01T00:00:00.000Z",
    }).result,
    "denied",
  );
});

test("source configuration audit actions are part of the controlled event vocabulary", () => {
  assert.equal(AuditEventSchema.safeParse({
    id: "event-1", actorId: "admin-1", eventType: "source.created", entityType: "source_config",
    entityId: "source-1", result: "succeeded", occurredAt: "2026-10-11T00:00:00.000Z", safeDetails: {},
  }).success, true);
  assert.equal(AuditEventSchema.safeParse({
    id: "event-2", actorId: "admin-1", eventType: "source.config_updated", entityType: "source_config",
    entityId: "source-1", result: "succeeded", occurredAt: "2026-10-11T00:00:00.000Z", safeDetails: {},
  }).success, true);
});

test("不变量5：禁止字段被脱敏（密钥/联系方式/原始载荷）", () => {
  const redacted = redactSafeDetails({
    sourceProjectId: "proj-1",
    apiKey: "sk-should-not-appear",
    secret: "s3cr3t",
    accessToken: "tok-123",
    password: "hunter2",
    email: "pm@example.com",
    phone: "13800000000",
    openId: "ou_123",
    payload: { raw: "provider response" },
    responseBody: "{...}",
    stage: "pull",
  });

  assert.equal(redacted["sourceProjectId"], "proj-1");
  assert.equal(redacted["stage"], "pull");
  // 禁止字段全部移除
  assert.equal(redacted["apiKey"], undefined);
  assert.equal(redacted["secret"], undefined);
  assert.equal(redacted["accessToken"], undefined);
  assert.equal(redacted["password"], undefined);
  assert.equal(redacted["email"], undefined);
  assert.equal(redacted["phone"], undefined);
  assert.equal(redacted["openId"], undefined);
  assert.equal(redacted["payload"], undefined);
  assert.equal(redacted["responseBody"], undefined);
});

test("不变量5：白名单外的字段被丢弃，嵌套结构被丢弃", () => {
  const redacted = redactSafeDetails({
    stage: "pull",
    unknownField: "whatever",
    nested: { deep: { deeper: "value" } },
    durationMs: 123,
  });
  assert.equal(redacted["stage"], "pull");
  assert.equal(redacted["durationMs"], 123);
  assert.equal(redacted["unknownField"], undefined);
  assert.equal(redacted["nested"], undefined);
});

test("不变量5：全部字段被脱敏后 safeDetails 为空对象", () => {
  assert.deepEqual(redactSafeDetails({ apiKey: "sk-x", token: "t" }), {});
  assert.deepEqual(redactSafeDetails(undefined), {});
});

test("不变量5：createAuditEvent 内部自动脱敏", () => {
  const event = createAuditEvent({
    actor: "system",
    action: "run.failed",
    entityType: "run",
    entityId: "456",
    result: "failed",
    occurredAt: "2026-01-01T00:00:00.000Z",
    safeDetails: {
      stage: "analysis",
      errorClass: "provider_5xx",
      attempt: 2,
      apiKey: "sk-leak-attempt", // 必须被移除
    },
  });
  assert.equal(event.safeDetails["stage"], "analysis");
  assert.equal(event.safeDetails["errorClass"], "provider_5xx");
  assert.equal(event.safeDetails["apiKey"], undefined);
});

test("不变量5：审计存储追加只读，按实体查询按时间排序", async () => {
  const storage = new InMemoryAuditStorage();
  await storage.append(
    createAuditEvent({
      actor: "worker:a",
      action: "run.claimed",
      entityType: "run",
      entityId: "1",
      result: "succeeded",
      occurredAt: "2026-01-01T00:00:01.000Z",
    }),
  );
  await storage.append(
    createAuditEvent({
      actor: "worker:a",
      action: "run.succeeded",
      entityType: "run",
      entityId: "1",
      result: "succeeded",
      occurredAt: "2026-01-01T00:00:03.000Z",
    }),
  );
  await storage.append(
    createAuditEvent({
      actor: "system",
      action: "stage.failed",
      entityType: "run",
      entityId: "2",
      result: "failed",
      occurredAt: "2026-01-01T00:00:02.000Z",
    }),
  );

  const run1 = await storage.findByEntity("run", "1");
  assert.equal(run1.length, 2);
  assert.equal(run1[0]?.eventType, "run.claimed");
  assert.equal(run1[1]?.eventType, "run.succeeded");

  const run2 = await storage.findByEntity("run", "2");
  assert.equal(run2.length, 1);
  assert.equal(run2[0]?.result, "failed");
});

test("不变量5：非法事件被 schema 拒绝", () => {
  assert.throws(() =>
    createAuditEvent({
      actor: "",
      action: "run.claimed",
      entityType: "run",
      entityId: "1",
      result: "succeeded",
      occurredAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  assert.throws(() =>
    createAuditEvent({
      actor: "worker:a",
      action: "unknown.action" as never,
      entityType: "run",
      entityId: "1",
      result: "succeeded",
      occurredAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  assert.throws(() =>
    createAuditEvent({
      actor: "worker:a",
      action: "run.claimed",
      entityType: "run",
      entityId: "1",
      result: "skipped" as never, // 非 DDL 枚举值
      occurredAt: "2026-01-01T00:00:00.000Z",
    }),
  );
});

test("优先级覆盖、补充上下文、重复撤销与手工/Kano 审计键不会被白名单清空", () => {
  assert.deepEqual(
    redactSafeDetails({
      cleared: true,
      at: "2026-11-26T00:00:00.000Z",
      previous: "suppressed_duplicate",
      substantive: true,
      runVersion: 2,
      evidenceVersion: 4,
      assessmentVersion: 3,
      secret: "drop-me",
    }),
    {
      cleared: true,
      at: "2026-11-26T00:00:00.000Z",
      previous: "suppressed_duplicate",
      substantive: true,
      runVersion: 2,
      evidenceVersion: 4,
      assessmentVersion: 3,
    },
  );
});

test("评估修复事件在审计 action 白名单内且能通过 schema 校验", () => {
  const event = createAuditEvent({
    actor: "actor-1",
    action: "assessment.output_repaired",
    entityType: "requirement",
    entityId: "11111111-1111-4111-8111-111111111111",
    result: "succeeded",
    occurredAt: "2026-11-25T00:00:00.000Z",
    safeDetails: { version: 2, promptVersion: "rq-assessment-v1", repairs: "keys", model: "deepseek-flash" },
  });
  assert.equal(event.eventType, "assessment.output_repaired");
  assert.deepEqual(parseAuditEvent(event).safeDetails, { version: 2, promptVersion: "rq-assessment-v1", repairs: "keys", model: "deepseek-flash" });
});

test("协作人变更与评分规则回滚事件在白名单内且保留 count/fromVersion/toVersion", () => {
  const collabEvent = createAuditEvent({
    actor: "actor-1",
    action: "requirement.collaborators_updated",
    entityType: "requirement",
    entityId: "11111111-1111-4111-8111-111111111111",
    result: "succeeded",
    occurredAt: "2026-12-03T00:00:00.000Z",
    safeDetails: { sourceVersion: 2, count: 3 },
  });
  assert.deepEqual(parseAuditEvent(collabEvent).safeDetails, { sourceVersion: 2, count: 3 });

  const rollbackEvent = createAuditEvent({
    actor: "actor-1",
    action: "priority_rule.rolled_back",
    entityType: "priority_rule",
    entityId: "22222222-2222-4222-8222-222222222222",
    result: "succeeded",
    occurredAt: "2026-12-03T00:00:00.000Z",
    safeDetails: { fromVersion: 4, toVersion: 3 },
  });
  assert.deepEqual(parseAuditEvent(rollbackEvent).safeDetails, { fromVersion: 4, toVersion: 3 });
});
