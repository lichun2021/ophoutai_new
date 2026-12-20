import { type H3Event, readBody, getQuery, createError, getCookie } from 'h3';
import * as AdminModel from '../model/admin';
import { verifyAdminSession } from '../utils/auth';
import { listActive, getByIdentifier, type GameServerConfig } from '../model/gameServers';
import { insertGmOperationLog } from '../model/gmOperationLogs';
import { getGmItem, searchGmItems } from '../utils/gmItems';
import { GmInterClient, normalizeWorldId, normalizeWuid, type GmMailItem, type GmMailResult, type ModerationChange, type ModerationState } from '../utils/gmInterClient';
import {
  BATCH_REWARD_SEND_CHUNK_SIZE,
  MAX_BATCH_REWARD_ROWS,
  normalizeBatchRewardItemId,
  resolveServerFromOptionList,
  type BatchRewardServerOption
} from '../../utils/batchRewardSpreadsheet';

const invalid = (message: string) => createError({ statusCode: 400, statusMessage: 'Invalid GM request', message });

export const requireGMPermission = async (event: H3Event) => {
  const session = await verifyAdminSession(getCookie(event, 'admin_sid'));
  if (!session.ok || !session.adminId) {
    throw createError({ statusCode: 401, statusMessage: 'Authentication required', message: '请先登录有效的管理员账号' });
  }
  const admin = await AdminModel.getAdminWithPermissions(session.adminId);
  if (!admin || Number(admin.is_active) !== 1) {
    throw createError({ statusCode: 403, statusMessage: 'Administrator disabled', message: '管理员不存在或已停用' });
  }
  if (Number(admin.level) !== 0) {
    throw createError({ statusCode: 403, statusMessage: 'GM access denied', message: '仅超级管理员可使用游戏运营功能' });
  }
  return admin;
};

function clientFor(server: GameServerConfig): GmInterClient {
  return new GmInterClient({
    // GameServers.webhost 可能指向旧邮件桥接端口（如 :8888），GM Inter 统一优先使用 GM_INTER_BASE_URL
    baseUrl: String(process.env.GM_INTER_BASE_URL || server.webhost || '').trim(),
    secret: process.env.GM_INTER_SECRET || '',
    timeoutMs: Number(process.env.GM_TIMEOUT_MS || '10000'),
  });
}

async function resolveServer(identifier: unknown) {
  if (typeof identifier !== 'string' && typeof identifier !== 'number') throw invalid('请选择游戏区服');
  const value = String(identifier).trim();
  if (!value) throw invalid('请选择游戏区服');
  const server = await getByIdentifier(value);
  if (!server || Number(server.is_active) !== 1) throw invalid('游戏区服不存在或已停用');
  try {
    return { server, worldId: normalizeWorldId(server.server_id), client: clientFor(server) };
  } catch (error: any) {
    throw createError({ statusCode: 503, statusMessage: 'GM configuration required', message: error.message });
  }
}

export const getServers = async (event: H3Event) => {
  await requireGMPermission(event);
  const active = await listActive();
  let unconfiguredCount = 0;
  const data = active.flatMap(server => {
    let worldId: number;
    try { worldId = normalizeWorldId(server.server_id); } catch {
      unconfiguredCount++;
      return [];
    }
    let configurationError: string | null = null;
    try { clientFor(server); } catch (error: any) { configurationError = error.message; }
    return [{
      name: server.name,
      bname: server.bname || '',
      server_id: worldId,
      identifier: String(worldId),
      is_configured: !configurationError,
      configuration_error: configurationError,
    }];
  });
  return {
    success: true, data, unconfiguredCount,
    message: unconfiguredCount ? `有 ${unconfiguredCount} 个区服缺少明确的游戏区服 ID，请完善区服配置` : '获取游戏区服成功',
  };
};

export const getPlayers = async (event: H3Event) => {
  await requireGMPermission(event);
  const query = getQuery(event);
  let wuid: string;
  try { wuid = normalizeWuid(query.wuid); } catch (error: any) { throw invalid(error.message); }
  const { worldId, client } = await resolveServer(query.server);
  try {
    const player = await client.getPlayer(worldId, wuid);
    return { success: true, data: player ? [player] : [], message: player ? '角色查询成功' : '该区服未找到此 WUID' };
  } catch (error: any) {
    throw createError({ statusCode: 502, statusMessage: 'Game query failed', message: error.message });
  }
};

