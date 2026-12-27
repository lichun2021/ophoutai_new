-- WAO 封号原因与剩余时长提示：数据库增量迁移（幂等）
-- 1. 主用户表 users 增加封号原因和到期时间戳(毫秒)
--    ban_until: NULL 或 0 表示永久封禁；> 0 表示到期毫秒时间戳，到期后下次登录自动解封

SET @has_ban_reason = (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND LOWER(TABLE_NAME) = 'users'
    AND COLUMN_NAME = 'ban_reason'
);
SET @sql_add_ban_reason = IF(
  @has_ban_reason = 0,
  "ALTER TABLE `users` ADD COLUMN `ban_reason` varchar(500) NULL DEFAULT NULL COMMENT '封号原因' AFTER `status`",
  'SELECT 1'
);
PREPARE stmt FROM @sql_add_ban_reason;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_ban_until = (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND LOWER(TABLE_NAME) = 'users'
    AND COLUMN_NAME = 'ban_until'
);
SET @sql_add_ban_until = IF(
  @has_ban_until = 0,
  "ALTER TABLE `users` ADD COLUMN `ban_until` bigint NULL DEFAULT NULL COMMENT '封号到期时间戳(毫秒)，NULL或0表示永久' AFTER `ban_reason`",
  'SELECT 1'
);
PREPARE stmt FROM @sql_add_ban_until;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2. 游戏角色 GM 封号状态表（参照 player_mute_status，不依赖游戏服库直连）
CREATE TABLE IF NOT EXISTS `player_ban_status` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `server` varchar(64) NOT NULL COMMENT '区服标识(标准化后如10005)',
  `player_id` varchar(64) NOT NULL COMMENT '游戏内玩家UUID/ID',
  `open_id` varchar(128) NOT NULL COMMENT '平台openId',
  `platform` varchar(16) NOT NULL DEFAULT '' COMMENT '平台 android/ios',
  `ban_until` bigint NOT NULL DEFAULT '0' COMMENT '封号到期时间戳(毫秒)，0=永久',
  `reason` varchar(500) NOT NULL DEFAULT '' COMMENT '封号原因',
  `banned_by` bigint DEFAULT NULL COMMENT '操作管理员ID',
  `banned_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '封号时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_server_player` (`server`,`player_id`),
  KEY `idx_player_id` (`player_id`),
  KEY `idx_open_id` (`open_id`),
  KEY `idx_ban_until` (`ban_until`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家角色封号状态表';
