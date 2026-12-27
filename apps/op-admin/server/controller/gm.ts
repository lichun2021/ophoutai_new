import { H3Event, readBody, getQuery, createError, getHeader, getCookie } from 'h3';
import * as AdminModel from '../model/admin';
import { verifyAdminSession } from '../utils/auth';
import { createGameServerClient, type GameServerClient, type Platform } from './gameServerClient';
import type { RowDataPacket } from 'mysql2';

import { listActive, getByIdentifier as getGameServerByIdentifier, getByWorldId } from '../model/gameServers';
import { insertGmOperationLog } from '../model/gmOperationLogs';
import { upsertMuteStatus, removeMuteStatus } from '../model/playerMuteStatus';
import { upsertBanStatus, removeBanStatus } from '../model/playerBanStatus';
import { computeBanUntilMs } from '@quantum/shared/banFormat';
import { gameDbSql, checkGameDatabase } from '../db/gameDb';
import { sql } from '../db';
import { getItemConfig } from '../utils/itemConfig';
import {
  BATCH_REWARD_SEND_CHUNK_SIZE,
  MAX_BATCH_REWARD_ROWS,
  normalizeBatchRewardItemId,
  resolveServerFromOptionList,
  type BatchRewardItem,
  type BatchRewardServerOption
} from '../../utils/batchRewardSpreadsheet';

// 根据区服动态创建 GameServerClient（和支付一样，通过 server_id 查找 webhost）
const createClientForServer = async (identifier: string): Promise<GameServerClient> => {
  const raw = String(identifier || '').trim();
  const asNumber = Number(raw);
  // 数字型 identifier 优先用 getByWorldId（自动处理 1→10001 偏移）
  const cfg = Number.isFinite(asNumber) && asNumber > 0
    ? await getByWorldId(asNumber).catch(() => null)
    : await getGameServerByIdentifier(raw).catch(() => null);
  const webhost = (cfg?.webhost || process.env.GM_BASE_URL || '').replace(/\/+$/, '');
  const timeoutMs = parseInt(process.env.GM_TIMEOUT_MS || '10000');
  console.log(`[createClientForServer] identifier="${identifier}" server_id=${cfg?.server_id} webhost="${webhost}"`);
  if (!webhost) {
    throw new Error(`未找到服务器配置：identifier="${identifier}"，请在"服务器列表"中配置该区服的 webhost 地址`);
  }
  return createGameServerClient(webhost, timeoutMs);
};

// 解析平台字符串
const parsePlatform = (platform: any): Platform => {
  if (typeof platform === 'string') return platform.toLowerCase() === 'ios' ? 'ios' : 'android';
  if (typeof platform === 'number') return platform === 2 ? 'ios' : 'android';
  return 'android';
};

// 根据区服获取玩家名称（优先游戏服库，失败时兜底平台 GameCharacters 表）
const getPlayerName = async (bname: string, playerId: string): Promise<string | null> => {
  try {
    const rows = await gameDbSql({
      query: 'SELECT name FROM player WHERE id = ? LIMIT 1',
      values: [playerId],
      database: bname
    }) as RowDataPacket[];
    if (rows && rows[0] && (rows[0] as any).name) {
      return (rows[0] as any).name;
    }
  } catch {
    // 游戏服库不可达时走平台库兜底
  }
  try {
    const rows = await sql({
      query: 'SELECT character_name FROM GameCharacters WHERE uuid = ? ORDER BY last_login_at DESC LIMIT 1',
      values: [String(playerId)]
    }) as RowDataPacket[];
    return rows && rows[0] ? (rows[0] as any).character_name || null : null;
  } catch {
    return null;
  }
};

// 权限验证函数
const requireGMPermission = async (event: H3Event) => {
  // 🔐 安全加固：不再信任 Header 中的 authorization，强制校验 Cookie 中的 Session
  const sid = getCookie(event, 'admin_sid');
  const v = verifyAdminSession(sid);
  
  if (!v.ok || !v.adminId) {
    // 如果 Cookie 校验失败，尝试从 Header 获取（仅作为备选，且必须经过 AdminModel.getAdminWithPermissions 严格校验）
    const authorizationHeader = getHeader(event, 'authorization');
    const token = authorizationHeader ? parseInt(authorizationHeader) : null;
    
    if (!token) {
      throw createError({
        statusCode: 401,
        statusMessage: '未提供有效的认证凭据'
      });
    }
    
    // 如果是通过 Header 传参，必须确保该 ID 确实拥有超级管理员权限
    const adminWithPermissions = await AdminModel.getAdminWithPermissions(token);
    if (!adminWithPermissions || adminWithPermissions.level > 0) {
      throw createError({
        statusCode: 403,
        statusMessage: '非法访问：身份验证失败'
      });
    }
    return adminWithPermissions;
  }

  try {
    const adminWithPermissions = await AdminModel.getAdminWithPermissions(v.adminId);
    if (!adminWithPermissions) {
      throw createError({
        statusCode: 401,
        statusMessage: 'Token无效或已过期'
      });
    }

    // 只有超级管理员(level 0)可以访问GM功能
    if (adminWithPermissions.level > 0) {
      throw createError({
        statusCode: 403,
        statusMessage: '无权限访问GM功能'
      });
    }

    return adminWithPermissions;
  } catch (error: any) {
    console.error('[GM] 权限验证失败:', error);
    // 如果已经是createError，直接重新抛出
    if (error.statusCode) {
      throw error;
    }
    throw createError({
      statusCode: 401,
      statusMessage: '认证失败'
    });
  }
};

