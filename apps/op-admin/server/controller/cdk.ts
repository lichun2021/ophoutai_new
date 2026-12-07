import { H3Event, readBody, getQuery, getHeader, createError } from 'h3';
import crypto from 'node:crypto';
import { isIPv4 } from 'node:net';
import * as CDKModel from '../model/cdk';
import { getChinaTime } from '../utils/timezone';
import {
  GmInterClient,
  MAIL_RESULT_UNKNOWN,
  normalizeWorldId,
  normalizeWuid,
  type GmMailItem,
} from '../utils/gmInterClient';
import {
  extractWorldIdFromBName,
  getByIdentifier as getGameServerByIdentifier,
  type GameServerConfig,
} from '../model/gameServers';
import { getRedisCluster } from '../utils/redis-cluster';

// ===== Redis 分布式锁 =====
// 防止同一玩家并发重复提交同一个 CDK 码
// TTL: 30 秒（足够一次发奖流程完成）
const CDK_LOCK_TTL = 30;

/**
 * 尝试获取 CDK 兑换分布式锁
 * 使用 SET NX EX 原子命令：
 *   - 成功（key 不存在）→ 返回 lockValue
 *   - 失败（key 已存在）→ 返回 null（并发重复请求）
 * Redis 不可用时降级，返回 'fallback'，依赖 DB 唯一索引兜底
 */
const acquireCdkLock = async (lockKey: string): Promise<string | null> => {
  try {
    const redis = getRedisCluster();
    const lockValue = `${Date.now()}_${Math.random()}`;
    const result = await (redis as any).set(lockKey, lockValue, 'EX', CDK_LOCK_TTL, 'NX');
    return result === 'OK' ? lockValue : null;
  } catch (e) {
    console.warn('[CDK][lock] Redis 不可用，降级到 DB 唯一索引兜底:', e);
    return 'fallback';
  }
};

/**
 * 释放锁（Lua 原子比较并删除，防止误删其他请求的锁）
 */
const releaseCdkLock = async (lockKey: string, lockValue: string): Promise<void> => {
  if (lockValue === 'fallback') return;
  try {
    const redis = getRedisCluster();
    const script = `if redis.call("get",KEYS[1]) == ARGV[1] then return redis.call("del",KEYS[1]) else return 0 end`;
    await (redis as any).eval(script, 1, lockKey, lockValue);
  } catch (e) {
    console.warn('[CDK][lock] 释放锁失败（可等待自然过期）:', e);
  }
};

// 创建 OP 游戏 Inter 客户端（优先使用 GM_INTER_BASE_URL，回退 GameServers.webhost）
const createOpGmInterClient = (serverCfg: GameServerConfig): GmInterClient => {
  const baseUrl = String(process.env.GM_INTER_BASE_URL || serverCfg.webhost || '').trim();
  const secret = String(process.env.GM_INTER_SECRET || '').trim();
  const timeoutMs = parseInt(process.env.GM_TIMEOUT_MS || '10000', 10);
  return new GmInterClient({ baseUrl, secret, timeoutMs });
};

// 解析 OP 区服 worldId（优先 server_id，其次从 bname 提取）
const resolveOpWorldId = (serverCfg: GameServerConfig, rawServer: string): number => {
  if (serverCfg.server_id != null) {
    return normalizeWorldId(serverCfg.server_id);
  }
  const fromBName = serverCfg.bname ? extractWorldIdFromBName(serverCfg.bname) : null;
  if (fromBName != null) {
    return normalizeWorldId(fromBName);
  }
  return normalizeWorldId(rawServer);
};

// 根据 server 参数解析 GameServers 配置（校验启用且允许 CDK 领取）
const getServerConfigByInput = async (server: string) => {
  const cfg = await getGameServerByIdentifier(server).catch(() => null);
  if (!cfg || Number(cfg.is_active) === 0) {
    return { error: `未找到或未启用的游戏服务器配置: ${server}` };
  }
  if (Number(cfg.allow_cdk_redeem) === 0) {
    return { error: '该区服暂未开放 CDK 领取' };
  }
  return { cfg };
};

