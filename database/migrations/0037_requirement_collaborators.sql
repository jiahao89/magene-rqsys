-- 0037: 需求关联参与人（多人，除主责人外的协同人员；支持推送至飞书多维表格多人字段并触发通知）。
ALTER TABLE requirements
  ADD COLUMN IF NOT EXISTS collaborators jsonb NOT NULL DEFAULT '[]'::jsonb;
