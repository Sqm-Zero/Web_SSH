-- 定时任务表
CREATE TABLE IF NOT EXISTS scheduled_tasks (
  id          BIGINT       NOT NULL AUTO_INCREMENT,
  server_id   INT          NOT NULL COMMENT '关联服务器ID',
  name        VARCHAR(100) NOT NULL COMMENT '任务名称',
  command     TEXT         NOT NULL COMMENT '执行命令',
  cron_expr   VARCHAR(101) NOT NULL COMMENT 'Cron表达式 (6位Spring格式，如 0 */5 * * * *)',
  enabled     TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '是否启用',
  last_run    DATETIME     DEFAULT NULL COMMENT '上次执行时间',
  last_result TEXT         DEFAULT NULL COMMENT '上次执行结果',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_server_id (server_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='定时任务';
