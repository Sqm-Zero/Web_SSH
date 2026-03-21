-- 添加SSH密钥认证支持
-- 日期: 2025-01-XX

ALTER TABLE `servers` 
ADD COLUMN `auth_type` VARCHAR(20) DEFAULT 'password' COMMENT '认证类型: password, key' AFTER `password`,
ADD COLUMN `private_key` TEXT COMMENT 'SSH私钥 (用于密钥认证)' AFTER `auth_type`,
ADD COLUMN `passphrase` VARCHAR(500) COMMENT '私钥密码 (可选)' AFTER `private_key`;

-- 更新现有记录的认证类型
UPDATE `servers` SET `auth_type` = 'password' WHERE `auth_type` IS NULL;