export const getModeration = async (event: H3Event) => {
  await requireGMPermission(event);
  const query = getQuery(event);
  let wuid: string;
  try { wuid = normalizeWuid(query.wuid); } catch (error: any) { throw invalid(error.message); }
  const { worldId, client } = await resolveServer(query.server);
  try {
    return { success: true, data: await client.getModeration(worldId, wuid) };
  } catch (error: any) {
    throw createError({ statusCode: 502, statusMessage: 'Game query failed', message: error.message });
  }
};

function parseModerationChange(body: any): ModerationChange {
  const { kind, action, duration, reason } = body || {};
  if (kind !== 'ban' && kind !== 'mute') throw invalid('请选择封禁或禁言');
  if (action === 'clear') return { kind, action };
  if (action !== 'apply') throw invalid('请选择施加或解除限制');
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > 315360000) {
    throw invalid('限制时长须为 1–315360000 秒的整数');
  }
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 200) {
    throw invalid('请填写 1–200 字的限制原因');
  }
  return { kind, action, duration, reason: reason.trim() };
}

export const setModeration = async (event: H3Event) => {
  const admin = await requireGMPermission(event);
  const body = await readBody(event);
  const change = parseModerationChange(body);
  let wuid: string;
  try { wuid = normalizeWuid(body.wuid); } catch (error: any) { throw invalid(error.message); }
  const { worldId, client } = await resolveServer(body.server);
  let player;
  try {
    player = await client.getPlayer(worldId, wuid);
  } catch (error: any) {
    throw createError({ statusCode: 502, statusMessage: 'Game query failed', message: error.message });
  }
  if (!player) throw createError({ statusCode: 404, statusMessage: 'Player not found', message: '选定区服未找到该角色' });

  const opType = change.action === 'apply' ? change.kind : change.kind === 'ban' ? 'unban' : 'unmute';
  let state: ModerationState | null = null;
  let message: string;
  try {
    state = await client.setModeration(worldId, wuid, change);
    message = '游戏服已确认角色限制状态';
    if (state.disconnect === 'confirmed') message += '，该角色已下线';
    if (state.disconnect === 'not_online') message += '，该角色当前不在线';
    if (state.disconnect === 'unconfirmed') message += '，在线会话下线结果未确认';
  } catch {
    message = '操作结果未确认，请先刷新角色限制状态';
  }

  let auditWarning = false;
  try {
    await insertGmOperationLog({
      op_type: opType,
      server: String(worldId),
      player_id: wuid,
      player_name: player.name,
      role_id: wuid,
      admin_id: admin.id,
      admin_name: admin.name,
      request_params: { protocol: 'new_gmtools', worldId, wuid, ...change },
      response_result: { status: state ? 'confirmed' : 'unknown', state, message },
      success: state ? 1 : 0,
      error_message: state ? null : message,
    });
  } catch {
    auditWarning = true;
    console.error('[GM] 角色限制操作日志写入失败');
  }
  if (auditWarning) message += '。本次操作日志写入失败';
  return { success: state !== null, data: state, message };
};

export const getItems = async (event: H3Event) => {
  await requireGMPermission(event);
  const query = getQuery(event);
  if (Array.isArray(query.search) || (query.search !== undefined && typeof query.search !== 'string')) throw invalid('物品搜索参数格式错误');
  const search = String(query.search || '').trim();
  if (search.length > 200) throw invalid('物品搜索内容最多 200 字');
  const limit = query.limit === undefined ? 100 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw invalid('物品搜索条数须为 1–200');
  const result = searchGmItems(search, limit);
  return { success: true, data: result.items, total: result.total };
};

