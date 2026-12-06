import { createError, readBody, type H3Event } from 'h3';
import {
  createWorldEntry,
  listWorldDirectory,
  renameWorldEntry,
  updateWorldEntry,
  withWorldDirectoryEntry,
} from '../model/gameServers';
import { publishWorldDirectoryEntry } from '../utils/opServerConfigPublish';
import { requireGMPermission } from './gm';

const DB_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const API_SIGN_FIELDS = new Set(['ts', 'nonce', 'sign', '__signed']);

function invalid(message: string) {
  return createError({ statusCode: 400, message });
}

function readName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) {
    throw invalid('区服名称须为 1 至 100 个字符');
  }
  return value;
}

function readDbKey(value: unknown, label: string, allowEmpty = false): string {
  if (typeof value !== 'string') {
    throw invalid(`${label}须为 1 至 64 位字母、数字、下划线或短横线`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (allowEmpty) return '';
    throw invalid(`请填写${label}`);
  }
  if (!DB_KEY_PATTERN.test(trimmed) || FORBIDDEN_KEYS.has(trimmed)) {
    throw invalid(`${label}须为 1 至 64 位字母、数字、下划线或短横线`);
  }
  return trimmed;
}

function readExpectedDbKey(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw invalid(`${label}快照无效，请刷新列表后重试`);
  }
  return value;
}

async function readWorld(event: H3Event, fields: string[]) {
  const body = await readBody(event);
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !fields.includes(key) && !API_SIGN_FIELDS.has(key))) {
    throw invalid('区服列表只接受区服 ID、名称和数据库配置，请刷新页面后重试');
  }
  if (!Number.isInteger(body.server_id) || body.server_id < 1 || body.server_id > 2147483647) {
    throw invalid('请填写有效的游戏区服 ID');
  }
  return {
    serverId: body.server_id as number,
    name: body.name,
    gameDb: body.game_db,
    fightingDb: body.fighting_db,
    expectedName: body.expectedName,
    expectedGameDb: body.expectedGameDb,
    expectedFightingDb: body.expectedFightingDb,
  };
}

export async function list(event: H3Event) {
  await requireGMPermission(event);
  return { success: true, data: await listWorldDirectory() };
}

export async function create(event: H3Event) {
  await requireGMPermission(event);
  const { serverId, name, gameDb, fightingDb } = await readWorld(event, ['server_id', 'name', 'game_db', 'fighting_db']);
  const newName = readName(name).trim();
  const parsedGameDb = readDbKey(gameDb, '游戏数据库');
  const parsedFightingDb = readDbKey(fightingDb, '战斗数据库');
  try {
    await createWorldEntry(serverId, newName, parsedGameDb, parsedFightingDb);
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') {
      throw createError({ statusCode: 409, message: '区服 ID 已存在，请刷新列表' });
    }
    throw error;
  }
  return { success: true };
}

export async function update(event: H3Event) {
  await requireGMPermission(event);
  const {
    serverId,
    name,
    gameDb,
    fightingDb,
    expectedName,
    expectedGameDb,
    expectedFightingDb,
  } = await readWorld(event, ['server_id', 'name', 'game_db', 'fighting_db', 'expectedName', 'expectedGameDb', 'expectedFightingDb']);

  const parsedExpectedName = readName(expectedName);
  const parsedExpectedGameDb = readExpectedDbKey(expectedGameDb, '游戏数据库');
  const parsedExpectedFightingDb = readExpectedDbKey(expectedFightingDb, '战斗数据库');
  const newName = readName(name).trim();
  const parsedGameDb = readDbKey(gameDb, '游戏数据库', true);
  const parsedFightingDb = readDbKey(fightingDb, '战斗数据库', true);

  if (Boolean(parsedGameDb) !== Boolean(parsedFightingDb)) {
    throw invalid('游戏数据库和战斗数据库须同时填写');
  }
  if (!parsedGameDb && (parsedExpectedGameDb || parsedExpectedFightingDb)) {
    throw invalid('请填写游戏数据库和战斗数据库');
  }

  const result = await updateWorldEntry(
    serverId,
    { name: parsedExpectedName, game_db: parsedExpectedGameDb, fighting_db: parsedExpectedFightingDb },
    { name: newName, game_db: parsedGameDb, fighting_db: parsedFightingDb },
  );
  if (result === 'missing') throw createError({ statusCode: 404, message: '区服不存在，请刷新列表' });
  if (result === 'conflict') throw createError({ statusCode: 409, message: '区服信息已变更，请刷新列表后重试' });
  if (result === 'db_required') throw invalid('请填写游戏数据库和战斗数据库');
  return { success: true };
}

export async function rename(event: H3Event) {
  await requireGMPermission(event);
  const { serverId, name, expectedName } = await readWorld(event, ['server_id', 'name', 'expectedName']);
  const result = await renameWorldEntry(serverId, readName(expectedName), readName(name).trim());
  if (result === 'missing') throw createError({ statusCode: 404, message: '区服不存在，请刷新列表' });
  if (result === 'conflict') throw createError({ statusCode: 409, message: '区服名称已变更，请刷新列表后重试' });
  return { success: true };
}

export async function publish(event: H3Event) {
  await requireGMPermission(event);
  const { serverId, expectedName, expectedGameDb, expectedFightingDb } = await readWorld(
    event,
    ['server_id', 'expectedName', 'expectedGameDb', 'expectedFightingDb'],
  );
  const name = readName(expectedName);
  const gameDb = readExpectedDbKey(expectedGameDb, '游戏数据库');
  const fightingDb = readExpectedDbKey(expectedFightingDb, '战斗数据库');
  return withWorldDirectoryEntry(serverId, async row => {
    if (!row) throw createError({ statusCode: 404, message: '区服不存在，请刷新列表' });
    if (row.name !== name || row.game_db !== gameDb || row.fighting_db !== fightingDb) {
      throw createError({ statusCode: 409, message: '区服信息已变更，请刷新列表后再发布' });
    }
    if (Boolean(row.game_db) !== Boolean(row.fighting_db)) {
      throw invalid('游戏数据库和战斗数据库须同时配置，请先编辑完善后再发布');
    }
    const databases = row.game_db ? { game_db: row.game_db, fighting_db: row.fighting_db } : undefined;
    await publishWorldDirectoryEntry(row.server_id, row.name, databases);
    return {
      success: true,
      server_id: row.server_id,
      name: row.name,
      game_db: row.game_db,
      fighting_db: row.fighting_db,
    };
  });
}
