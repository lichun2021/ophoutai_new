-- 已有权益表先执行此升级，再发布周卡。新值追加到末尾，保留原有 ENUM 序号。
ALTER TABLE MonthlyCards
    MODIFY card_type ENUM('monthly','lifetime','weekly') NOT NULL COMMENT 'monthly=月卡 lifetime=终身卡 weekly=周卡';
