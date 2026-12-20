import { defineEventHandler, readBody, createError, getHeader } from 'h3';
import * as AdminModel from '../../../model/admin';
import { pool, sql } from '../../../db';
import { getItemConfig, validateGiftItems } from '../../../utils/itemConfig';
import {
  VALID_GIFT_CATEGORIES,
  normalizeGiftItemId,
  resolveCategoryValue,
  validateSingleGiftPackageInput,
  type NormalizedGiftPackageInput
} from '../../../../utils/giftPackageSpreadsheet';

const MAX_BATCH_SIZE = 200;

export default defineEventHandler(async (event) => {
  if (event.node.req.method !== 'POST') {
    throw createError({
      status: 405,
      message: '仅支持 POST 请求'
    });
  }

  // 权限验证 - 只允许超级管理员访问
  const authorizationHeader = getHeader(event, 'authorization');
  const token = authorizationHeader ? parseInt(authorizationHeader, 10) : null;

  if (!token) {
    throw createError({
      status: 401,
      message: '未提供认证token'
    });
  }

  const adminInfo = await AdminModel.getAdminWithPermissions(token);
  if (!adminInfo || adminInfo.level !== 0) {
    throw createError({
      status: 403,
      message: '只有超级管理员可以批量导入商城礼包'
    });
  }

  const body = await readBody(event);
  const rawPackages = Array.isArray(body?.packages) ? body.packages : null;
  const defaultGameCode = String(body?.game_code || 'hzwqh').trim() || 'hzwqh';

  if (!rawPackages || rawPackages.length === 0) {
    throw createError({
      status: 400,
      message: '请至少提供1条礼包数据'
    });
  }

  if (rawPackages.length > MAX_BATCH_SIZE) {
    throw createError({
      status: 400,
      message: `单次最多批量导入 ${MAX_BATCH_SIZE} 个礼包（当前 ${rawPackages.length} 个）`
    });
  }

  const itemConfig = getItemConfig();
  const validItemIds = new Set<string>(Object.keys(itemConfig || {}));

  const normalizedList: Array<{ rowNumber: number; pkg: NormalizedGiftPackageInput }> = [];
  const rowErrors: Array<{ rowNumber: number; package_code: string; messages: string[] }> = [];
  const seenCodes = new Map<string, number>();

  rawPackages.forEach((raw: any, index: number) => {
    const rowNumber = Number(raw?.rowNumber) || index + 2;
    const packageCode = String(raw?.package_code ?? '').trim();
    const resolvedCategory = resolveCategoryValue(raw?.category) || String(raw?.category ?? '').trim();
    const giftItems = Array.isArray(raw?.gift_items)
      ? raw.gift_items.map((it: any) => ({
          i: normalizeGiftItemId(it?.i) ?? (typeof it?.i === 'string' ? it.i.trim() : Number(it?.i)),
          a: Number(it?.a)
        }))
      : [];

    const pkg: NormalizedGiftPackageInput = {
      package_code: packageCode,
      package_name: String(raw?.package_name ?? '').trim(),
      description: String(raw?.description ?? '').trim(),
      price_platform_coins: Number(raw?.price_platform_coins ?? 0),
      price_real_money: Number(raw?.price_real_money ?? 0),
      gift_items: giftItems,
      category: resolvedCategory,
      icon_url: String(raw?.icon_url ?? '').trim(),
      is_active: raw?.is_active !== false,
      is_limited: raw?.is_limited === true,
      total_quantity: Number(raw?.total_quantity ?? 0) || 0,
      max_per_user: Number(raw?.max_per_user ?? 0) || 0,
      start_time: resolvedCategory === 'limited' && raw?.start_time ? String(raw.start_time).trim() : null,
      end_time: resolvedCategory === 'limited' && raw?.end_time ? String(raw.end_time).trim() : null,
      available_weekdays: resolvedCategory === 'scheduled' && raw?.available_weekdays
        ? String(raw.available_weekdays).trim()
        : null,
      sort_order: Number(raw?.sort_order ?? 0) || 0,
      game_code: String(raw?.game_code ?? '').trim() || defaultGameCode
    };

    const messages = validateSingleGiftPackageInput(pkg, { validItemIds });

    if (!VALID_GIFT_CATEGORIES.has(pkg.category) && !messages.some(m => m.includes('分类'))) {
      messages.push(`分类无效（${pkg.category || '空'}）`);
    }

    const itemValidation = validateGiftItems(pkg.gift_items);
    if (!itemValidation.valid) {
      for (const err of itemValidation.errors) {
        if (!messages.includes(err)) messages.push(err);
      }
    }

    if (packageCode) {
      const codeKey = packageCode.toLowerCase();
      if (seenCodes.has(codeKey)) {
        messages.push(`礼包代码“${packageCode}”与第${seenCodes.get(codeKey)}行重复`);
      } else {
        seenCodes.set(codeKey, rowNumber);
      }
    }

    if (messages.length > 0) {
      rowErrors.push({ rowNumber, package_code: packageCode, messages });
    } else {
      normalizedList.push({ rowNumber, pkg });
    }
  });

  // 检查数据库中是否已有重复的 package_code
  if (normalizedList.length > 0) {
    const codes = normalizedList.map(item => item.pkg.package_code);
    const placeholders = codes.map(() => '?').join(',');
    const existingRows = await sql({
      query: `SELECT package_code FROM externalgiftpackages WHERE package_code IN (${placeholders})`,
      values: codes
    }) as Array<{ package_code: string }>;

    if (existingRows.length > 0) {
      const existingSet = new Set(existingRows.map(r => String(r.package_code).toLowerCase()));
      for (const item of normalizedList) {
        if (existingSet.has(item.pkg.package_code.toLowerCase())) {
          rowErrors.push({
            rowNumber: item.rowNumber,
            package_code: item.pkg.package_code,
            messages: [`礼包代码“${item.pkg.package_code}”在系统中已存在`]
          });
        }
      }
    }
  }

  if (rowErrors.length > 0) {
    const previewMsg = rowErrors
      .slice(0, 5)
      .map(e => `第${e.rowNumber}行(${e.package_code || '无代码'}): ${e.messages.join('；')}`)
      .join(' | ');
    throw createError({
      status: 400,
      message: `批量导入校验失败（共${rowErrors.length}行有误）：${previewMsg}`,
      data: { errors: rowErrors }
    });
  }

  // 事务内原子写入全部礼包
  const connection = await pool.getConnection();
  const insertedIds: number[] = [];
  try {
    await connection.beginTransaction();

    for (const { pkg } of normalizedList) {
      const [result]: any = await connection.execute(
        `INSERT INTO externalgiftpackages
          (package_code, package_name, description, price_platform_coins, price_real_money,
           gift_items, category, icon_url, is_active, is_limited, total_quantity, sold_quantity,
           max_per_user, start_time, end_time, available_weekdays, sort_order, game_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          pkg.package_code,
          pkg.package_name,
          pkg.description,
          pkg.price_platform_coins,
          pkg.price_real_money,
          JSON.stringify(pkg.gift_items),
          pkg.category,
          pkg.icon_url,
          pkg.is_active ? 1 : 0,
          pkg.is_limited ? 1 : 0,
          pkg.total_quantity,
          0,
          pkg.max_per_user,
          pkg.start_time,
          pkg.end_time,
          pkg.available_weekdays,
          pkg.sort_order,
          pkg.game_code
        ]
      );
      insertedIds.push(result.insertId);
    }

    await connection.commit();
  } catch (err: any) {
    await connection.rollback();
    console.error('[gift-packages/batch] 事务提交失败，已回滚:', err);
    throw createError({
      status: err?.code === 'ER_DUP_ENTRY' ? 400 : 500,
      message: err?.code === 'ER_DUP_ENTRY'
        ? '存在重复的礼包代码，请检查后重试'
        : (err?.message || '批量创建礼包失败')
    });
  } finally {
    connection.release();
  }

  return {
    success: true,
    message: `成功批量导入 ${insertedIds.length} 个礼包`,
    data: {
      createdCount: insertedIds.length,
      ids: insertedIds
    }
  };
});