// ========== 管理端：CDK 类型 ==========
export const createType = async (evt: H3Event) => {
  const body = await readBody(evt);
  const { title, content, type, items } = body || {};
  if (!title || !content || !type || !items) {
    throw createError({ status: 400, message: '缺少必要参数' });
  }
  if (!['universal', 'unique', 'data'].includes(type)) {
    throw createError({ status: 400, message: 'type 仅支持 universal/unique/data' });
  }
  // 校验物品：数组、非空、每项包含有效 ItemId/ItemNum
  if (!Array.isArray(items) || items.length === 0) {
    throw createError({ status: 400, message: '物品列表不能为空' });
  }
  const validItems = items.filter((it: any) => Number(it?.ItemId) > 0 && Number(it?.ItemNum) > 0)
    .map((it: any) => ({ ItemId: Number(it.ItemId), ItemNum: Number(it.ItemNum) }));
  if (validItems.length === 0) {
    throw createError({ status: 400, message: '物品列表无有效条目' });
  }
  const ret = await CDKModel.createType({ title, content, type, items: validItems });
  return { code: 200, data: ret, message: '创建成功' };
};

export const updateType = async (evt: H3Event) => {
  const body = await readBody(evt);
  const { id, ...rest } = body || {};
  if (!id) throw createError({ status: 400, message: '缺少 id' });
  // 若包含 items 字段则做严格校验
  if (rest.items !== undefined) {
    if (!Array.isArray(rest.items) || rest.items.length === 0) {
      throw createError({ status: 400, message: '物品列表不能为空' });
    }
    const validItems = rest.items.filter((it: any) => Number(it?.ItemId) > 0 && Number(it?.ItemNum) > 0)
      .map((it: any) => ({ ItemId: Number(it.ItemId), ItemNum: Number(it.ItemNum) }));
    if (validItems.length === 0) {
      throw createError({ status: 400, message: '物品列表无有效条目' });
    }
    rest.items = validItems;
  }
  const ret = await CDKModel.updateType(Number(id), rest);
  return { code: 200, data: ret, message: '更新成功' };
};

export const listTypes = async (_evt: H3Event) => {
  const rows = await CDKModel.getTypes();
  return { code: 200, data: rows, message: 'ok' };
};

// ========== 管理端：CDK 码 ==========
export const createCodes = async (evt: H3Event) => {
  const body = await readBody(evt);
  const { cdk_type_id, count, customCodes, codeLength } = body || {};
  if (!cdk_type_id) throw createError({ status: 400, message: '缺少 cdk_type_id' });
  // data 类型不需要生成实体码
  const typeRow = await CDKModel.getTypeById(Number(cdk_type_id));
  if (!typeRow) throw createError({ status: 400, message: 'CDK类型不存在' });
  if (typeRow.type === 'data') {
    return { code: 400, message: 'data 类型无需生成码' };
  }
  const ret = await CDKModel.createCodes(Number(cdk_type_id), Number(count) || 1, customCodes, Number(codeLength) || 8);
  return { code: 200, data: ret, message: '生成成功' };
};

export const listCodes = async (evt: H3Event) => {
  const q = getQuery(evt);
  const ret = await CDKModel.listCodes({
    cdk_type_id: q.cdk_type_id ? Number(q.cdk_type_id) : undefined,
    code: q.code as string | undefined,
    is_used: q.is_used !== undefined ? Number(q.is_used) : undefined,
    page: q.page ? Number(q.page) : undefined,
    pageSize: q.pageSize ? Number(q.pageSize) : undefined,
  });
  return { code: 200, data: ret, message: 'ok' };
};

export const listRedemptions = async (evt: H3Event) => {
  const q = getQuery(evt);
  const ret = await CDKModel.listRedemptions({
    player_id: q.player_id as string | undefined,
    code: q.code as string | undefined,
    cdk_type_id: q.cdk_type_id ? Number(q.cdk_type_id) : undefined,
    page: q.page ? Number(q.page) : undefined,
    pageSize: q.pageSize ? Number(q.pageSize) : undefined,
  });
  return { code: 200, data: ret, message: 'ok' };
};

