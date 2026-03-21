-- 添加服务器标签字段
-- 执行前请确认已连接到 web_ssh 数据库
ALTER TABLE servers ADD COLUMN tags VARCHAR(500) DEFAULT NULL COMMENT '标签，逗号分隔，如 "生产,web"';