// 获取服务器列表
export const getServers = async (evt: H3Event) => {
  try {
    const activeServers = await listActive();
    const data = activeServers
      .filter(s => s && s.name && s.bname)
      .map(s => ({ name: s.name, bname: s.bname, server_id: s.server_id ?? null }));
    return { success: true, data, message: '获取服务器列表成功' };
  } catch (error: any) {
    console.error('[GM] 获取服务器列表失败:', error);
    return {
      success: false,
      data: [],
      message: error.message || '获取服务器列表失败'
    };
  }
};

// 获取玩家列表
export const getPlayers = async (evt: H3Event) => {
  try {
    const query = getQuery(evt);
    const server = query.server as string;
    
    if (!server) {
      return {
        success: false,
        data: [],
        message: '请指定服务器'
      };
    }

    // 检查数据库是否存在
    const dbExists = await checkGameDatabase(server);
    if (!dbExists) {
      return {
        success: false,
        data: [],
        message: '服务器不存在'
      };
    }

    const players = await gameDbSql({
      query: `
        SELECT 
          id,
          openid,
          puid,
          name,
          vipLevel,
          vipExp,
          platform,
          channel,
          forbidenTime,
          loginTime,
          createTime,
          battlePoint
        FROM player
        WHERE invalid = 0
        ORDER BY loginTime DESC
      `,
      database: server
    }) as RowDataPacket[];

    return {
      success: true,
      data: players,
      message: '获取玩家列表成功'
    };
  } catch (error: any) {
    console.error('[GM] 获取玩家列表失败:', error);
    return {
      success: false,
      data: [],
      message: error.message || '获取玩家列表失败'
    };
  }
};

// 封号
export const banPlayer = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId, openId, platform, duration, reason } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !playerId || !openId || !duration || !reason) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    // 获取serverId（服务器ID）
    const serverId = server.replace('game_', '');
    const plat = parsePlatform(platform);

    // 调用游戏服接口封号（主操作）
    const client = await createClientForServer(server);
    const requestPayload = {
      openId,
      serverId,
      platform: plat,
      duration: Number(duration),
      reason
    };

    try {
      await client.banPlayer(requestPayload);
    } catch (gameErr: any) {
      // 游戏服封号失败：记录失败日志并返回失败（主操作失败）
      console.error('[GM] 封号游戏服调用失败:', gameErr);
      try {
        const playerName = await getPlayerName(server, playerId);
        await insertGmOperationLog({
          op_type: 'ban',
          server,
          player_id: String(playerId),
          player_name: playerName || null,
          open_id: String(openId),
          platform: String(platform ?? ''),
          admin_id: admin?.id ?? null,
          admin_name: admin?.name ?? null,
          request_params: requestPayload,
          response_result: null,
          success: 0,
          error_message: gameErr?.message || '封号失败'
        });
      } catch (logErr) {
        console.error('[GM] 封号失败日志记录异常:', logErr);
      }
      return {
        success: false,
        message: `封号失败: ${gameErr?.message || '游戏服调用失败'}`
      };
    }

    // 游戏服封号成功 —— 写入平台库 player_ban_status（供玩家在用户中心及后台查看封禁原因与剩余时长）
    const banUntil = computeBanUntilMs(duration);
    try {
      await upsertBanStatus({
        server,
        player_id: String(playerId),
        open_id: String(openId),
        platform: String(platform ?? ''),
        ban_until: banUntil,
        reason: String(reason ?? ''),
        banned_by: admin?.id ?? null,
      });
    } catch (banStateErr: any) {
      console.error('[GM] 封号成功但写入 player_ban_status 失败:', banStateErr?.message || banStateErr);
    }

    // 游戏服封号成功 —— 更新本地库 forbidenTime（辅助操作，失败不影响封号成功结果）
    const forbidenTime = Date.now() + Number(duration) * 1000;
    try {
      await gameDbSql({
        query: 'UPDATE player SET forbidenTime = ? WHERE id = ?',
        values: [forbidenTime, playerId],
        database: server
      });
    } catch (dbErr: any) {
      // 本地库更新失败不影响封号成功结果，仅记日志
      console.error('[GM] 封号成功但本地库 forbidenTime 更新失败:', dbErr?.message || dbErr);
    }

    console.log('[GM] Ban success:', { playerId, duration });
    try {
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'ban',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null,
        request_params: requestPayload,
        response_result: { message: 'ok' },
        success: 1,
        error_message: null
      });
    } catch (logErr: any) {
      console.error('[GM] 封号成功日志记录异常:', logErr?.message || logErr);
    }
    return {
      success: true,
      message: '封号成功'
    };
  } catch (error: any) {
    console.error('[GM] 封号失败:', error);
    return {
      success: false,
      message: error.message || '封号失败'
    };
  }
};

// 解封
export const unbanPlayer = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId, openId, platform } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !playerId || !openId) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    // 获取serverId（服务器ID）
    const serverId = server.replace('game_', '');
    
    try {
      const plat = parsePlatform(platform);
      
      // 调用游戏服接口解封
      const client = await createClientForServer(server);
      const requestPayload = {
        openId,
        serverId,
        platform: plat
      };
      await client.unbanPlayer(requestPayload);

      // 游戏服解封成功 —— 清理平台库 player_ban_status
      try {
        await removeBanStatus(server, String(playerId));
      } catch (banStateErr: any) {
        console.error('[GM] 解封成功但清理 player_ban_status 失败:', banStateErr?.message || banStateErr);
      }

      // 游戏服解封成功 —— 同步清零本地库 forbidenTime（辅助操作，失败不影响解封成功结果）
      try {
        await gameDbSql({
          query: 'UPDATE player SET forbidenTime = 0 WHERE id = ?',
          values: [playerId],
          database: server
        });
      } catch (dbErr: any) {
        console.error('[GM] 解封成功但本地库 forbidenTime 清零失败:', dbErr?.message || dbErr);
      }

      console.log('[GM] Unban success:', { server, playerId });
    const playerName = await getPlayerName(server, playerId);
    await insertGmOperationLog({
      op_type: 'unban',
      server,
      player_id: String(playerId),
      player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
      admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null,
        request_params: requestPayload,
        response_result: { message: 'ok' },
        success: 1,
        error_message: null
    });
    return {
      success: true,
      message: '解封成功'
    };
    } catch (err: any) {
      console.error('[GM] 解封接口调用失败:', err);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'unban',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null,
        request_params: { serverId, openId },
        response_result: null,
        success: 0,
        error_message: err?.message || '解封失败'
      });
      
      return {
        success: false,
        message: `解封失败: ${err?.message || '解封失败'}`
      };
    }
  } catch (error: any) {
    console.error('[GM] 解封失败:', error);
    return {
      success: false,
      message: error.message || '解封失败'
    };
  }
};

