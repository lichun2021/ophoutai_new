import { H3Event, createError, getHeader, getQuery, readBody } from 'h3';
import { sql } from '../db';
import * as AdminModel from '../model/admin';

const ALLOWED_STATUSES = new Set([0, 1, 2, 3]);
const ALLOWED_CATEGORIES = new Set(['download', 'account', 'payment', 'agent', 'bug', 'other']);

const LANDING_PARAM_KEYS = [
  'landing_banners',
  'landing_subtitle',
  'landing_tags',
  'landing_intro',
  'landing_notice',
  'landing_highlights',
  'kefu_line',
] as const;

async function requireSuperAdmin(evt: H3Event): Promise<{ id: number; name: string; level: number }> {
  const ctxAdminId = Number((evt.context as any)?.adminId);
  const authHeader = getHeader(evt, 'authorization');
  const headerAdminId = authHeader ? parseInt(String(authHeader), 10) : NaN;
  const adminId = Number.isInteger(ctxAdminId) && ctxAdminId > 0 ? ctxAdminId : headerAdminId;
  if (!Number.isInteger(adminId) || adminId <= 0) {
    throw createError({ statusCode: 401, message: '未登录或会话无效' });
  }
  const admin = await AdminModel.getAdminWithPermissions(adminId);
  if (!admin || Number(admin.level) !== 0) {
    throw createError({ statusCode: 403, message: '仅超级管理员可访问玩家留言与落地页配置' });
  }
  return { id: admin.id, name: admin.name, level: admin.level };
}

function sanitizeText(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * 超级管理员查询玩家留言列表
 * GET /api/admin/player-messages
 */
export const listPlayerMessages = async (evt: H3Event) => {
  await requireSuperAdmin(evt);

  const query = getQuery(evt);
  const page = Math.max(1, parseInt(String(query.page || '1'), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(String(query.pageSize || '20'), 10) || 20));
  const offset = (page - 1) * pageSize;

  const statusParam = query.status !== undefined && query.status !== '' && query.status !== 'all'
    ? Number(query.status)
    : null;
  const categoryParam = sanitizeText(query.category, 32).toLowerCase();
  const channelParam = sanitizeText(query.channel_code, 100);
  const keyword = sanitizeText(query.keyword, 100);

  const whereParts: string[] = [];
  const values: any[] = [];

  if (statusParam !== null && ALLOWED_STATUSES.has(statusParam)) {
    whereParts.push('status = ?');
    values.push(statusParam);
  }
  if (categoryParam && categoryParam !== 'all' && ALLOWED_CATEGORIES.has(categoryParam)) {
    whereParts.push('category = ?');
    values.push(categoryParam);
  }
  if (channelParam) {
    whereParts.push('channel_code = ?');
    values.push(channelParam);
  }
  if (keyword) {
    const like = `%${keyword}%`;
    whereParts.push('(ticket_no LIKE ? OR contact_value LIKE ? OR account_hint LIKE ? OR content LIKE ?)');
    values.push(like, like, like, like);
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

  const [rows, countRows, summaryRows] = await Promise.all([
    sql({
      query: `SELECT id, ticket_no, category, contact_type, contact_value, account_hint, content,
                     channel_code, game_code, user_id, ip_address, user_agent, source_url,
                     status, admin_remark, handled_by, handled_at, created_at
              FROM player_messages
              ${whereSql}
              ORDER BY id DESC
              LIMIT ? OFFSET ?`,
      values: [...values, pageSize, offset],
    }) as Promise<any[]>,
    sql({
      query: `SELECT COUNT(*) AS total FROM player_messages ${whereSql}`,
      values,
    }) as Promise<Array<{ total: number }>>,
    sql({
      query: `SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN status = 0 THEN 1 ELSE 0 END) AS pending,
                SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS processing,
                SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END) AS resolved,
                SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END) AS ignored
              FROM player_messages`,
      values: [],
    }) as Promise<any[]>,
  ]);

  const s = summaryRows[0] || {};
  return {
    code: 200,
    data: {
      list: rows,
      total: Number(countRows[0]?.total || 0),
      page,
      pageSize,
      summary: {
        total: Number(s.total || 0),
        pending: Number(s.pending || 0),
        processing: Number(s.processing || 0),
        resolved: Number(s.resolved || 0),
        ignored: Number(s.ignored || 0),
      },
    },
    message: '获取成功',
  };
};

/**
 * 超级管理员更新留言处理状态与客服备注
 * PUT /api/admin/player-messages/:id
 */
export const updatePlayerMessage = async (evt: H3Event) => {
  const admin = await requireSuperAdmin(evt);

  const idRaw = evt.context.params?.id;
  const id = parseInt(String(idRaw || ''), 10);
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, message: '留言 ID 无效' });
  }

  const body = (await readBody(evt)) || {};
  const status = Number(body.status);
  if (!ALLOWED_STATUSES.has(status)) {
    throw createError({ statusCode: 400, message: '处理状态无效（须为 0/1/2/3）' });
  }
  const adminRemark = sanitizeText(body.admin_remark, 500);

  const existing = (await sql({
    query: 'SELECT id FROM player_messages WHERE id = ? LIMIT 1',
    values: [id],
  })) as any[];
  if (existing.length === 0) {
    throw createError({ statusCode: 404, message: '留言记录不存在' });
  }

  await sql({
    query: `UPDATE player_messages
            SET status = ?, admin_remark = ?, handled_by = ?, handled_at = NOW()
            WHERE id = ?`,
    values: [status, adminRemark, admin.name, id],
  });

  return {
    code: 200,
    message: '更新成功',
    data: { id, status, admin_remark: adminRemark, handled_by: admin.name },
  };
};

