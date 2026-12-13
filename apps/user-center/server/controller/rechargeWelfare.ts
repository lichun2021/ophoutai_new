import { defineEventHandler, getQuery, readBody, type H3Event } from 'h3';
import { requireAuth } from '@quantum/shared/server/utils/jwt';
import { sql } from '../db';
import * as UserModel from '../model/user';
import * as GameServersModel from '../model/gameServers';
import * as ExternalGiftPackageModel from '../model/externalGiftPackage';
import * as RechargeWelfareModel from '../model/rechargeWelfare';
import { getItemName } from '../utils/itemConfig';
import {
  buildWelfareTiers,
  getBeijingDateString,
  parsePackageGiftItems,
  validateWelfareClaimEligibility
} from '../utils/rechargeWelfare';

// GET /api/client/recharge-welfare/status
export const getRechargeWelfareStatus = defineEventHandler(async (event: H3Event) => {
  try {
    const { userId } = await requireAuth(event);
    const query = getQuery(event);

    const user = await UserModel.findById(userId);
    if (!user) {
      return { code: 404, message: '用户不存在' };
    }

    // 获取当前账号全部角色（主账号与子账号双重归属校验）
    const rawCharacters = await sql({
      query: `
        SELECT gc.id, gc.uuid, gc.subuser_id, gc.server_id, gc.character_name, gc.character_level, gc.server_name, gc.last_login_at
        FROM GameCharacters gc
        INNER JOIN SubUsers su ON su.id = gc.subuser_id
        WHERE gc.user_id = ? AND su.parent_user_id = ?
        ORDER BY gc.created_at DESC
      `,
      values: [userId, userId]
    }) as any[];

    const uniqueServerIds = [...new Set(rawCharacters.map(c => Number(c.server_id)).filter(Boolean))];
    const serverNameMap: Record<number, string> = {};
    await Promise.all(uniqueServerIds.map(async (sid) => {
      const gs = await GameServersModel.getByServerId(sid);
      if (gs?.name) serverNameMap[sid] = gs.name;
    }));

    const characters = rawCharacters.map(c => ({
      id: c.id,
      uuid: String(c.uuid),
      subuser_id: Number(c.subuser_id),
      server_id: Number(c.server_id),
      character_name: c.character_name || c.uuid,
      character_level: c.character_level || 0,
      server_name: serverNameMap[Number(c.server_id)] || c.server_name || `区服 ${c.server_id}`,
      last_login_at: c.last_login_at
    }));

    const requestedUuid = String(query.character_uuid || '').trim();
    const requestedServerId = query.server_id !== undefined && query.server_id !== ''
      ? Number(query.server_id)
      : null;

    let selectedCharacter: (typeof characters)[number] | null = null;
    if (requestedUuid && requestedServerId && Number.isSafeInteger(requestedServerId) && requestedServerId > 0) {
      selectedCharacter = characters.find(
        c => c.uuid === requestedUuid && c.server_id === requestedServerId
      ) || null;
      if (!selectedCharacter) {
        return { code: 400, message: '所选角色不存在或不属于当前账号' };
      }
    } else if (!requestedUuid && characters.length === 1) {
      selectedCharacter = characters[0];
    }

    const claimDate = getBeijingDateString();
    const packages = await RechargeWelfareModel.getActiveTodayRechargeRewardPackages();

    let todaySpend = 0;
    let claims: any[] = [];
    if (selectedCharacter) {
      [todaySpend, claims] = await Promise.all([
        RechargeWelfareModel.getRoleTodayPlatformCoinSpend(
          userId,
          selectedCharacter.subuser_id,
          selectedCharacter.server_id,
          selectedCharacter.uuid,
          claimDate
        ),
        RechargeWelfareModel.getRoleClaimsForDate(
          selectedCharacter.subuser_id,
          selectedCharacter.server_id,
          selectedCharacter.uuid,
          claimDate
        )
      ]);
    }

    const { tiers, summary } = buildWelfareTiers(
      packages,
      todaySpend,
      claims,
      (itemId) => getItemName(itemId)
    );

    return {
      code: 200,
      data: {
        claim_date: claimDate,
        characters,
        selected_character: selectedCharacter,
        today_spend: todaySpend,
        tiers,
        summary
      },
      message: '获取充值福利状态成功'
    };
  } catch (err: any) {
    console.error('[getRechargeWelfareStatus] 异常:', err);
    if (err?.statusCode === 401 || err?.status === 401) {
      return { code: 401, message: '未授权，请先登录' };
    }
    return { code: 500, message: '获取充值福利状态失败，请稍后重试' };
  }
});