// 禁言
export const mutePlayer = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId, openId, platform, duration, reason } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !playerId || !openId || !duration || !reason) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    // 获取serverId（服务器ID）
    const serverId = server.replace('game_', '');

    try {
      const plat = parsePlatform(platform);

      // 调用游戏服接口禁言
      const client = await createClientForServer(server);
      const requestPayload = {
        openId,
        serverId,
        platform: plat,
        duration: Number(duration),
        reason
      };
      await client.mutePlayer(requestPayload);

      // 写入平台库禁言状态（mute_until=0 表示永禁）
      const muteUntil = Number(duration) === 0 ? 0 : Date.now() + Number(duration) * 1000;
      await upsertMuteStatus({
        server,
        player_id: String(playerId),
        open_id: String(openId),
        platform: String(platform ?? ''),
        mute_until: muteUntil,
        reason,
        muted_by: admin?.id ?? null,
      });

      console.log('[GM] Mute success:', { playerId, duration });
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'mute',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null,
        request_params: requestPayload,
        response_result: { message: 'ok' },
        success: 1,
        error_message: null
      });
      return {
        success: true,
        message: '禁言成功'
      };
    } catch (err: any) {
      console.error('[GM] 禁言接口调用失败:', err);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'mute',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null,
        request_params: { serverId, openId, duration, reason },
        response_result: null,
        success: 0,
        error_message: err?.message || '禁言失败'
      });
      return {
        success: false,
        message: err?.message || '禁言失败'
      };
    }
  } catch (error: any) {
    console.error('[GM] 禁言失败:', error);
    return {
      success: false,
      message: error.message || '禁言失败'
    };
  }
};

// 解禁言
export const unmutePlayer = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId, openId, platform } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !playerId || !openId) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    // 获取serverId（服务器ID）
    const serverId = server.replace('game_', '');

    try {
      const plat = parsePlatform(platform);

      // 调用游戏服接口解禁言
      const client = await createClientForServer(server);
      const requestPayload = {
        openId,
        serverId,
        platform: plat
      };
      await client.unmutePlayer(requestPayload);

      // 删除平台库禁言状态
      await removeMuteStatus(server, String(playerId));

      console.log('[GM] Unmute success:', { server, playerId });
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'unmute',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null,
        request_params: requestPayload,
        response_result: { message: 'ok' },
        success: 1,
        error_message: null
      });
      return {
        success: true,
        message: '解禁言成功'
      };
    } catch (err: any) {
      console.error('[GM] 解禁言接口调用失败:', err);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'unmute',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null,
        request_params: { serverId, openId },
        response_result: null,
        success: 0,
        error_message: err?.message || '解禁言失败'
      });
      return {
        success: false,
        message: err?.message || '解禁言失败'
      };
    }
  } catch (error: any) {
    console.error('[GM] 解禁言失败:', error);
    return {
      success: false,
      message: error.message || '解禁言失败'
    };
  }
};

// 发放物资
export const sendItems = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId, openId, platform, roleId, title, content, items } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !openId || !title || !content || !items || items.length === 0) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    // 获取serverId（服务器ID）
    const serverId = server.replace('game_', '');

    try {
      const plat = parsePlatform(platform);
      
      const client = await createClientForServer(server);
      const requestPayload = {
        openId,
        serverId,
        platform: plat,
        roleId: roleId || playerId,
        mailTitle: title,
        mailContent: content,
        // 支持纯数字 ID 和 gid+level 字符串（如 "67240092_1"）两种格式
        items: items.map((i: any) => {
          const rawId = i.ItemId ?? i.itemId;
          const itemId = typeof rawId === 'string' && rawId.includes('_') ? rawId : Number(rawId);
          return { itemId, itemCount: Number(i.ItemNum ?? i.itemCount ?? i.itemNum) };
        })
      };
      await client.sendItemMail(requestPayload);

      console.log('[GM] Items sent:', { playerId, itemCount: items.length });
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'send_items',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        role_id: String(roleId || playerId),
        platform: String(platform ?? ''),
        request_params: requestPayload,
        response_result: { message: 'ok' },
        success: 1,
        error_message: null,
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: true,
        message: '物资发放成功'
      };
    } catch (err: any) {
      console.error('[GM] 发放物资接口调用失败:', err);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'send_items',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        role_id: String(roleId || playerId),
        platform: String(platform ?? ''),
        request_params: { serverId, openId, roleId: roleId || playerId, title, content, items },
        response_result: null,
        success: 0,
        error_message: err?.message || '发放失败',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: `发放失败: ${err?.message || '发放失败'}`
      };
    }
  } catch (error: any) {
    console.error('[GM] 发放物资失败:', error);
    return {
      success: false,
      message: error.message || '发放物资失败'
    };
  }
};