/**
 * 超级管理员获取落地页宣传图与文案配置
 * GET /api/admin/landing-config
 */
export const getAdminLandingConfig = async (evt: H3Event) => {
  await requireSuperAdmin(evt);

  const placeholders = LANDING_PARAM_KEYS.map(() => '?').join(', ');
  const rows = (await sql({
    query: `SELECT \`key\`, content FROM SystemParams WHERE \`key\` IN (${placeholders})`,
    values: [...LANDING_PARAM_KEYS],
  })) as Array<{ key: string; content: string }>;

  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = String(row.content ?? '');
  }

  let banners = [
    { image: '/images/hero-banner-1.jpg', title: '伙伴集结 · 启航新世界', subtitle: '专属推广渠道注册，畅享福利与会员直充' },
    { image: '/images/hero-banner-2.jpg', title: '巅峰海战 · 强者对决', subtitle: '月卡每日领 648 平台币，终身卡永久畅享' },
  ];
  if (map.landing_banners) {
    try {
      const parsed = JSON.parse(map.landing_banners);
      if (Array.isArray(parsed) && parsed.length > 0) {
        banners = parsed.slice(0, 4).map((b: any) => ({
          image: String(b?.image || ''),
          title: String(b?.title || ''),
          subtitle: String(b?.subtitle || ''),
        }));
      }
    } catch { /* fallback to defaults */ }
  }

  return {
    code: 200,
    data: {
      banners,
      landing_subtitle: map.landing_subtitle || '',
      landing_tags: map.landing_tags || '',
      landing_intro: map.landing_intro || '',
      landing_notice: map.landing_notice || '',
      landing_highlights: map.landing_highlights || '',
      kefu_line: map.kefu_line || '',
    },
    message: '获取成功',
  };
};

/**
 * 超级管理员保存落地页宣传图与文案配置（写入 SystemParams）
 * POST /api/admin/landing-config
 */
export const saveAdminLandingConfig = async (evt: H3Event) => {
  await requireSuperAdmin(evt);

  const body = (await readBody(evt)) || {};
  const rawBanners = Array.isArray(body.banners) ? body.banners : [];
  const normalizedBanners = rawBanners
    .slice(0, 4)
    .map((b: any) => ({
      image: sanitizeText(b?.image, 500),
      title: sanitizeText(b?.title, 60),
      subtitle: sanitizeText(b?.subtitle, 100),
    }))
    .filter((b: any) => b.image.length > 0);

  if (normalizedBanners.length === 0) {
    throw createError({ statusCode: 400, message: '请至少配置 1 张宣传图地址' });
  }
  for (const b of normalizedBanners) {
    if (!(b.image.startsWith('/') && !b.image.startsWith('//')) && !/^https?:\/\//i.test(b.image)) {
      throw createError({ statusCode: 400, message: `宣传图地址格式无效: ${b.image}` });
    }
  }

  const updates: Array<[string, string]> = [
    ['landing_banners', JSON.stringify(normalizedBanners)],
    ['landing_subtitle', sanitizeText(body.landing_subtitle, 80)],
    ['landing_tags', sanitizeText(body.landing_tags, 120)],
    ['landing_intro', sanitizeText(body.landing_intro, 600)],
    ['landing_notice', sanitizeText(body.landing_notice, 600)],
    ['landing_highlights', sanitizeText(body.landing_highlights, 800)],
    ['kefu_line', sanitizeText(body.kefu_line, 255)],
  ];

  for (const [key, content] of updates) {
    const existing = (await sql({
      query: 'SELECT id FROM SystemParams WHERE `key` = ? LIMIT 1',
      values: [key],
    })) as any[];
    if (existing.length > 0) {
      await sql({
        query: 'UPDATE SystemParams SET content = ? WHERE `key` = ?',
        values: [content, key],
      });
    } else {
      await sql({
        query: 'INSERT INTO SystemParams (`key`, content) VALUES (?, ?)',
        values: [key, content],
      });
    }
  }

  return {
    code: 200,
    message: '落地页配置已保存',
    data: { banners: normalizedBanners },
  };
};