// ========== 公共端：网页 CDK 兑换（OP 游戏内邮件发放，与游戏内兑换共用领取台账） ==========

function mergeOpCdkItems(rawItems: unknown): GmMailItem[] {
  const normalized = normalizeOpCdkItems(rawItems);
  const merged = new Map<number, number>();
  for (const item of normalized) {
    merged.set(item.i, (merged.get(item.i) || 0) + item.a);
  }
  return Array.from(merged.entries()).map(([i, a]) => ({ i, a }));
}

export const redeem = async (evt: H3Event) => {
  const body = await readBody(evt);
  const rawServer = String(body?.server ?? '').trim();
  const rawPlayerId = String(body?.playerId ?? '').trim();
  const code = String(body?.code ?? '').trim();

  if (!rawServer || !rawPlayerId || !code) {
    return { code: 400, message: '请填写完整的区服、角色ID和CDK码' };
  }
  if (code.length > 64) {
    return { code: 400, message: 'CDK码格式无效' };
  }

  let wuid: string;
  try {
    wuid = normalizeWuid(rawPlayerId);
  } catch {
    return { code: 400, message: '请输入有效的角色ID（游戏内纯数字 WUID）' };
  }

  const serverRes = await getServerConfigByInput(rawServer);
  if ('error' in serverRes) {
    return { code: 400, message: serverRes.error };
  }
  const serverCfg = serverRes.cfg;

  let worldId: number;
  let gmClient: GmInterClient;
  try {
    worldId = resolveOpWorldId(serverCfg, rawServer);
    gmClient = createOpGmInterClient(serverCfg);
  } catch (e: any) {
    console.error('[CDK][redeem] OP Inter 配置无效:', e);
    return { code: 503, message: '邮件发放服务暂未就绪，请联系管理员' };
  }

  const serverTag = `world_${worldId}`;

  // 1) 识别 CDK 类型（每日日期码 data 或实体码 universal / unique）
  const now = getChinaTime();
  const todayCode = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  let isDailyData = false;
  let cdkType: CDKModel.CDKType | null = null;
  let codeRow: CDKModel.CDKCode | null = null;

  if (code === todayCode) {
    cdkType = await CDKModel.getLatestTypeByType('data');
    if (cdkType && cdkType.id) {
      isDailyData = true;
    }
  }

  if (!isDailyData) {
    codeRow = await CDKModel.getCode(code);
    if (!codeRow) {
      return { code: 400, message: 'CDK不存在或无效' };
    }
    cdkType = await CDKModel.getTypeById(codeRow.cdk_type_id);
    if (!cdkType || !cdkType.id) {
      return { code: 400, message: 'CDK类型不存在' };
    }
  }

  const typeId = Number(cdkType!.id);
  const isUnique = !isDailyData && cdkType!.type === 'unique';
  const items = mergeOpCdkItems(cdkType!.items);
  if (items.length === 0) {
    return { code: 400, message: '该兑换码未配置有效奖励物品' };
  }

  // 2) 预检唯一码状态（避免无谓查询游戏服）
  if (isUnique && codeRow?.is_used) {
    return { code: 400, message: '该CDK已被使用' };
  }

  // 3) 通过 OP Inter 校验目标区服下角色真实存在
  let playerName = '';
  try {
    const player = await gmClient.getPlayer(worldId, wuid);
    if (!player) {
      return { code: 404, message: '该区服未找到此角色ID，请核对所选服务器和角色ID' };
    }
    playerName = player.name || '';
  } catch (e: any) {
    console.error('[CDK][redeem] 查询 OP 角色失败:', { worldId, wuid, error: e?.message });
    return { code: 502, message: '查询角色信息失败：' + (e?.message || '游戏服暂不可达') };
  }

  // 4) 获取与游戏内兑换共用同一命名空间的 Redis 分布式锁，防止跨端/并发重领
  const lockKey = isDailyData
    ? `cdk:lock:op:${wuid}:code:${todayCode}`
    : isUnique
      ? `cdk:lock:op:unique:${code}`
      : `cdk:lock:op:${wuid}:type:${typeId}`;
  const lockValue = await acquireCdkLock(lockKey);
  if (lockValue === null) {
    console.warn(`[CDK][redeem] 并发拦截 worldId=${worldId} wuid=${wuid} code=${code}`);
    return { code: 400, message: '请勿重复提交，稍后再试' };
  }

  try {
    // 5) 锁内幂等校验（与游戏内兑换共享 CDKRedemptions 记录）
    if (isDailyData) {
      const alreadyToday = await CDKModel.hasRedeemedByTypeAndCode(wuid, typeId, todayCode);
      if (alreadyToday) {
        return { code: 400, message: '今日已领取，无法重复领取' };
      }
    } else {
      const already = await CDKModel.hasRedeemed(wuid, typeId);
      if (already) {
        return { code: 400, message: '该类型礼包码已领取，无法重复领取' };
      }
    }

    // 6) 先原子占位（unique 标记已使用 + 写入 CDKRedemptions），确认发件失败时再精准回滚
    if (isUnique) {
      const upd = await CDKModel.markCodeUsed(code, wuid);
      if (!upd || upd.affectedRows !== 1) {
        return { code: 400, message: '该CDK已被使用' };
      }
    }

    let redemptionId: number;
    try {
      const ins = await CDKModel.insertRedemption({
        player_id: wuid,
        server: serverTag,
        code: isDailyData ? todayCode : code,
        cdk_type_id: typeId,
        open_id: undefined,
        platform: 'op',
      });
      redemptionId = Number(ins.insertId);
    } catch (e: any) {
      if (isUnique) {
        await CDKModel.unmarkCodeUsed(code, wuid).catch(() => {});
      }
      if (e?.code === 'ER_DUP_ENTRY') {
        return { code: 400, message: isDailyData ? '今日已领取，无法重复领取' : '该类型礼包码已领取，无法重复领取' };
      }
      throw e;
    }

    // 7) 通过 OP Inter 发送游戏内邮件（含附件）
    const mailTitle = String(cdkType!.title || 'CDK 礼包奖励').trim().slice(0, 200);
    const mailContent = String(cdkType!.content || '您的 CDK 兑换奖励已通过邮件发放，请查收！').trim().slice(0, 5000);
    const mailResults = await gmClient.sendMail(worldId, [wuid], mailTitle, mailContent, items);
    const mailRes = mailResults[0];

    if (mailRes?.status === 'confirmed' && mailRes.success) {
      const roleHint = playerName ? `角色「${playerName}」` : `角色 ${wuid}`;
      return { code: 200, message: `领取成功，奖励已通过游戏内邮件发放至${roleHint}，请登录游戏查收` };
    }

    if (mailRes?.status === 'failed') {
      // 游戏服明确拒绝，未发出邮件 → 安全回滚占位与唯一码
      await CDKModel.deleteRedemptionById(redemptionId, wuid, isDailyData ? todayCode : code).catch((err) => {
        console.error('[CDK][redeem] 回滚领取记录失败:', { redemptionId, wuid, code, err });
      });
      if (isUnique) {
        await CDKModel.unmarkCodeUsed(code, wuid).catch((err) => {
          console.error('[CDK][redeem] 回滚唯一码失败:', { wuid, code, err });
        });
      }
      return { code: 500, message: '邮件发放失败：' + (mailRes.message || '游戏服拒绝该邮件') };
    }

    // status === 'unknown'（超时/网络异常，邮件可能已落库）：不回滚以防重发双倍奖励
    console.error('[CDK][redeem] 邮件发送结果未确认，保留领取记录防重发:', { worldId, wuid, code, redemptionId });
    return { code: 500, message: MAIL_RESULT_UNKNOWN };
  } finally {
    await releaseCdkLock(lockKey, lockValue);
  }
};