function mailBody(body: any): { title: string; content: string; items: GmMailItem[] } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('邮件参数格式错误');
  if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 200) throw invalid('邮件标题须为 1–200 字');
  if (typeof body.content !== 'string' || !body.content.trim() || body.content.trim().length > 5000) throw invalid('邮件正文须为 1–5000 字');
  const items = body.items ?? [];
  if (!Array.isArray(items) || items.length > 6) throw invalid('邮件最多包含 6 组附件');
  const seen = new Set<number>();
  const normalized = items.map((item: any) => {
    if (!item || !Number.isSafeInteger(item.i) || item.i <= 0 || !Number.isSafeInteger(item.a) || item.a <= 0) {
      throw invalid('附件物品 ID 和数量须为正安全整数');
    }
    if (!getGmItem(item.i)) throw invalid(`物品 ${item.i} 不在当前游戏物品库中`);
    if (seen.has(item.i)) throw invalid(`物品 ${item.i} 重复，请合并数量后发送`);
    seen.add(item.i);
    return { i: item.i, a: item.a };
  });
  return { title: body.title.trim(), content: body.content.trim(), items: normalized };
}

function recipients(body: any, batch: boolean): Array<{ playerId: string; name: string }> {
  const raw = batch ? body.players : [{ playerId: body.playerId }];
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 50) throw invalid('单次定向邮件须为 1–50 位玩家');
  const ids = new Set<string>();
  const targets: Array<{ playerId: string; name: string }> = [];
  for (const target of raw) {
    let id: string;
    try { id = normalizeWuid(target?.playerId); } catch (error: any) { throw invalid(error.message); }
    if (ids.has(id)) continue;
    ids.add(id);
    // Display names are annotations, never a way to resolve a different target.
    targets.push({ playerId: id, name: typeof target.name === 'string' ? target.name.slice(0, 200) : '' });
  }
  return targets;
}

async function deliver(event: H3Event, batch: boolean) {
  const admin = await requireGMPermission(event);
  const body = await readBody(event);
  const mail = mailBody(body);
  const targets = recipients(body, batch);
  const { worldId, client } = await resolveServer(body.server);
  // The Inter mail endpoint checks _id existence, but does not itself filter
  // game_user.w. Recheck the world before sending, including manually entered
  // batch targets and worlds sharing a merged database.
  const checked = new Map<string, { name?: string; failure?: GmMailResult }>();
  let nextTarget = 0;
  await Promise.all(Array.from({ length: Math.min(5, targets.length) }, async () => {
    while (nextTarget < targets.length) {
      const target = targets[nextTarget++];
      try {
        const player = await client.getPlayer(worldId, target.playerId);
        checked.set(target.playerId, player ? { name: player.name } : {
          failure: { playerId: target.playerId, success: false, status: 'failed', message: '选定区服未找到该 WUID，本次未发送' },
        });
      } catch (error: any) {
        checked.set(target.playerId, {
          failure: { playerId: target.playerId, success: false, status: 'failed', message: `角色校验失败：${error.message}；本次未发送` },
        });
      }
    }
  }));
  const validTargets = targets.filter(target => !checked.get(target.playerId)?.failure);
  const delivered = validTargets.length
    ? await client.sendMail(worldId, validTargets.map(target => target.playerId), mail.title, mail.content, mail.items)
    : [];
  const results = targets.map(target => checked.get(target.playerId)?.failure || delivered.find(result => result.playerId === target.playerId)!);
  let auditWarning = false;
  for (const result of results) {
    try {
      await insertGmOperationLog({
        op_type: mail.items.length ? 'send_items' : 'send_mail',
        server: String(worldId),
        player_id: result.playerId,
        player_name: checked.get(result.playerId)?.name || null,
        role_id: result.playerId,
        admin_id: admin.id,
        admin_name: admin.name,
        request_params: {
          protocol: 'new_gmtools',
          worldId,
          playerId: result.playerId,
          ...mail,
          item_names: Object.fromEntries(mail.items.map(item => [String(item.i), getGmItem(item.i)?.name || ''])),
          targetedBatch: batch,
        },
        response_result: { status: result.status, message: result.message },
        success: result.success ? 1 : 0,
        error_message: result.success ? null : result.message,
      });
    } catch {
      // A log write failure must not turn an acknowledged send into a failure
      // that would invite the operator to resend the same reward.
      auditWarning = true;
      console.error('[GM] 邮件操作日志写入失败，发送结果以游戏服确认信息为准');
    }
  }
  const successCount = results.filter(result => result.success).length;
  const failedCount = results.length - successCount;
  const unknownCount = results.filter(result => result.status === 'unknown').length;
  let message = failedCount ? `已确认 ${successCount} 人发送成功，${failedCount} 人失败或结果未确认` : `已确认 ${successCount} 人邮件发送成功`;
  if (unknownCount) message += '；请核对未确认玩家的游戏内邮件，勿直接重试';
  if (auditWarning) message += '；部分操作日志未能保存，请人工留存本次结果';
  return {
    success: failedCount === 0,
    data: { total: results.length, successCount, failedCount, unknownCount, results, auditWarning },
    message,
  };
}