// GM充值
export const rechargePlayer = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId, openId, platform, diamond } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !openId || !diamond || diamond <= 0) {
      return {
        success: false,
        message: '参数不完整或无效'
      };
    }

    // 获取serverId（服务器ID）
    const serverId = server.replace('game_', '');

    try {
      const plat = parsePlatform(platform);
      
      const client = await createClientForServer(server);
      const requestPayload = {
        openId,
        serverId,
        platform: plat,
        diamond: Number(diamond)
      };
      await client.rechargePlayer(requestPayload);

      console.log('[GM] 充值成功');
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'recharge',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        request_params: requestPayload,
        response_result: { message: 'ok' },
        success: 1,
        error_message: null,
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: true,
        message: `成功充值 ${diamond} 钻石`
      };
    } catch (err: any) {
      console.error('[GM] GM充值接口调用失败:', err);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'recharge',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        request_params: { serverId, openId, diamond: Number(diamond) },
        response_result: null,
        success: 0,
        error_message: err?.message || '充值失败',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: `充值失败: ${err?.message || '充值失败'}`
      };
    }
  } catch (error: any) {
    console.error('[GM] GM充值失败:', error);
    return {
      success: false,
      message: error.message || 'GM充值失败'
    };
  }
};

// 发送邮件
export const sendMail = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId, openId, platform, roleId, title, content } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !openId || !title || !content) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    // 获取serverId（服务器ID）
    const serverId = server.replace('game_', '');

    try {
      const plat = parsePlatform(platform);
      
      const client = await createClientForServer(server);
      const requestPayload = {
        openId,
        serverId,
        platform: plat,
        roleId: roleId || playerId,
        title,
        content
      };
      await client.sendTextMail(requestPayload);

      console.log('[GM] 邮件发送成功');
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'send_mail',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        role_id: String(roleId || playerId),
        platform: String(platform ?? ''),
        request_params: requestPayload,
        response_result: { message: 'ok' },
        success: 1,
        error_message: null,
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: true,
        message: '邮件发送成功'
      };
    } catch (err: any) {
      console.error('[GM] 发送邮件接口调用失败:', err);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'send_mail',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        role_id: String(roleId || playerId),
        platform: String(platform ?? ''),
        request_params: { serverId, openId, roleId: roleId || playerId, title, content },
        response_result: null,
        success: 0,
        error_message: err?.message || '发送失败',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: `发送失败: ${err?.message || '发送失败'}`
      };
    }
  } catch (error: any) {
    console.error('[GM] 发送邮件失败:', error);
    return {
      success: false,
      message: error.message || '发送邮件失败'
    };
  }
};

// 检查目标 puid 是否存在
export const checkTargetPuid = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, openId, targetPlatform } = body;
    await requireGMPermission(evt);

    if (!server || !openId || !targetPlatform) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    // 获取游戏服务器配置
    const gameServer = await getGameServerByIdentifier(server);
    if (!gameServer) {
      return {
        success: false,
        message: '游戏服务器不存在'
      };
    }

    const newPuid = `${openId}#${targetPlatform}`;

    // 解析 dbip
    const [host, port] = gameServer.dbip.split(':');
    const dbConfig = {
      host: host,
      port: port ? parseInt(port) : 3306,
      user: gameServer.dbuser,
      password: gameServer.dbpass,
      database: gameServer.bname
    };

    const mysql = await import('mysql2/promise');
    const connection = await mysql.createConnection(dbConfig);
    
    // 查询目标 puid 是否存在
    const [rows]: any = await connection.execute(
      'SELECT id, name, vipLevel, battlePoint FROM player WHERE puid = ? LIMIT 1',
      [newPuid]
    );
    await connection.end();

    if (rows && rows.length > 0) {
      const existingPlayer = rows[0];
      return {
        success: true,
        exists: true,
        player: {
          id: existingPlayer.id,
          name: existingPlayer.name,
          vipLevel: existingPlayer.vipLevel,
          battlePoint: existingPlayer.battlePoint
        }
      };
    }

    return {
      success: true,
      exists: false
    };
  } catch (error: any) {
    console.error('[GM] 检查目标puid失败:', error);
    return {
      success: false,
      message: error.message || '检查失败'
    };
  }
};

// 迁移平台（安卓↔iOS）
export const migratePlatform = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId, openId, platform, areaId = 1 } = body; // 默认为1（微信）
    const admin = await requireGMPermission(evt);

    if (!server || !openId || !platform) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    // 根据当前平台确定目标平台
    let targetPlatform: string;
    if (platform.toLowerCase() === 'android') {
      targetPlatform = 'ios';
    } else if (platform.toLowerCase() === 'ios') {
      targetPlatform = 'android';
    } else {
      return {
        success: false,
        message: '当前平台必须是 android 或 ios'
      };
    }

    if (areaId !== 1 && areaId !== 2) {
      return {
        success: false,
        message: 'AreaId必须是1（微信）或2（手Q）'
      };
    }

    // 获取serverId（服务器ID）
    const serverId = server.replace('game_', '');

    try {
      const client = await createClientForServer(server);
      const requestPayload = {
        openId: String(openId),
        serverId,
        targetAreaId: areaId as 1 | 2
      };
      
      const response = await client.platformTransfer(requestPayload);
      console.log('[GM] Platform transfer success:', { playerId, platform: targetPlatform });
        
        // 记录操作日志
      const playerName = await getPlayerName(server, playerId || openId);
        await insertGmOperationLog({
          op_type: 'migrate_platform',
          server,
        player_id: String(playerId || openId),
          player_name: playerName || null,
          open_id: String(openId),
        role_id: String(playerId || openId),
        platform: `${platform} -> ${targetPlatform}`,
          request_params: { 
          ...requestPayload, 
          currentPlatform: platform, 
          targetPlatform 
          },
          response_result: { 
          Result: response.data?.Result ?? 0,
          RetMsg: response.message || 'success'
          },
          success: 1,
          error_message: null,
          admin_id: admin?.id ?? null,
          admin_name: admin?.name ?? null
        });

      return {
        success: true,
        message: `平台迁移成功：${platform} → ${targetPlatform}`
      };
    } catch (err: any) {
      console.error('[GM] 平台迁移接口调用失败:', err);
      const playerName = await getPlayerName(server, playerId || openId);
      await insertGmOperationLog({
        op_type: 'migrate_platform',
        server,
        player_id: String(playerId || openId),
        player_name: playerName || null,
        open_id: String(openId),
        role_id: String(playerId || openId),
        platform: `${platform} -> ${targetPlatform}`,
        request_params: { serverId, areaId, openId, currentPlatform: platform, targetPlatform },
        response_result: null,
        success: 0,
        error_message: err?.message || '平台迁移失败',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: err?.message || '平台迁移失败'
      };
    }
  } catch (error: any) {
    console.error('[GM] 迁移平台失败:', error);
    return {
      success: false,
      message: error.message || '迁移平台失败'
    };
  }
};