// ========== OP 游戏服内网专用：CDK 验证核销 & 发奖失败回滚 ==========

function isPrivateOrLoopbackRemoteIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  const ip = rawIp.trim().replace(/^::ffff:/i, '');
  if (ip === '::1' || ip === '127.0.0.1') return true;
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function assertOpInternalCdkAuth(evt: H3Event): void {
  const remoteIp = evt.node?.req?.socket?.remoteAddress;
  if (!isPrivateOrLoopbackRemoteIp(remoteIp)) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden: internal network only' });
  }
  const expectedSecret = (process.env.OP_CDK_SECRET || process.env.GM_INTER_SECRET || '').trim();
  if (!expectedSecret) {
    throw createError({ statusCode: 503, statusMessage: 'OP CDK internal secret not configured' });
  }
  const provided = String(getHeader(evt, 'x-op-cdk-secret') || '').trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized: invalid internal secret' });
  }
}

function normalizeOpCdkItems(rawItems: unknown): Array<{ i: number; a: number }> {
  if (!Array.isArray(rawItems)) return [];
  const out: Array<{ i: number; a: number }> = [];
  for (const row of rawItems as any[]) {
    const itemId = Number(row?.ItemId ?? row?.i);
    const itemNum = Number(row?.ItemNum ?? row?.a);
    if (Number.isSafeInteger(itemId) && itemId > 0 && Number.isSafeInteger(itemNum) && itemNum > 0) {
      out.push({ i: itemId, a: itemNum });
    }
  }
  return out;
}