// POST /api/client/recharge-welfare/claim
export const claimRechargeWelfare = defineEventHandler(async (event: H3Event) => {
  try {
    const { userId } = await requireAuth(event);
    const body = await readBody(event);

    const packageId = Number(body?.package_id);
    const characterUuid = String(body?.character_uuid || '').trim();
    const serverId = Number(body?.server_id);

    if (!Number.isSafeInteger(packageId) || packageId <= 0) {
      return { code: 400, message: '请选择要领取的礼包' };
    }
    if (!characterUuid) {
      return { code: 400, message: '请选择要接收奖励的角色' };
    }
    if (!Number.isSafeInteger(serverId) || serverId <= 0) {
      return { code: 400, message: '请选择有效的收货区服' };
    }

    // 校验账号与角色归属
    const user = await UserModel.findById(userId);
    if (!user) {
      return { code: 404, message: '用户不存在' };
    }

    const character = await RechargeWelfareModel.getVerifiedUserCharacter(userId, characterUuid, serverId);
    if (!character) {
      return { code: 400, message: '角色不存在或不属于当前账号' };
    }

    // Redis 快速防重（3秒冷却，最终由 DB UNIQUE KEY 兜底）
    try {
      const { getRedisCluster } = await import('../utils/redis-cluster');
      const redis = getRedisCluster();
      const lockKey = `recharge_welfare_claim:${userId}:${character.server_id}:${character.uuid}:${packageId}`;
      const acquired = await redis.set(lockKey, '1', 'EX', 3, 'NX');
      if (!acquired) {
        return { code: 429, message: '领取处理中，请勿重复点击' };
      }
    } catch (redisErr) {
      console.warn('[claimRechargeWelfare] Redis 防重锁异常（继续由 DB 唯一键兜底）:', redisErr);
    }

    // 校验礼包配置与当日消费达标情况
    const giftPackage = await ExternalGiftPackageModel.getGiftPackageById(packageId);
    const claimDate = getBeijingDateString();
    const todaySpend = await RechargeWelfareModel.getRoleTodayPlatformCoinSpend(
      userId,
      character.subuser_id,
      character.server_id,
      character.uuid,
      claimDate
    );

    const tierAmount = Number(giftPackage?.price_real_money || 0);
    const existingClaim = tierAmount > 0
      ? await RechargeWelfareModel.getRoleTierClaimForDate(
          character.subuser_id,
          character.server_id,
          character.uuid,
          claimDate,
          Math.round(tierAmount * 100) / 100
        )
      : null;

    const eligibility = validateWelfareClaimEligibility({
      pkg: giftPackage as any,
      todaySpend,
      existingTierClaim: existingClaim
    });
    if (!eligibility.ok || !giftPackage) {
      return { code: 400, message: eligibility.reason };
    }

    const normalizedGiftItems = parsePackageGiftItems(giftPackage.gift_items);

    // 原子占位（同角色 + 同区服 + 同日 + 同档位 UNIQUE KEY）
    const reservation = await RechargeWelfareModel.reserveTierClaim({
      userId,
      subuserId: character.subuser_id,
      serverId: character.server_id,
      roleUuid: character.uuid,
      roleName: character.character_name || '',
      claimDate,
      tierAmount: eligibility.tierAmount,
      todaySpend,
      packageId: giftPackage.id!,
      packageCode: giftPackage.package_code,
      packageName: giftPackage.package_name,
      giftItems: normalizedGiftItems
    });

    if (!reservation.reserved || !reservation.claimId) {
      return {
        code: 400,
        message: `所选角色今日已领取过 ${eligibility.tierAmount} 档位礼包（同角色每档每日限领 1 次）`
      };
    }

    const claimId = reservation.claimId;

    // 创建零扣费的礼包发放记录，便于复用 IDIP 发放链路并在后台礼包记录中追踪
    const currentBalance = await UserModel.getPlatformCoins(userId);
    const orderTs = Date.now();
    const orderRand = Math.floor(Math.random() * 9000) + 1000;
    const mchOrderId = `RW${orderTs}${orderRand}`;

    let purchaseRecordId: number;
    try {
      const createResult: any = await ExternalGiftPackageModel.createPurchaseRecord({
        user_id: userId,
        thirdparty_uid: character.uuid,
        mch_order_id: mchOrderId,
        package_id: giftPackage.id!,
        package_code: giftPackage.package_code,
        package_name: giftPackage.package_name,
        quantity: 1,
        unit_price: 0,
        total_amount: 0,
        balance_before: currentBalance,
        balance_after: currentBalance,
        gift_items: normalizedGiftItems,
        status: 'paid',
        game_delivery_status: 'waiting',
        remark: `今日充值福利领取(${claimDate} 满${eligibility.tierAmount}档) - 服务器${character.server_id}`
      });
      purchaseRecordId = Number(createResult.insertId);
    } catch (createErr: any) {
      console.error('[claimRechargeWelfare] 创建发放记录失败，释放占位:', createErr);
      await RechargeWelfareModel.releaseFailedClaimReservation(claimId);
      return { code: 500, message: '创建领取记录失败，请稍后重试' };
    }

    // 通过 IDIP 4283 发放到指定角色邮箱
    try {
      const deliveryResult = await ExternalGiftPackageModel.deliverPackageToGameViaIDIP(
        purchaseRecordId,
        String(character.server_id),
        character.uuid
      );

      if (deliveryResult.success) {
        await RechargeWelfareModel.updateClaimDeliveryResult(claimId, {
          purchaseRecordId,
          deliveryStatus: 'success',
          deliveryMessage: '发放成功'
        });

        return {
          code: 200,
          data: {
            claim_id: claimId,
            claim_date: claimDate,
            tier_amount: eligibility.tierAmount,
            package_id: giftPackage.id,
            package_name: giftPackage.package_name,
            character_uuid: character.uuid,
            character_name: character.character_name,
            server_id: character.server_id
          },
          message: `领取成功！「${giftPackage.package_name}」已发送至角色邮箱，请前往游戏查收`
        };
      }

      if ((deliveryResult as any).timeout) {
        // 超时不释放占位，避免重复发放邮件
        await RechargeWelfareModel.updateClaimDeliveryResult(claimId, {
          purchaseRecordId,
          deliveryStatus: 'sent',
          deliveryMessage: deliveryResult.message || '发放超时，等待确认'
        });
        return {
          code: 202,
          message: '奖励发放处理中，请稍后前往游戏邮箱查收'
        };
      }

      // 明确的非超时失败：标记发放记录失败并释放档位占位，允许玩家重试
      await ExternalGiftPackageModel.updatePurchaseRecordStatus(
        purchaseRecordId,
        'failed',
        'failed',
        `福利发放失败: ${deliveryResult.message || '未知错误'}`
      );
      await RechargeWelfareModel.releaseFailedClaimReservation(claimId);

      return {
        code: 500,
        message: `奖励发放失败：${deliveryResult.message || '游戏服暂不可用'}，请稍后重试`
      };
    } catch (deliveryErr: any) {
      const errMsg = deliveryErr?.message || '系统异常';
      console.error('[claimRechargeWelfare] IDIP 发放异常:', deliveryErr);
      await ExternalGiftPackageModel.updatePurchaseRecordStatus(
        purchaseRecordId,
        'failed',
        'failed',
        `福利发放异常: ${errMsg}`
      );
      await RechargeWelfareModel.releaseFailedClaimReservation(claimId);

      return {
        code: 500,
        message: `奖励发放异常：${errMsg}，请稍后重试`
      };
    }
  } catch (err: any) {
    console.error('[claimRechargeWelfare] 异常:', err);
    if (err?.statusCode === 401 || err?.status === 401) {
      return { code: 401, message: '未授权，请先登录' };
    }
    return { code: 500, message: '领取失败，请稍后重试' };
  }
});
