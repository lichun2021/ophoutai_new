import { sql } from '../db';
import {
  TODAY_RECHARGE_REWARD_CATEGORY,
  getBeijingDayRange,
  type WelfareClaimRecord,
  type WelfarePackageRecord
} from '../utils/rechargeWelfare';

export interface VerifiedCharacterRow {
  id: number;
  uuid: string;
  subuser_id: number;
  server_id: number;
  character_name: string;
  character_level: number;
  server_name: string;
}

let tableReadyPromise: Promise<void> | null = null;

export const ensureRechargeWelfareTable = async (): Promise<void> => {
  if (!tableReadyPromise) {
    tableReadyPromise = (async () => {
      const tables = await sql({ query: "SHOW TABLES LIKE 'RechargeWelfareClaims'" });
      if (Array.isArray(tables) && tables.length) return;
      await sql({
        query: `
          CREATE TABLE IF NOT EXISTS RechargeWelfareClaims (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL COMMENT '主账号ID',
            subuser_id INT NOT NULL COMMENT '子账号ID',
            server_id INT NOT NULL COMMENT '区服ID',
            role_uuid VARCHAR(100) NOT NULL COMMENT '角色UUID',
            role_name VARCHAR(128) NOT NULL DEFAULT '' COMMENT '角色名称快照',
            claim_date DATE NOT NULL COMMENT '领取日期(北京时间 YYYY-MM-DD)',
            tier_amount DECIMAL(10,2) NOT NULL COMMENT '档位门槛(对应ExternalGiftPackages.price_real_money，单位：元)',
            today_spend DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '领取时账号当日现金消费总额(元)',
            package_id INT NOT NULL COMMENT '领取的礼包ID',
            package_code VARCHAR(100) NOT NULL COMMENT '礼包代码快照',
            package_name VARCHAR(200) NOT NULL COMMENT '礼包名称快照',
            gift_items JSON NOT NULL COMMENT '发放物品快照',
            purchase_record_id INT DEFAULT NULL COMMENT '关联GiftPackagePurchaseRecords.id',
            delivery_status ENUM('pending','sent','success','failed') NOT NULL DEFAULT 'pending' COMMENT '游戏内发放状态',
            delivery_message VARCHAR(500) NOT NULL DEFAULT '' COMMENT '发放结果说明',
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY uniq_user_date_tier (user_id, claim_date, tier_amount),
            KEY idx_user_date (user_id, claim_date),
            KEY idx_role_date (subuser_id, server_id, role_uuid, claim_date),
            KEY idx_package_id (package_id)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='玩家每日充值福利领取记录(同账号同日同档位限领一次，自选收货角色)'
        `
      });
    })().catch((err) => {
      tableReadyPromise = null;
      throw err;
    });
  }
  await tableReadyPromise;
};

// 查询并校验收货角色归属（主账号 + 子账号 + 区服 + 角色UUID）
export const getVerifiedUserCharacter = async (
  userId: number,
  roleUuid: string,
  serverId: number
): Promise<VerifiedCharacterRow | null> => {
  const rows = await sql({
    query: `
      SELECT gc.id, gc.uuid, gc.subuser_id, gc.server_id, gc.character_name, gc.character_level, gc.server_name
      FROM GameCharacters gc
      INNER JOIN SubUsers su ON su.id = gc.subuser_id
      WHERE gc.user_id = ?
        AND su.parent_user_id = ?
        AND gc.uuid = ?
        AND gc.server_id = ?
      LIMIT 1
    `,
    values: [userId, userId, roleUuid, serverId]
  }) as VerifiedCharacterRow[];

  return rows.length > 0 ? rows[0] : null;
};

// 获取主账号当日实际现金消费/充值总额（单位：元，统计微信/支付宝/Steam等真实人民币已支付订单，不含平台币消费和月卡/签到赠送）
export const getUserTodayCashSpend = async (
  userId: number,
  claimDate: string
): Promise<number> => {
  const { start, end } = getBeijingDayRange(claimDate);
  const rows = await sql({
    query: `
      SELECT COALESCE(SUM(pr.amount), 0) AS total_cash
      FROM PaymentRecords pr
      WHERE pr.user_id = ?
        AND pr.payment_status IN (3, 4)
        AND pr.amount > 0
        AND (
          pr.payment_way IS NULL
          OR pr.payment_way = ''
          OR (
            pr.payment_way NOT LIKE '%平台币%'
            AND pr.payment_way NOT LIKE '%月卡%'
            AND pr.payment_way NOT LIKE '%签到%'
          )
        )
        AND pr.created_at >= ?
        AND pr.created_at < ?
    `,
    values: [userId, start, end]
  }) as Array<{ total_cash: number | string }>;

  const total = Number(rows[0]?.total_cash || 0);
  return Number.isFinite(total) && total > 0 ? Math.round(total * 100) / 100 : 0;
};

