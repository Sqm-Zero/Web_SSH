-- 添加命令历史记录表
-- 日期: 2025-01-XX

CREATE TABLE IF NOT EXISTS `command_history` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `server_id` int NOT NULL COMMENT '服务器ID',
  `command` text NOT NULL COMMENT '执行的命令',
  `session_id` varchar(100) COMMENT '会话ID',
  `executed_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '执行时间',
  `result` text COMMENT '命令结果（可选）',
  PRIMARY KEY (`id`),
  KEY `idx_server_id` (`server_id`),
  KEY `idx_executed_at` (`executed_at`),
  KEY `idx_session_id` (`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='命令历史记录表';