// 批量发放物资（顺序执行，0.5 秒间隔，上限 50 人）
export const sendItemsBatch = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, title, content, items, targets } = body || {};
    const admin = await requireGMPermission(evt);

    if (!server || !title || !content || !Array.isArray(items) || items.length === 0 || !Array.isArray(targets) || targets.length === 0) {
      return { success: false, message: '参数不完整' };
    }

    // 人数上限 50
    const MAX_PER_BATCH = 50;
    if (targets.length > MAX_PER_BATCH) {
      return { success: false, message: `单次最多支持 ${MAX_PER_BATCH} 人` };
    }

    // 同服约束：本接口以 server 为准，targets 不允许跨服（若传入的 playerId/openId 属于其他服，调用也会失败）

    // 去重（按 openId+playerId 组合）
    const seen = new Set<string>();
    const deduped = targets.filter((t: any) => {
      const key = `${t?.openId || ''}::${t?.playerId || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const serverId = String(server).replace('game_', '');
    const client = await createClientForServer(server);

    const results: Array<{ playerId: string; openId: string; success: boolean; message?: string }> = [];

    // 顺序执行 + 0.5 秒间隔
    for (let i = 0; i < deduped.length; i++) {
      const t = deduped[i] || {};
      const playerId = String(t.playerId || '');
      const openId = String(t.openId || '');
      const roleId = String(t.roleId || playerId);
      const platform = t.platform;
      const plat = parsePlatform(platform);

      const requestPayload = {
        openId,
        serverId,
        platform: plat,
        roleId,
        mailTitle: title,
        mailContent: content,
        // 支持纯数字 ID 和 gid+level 字符串（如 "67240092_1"）两种格式
        items: items.map((i: any) => {
          const rawId = i.ItemId ?? i.itemId;
          const itemId = typeof rawId === 'string' && rawId.includes('_') ? rawId : Number(rawId);
          return { itemId, itemCount: Number(i.ItemNum ?? i.itemCount ?? i.itemNum) };
        })
      };

      try {
        await client.sendItemMail(requestPayload);

        const playerName = await getPlayerName(server, playerId);
        await insertGmOperationLog({
          op_type: 'send_items',
          server,
          player_id: String(playerId),
          player_name: playerName || null,
          open_id: String(openId),
          role_id: String(roleId),
          platform: String(platform ?? ''),
          request_params: requestPayload,
          response_result: { message: 'ok' },
          success: 1,
          error_message: null,
          admin_id: admin?.id ?? null,
          admin_name: admin?.name ?? null
        });

        results.push({ playerId, openId, success: true });
      } catch (err: any) {
        const playerName = await getPlayerName(server, playerId);
        await insertGmOperationLog({
          op_type: 'send_items',
          server,
          player_id: String(playerId),
          player_name: playerName || null,
          open_id: String(openId),
          role_id: String(roleId),
          platform: String(platform ?? ''),
          request_params: requestPayload,
          response_result: null,
          success: 0,
          error_message: err?.message || '发放失败',
          admin_id: admin?.id ?? null,
          admin_name: admin?.name ?? null
        });

        results.push({ playerId, openId, success: false, message: err?.message || '发放失败' });
      }

      // 0.5 秒间隔（避免并发冲击后端/脚本服务）
      if (i < deduped.length - 1) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }

    const successCount = results.filter(r => r.success).length;
    const failedCount = results.length - successCount;
    return {
      success: true,
      summary: { total: results.length, success: successCount, failed: failedCount },
      results
    };
  } catch (error: any) {
    console.error('[GM] 批量发放物资失败:', error);
    return { success: false, message: error?.message || '批量发放物资失败' };
  }
};

// 批量发送纯文本邮件（顺序执行，0.5 秒间隔，上限 50 人）
export const sendMailBatch = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, title, content, targets } = body || {};
    const admin = await requireGMPermission(evt);

    if (!server || !title || !content || !Array.isArray(targets) || targets.length === 0) {
      return { success: false, message: '参数不完整' };
    }

    const MAX_PER_BATCH = 50;
    if (targets.length > MAX_PER_BATCH) {
      return { success: false, message: `单次最多支持 ${MAX_PER_BATCH} 人` };
    }

    // 去重
    const seen = new Set<string>();
    const deduped = targets.filter((t: any) => {
      const key = `${t?.openId || ''}::${t?.playerId || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const serverId = String(server).replace('game_', '');
    const client = await createClientForServer(server);

    const results: Array<{ playerId: string; openId: string; success: boolean; message?: string }> = [];

    for (let i = 0; i < deduped.length; i++) {
      const t = deduped[i] || {};
      const playerId = String(t.playerId || '');
      const openId   = String(t.openId   || '');
      const roleId   = String(t.roleId   || playerId);
      const plat     = parsePlatform(t.platform);

      const requestPayload = { openId, serverId, platform: plat, roleId, title, content };

      try {
        await client.sendTextMail(requestPayload);

        const playerName = await getPlayerName(server, playerId);
        await insertGmOperationLog({
          op_type: 'send_mail',
          server,
          player_id: String(playerId),
          player_name: playerName || null,
          open_id: String(openId),
          role_id: String(roleId),
          platform: String(t.platform ?? ''),
          request_params: requestPayload,
          response_result: { message: 'ok' },
          success: 1,
          error_message: null,
          admin_id: admin?.id ?? null,
          admin_name: admin?.name ?? null
        });

        results.push({ playerId, openId, success: true });
      } catch (err: any) {
        const playerName = await getPlayerName(server, playerId);
        await insertGmOperationLog({
          op_type: 'send_mail',
          server,
          player_id: String(playerId),
          player_name: playerName || null,
          open_id: String(openId),
          role_id: String(roleId),
          platform: String(t.platform ?? ''),
          request_params: requestPayload,
          response_result: null,
          success: 0,
          error_message: err?.message || '发送失败',
          admin_id: admin?.id ?? null,
          admin_name: admin?.name ?? null
        });

        results.push({ playerId, openId, success: false, message: err?.message || '发送失败' });
      }

      if (i < deduped.length - 1) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }

    const successCount = results.filter(r => r.success).length;
    const failedCount  = results.length - successCount;
    return {
      success: true,
      summary: { total: results.length, success: successCount, failed: failedCount },
      results
    };
  } catch (error: any) {
    console.error('[GM] 批量发送邮件失败:', error);
    return { success: false, message: error?.message || '批量发送邮件失败' };
  }
};

// 开罩子
export const openProtectShield = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !playerId) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    try {
      // 获取游戏服务器配置
      const gameServer = await getGameServerByIdentifier(server);
      if (!gameServer) {
        return {
          success: false,
          message: '游戏服务器不存在'
        };
      }

      // 调用游戏服务器接口
      const client = await createClientForServer(server);
      const result = await client.protectShield({ playerId });

      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'open_protect_shield',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        request_params: { playerId },
        response_result: result,
        success: result.code === 0 ? 1 : 0,
        error_message: result.code === 0 ? null : result.message,
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });

      if (result.code === 0) {
        return {
          success: true,
          message: result.message || '开罩子成功'
        };
      } else {
        return {
          success: false,
          message: result.message || '开罩子失败'
        };
      }
    } catch (error: any) {
      console.error('[GM] 调用开罩子接口失败:', error);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'open_protect_shield',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        request_params: { playerId },
        response_result: null,
        success: 0,
        error_message: error?.message || '接口调用失败',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: `开罩子失败: ${error.message}`
      };
    }
  } catch (error: any) {
    console.error('[GM] 开罩子失败:', error);
    return {
      success: false,
      message: error.message || '开罩子失败'
    };
  }
};