/**
 * OP 游戏服内网直连核销 CDK（返回物品清单，由游戏服直接发奖并弹窗）
 * POST /api/internal/op/cdk/redeem
 */
export const redeemOpInternal = async (evt: H3Event) => {
  assertOpInternalCdkAuth(evt);

  const body = await readBody(evt);
  const code = String(body?.code ?? '').trim();
  const worldId = Number(body?.worldId);
  const wuid = String(body?.wuid ?? '').trim();
  const uid = body?.uid !== undefined && body?.uid !== null ? String(body.uid).trim() : '';
  const subAccountId = body?.subAccountId !== undefined && body?.subAccountId !== null ? String(body.subAccountId).trim() : '';

  if (!code || code.length > 64 || !Number.isSafeInteger(worldId) || worldId <= 0 || !/^[1-9]\d{0,19}$/.test(wuid)) {
    return { code: 400, reason: 'invalid_params', message: '兑换参数无效' };
  }

  const openId = subAccountId || uid || undefined;
  const serverTag = `world_${worldId}`;

  // 1) 每日日期码（type='data'，东八区 YYYYMMDD）
  const now = getChinaTime();
  const todayCode = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  if (code === todayCode) {
    const cdkType = await CDKModel.getLatestTypeByType('data');
    if (cdkType && cdkType.id) {
      const items = normalizeOpCdkItems(cdkType.items);
      if (items.length === 0) {
        return { code: 400, reason: 'empty_items', message: '该兑换码未配置有效奖励' };
      }
      const typeId = Number(cdkType.id);
      const lockKey = `cdk:lock:op:${wuid}:code:${todayCode}`;
      const lockValue = await acquireCdkLock(lockKey);
      if (lockValue === null) {
        return { code: 400, reason: 'concurrent', message: '请勿重复提交，稍后再试' };
      }
      try {
        const alreadyToday = await CDKModel.hasRedeemedByTypeAndCode(wuid, typeId, todayCode);
        if (alreadyToday) {
          return { code: 400, reason: 'already_redeemed', message: '今日已领取，无法重复领取' };
        }
        let redemptionId: number;
        try {
          const ins = await CDKModel.insertRedemption({
            player_id: wuid,
            server: serverTag,
            code: todayCode,
            cdk_type_id: typeId,
            open_id: openId,
            platform: 'op',
          });
          redemptionId = Number(ins.insertId);
        } catch (e: any) {
          if (e?.code === 'ER_DUP_ENTRY') {
            return { code: 400, reason: 'already_redeemed', message: '今日已领取，无法重复领取' };
          }
          throw e;
        }
        return {
          code: 200,
          message: 'ok',
          data: {
            redemptionId,
            cdkTypeId: typeId,
            type: 'data',
            code: todayCode,
            title: cdkType.title,
            content: cdkType.content,
            items,
          },
        };
      } finally {
        await releaseCdkLock(lockKey, lockValue);
      }
    }
  }

  // 2) 实体码（universal 通码 / unique 唯一码）
  const codeRow = await CDKModel.getCode(code);
  if (!codeRow) {
    return { code: 404, reason: 'cdk_not_found', message: '兑换码不存在或无效' };
  }

  const cdkType = await CDKModel.getTypeById(codeRow.cdk_type_id);
  if (!cdkType || !cdkType.id) {
    return { code: 400, reason: 'type_not_found', message: 'CDK类型不存在' };
  }

  const items = normalizeOpCdkItems(cdkType.items);
  if (items.length === 0) {
    return { code: 400, reason: 'empty_items', message: '该兑换码未配置有效奖励' };
  }

  const isUnique = cdkType.type === 'unique';
  const lockKey = isUnique ? `cdk:lock:op:unique:${code}` : `cdk:lock:op:${wuid}:type:${codeRow.cdk_type_id}`;
  const lockValue = await acquireCdkLock(lockKey);
  if (lockValue === null) {
    return { code: 400, reason: 'concurrent', message: '请勿重复提交，稍后再试' };
  }

  try {
    const already = await CDKModel.hasRedeemed(wuid, codeRow.cdk_type_id);
    if (already) {
      return { code: 400, reason: 'already_redeemed', message: '该类型礼包码已领取，无法重复领取' };
    }

    if (isUnique) {
      const upd = await CDKModel.markCodeUsed(code, wuid);
      if (!upd || upd.affectedRows !== 1) {
        return { code: 400, reason: 'code_used', message: '该兑换码已被使用' };
      }
    }

    let redemptionId: number;
    try {
      const ins = await CDKModel.insertRedemption({
        player_id: wuid,
        server: serverTag,
        code,
        cdk_type_id: codeRow.cdk_type_id,
        open_id: openId,
        platform: 'op',
      });
      redemptionId = Number(ins.insertId);
    } catch (e: any) {
      if (isUnique) {
        await CDKModel.unmarkCodeUsed(code, wuid).catch(() => {});
      }
      if (e?.code === 'ER_DUP_ENTRY') {
        return { code: 400, reason: 'already_redeemed', message: '该类型礼包码已领取，无法重复领取' };
      }
      throw e;
    }

    return {
      code: 200,
      message: 'ok',
      data: {
        redemptionId,
        cdkTypeId: codeRow.cdk_type_id,
        type: cdkType.type,
        code,
        title: cdkType.title,
        content: cdkType.content,
        items,
      },
    };
  } finally {
    await releaseCdkLock(lockKey, lockValue);
  }
};

