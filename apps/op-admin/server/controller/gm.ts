import { H3Event, readBody, getQuery, createError } from 'h3';
import * as AdminModel from '../model/admin';
import { requireActiveAdminSession } from '../utils/adminSession';
import { IdipClient } from './gmport';
import type { RowDataPacket } from 'mysql2';
import { gameDbSql, getGameDatabases, checkGameDatabase } from '../db/gameDb';
import { listActive, getByIdentifier as getGameServerByIdentifier } from '../model/gameServers';
import { insertGmOperationLog } from '../model/gmOperationLogs';
import { getItemConfig } from '../utils/itemConfig';
import {
  BATCH_REWARD_SEND_CHUNK_SIZE,
  MAX_BATCH_REWARD_ROWS,
  normalizeBatchRewardItemId,
  resolveServerFromOptionList,
  type BatchRewardItem,
  type BatchRewardServerOption
} from '../../utils/batchRewardSpreadsheet';

// 根据区服动态创建 IdipClient（优先使用 GameServers.webhost）
const createIdipClientForServer = async (identifier: string): Promise<IdipClient> => {
  // 读取区服配置
  const cfg = await getGameServerByIdentifier(identifier);
  if (!cfg || cfg.is_active !== 1) throw new Error('未找到已启用的游戏服务器');
  const rawBase = cfg.webhost.replace(/\/+$/, '');
  // 补齐 /script 前缀（如果未包含）
  const baseURL = rawBase.includes('/script') ? rawBase : `${rawBase}/script`;
  const timeoutMs = parseInt(process.env.GM_TIMEOUT_MS || '10000');
  return new IdipClient({ baseURL, directMode: true, timeoutMs });
};

// 根据区服获取玩家名称
const getPlayerName = async (bname: string, playerId: string): Promise<string | null> => {
  try {
    const rows = await gameDbSql({
      query: 'SELECT name FROM player WHERE id = ? LIMIT 1',
      values: [playerId],
      database: bname
    }) as RowDataPacket[];
    return rows && rows[0] ? (rows[0] as any).name || null : null;
  } catch {
    return null;
  }
};

// 权限验证函数
const requireGMPermission = async (event: H3Event) => {
  const adminId = await requireActiveAdminSession(event);
  const admin = await AdminModel.getAdminWithPermissions(adminId);
  if (!admin || Number(admin.is_active) !== 1 || admin.level !== 0) {
    throw createError({ statusCode: 403, statusMessage: '无权限访问GM功能' });
  }
  return admin;
};