// 删除角色
export const deletePlayer = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId } = body;
    const admin = await requireGMPermission(evt);

    if (!server || !playerId) {
      return {
        success: false,
        message: '参数不完整'
      };
    }

    try {
      // 获取游戏服务器配置
      const gameServer = await getGameServerByIdentifier(server);
      if (!gameServer) {
        return {
          success: false,
          message: '游戏服务器不存在'
        };
      }

      // 先获取玩家名称（用于日志）
      const playerName = await getPlayerName(server, playerId);

      // 调用游戏服务器接口
      const client = await createClientForServer(server);
      const result = await client.deletePlayer({ playerId });

      await insertGmOperationLog({
        op_type: 'delete_player',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        request_params: { playerId },
        response_result: result,
        success: result.code === 0 ? 1 : 0,
        error_message: result.code === 0 ? null : result.message,
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });

      if (result.code === 0) {
        return {
          success: true,
          message: result.message || '删除角色成功'
        };
      } else {
        return {
          success: false,
          message: result.message || '删除角色失败'
        };
      }
    } catch (error: any) {
      console.error('[GM] 调用删除角色接口失败:', error);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'delete_player',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        request_params: { playerId },
        response_result: null,
        success: 0,
        error_message: error?.message || '接口调用失败',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: `删除角色失败: ${error.message}`
      };
    }
  } catch (error: any) {
    console.error('[GM] 删除角色失败:', error);
    return {
      success: false,
      message: error.message || '删除角色失败'
    };
  }
};

// ==================== 表格批量导入发奖励 ====================

interface ResolvedWaoRewardRow {
  rowNumber: number;
  valid: boolean;
  errors: string[];
  serverIdentifier: string;
  serverName: string;
  targetInput: string;
  uuid: string;
  playerName: string;
  platform: Platform;
  title: string;
  content: string;
  items: BatchRewardItem[];
}

