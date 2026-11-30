-- 0038: PRD-40 需求平台业务处理状态（7 态，独立于同步/分析/匹配/推送流水线与飞书 Base）。
-- 仅在 RQ-Sys 应用数据库维护，默认 'pending_analysis'（待分析）；不改 processing_state 或触发器。
ALTER TABLE requirements
  ADD COLUMN IF NOT EXISTS work_status text NOT NULL DEFAULT 'pending_analysis',
  ADD COLUMN IF NOT EXISTS work_status_updated_at timestamptz;

ALTER TABLE requirements
  DROP CONSTRAINT IF EXISTS requirements_work_status_check;

ALTER TABLE requirements
  ADD CONSTRAINT requirements_work_status_check
  CHECK (work_status IN (
    'pending_analysis',
    'analyzing',
    'deferred',
    'analysis_done',
    'in_development',
    'dev_done',
    'launched'
  ));

CREATE INDEX IF NOT EXISTS idx_requirements_work_status
  ON requirements (source_config_id, work_status)
  WHERE deleted_at IS NULL AND processing_state = 'active';