// 获取服务器列表
export const getServers = async (evt: H3Event) => {
  try {
    const activeServers = await listActive();
    const data = activeServers
      .filter(s => s && s.name && s.bname)
      .map(s => ({
        name: s.name,
        bname: s.bname,
        server_id: s.server_id ?? null,
        count_online: s.count_online ?? null
      }));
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
        WHERE invalid = 0 AND isActive = 1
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

    // 获取partition（服务器ID）
    const partition = server.replace('game_', '');
    
    try {
      // 处理平台ID: iOS=2, Android=1
      let platId: 1 | 2 = 1; // 默认Android
      if (typeof platform === 'string') {
        platId = platform.toLowerCase() === 'ios' ? 2 : 1;
      } else if (typeof platform === 'number') {
        platId = platform === 2 ? 2 : 1;
      }
      
      // 调用GM接口封号
      const idipClient = await createIdipClientForServer(server);
      const requestPayload = {
        partition,
        platId,
        openId,
        banSeconds: Number(duration),
        banReason: reason
      };
      await idipClient.banUser(requestPayload);

      // 更新数据库中的封号时间
      const forbidenTime = Date.now() + Number(duration) * 1000;
      await gameDbSql({
        query: 'UPDATE player SET forbidenTime = ? WHERE id = ?',
        values: [forbidenTime, playerId],
        database: server
      });

      console.log('[GM] Ban success:', { playerId, duration });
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
      return {
        success: true,
        message: '封号成功'
      };
    } catch (idipError: any) {
      console.error('[GM] IDIP接口调用失败:', idipError);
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
        request_params: { partition, openId, duration, reason },
        response_result: null,
        success: 0,
        error_message: idipError?.message || 'IDIP错误'
      });
      // 即使IDIP失败，也尝试更新数据库
      const forbidenTime = Date.now() + Number(duration) * 1000;
      await gameDbSql({
        query: 'UPDATE player SET forbidenTime = ? WHERE id = ?',
        values: [forbidenTime, playerId],
        database: server
      });
      
      return {
        success: true,
        message: '封号成功（数据库已更新）'
      };
    }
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

    // 获取partition（服务器ID）
    const partition = server.replace('game_', '');
    
    try {
      // 处理平台ID: iOS=2, Android=1
      let platId: 1 | 2 = 1; // 默认Android
      if (typeof platform === 'string') {
        platId = platform.toLowerCase() === 'ios' ? 2 : 1;
      } else if (typeof platform === 'number') {
        platId = platform === 2 ? 2 : 1;
      }
      
      // 调用IDIP接口解封（接口会自动更新数据库）
      const idipClient = await createIdipClientForServer(server);
      const requestPayload = {
        partition,
        platId,
        openId
      };
      await idipClient.unbanUser(requestPayload);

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
    } catch (idipError: any) {
      console.error('[GM] IDIP接口调用失败:', idipError);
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
        request_params: { partition, openId },
        response_result: null,
        success: 0,
        error_message: idipError?.message || 'IDIP错误'
      });
      
      return {
        success: false,
        message: `解封失败: ${idipError?.message || 'IDIP错误'}`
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

    // 获取partition（服务器ID）
    const partition = server.replace('game_', '');

    try {
      // 处理平台ID: iOS=2, Android=1
      let platId: 1 | 2 = 1; // 默认Android
      if (typeof platform === 'string') {
        platId = platform.toLowerCase() === 'ios' ? 2 : 1;
      } else if (typeof platform === 'number') {
        platId = platform === 2 ? 2 : 1;
      }
      
      const idipClient = await createIdipClientForServer(server);
      const requestPayload = {
        partition,
        platId,
        openId,
        roleId: roleId || playerId,
        title,
        content,
        items
      };
      await idipClient.sendItems(requestPayload);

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
    } catch (idipError: any) {
      console.error('[GM] IDIP接口调用失败:', idipError);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'send_items',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        role_id: String(roleId || playerId),
        platform: String(platform ?? ''),
        request_params: { partition, openId, roleId: roleId || playerId, title, content, items },
        response_result: null,
        success: 0,
        error_message: idipError?.message || 'IDIP错误',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: `发放失败: ${idipError.message}`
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

    // 获取partition（服务器ID）
    const partition = server.replace('game_', '');

    try {
      // 处理平台ID: iOS=2, Android=1
      let platId: 1 | 2 = 1; // 默认Android
      if (typeof platform === 'string') {
        platId = platform.toLowerCase() === 'ios' ? 2 : 1;
      } else if (typeof platform === 'number') {
        platId = platform === 2 ? 2 : 1;
      }
      
      const idipClient = await createIdipClientForServer(server);
      const requestPayload = {
        partition,
        platId,
        openId,
        diamond: Number(diamond)
      };
      await idipClient.gmRecharge(requestPayload);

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
    } catch (idipError: any) {
      console.error('[GM] IDIP接口调用失败:', idipError);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'recharge',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        platform: String(platform ?? ''),
        request_params: { partition, openId, diamond: Number(diamond) },
        response_result: null,
        success: 0,
        error_message: idipError?.message || 'IDIP错误',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: `充值失败: ${idipError.message}`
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

    // 获取partition（服务器ID）
    const partition = server.replace('game_', '');

    try {
      // 处理平台ID: iOS=2, Android=1  
      let platId: 1 | 2 = 1; // 默认Android
      if (typeof platform === 'string') {
        platId = platform.toLowerCase() === 'ios' ? 2 : 1;
      } else if (typeof platform === 'number') {
        platId = platform === 2 ? 2 : 1;
      }
      
      const idipClient = await createIdipClientForServer(server);
      const requestPayload = {
        partition,
        platId,
        openId,
        roleId: roleId || playerId,
        title,
        content
      };
      await idipClient.sendTextMail(requestPayload);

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
    } catch (idipError: any) {
      console.error('[GM] IDIP接口调用失败:', idipError);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'send_mail',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: String(openId),
        role_id: String(roleId || playerId),
        platform: String(platform ?? ''),
        request_params: { partition, openId, roleId: roleId || playerId, title, content },
        response_result: null,
        success: 0,
        error_message: idipError?.message || 'IDIP错误',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: `发送失败: ${idipError.message}`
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

// 迁移平台（使用IDIP接口）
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

    // 获取partition（服务器ID）
    const partition = server.replace('game_', '');

    try {
      const idipClient = await createIdipClientForServer(server);
      const requestPayload = {
        partition,
        areaId: areaId as 1 | 2,
        openId: String(openId)
      };
      
      const response = await idipClient.platformTransfer(requestPayload);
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
          Result: response.body.Result,
          RetMsg: response.body.RetMsg || 'success'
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
    } catch (idipError: any) {
      console.error('[GM] IDIP调用失败:', idipError);
      const playerName = await getPlayerName(server, playerId || openId);
      await insertGmOperationLog({
        op_type: 'migrate_platform',
        server,
        player_id: String(playerId || openId),
        player_name: playerName || null,
        open_id: String(openId),
        role_id: String(playerId || openId),
        platform: `${platform} -> ${targetPlatform}`,
        request_params: { partition, areaId, openId, currentPlatform: platform, targetPlatform },
        response_result: null,
        success: 0,
        error_message: idipError?.message || 'IDIP调用失败',
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });
      return {
        success: false,
        message: idipError.message || '平台迁移失败'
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

    const partition = String(server).replace('game_', '');
    const idipClient = await createIdipClientForServer(server);

    const results: Array<{ playerId: string; openId: string; success: boolean; message?: string }> = [];

    // 顺序执行 + 0.5 秒间隔
    for (let i = 0; i < deduped.length; i++) {
      const t = deduped[i] || {};
      const playerId = String(t.playerId || '');
      const openId = String(t.openId || '');
      const roleId = String(t.roleId || playerId);
      const platform = t.platform;

      // 平台: iOS=2, Android=1
      let platId: 1 | 2 = 1;
      if (typeof platform === 'string') {
        platId = platform.toLowerCase() === 'ios' ? 2 : 1;
      } else if (typeof platform === 'number') {
        platId = platform === 2 ? 2 : 1;
      }

      const requestPayload = {
        partition,
        platId,
        openId,
        roleId,
        title,
        content,
        items
      };

      try {
        await idipClient.sendItems(requestPayload);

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
      } catch (idipError: any) {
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
          error_message: idipError?.message || 'IDIP错误',
          admin_id: admin?.id ?? null,
          admin_name: admin?.name ?? null
        });

        results.push({ playerId, openId, success: false, message: idipError?.message || 'IDIP错误' });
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

// 开罩子
export const openProtectShield = async (evt: H3Event) => {
  try {
    const body = await readBody(evt);
    const { server, playerId } = body;
    const minutes = body.minutes === undefined ? 1440 : Number(body.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 43200) {
      return { success: false, message: '保护时间必须为 1–43200 分钟' };
    }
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

      // 从实际游戏角色读取身份，不能用后台小号 ID 代替游戏 OpenId。
      const players = await gameDbSql({
        database: gameServer.bname,
        query: 'SELECT id, name, openid, puid, platform, serverId FROM player WHERE id = ? AND invalid = 0 LIMIT 1',
        values: [String(playerId)]
      }) as any[];
      const player = players[0];
      if (!player) throw new Error('游戏服中没有找到该角色');
      const platform = String(player.platform || '').toLowerCase();
      if (!['android', 'ios'].includes(platform)) throw new Error('无法确认角色平台');
      const openId = String(player.openid || '').trim();
      const partition = String(player.serverId || '').trim();
      if (!openId || !partition || ![openId, `${openId}#${platform}`].includes(String(player.puid))) {
        throw new Error('角色账号映射不一致，停止开罩');
      }
      const matches = await gameDbSql({
        database: gameServer.bname,
        query: 'SELECT id FROM player WHERE puid = ? AND serverId = ? AND invalid = 0',
        values: [player.puid, partition]
      }) as any[];
      if (matches.length !== 1 || String(matches[0].id) !== String(playerId)) throw new Error('账号映射存在多个角色，停止开罩');
      const client = await createIdipClientForServer(server);
      const startedAt = Math.floor(Date.now() / 1000);
      const result = await client.openProtectShield({ partition, platId: platform === 'android' ? 1 : 2, openId, minutes });
      const endTime = Number(result.body.EndTime);
      if (!Number.isFinite(endTime) || endTime < startedAt + minutes * 60 - 60) throw new Error('游戏服未返回预期的保护结束时间，请核查后勿重复提交');
      const playerName = player.name;
      await insertGmOperationLog({
        op_type: 'open_protect_shield',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        request_params: { playerId, minutes, endpoint: 'idip/4423' },
        response_result: result,
        success: 1,
        error_message: null,
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });

      return { success: true, message: '保护罩已开启，保留已有更长保护时间', data: { endTime, minutes } };
    } catch (error: any) {
      console.error('[GM] 调用开罩子接口失败:', error);
      const playerName = await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'open_protect_shield',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        request_params: { playerId, minutes, endpoint: 'idip/4423' },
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

    let targetPlayer: any = null;
    let requestParams: Record<string, any> = { playerId: String(playerId), endpoint: 'idip/4463' };

    try {
      // 获取游戏服务器配置
      const gameServer = await getGameServerByIdentifier(server);
      if (!gameServer || gameServer.is_active !== 1) {
        return {
          success: false,
          message: '游戏服务器不存在或未启用'
        };
      }

      // 从实际游戏角色读取身份信息，校验角色存在且未被删除
      const players = await gameDbSql({
        database: gameServer.bname,
        query: 'SELECT id, name, openid, puid, platform, serverId, isActive FROM player WHERE id = ? AND invalid = 0 LIMIT 1',
        values: [String(playerId)]
      }) as any[];
      const player = players[0];
      if (!player) {
        throw new Error('游戏服中没有找到该角色');
      }
      targetPlayer = player;
      if (Number(player.isActive) === 0) {
        throw new Error('该角色已被删除');
      }

      const openId = String(player.openid || '').trim();
      const rawPlatform = String(player.platform || '').trim();
      const partition = String(player.serverId || String(server).replace(/^game_/, '')).trim();
      if (!openId || !partition) {
        throw new Error('角色身份信息不完整，停止删除');
      }

      const platId: 1 | 2 | undefined = rawPlatform === 'android' ? 1 : (rawPlatform === 'ios' ? 2 : undefined);
      requestParams = {
        playerId: String(player.id),
        roleId: String(player.id),
        openId,
        partition,
        ...(platId !== undefined ? { platId } : {}),
        endpoint: 'idip/4463'
      };

      // 调用游戏服正式 IDIP 删除角色接口（idip/4463，对应 DeleteRoleHandler）
      const idipClient = await createIdipClientForServer(server);
      const result = await idipClient.deleteRole({
        partition,
        openId,
        roleId: String(player.id),
        ...(platId !== undefined ? { platId } : {})
      });

      await insertGmOperationLog({
        op_type: 'delete_player',
        server,
        player_id: String(player.id),
        player_name: player.name || null,
        open_id: openId,
        role_id: String(player.id),
        platform: rawPlatform || null,
        request_params: requestParams,
        response_result: result,
        success: 1,
        error_message: null,
        admin_id: admin?.id ?? null,
        admin_name: admin?.name ?? null
      });

      return {
        success: true,
        message: '删除角色成功'
      };
    } catch (error: any) {
      console.error('[GM] 调用删除角色接口失败:', error);
      const playerName = targetPlayer?.name || await getPlayerName(server, playerId);
      await insertGmOperationLog({
        op_type: 'delete_player',
        server,
        player_id: String(playerId),
        player_name: playerName || null,
        open_id: targetPlayer?.openid ? String(targetPlayer.openid) : null,
        role_id: String(playerId),
        platform: targetPlayer?.platform ? String(targetPlayer.platform) : null,
        request_params: requestParams,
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

interface ResolvedMainRewardRow {
  rowNumber: number;
  valid: boolean;
  errors: string[];
  serverIdentifier: string; // bname，例如 game_1
  serverName: string;
  targetInput: string;
  playerId: string;
  openId: string;
  playerName: string;
  platform: 'android' | 'ios';
  title: string;
  content: string;
  items: BatchRewardItem[];
}

const resolveMainBatchRewardRows = async (rawRows: any[]): Promise<ResolvedMainRewardRow[]> => {
  const activeServers = await listActive();
  const serverOptions: BatchRewardServerOption[] = activeServers
    .filter(s => s && s.name && s.bname)
    .map(s => ({
      identifier: String(s.bname),
      name: s.name,
      bname: s.bname,
      server_id: s.server_id ?? null,
      count_online: s.count_online ?? null
    }));

  const itemConfig = getItemConfig();
  const validItemIds = new Set<string>(Object.keys(itemConfig || {}));

  // 先做区服映射并按区服收集待查玩家标识（支持按 player.id 或 player.openid 查询）
  const serverTargetBuckets = new Map<string, Set<string>>();
  const preMapped = rawRows.map((raw, idx) => {
    const rowNumber = Number(raw?.rowNumber) || idx + 2;
    const serverRaw = String(raw?.serverIdentifier || raw?.serverRaw || raw?.server || '').trim();
    const targetInput = String(raw?.targetInput ?? raw?.target ?? '').trim();
    const srvMatch = resolveServerFromOptionList(serverRaw, serverOptions);
    if (srvMatch.server && targetInput) {
      const bname = srvMatch.server.identifier;
      if (!serverTargetBuckets.has(bname)) serverTargetBuckets.set(bname, new Set());
      serverTargetBuckets.get(bname)!.add(targetInput);
    }
    return { raw, rowNumber, serverRaw, targetInput, srvMatch };
  });

  // 逐区服批量查询游戏库 player 表
  const playerCacheByServer = new Map<
    string,
    {
      dbError?: string;
      byId: Map<string, any>;
      byOpenId: Map<string, any[]>;
    }
  >();

  for (const [bname, targetSet] of serverTargetBuckets.entries()) {
    const byId = new Map<string, any>();
    const byOpenId = new Map<string, any[]>();
    const targets = Array.from(targetSet);
    try {
      const dbExists = await checkGameDatabase(bname);
      if (!dbExists) {
        playerCacheByServer.set(bname, { dbError: `区服数据库(${bname})不可访问`, byId, byOpenId });
        continue;
      }
      const placeholders = targets.map(() => '?').join(',');
      const playerRows = (await gameDbSql({
        database: bname,
        query: `SELECT id, openid, name, platform FROM player WHERE invalid = 0 AND isActive = 1 AND (id IN (${placeholders}) OR openid IN (${placeholders}))`,
        values: [...targets, ...targets]
      })) as RowDataPacket[];

      for (const p of playerRows || []) {
        const pid = String((p as any).id || '');
        const oid = String((p as any).openid || '');
        if (pid) byId.set(pid, p);
        if (oid) {
          if (!byOpenId.has(oid)) byOpenId.set(oid, []);
          byOpenId.get(oid)!.push(p);
        }
      }
      playerCacheByServer.set(bname, { byId, byOpenId });
    } catch (err: any) {
      playerCacheByServer.set(bname, {
        dbError: `查询区服(${bname})角色失败：${err?.message || '数据库异常'}`,
        byId,
        byOpenId
      });
    }
  }

  return preMapped.map(({ raw, rowNumber, serverRaw, targetInput, srvMatch }) => {
    const title = String(raw?.title ?? '').trim();
    const content = String(raw?.content ?? '').trim();
    const errors: string[] = [];

    if (srvMatch.error || !srvMatch.server) {
      errors.push(srvMatch.error || `区服“${serverRaw}”无效`);
    }
    const serverIdentifier = srvMatch.server?.identifier || '';
    const serverName = srvMatch.server?.name || serverRaw || '-';

    let playerId = '';
    let openId = '';
    let playerName = '';
    let platform: 'android' | 'ios' = 'android';

    if (!targetInput) {
      errors.push('缺少玩家ID或OpenID');
    } else if (serverIdentifier) {
      const cache = playerCacheByServer.get(serverIdentifier);
      if (cache?.dbError) {
        errors.push(cache.dbError);
      } else if (cache?.byId.has(targetInput)) {
        const p = cache.byId.get(targetInput);
        playerId = String(p.id);
        openId = String(p.openid || '');
        playerName = String(p.name || '');
        platform = String(p.platform || '').toLowerCase() === 'ios' ? 'ios' : 'android';
        if (!openId) errors.push(`玩家(${playerId})缺少OpenID，无法发奖`);
      } else if (cache?.byOpenId.has(targetInput)) {
        const matches = cache.byOpenId.get(targetInput) || [];
        if (matches.length === 1) {
          const p = matches[0];
          playerId = String(p.id);
          openId = String(p.openid || '');
          playerName = String(p.name || '');
          platform = String(p.platform || '').toLowerCase() === 'ios' ? 'ios' : 'android';
        } else {
          errors.push(`OpenID(${targetInput})在区服 ${serverName} 匹配到 ${matches.length} 个角色，请填写精确的玩家ID`);
        }
      } else {
        errors.push(`区服 ${serverName} 中未找到活跃角色(${targetInput})`);
      }
    }

    if (!title || title.length > 200) errors.push('邮件标题须为 1–200 字');
    if (!content || content.length > 5000) errors.push('邮件内容须为 1–5000 字');

    const rawItems = Array.isArray(raw?.items) ? raw.items : [];
    const items: BatchRewardItem[] = [];
    const seen = new Set<string>();
    if (rawItems.length === 0) {
      errors.push('发放道具不能为空');
    } else if (rawItems.length > 10) {
      errors.push(`单封邮件最多 10 种道具（当前 ${rawItems.length} 种）`);
    }
    rawItems.forEach((it: any, iIdx: number) => {
      const id = normalizeBatchRewardItemId(it?.i ?? it?.itemId ?? it?.ItemId);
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
      items.push({ i: Number(id), a: qty });
    });

    return {
      rowNumber,
      valid: errors.length === 0,
      errors: [...new Set(errors)],
      serverIdentifier,
      serverName,
      targetInput,
      playerId,
      openId,
      playerName,
      platform,
      title,
      content,
      items
    };
  });
};

// 表格批量发奖 - 预校验（核验区服、游戏库角色与道具配置）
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

    const resolved = await resolveMainBatchRewardRows(rawRows);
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
          resolvedTargetId: r.playerId,
          resolvedOpenId: r.openId,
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

// 表格批量发奖 - 执行发放（每批最多 20 条，逐行经 IDIP 4283 发送并写入 GM 操作日志）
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

    const resolvedRows = await resolveMainBatchRewardRows(rawRows);
    const clientCache = new Map<string, IdipClient>();
    const results: Array<{
      rowNumber: number;
      targetInput: string;
      playerId: string;
      openId: string;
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
          playerId: row.playerId || row.targetInput,
          openId: row.openId,
          playerName: row.playerName,
          server: row.serverIdentifier,
          success: false,
          status: 'failed',
          message: row.errors.join('；')
        });
        continue;
      }

      const partition = String(row.serverIdentifier).replace(/^game_/, '');
      const platId: 1 | 2 = row.platform === 'ios' ? 2 : 1;
      const sendItemsPayload = row.items.map(it => ({
        ItemId: Number(it.i),
        ItemNum: Number(it.a)
      }));
      const requestPayload = {
        partition,
        platId,
        openId: row.openId,
        roleId: row.playerId,
        title: row.title,
        content: row.content,
        items: sendItemsPayload
      };

      try {
        let idipClient = clientCache.get(row.serverIdentifier);
        if (!idipClient) {
          idipClient = await createIdipClientForServer(row.serverIdentifier);
          clientCache.set(row.serverIdentifier, idipClient);
        }
        await idipClient.sendItems(requestPayload);

        try {
          await insertGmOperationLog({
            op_type: 'send_items',
            server: row.serverIdentifier,
            player_id: row.playerId,
            player_name: row.playerName || null,
            open_id: row.openId,
            role_id: row.playerId,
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
          playerId: row.playerId,
          openId: row.openId,
          playerName: row.playerName,
          server: row.serverIdentifier,
          success: true,
          status: 'confirmed',
          message: '发放成功'
        });
      } catch (err: any) {
        const rawErrMsg = err?.message || 'IDIP发放失败';
        const errMsg = /超时|timeout|abort/i.test(rawErrMsg)
          ? `${rawErrMsg}（可能该行包含游戏服不存在或未生效的道具ID，或游戏服接口无响应；重试前请先核对游戏内邮件并排查道具ID）`
          : rawErrMsg;
        try {
          await insertGmOperationLog({
            op_type: 'send_items',
            server: row.serverIdentifier,
            player_id: row.playerId,
            player_name: row.playerName || null,
            open_id: row.openId,
            role_id: row.playerId,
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
          playerId: row.playerId,
          openId: row.openId,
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