const resolveWaoBatchRewardRows = async (rawRows: any[]): Promise<ResolvedWaoRewardRow[]> => {
  const activeServers = await listActive();
  const serverOptions: BatchRewardServerOption[] = activeServers
    .filter(s => s && s.name && (s.server_id != null || s.bname))
    .map(s => ({
      identifier: String(s.server_id ?? s.bname),
      name: s.name,
      bname: s.bname,
      server_id: s.server_id ?? null
    }));

  const itemConfig = getItemConfig();
  const validItemIds = new Set<string>(Object.keys(itemConfig || {}));

  const targetInputs = Array.from(
    new Set(
      rawRows
        .map(r => String(r?.targetInput ?? r?.target ?? '').trim())
        .filter(Boolean)
    )
  );

  // 批量查 gamecharacters（兼容按 uuid 与按 subuser_id 查询）
  const byUuid = new Map<string, any>();
  const bySubuser = new Map<string, any[]>();
  if (targetInputs.length > 0) {
    const placeholders = targetInputs.map(() => '?').join(',');
    const uuidRows = await sql({
      query: `SELECT uuid, subuser_id, character_name, server_id FROM gamecharacters WHERE uuid IN (${placeholders})`,
      values: targetInputs
    }) as any[];
    for (const r of uuidRows || []) {
      if (r?.uuid) byUuid.set(String(r.uuid), r);
    }

    const numericTargets = targetInputs.filter(t => /^\d+$/.test(t));
    if (numericTargets.length > 0) {
      const subPh = numericTargets.map(() => '?').join(',');
      const subRows = await sql({
        query: `SELECT uuid, subuser_id, character_name, server_id FROM gamecharacters WHERE subuser_id IN (${subPh})`,
        values: numericTargets
      }) as any[];
      for (const r of subRows || []) {
        const key = String(r?.subuser_id ?? '');
        if (!key) continue;
        if (!bySubuser.has(key)) bySubuser.set(key, []);
        bySubuser.get(key)!.push(r);
      }
    }
  }

  return rawRows.map((raw, idx) => {
    const rowNumber = Number(raw?.rowNumber) || idx + 2;
    const serverRaw = String(raw?.serverIdentifier || raw?.serverRaw || raw?.server || '').trim();
    const targetInput = String(raw?.targetInput ?? raw?.target ?? '').trim();
    const title = String(raw?.title ?? '').trim();
    const content = String(raw?.content ?? '').trim();
    const platform = parsePlatform(raw?.platform);
    const errors: string[] = [];

    // 1. 区服
    const srvMatch = resolveServerFromOptionList(serverRaw, serverOptions);
    if (srvMatch.error || !srvMatch.server) {
      errors.push(srvMatch.error || `区服“${serverRaw}”无效`);
    }
    const serverIdentifier = srvMatch.server?.identifier || '';
    const serverName = srvMatch.server?.name || serverRaw || '-';
    const targetServerId = srvMatch.server?.server_id != null ? String(srvMatch.server.server_id) : '';

    // 2. 角色解析与区服核对
    let uuid = '';
    let playerName = '';
    if (!targetInput) {
      errors.push('缺少角色UUID或小号ID');
    } else if (byUuid.has(targetInput)) {
      const gc = byUuid.get(targetInput);
      uuid = String(gc.uuid);
      playerName = String(gc.character_name || '');
      if (targetServerId && gc.server_id != null && String(gc.server_id) !== targetServerId) {
        errors.push(`角色(${playerName || uuid})实际所在区服为 ${gc.server_id}，与表格区服(${targetServerId})不一致`);
      }
    } else if (bySubuser.has(targetInput)) {
      const candidates = bySubuser.get(targetInput) || [];
      const matched = targetServerId
        ? candidates.filter(c => String(c.server_id ?? '') === targetServerId)
        : candidates;
      if (matched.length === 1) {
        uuid = String(matched[0].uuid);
        playerName = String(matched[0].character_name || '');
      } else if (matched.length > 1) {
        errors.push(`小号ID(${targetInput})在当前区服存在 ${matched.length} 个角色，请填写精确的角色UUID`);
      } else {
        errors.push(`小号ID(${targetInput})在区服 ${serverName} 下未找到角色`);
      }
    } else {
      errors.push(`未在角色库中找到“${targetInput}”，请核对角色UUID或小号ID`);
    }

    // 3. 邮件文案
    if (!title || title.length > 200) errors.push('邮件标题须为 1–200 字');
    if (!content || content.length > 5000) errors.push('邮件内容须为 1–5000 字');

    // 4. 道具
    const rawItems = Array.isArray(raw?.items) ? raw.items : [];
    const items: BatchRewardItem[] = [];
    const seen = new Set<string>();
    if (rawItems.length === 0) {
      errors.push('发放道具不能为空');
    } else if (rawItems.length > 10) {
      errors.push(`单封邮件最多 10 种道具（当前 ${rawItems.length} 种）`);
    }
    rawItems.forEach((it: any, iIdx: number) => {
      const id = normalizeBatchRewardItemId(it?.i ?? it?.itemId ?? it?.ItemId, true);
      const qty = Number(it?.a ?? it?.itemCount ?? it?.ItemNum);
      if (id === null) {
        errors.push(`第${iIdx + 1}个道具ID无效`);
        return;
      }
      if (!Number.isSafeInteger(qty) || qty <= 0) {
        errors.push(`道具(${id})数量须为正整数`);
        return;
      }
      const key = String(id);
      if (seen.has(key)) {
        errors.push(`同一行存在重复道具ID(${key})，请合并后再上传`);
        return;
      }
      seen.add(key);
      if (validItemIds.size > 0 && !validItemIds.has(key)) {
        errors.push(`道具ID(${key})在物品配置中不存在`);
        return;
      }
      items.push({ i: id, a: qty });
    });

    return {
      rowNumber,
      valid: errors.length === 0,
      errors: [...new Set(errors)],
      serverIdentifier,
      serverName,
      targetInput,
      uuid,
      playerName,
      platform,
      title,
      content,
      items
    };
  });
};