// 获取所有启用且在有效期内的“今天充值奖励”礼包
export const getActiveTodayRechargeRewardPackages = async (): Promise<WelfarePackageRecord[]> => {
  const rows = await sql({
    query: `
      SELECT * FROM ExternalGiftPackages
      WHERE is_active = 1
        AND category = ?
        AND price_real_money > 0
        AND (start_time IS NULL OR start_time <= NOW())
        AND (end_time IS NULL OR end_time >= NOW())
      ORDER BY price_real_money ASC, sort_order DESC, id ASC
    `,
    values: [TODAY_RECHARGE_REWARD_CATEGORY]
  }) as WelfarePackageRecord[];

  return rows;
};

// 查询主账号当日已领取的充值福利记录
export const getUserClaimsForDate = async (
  userId: number,
  claimDate: string
): Promise<WelfareClaimRecord[]> => {
  await ensureRechargeWelfareTable();
  const rows = await sql({
    query: `
      SELECT id, tier_amount, package_id, package_code, package_name, server_id, role_uuid, role_name, delivery_status, created_at
      FROM RechargeWelfareClaims
      WHERE user_id = ?
        AND claim_date = ?
        AND delivery_status IN ('pending', 'sent', 'success')
      ORDER BY tier_amount ASC, id ASC
    `,
    values: [userId, claimDate]
  }) as WelfareClaimRecord[];

  return rows;
};

// 查询主账号指定档位当日是否已存在领取记录
export const getUserTierClaimForDate = async (
  userId: number,
  claimDate: string,
  tierAmount: number
): Promise<WelfareClaimRecord | null> => {
  await ensureRechargeWelfareTable();
  const rows = await sql({
    query: `
      SELECT id, tier_amount, package_id, package_code, package_name, server_id, role_uuid, role_name, delivery_status, created_at
      FROM RechargeWelfareClaims
      WHERE user_id = ?
        AND claim_date = ?
        AND tier_amount = ?
      LIMIT 1
    `,
    values: [userId, claimDate, tierAmount]
  }) as WelfareClaimRecord[];

  return rows.length > 0 ? rows[0] : null;
};

// 原子占位领取记录（依赖 UNIQUE KEY uniq_user_date_tier 杜绝同一账号同日同档位重复领取或切小号刷领）
export const reserveTierClaim = async (params: {
  userId: number;
  subuserId: number;
  serverId: number;
  roleUuid: string;
  roleName: string;
  claimDate: string;
  tierAmount: number;
  todaySpend: number;
  packageId: number;
  packageCode: string;
  packageName: string;
  giftItems: any;
}): Promise<{ reserved: boolean; duplicate: boolean; claimId?: number }> => {
  await ensureRechargeWelfareTable();
  try {
    const result: any = await sql({
      query: `
        INSERT INTO RechargeWelfareClaims
          (user_id, subuser_id, server_id, role_uuid, role_name, claim_date, tier_amount,
           today_spend, package_id, package_code, package_name, gift_items, delivery_status, delivery_message)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '正在发放到游戏邮箱')
      `,
      values: [
        params.userId,
        params.subuserId,
        params.serverId,
        params.roleUuid,
        params.roleName || '',
        params.claimDate,
        params.tierAmount,
        params.todaySpend,
        params.packageId,
        params.packageCode,
        params.packageName,
        JSON.stringify(params.giftItems)
      ]
    });
    return { reserved: true, duplicate: false, claimId: result.insertId };
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
      return { reserved: false, duplicate: true };
    }
    throw err;
  }
};

export const updateClaimDeliveryResult = async (
  claimId: number,
  params: {
    purchaseRecordId?: number;
    deliveryStatus: 'pending' | 'sent' | 'success' | 'failed';
    deliveryMessage?: string;
  }
): Promise<void> => {
  await sql({
    query: `
      UPDATE RechargeWelfareClaims
      SET purchase_record_id = COALESCE(?, purchase_record_id),
          delivery_status = ?,
          delivery_message = ?
      WHERE id = ?
    `,
    values: [
      params.purchaseRecordId ?? null,
      params.deliveryStatus,
      String(params.deliveryMessage || '').slice(0, 500),
      claimId
    ]
  });
};

// 仅在 IDIP 明确返回非超时失败时释放占位，允许玩家重试或重新选择
export const releaseFailedClaimReservation = async (claimId: number): Promise<void> => {
  await sql({
    query: `DELETE FROM RechargeWelfareClaims WHERE id = ? AND delivery_status = 'pending'`,
    values: [claimId]
  });
};