export const sendMail = (event: H3Event) => deliver(event, false);
export const sendItems = (event: H3Event) => deliver(event, false);
export const sendItemsBatch = (event: H3Event) => deliver(event, true);

// ==================== 表格批量导入发奖励（OP Inter 协议） ====================

interface ResolvedOpRewardRow {
  rowNumber: number;
  valid: boolean;
  errors: string[];
  serverIdentifier: string;
  serverName: string;
  worldId: number;
  client: GmInterClient | null;
  targetInput: string;
  wuid: string;
  playerName: string;
  title: string;
  content: string;
  items: GmMailItem[];
}

async function resolveOpBatchRewardRows(rawRows: any[]): Promise<ResolvedOpRewardRow[]> {
  const active = await listActive();
  const serverEntries: Array<{
    option: BatchRewardServerOption;
    worldId: number;
    client: GmInterClient | null;
    configError: string | null;
  }> = [];

  for (const srv of active) {
    let worldId: number;
    try {
      worldId = normalizeWorldId(srv.server_id);
    } catch {
      continue;
    }
    let client: GmInterClient | null = null;
    let configError: string | null = null;
    try {
      client = clientFor(srv);
    } catch (err: any) {
      configError = err?.message || '区服运营接口尚未配置';
    }
    serverEntries.push({
      option: {
        identifier: String(worldId),
        name: srv.name,
        bname: srv.bname || '',
        server_id: worldId
      },
      worldId,
      client,
      configError
    });
  }

  const serverOptions = serverEntries.map(e => e.option);
  const entryById = new Map(serverEntries.map(e => [e.option.identifier, e]));

  // 第一遍：结构、区服、WUID、标题正文、物品库与6组上限校验
  const preliminary = rawRows.map((raw, idx) => {
    const rowNumber = Number(raw?.rowNumber) || idx + 2;
    const serverRaw = String(raw?.serverIdentifier || raw?.serverRaw || raw?.server || '').trim();
    const targetInput = String(raw?.targetInput ?? raw?.target ?? '').trim();
    const title = String(raw?.title ?? '').trim();
    const content = String(raw?.content ?? '').trim();
    const errors: string[] = [];

    const srvMatch = resolveServerFromOptionList(serverRaw, serverOptions);
    const matchedEntry = srvMatch.server ? entryById.get(srvMatch.server.identifier) || null : null;
    if (srvMatch.error || !matchedEntry) {
      errors.push(srvMatch.error || `区服“${serverRaw}”无效或未配置 server_id`);
    } else if (matchedEntry.configError || !matchedEntry.client) {
      errors.push(`区服 ${matchedEntry.option.name} 运营接口配置异常：${matchedEntry.configError || '未配置'}`);
    }

    let wuid = '';
    if (!targetInput) {
      errors.push('缺少角色 WUID');
    } else {
      try {
        wuid = normalizeWuid(targetInput);
      } catch (err: any) {
        errors.push(err?.message || `角色 WUID“${targetInput}”格式无效`);
      }
    }

    if (!title || title.length > 200) errors.push('邮件标题须为 1–200 字');
    if (!content || content.length > 5000) errors.push('邮件正文须为 1–5000 字');

    const rawItems = Array.isArray(raw?.items) ? raw.items : [];
    const items: GmMailItem[] = [];
    const seen = new Set<number>();
    if (rawItems.length === 0) {
      errors.push('发放道具不能为空');
    } else if (rawItems.length > 6) {
      errors.push(`单封邮件最多包含 6 组附件（当前 ${rawItems.length} 组，请拆分为多行）`);
    }
    rawItems.forEach((it: any, iIdx: number) => {
      const id = normalizeBatchRewardItemId(it?.i ?? it?.itemId ?? it?.ItemId, false);
      const qty = Number(it?.a ?? it?.itemCount ?? it?.ItemNum);
      if (id === null || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
        errors.push(`第${iIdx + 1}个物品 ID 须为正安全整数`);
        return;
      }
      if (!Number.isSafeInteger(qty) || qty <= 0) {
        errors.push(`物品 ${id} 的数量须为正安全整数`);
        return;
      }
      if (!getGmItem(id)) {
        errors.push(`物品 ${id} 不在当前游戏物品库中`);
        return;
      }
      if (seen.has(id)) {
        errors.push(`物品 ${id} 重复，请合并数量后再上传`);
        return;
      }
      seen.add(id);
      items.push({ i: id, a: qty });
    });

    return {
      rowNumber,
      errors,
      serverIdentifier: matchedEntry?.option.identifier || '',
      serverName: matchedEntry?.option.name || serverRaw || '-',
      worldId: matchedEntry?.worldId || 0,
      client: matchedEntry?.client || null,
      targetInput,
      wuid,
      title,
      content,
      items
    };
  });

  // 第二遍：并发度 <= 5 调用 Inter getPlayer 确认目标角色真实属于该区服
  const checkTasks = new Map<string, { worldId: number; wuid: string; client: GmInterClient }>();
  for (const row of preliminary) {
    if (row.client && row.worldId > 0 && row.wuid) {
      const key = `${row.worldId}::${row.wuid}`;
      if (!checkTasks.has(key)) {
        checkTasks.set(key, { worldId: row.worldId, wuid: row.wuid, client: row.client });
      }
    }
  }

  const taskList = Array.from(checkTasks.entries());
  const checkedPlayers = new Map<string, { name?: string; error?: string }>();
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(5, taskList.length) }, async () => {
      while (cursor < taskList.length) {
        const [key, task] = taskList[cursor++];
        try {
          const player = await task.client.getPlayer(task.worldId, task.wuid);
          checkedPlayers.set(
            key,
            player
              ? { name: player.name || '' }
              : { error: '选定区服未找到该 WUID 对应的角色' }
          );
        } catch (err: any) {
          checkedPlayers.set(key, { error: `角色校验失败：${err?.message || '查询异常'}` });
        }
      }
    })
  );

  return preliminary.map(row => {
    const errors = [...row.errors];
    let playerName = '';
    if (row.client && row.worldId > 0 && row.wuid) {
      const checked = checkedPlayers.get(`${row.worldId}::${row.wuid}`);
      if (checked?.error) {
        errors.push(checked.error);
      } else if (checked) {
        playerName = checked.name || '';
      }
    }

    return {
      rowNumber: row.rowNumber,
      valid: errors.length === 0,
      errors: [...new Set(errors)],
      serverIdentifier: row.serverIdentifier,
      serverName: row.serverName,
      worldId: row.worldId,
      client: row.client,
      targetInput: row.targetInput,
      wuid: row.wuid,
      playerName,
      title: row.title,
      content: row.content,
      items: row.items
    };
  });
}