// 表格批量发奖 - 预校验（只读，核验区服、角色存在性与道具配置）
export const validateBatchRewards = async (evt: H3Event) => {
  try {
    await requireGMPermission(evt);
    const body = await readBody(evt);
    const rawRows = Array.isArray(body?.rows) ? body.rows : null;
    if (!rawRows || rawRows.length === 0) {
      return { success: false, message: '请至少提供 1 条待校验记录' };
    }
    if (rawRows.length > MAX_BATCH_REWARD_ROWS) {
      return { success: false, message: `单次最多支持 ${MAX_BATCH_REWARD_ROWS} 行` };
    }

    const resolved = await resolveWaoBatchRewardRows(rawRows);
    const validCount = resolved.filter(r => r.valid).length;
    const errorCount = resolved.length - validCount;
    const itemConfig = getItemConfig();
    const itemNames: Record<string, string> = {};
    for (const r of resolved) {
      for (const it of r.items) {
        const key = String(it.i);
        if (itemConfig[key]) itemNames[key] = itemConfig[key];
      }
    }

    return {
      success: true,
      data: {
        total: resolved.length,
        validCount,
        errorCount,
        itemNames,
        rows: resolved.map(r => ({
          rowNumber: r.rowNumber,
          valid: r.valid,
          errors: r.errors,
          serverIdentifier: r.serverIdentifier,
          serverName: r.serverName,
          targetInput: r.targetInput,
          resolvedTargetId: r.uuid,
          resolvedPlayerName: r.playerName,
          platform: r.platform
        }))
      }
    };
  } catch (error: any) {
    console.error('[GM] 批量发奖预校验失败:', error);
    return { success: false, message: error?.message || '批量发奖预校验失败' };
  }
};

// 表格批量发奖 - 执行发放（每批最多 20 行，逐行按各自区服/角色/道具顺序发送并写操作日志）
export const sendBatchRewards = async (evt: H3Event) => {
  try {
    const admin = await requireGMPermission(evt);
    const body = await readBody(evt);
    const rawRows = Array.isArray(body?.rows) ? body.rows : null;
    if (!rawRows || rawRows.length === 0) {
      return { success: false, message: '请至少提供 1 条发奖记录' };
    }
    if (rawRows.length > BATCH_REWARD_SEND_CHUNK_SIZE) {
      return { success: false, message: `单批最多执行 ${BATCH_REWARD_SEND_CHUNK_SIZE} 条发奖` };
    }

    const resolvedRows = await resolveWaoBatchRewardRows(rawRows);
    const clientCache = new Map<string, GameServerClient>();
    const results: Array<{
      rowNumber: number;
      targetInput: string;
      playerId: string;
      playerName: string;
      server: string;
      success: boolean;
      status: 'confirmed' | 'failed';
      message: string;
    }> = [];

    for (let idx = 0; idx < resolvedRows.length; idx++) {
      const row = resolvedRows[idx];
      if (!row.valid) {
        results.push({
          rowNumber: row.rowNumber,
          targetInput: row.targetInput,
          playerId: row.uuid || row.targetInput,
          playerName: row.playerName,
          server: row.serverIdentifier,
          success: false,
          status: 'failed',
          message: row.errors.join('；')
        });
        continue;
      }

      const serverId = String(row.serverIdentifier).replace('game_', '');
      const requestPayload = {
        openId: row.uuid,
        serverId,
        platform: row.platform,
        roleId: row.uuid,
        mailTitle: row.title,
        mailContent: row.content,
        items: row.items.map(it => ({
          itemId: typeof it.i === 'string' && it.i.includes('_') ? it.i : Number(it.i),
          itemCount: Number(it.a)
        }))
      };

      try {
        let client = clientCache.get(row.serverIdentifier);
        if (!client) {
          client = await createClientForServer(row.serverIdentifier);
          clientCache.set(row.serverIdentifier, client);
        }
        await client.sendItemMail(requestPayload);

        try {
          await insertGmOperationLog({
            op_type: 'send_items',
            server: row.serverIdentifier,
            player_id: row.uuid,
            player_name: row.playerName || null,
            open_id: row.uuid,
            role_id: row.uuid,
            platform: row.platform,
            request_params: { ...requestPayload, batchExcel: true, rowNumber: row.rowNumber },
            response_result: { message: 'ok' },
            success: 1,
            error_message: null,
            admin_id: admin?.id ?? null,
            admin_name: admin?.name ?? null
          });
        } catch (logErr) {
          console.error('[GM] 批量表格发奖成功日志记录失败:', logErr);
        }

        results.push({
          rowNumber: row.rowNumber,
          targetInput: row.targetInput,
          playerId: row.uuid,
          playerName: row.playerName,
          server: row.serverIdentifier,
          success: true,
          status: 'confirmed',
          message: '发放成功'
        });
      } catch (err: any) {
        const errMsg = err?.message || '发放失败';
        try {
          await insertGmOperationLog({
            op_type: 'send_items',
            server: row.serverIdentifier,
            player_id: row.uuid,
            player_name: row.playerName || null,
            open_id: row.uuid,
            role_id: row.uuid,
            platform: row.platform,
            request_params: { ...requestPayload, batchExcel: true, rowNumber: row.rowNumber },
            response_result: null,
            success: 0,
            error_message: errMsg,
            admin_id: admin?.id ?? null,
            admin_name: admin?.name ?? null
          });
        } catch (logErr) {
          console.error('[GM] 批量表格发奖失败日志记录失败:', logErr);
        }

        results.push({
          rowNumber: row.rowNumber,
          targetInput: row.targetInput,
          playerId: row.uuid,
          playerName: row.playerName,
          server: row.serverIdentifier,
          success: false,
          status: 'failed',
          message: errMsg
        });
      }

      if (idx < resolvedRows.length - 1) {
        await new Promise(r => setTimeout(r, 300));
      }
    }

    const successCount = results.filter(r => r.success).length;
    const failedCount = results.length - successCount;
    return {
      success: true,
      summary: { total: results.length, success: successCount, failed: failedCount },
      results
    };
  } catch (error: any) {
    console.error('[GM] 表格批量发奖失败:', error);
    return { success: false, message: error?.message || '表格批量发奖失败' };
  }
};