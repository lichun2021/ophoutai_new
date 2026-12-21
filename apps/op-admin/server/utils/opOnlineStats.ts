import { GmInterClient, normalizeWorldId, type GmOnlineStatsResult } from './gmInterClient';

export type OpOnlineServerInput = {
  id?: number;
  server_id?: number | null;
  name: string;
  bname?: string;
  webhost: string;
};

export type OpServerOnlineRow = {
  id: number | undefined;
  name: string;
  bname?: string;
  webhost: string;
  areaId: number;
  register: number;
  online: number;
  onlineAndroid: number;
  onlineIOS: number;
  svrName: string;
  error?: string;
};

export type OpOnlineStatsSummary = {
  totalOnline: number;
  totalRegister: number;
  servers: OpServerOnlineRow[];
  queriedGameNodes: number;
  failedGameNodes: number;
  warning?: string;
  error?: string;
};

export type QueryOpOnlineStatsOptions = {
  baseUrl?: string;
  secret?: string;
  timeoutMs?: number;
};

function extractWorldIdFromBName(bname: string): number | null {
  const m = String(bname || '').match(/(\d+)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function resolveServerWorldId(server: OpOnlineServerInput): number {
  const raw = server.server_id ?? extractWorldIdFromBName(server.bname || '') ?? server.id ?? 1;
  return normalizeWorldId(raw);
}

export async function queryOpOnlineStats(
  servers: OpOnlineServerInput[],
  options: QueryOpOnlineStatsOptions = {}
): Promise<OpOnlineStatsSummary> {
  if (!servers || servers.length === 0) {
    return {
      totalOnline: 0,
      totalRegister: 0,
      servers: [],
      queriedGameNodes: 0,
      failedGameNodes: 0,
      error: '没有启用的游戏服',
    };
  }

  const configuredBaseUrl = String(options.baseUrl ?? process.env.GM_INTER_BASE_URL ?? '').trim();
  const secret = String(options.secret ?? process.env.GM_INTER_SECRET ?? '').trim();
  const timeoutMs = options.timeoutMs ?? Number(process.env.GM_TIMEOUT_MS || '10000');

  // 按 Inter 服务地址分组，避免每个区服重复请求同一套游戏集群
  const groups = new Map<string, Array<{ server: OpOnlineServerInput; worldId: number }>>();
  const invalidRows: OpServerOnlineRow[] = [];

  for (const server of servers) {
    let worldId: number;
    try {
      worldId = resolveServerWorldId(server);
    } catch (err: any) {
      invalidRows.push({
        id: server.id,
        name: server.name,
        bname: server.bname,
        webhost: server.webhost,
        areaId: 0,
        register: 0,
        online: 0,
        onlineAndroid: 0,
        onlineIOS: 0,
        svrName: server.name,
        error: err?.message || '区服 ID 配置无效',
      });
      continue;
    }

    const baseUrl = configuredBaseUrl || String(server.webhost || '').trim();
    if (!groups.has(baseUrl)) groups.set(baseUrl, []);
    groups.get(baseUrl)!.push({ server, worldId });
  }

  const rowByServer = new Map<OpOnlineServerInput, OpServerOnlineRow>();
  let totalQueriedNodes = 0;
  let totalFailedNodes = 0;
  const warnings: string[] = [];

  await Promise.all(
    Array.from(groups.entries()).map(async ([baseUrl, entries]) => {
      const worldIds = entries.map((e) => e.worldId);
      let result: GmOnlineStatsResult;
      try {
        const client = new GmInterClient({ baseUrl, secret, timeoutMs });
        result = await client.getOnlineStats(worldIds);
      } catch (err: any) {
        const msg = err?.message || '查询游戏服在线数据失败';
        for (const { server, worldId } of entries) {
          rowByServer.set(server, {
            id: server.id,
            name: server.name,
            bname: server.bname,
            webhost: server.webhost,
            areaId: worldId,
            register: 0,
            online: 0,
            onlineAndroid: 0,
            onlineIOS: 0,
            svrName: server.name,
            error: msg,
          });
        }
        return;
      }

      totalQueriedNodes += result.queriedGameNodes;
      totalFailedNodes += result.failedGameNodes;

      const allNodesFailed =
        result.queriedGameNodes === 0 || result.failedGameNodes >= result.queriedGameNodes;
      if (!allNodesFailed && result.failedGameNodes > 0) {
        warnings.push(`${result.failedGameNodes}/${result.queriedGameNodes} 个游戏节点响应超时`);
      }

      const byWorld = new Map(result.worlds.map((w) => [w.worldId, w]));
      for (const { server, worldId } of entries) {
        const stat = byWorld.get(worldId);
        if (allNodesFailed) {
          rowByServer.set(server, {
            id: server.id,
            name: server.name,
            bname: server.bname,
            webhost: server.webhost,
            areaId: worldId,
            register: stat?.register ?? 0,
            online: 0,
            onlineAndroid: 0,
            onlineIOS: 0,
            svrName: server.name,
            error: '游戏服在线节点暂不可用',
          });
          continue;
        }
        rowByServer.set(server, {
          id: server.id,
          name: server.name,
          bname: server.bname,
          webhost: server.webhost,
          areaId: worldId,
          register: stat?.register ?? 0,
          online: stat?.online ?? 0,
          onlineAndroid: 0,
          onlineIOS: 0,
          svrName: server.name,
        });
      }
    })
  );

  const orderedRows: OpServerOnlineRow[] = [];
  for (const server of servers) {
    const row = rowByServer.get(server);
    if (row) orderedRows.push(row);
  }
  for (const row of invalidRows) {
    orderedRows.push(row);
  }

  const totalOnline = orderedRows.reduce((sum, r) => sum + (r.error ? 0 : r.online), 0);
  const totalRegister = orderedRows.reduce((sum, r) => sum + r.register, 0);

  return {
    totalOnline,
    totalRegister,
    servers: orderedRows,
    queriedGameNodes: totalQueriedNodes,
    failedGameNodes: totalFailedNodes,
    ...(warnings.length > 0 ? { warning: warnings.join('；') } : {}),
  };
}