// 表格批量发奖 - 预校验（核验区服、Inter角色存在性与 gmItemConfig 物品库）
export const validateBatchRewards = async (event: H3Event) => {
  await requireGMPermission(event);
  const body = await readBody(event);
  const rawRows = Array.isArray(body?.rows) ? body.rows : null;
  if (!rawRows || rawRows.length === 0) throw invalid('请至少提供 1 条待校验记录');
  if (rawRows.length > MAX_BATCH_REWARD_ROWS) throw invalid(`单次最多支持 ${MAX_BATCH_REWARD_ROWS} 行`);

  const resolved = await resolveOpBatchRewardRows(rawRows);
  const validCount = resolved.filter(r => r.valid).length;
  const errorCount = resolved.length - validCount;
  const itemNames: Record<string, string> = {};
  for (const r of resolved) {
    for (const it of r.items) {
      const meta = getGmItem(it.i);
      if (meta) itemNames[String(it.i)] = meta.name;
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
        resolvedTargetId: r.wuid,
        resolvedPlayerName: r.playerName
      }))
    }
  };
};

// 表格批量发奖 - 执行发放（每批最多 20 条，严格遵循 Inter 三态确认与操作审计）
export const sendBatchRewards = async (event: H3Event) => {
  const admin = await requireGMPermission(event);
  const body = await readBody(event);
  const rawRows = Array.isArray(body?.rows) ? body.rows : null;
  if (!rawRows || rawRows.length === 0) throw invalid('请至少提供 1 条发奖记录');
  if (rawRows.length > BATCH_REWARD_SEND_CHUNK_SIZE) {
    throw invalid(`单批最多执行 ${BATCH_REWARD_SEND_CHUNK_SIZE} 条发奖`);
  }

  const resolvedRows = await resolveOpBatchRewardRows(rawRows);
  let auditWarning = false;
  const results: Array<{
    rowNumber: number;
    playerId: string;
    playerName: string;
    server: string;
    success: boolean;
    status: 'confirmed' | 'failed' | 'unknown';
    message: string;
  }> = [];

  for (const row of resolvedRows) {
    let delivery: GmMailResult;
    if (!row.valid || !row.client) {
      delivery = {
        playerId: row.wuid || row.targetInput,
        success: false,
        status: 'failed',
        message: row.errors.join('；') || '参数校验失败，本次未发送'
      };
    } else {
      try {
        const sentList = await row.client.sendMail(
          row.worldId,
          [row.wuid],
          row.title,
          row.content,
          row.items
        );
        delivery = sentList.find(r => r.playerId === row.wuid) || {
          playerId: row.wuid,
          success: false,
          status: 'unknown',
          message: '发送结果未确认，请核对游戏内邮件，勿直接重试'
        };
      } catch (err: any) {
        delivery = {
          playerId: row.wuid,
          success: false,
          status: 'unknown',
          message: `发送结果未确认（${err?.message || '连接异常'}），请核对游戏内邮件，勿直接重试`
        };
      }
    }

    try {
      await insertGmOperationLog({
        op_type: 'send_items',
        server: row.worldId ? String(row.worldId) : row.serverIdentifier,
        player_id: delivery.playerId,
        player_name: row.playerName || null,
        role_id: delivery.playerId,
        admin_id: admin.id,
        admin_name: admin.name,
        request_params: {
          protocol: 'new_gmtools',
          worldId: row.worldId,
          playerId: delivery.playerId,
          title: row.title,
          content: row.content,
          items: row.items,
          item_names: Object.fromEntries(row.items.map(it => [String(it.i), getGmItem(it.i)?.name || ''])),
          batchExcel: true,
          rowNumber: row.rowNumber
        },
        response_result: { status: delivery.status, message: delivery.message },
        success: delivery.success ? 1 : 0,
        error_message: delivery.success ? null : delivery.message
      });
    } catch {
      auditWarning = true;
      console.error('[GM] 表格批量发奖操作日志写入失败，发送结果以游戏服确认信息为准');
    }

    results.push({
      rowNumber: row.rowNumber,
      playerId: delivery.playerId,
      playerName: row.playerName,
      server: row.serverIdentifier,
      success: delivery.success,
      status: delivery.status,
      message: delivery.message
    });
  }

  const successCount = results.filter(r => r.success).length;
  const failedCount = results.filter(r => r.status === 'failed').length;
  const unknownCount = results.filter(r => r.status === 'unknown').length;
  let message = failedCount || unknownCount
    ? `已确认 ${successCount} 条发送成功，${failedCount} 条失败，${unknownCount} 条结果未确认`
    : `已确认 ${successCount} 条邮件发送成功`;
  if (unknownCount) message += '；请核对未确认玩家的游戏内邮件，勿直接重试';
  if (auditWarning) message += '；部分操作日志未能保存，请人工留存本次结果';

  return {
    success: failedCount === 0 && unknownCount === 0,
    data: { total: results.length, successCount, failedCount, unknownCount, results, auditWarning },
    results,
    auditWarning,
    message
  };
};