/**
 * OP 游戏服发奖异常时的核销回滚接口
 * POST /api/internal/op/cdk/rollback
 */
export const rollbackOpInternal = async (evt: H3Event) => {
  assertOpInternalCdkAuth(evt);

  const body = await readBody(evt);
  const redemptionId = Number(body?.redemptionId);
  const wuid = String(body?.wuid ?? '').trim();
  const code = String(body?.code ?? '').trim();
  const isUnique = body?.type === 'unique';

  if (!Number.isSafeInteger(redemptionId) || redemptionId <= 0 || !/^[1-9]\d{0,19}$/.test(wuid) || !code || code.length > 64) {
    return { code: 400, message: '回滚参数无效' };
  }

  const del = await CDKModel.deleteRedemptionById(redemptionId, wuid, code);
  let unmarked = 0;
  if (isUnique && del.affectedRows > 0) {
    const upd = await CDKModel.unmarkCodeUsed(code, wuid);
    unmarked = upd.affectedRows || 0;
  }

  console.warn(`[CDK][op-internal][rollback] wuid=${wuid} code=${code} redemptionId=${redemptionId} deleted=${del.affectedRows} unmarked=${unmarked}`);
  return { code: 200, data: { deleted: del.affectedRows, unmarked }, message: 'ok' };
};
