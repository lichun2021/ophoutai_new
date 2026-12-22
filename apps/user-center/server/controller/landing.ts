import crypto from 'node:crypto';
import { H3Event, createError, getHeader, getQuery, readBody } from 'h3';
import { sql } from '../db';
import { verifyCaptcha } from '../utils/captcha';
import { getRequestClientIp } from '../utils/requestIp';
import { requireAuth } from '@quantum/shared/server/utils/jwt';
import { sanitizeDownloadUrl } from '../../utils/landingDownload';

export interface LandingBanner {
  image: string;
  title: string;
  subtitle: string;
}

const DEFAULT_BANNERS: LandingBanner[] = [
  {
    image: '/images/hero-banner-1.jpg',
    title: '伙伴集结 · 启航新世界',
    subtitle: '专属推广渠道注册，畅享福利与会员直充',
  },
  {
    image: '/images/hero-banner-2.jpg',
    title: '巅峰海战 · 强者对决',
    subtitle: '月卡每日领 648 平台币，终身卡永久畅享',
  },
];

const DEFAULT_SUBTITLE = '集结伙伴，开启你的航海冒险';
const DEFAULT_TAGS = ['伙伴养成', '航海冒险', '专属邀请'];
const DEFAULT_INTRO =
  '创建专属航海账号，与伙伴一起踏上伟大航路。注册后使用同一账号密码登录配套游戏客户端，即可同步享受会员中心直充、月卡每日领币与专属客服服务。';
const DEFAULT_NOTICE =
  '请使用启航配套客户端登录。如遇下载安装、账号注册或充值福利问题，欢迎直接在下方「联系我们」留言，运营团队将第一时间主动联系您。';
const DEFAULT_HIGHLIGHTS = [
  '月卡权益：每日可领 648 平台币，30 天超值续航',
  '终身卡权益：每日可领 500 平台币，永久有效',
  '直充便捷：支持支付宝 / 微信快速充值，自动秒到账',
  '专属客服：留言直达运营后台，一对一快速跟进',
];

const ALLOWED_CATEGORIES = new Set(['download', 'account', 'payment', 'agent', 'bug', 'other']);
const ALLOWED_CONTACT_TYPES = new Set(['wechat', 'qq', 'phone', 'telegram', 'line']);

const FEEDBACK_RATE_LIMIT_MAX = 5;
const FEEDBACK_RATE_LIMIT_WINDOW_SEC = 3600;

function sanitizePlainText(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

function isSafeImageUrl(url: string): boolean {
  const s = url.trim();
  if (!s) return false;
  if (s.startsWith('/') && !s.startsWith('//')) return true;
  return /^https?:\/\//i.test(s);
}

function parseBanners(raw: string | undefined): LandingBanner[] {
  if (!raw) return DEFAULT_BANNERS;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_BANNERS;
    const valid = parsed
      .map((item: any, idx: number) => ({
        image: isSafeImageUrl(String(item?.image || ''))
          ? String(item.image).trim()
          : (DEFAULT_BANNERS[idx]?.image || DEFAULT_BANNERS[0].image),
        title: sanitizePlainText(item?.title, 60) || DEFAULT_BANNERS[idx]?.title || '',
        subtitle: sanitizePlainText(item?.subtitle, 100) || DEFAULT_BANNERS[idx]?.subtitle || '',
      }))
      .slice(0, 4);
    return valid.length >= 2 ? valid : DEFAULT_BANNERS;
  } catch {
    return DEFAULT_BANNERS;
  }
}

function parseTags(raw: string | undefined): string[] {
  if (!raw) return DEFAULT_TAGS;
  const list = raw
    .split(/[,，\n]/)
    .map((s) => sanitizePlainText(s, 20))
    .filter(Boolean)
    .slice(0, 6);
  return list.length > 0 ? list : DEFAULT_TAGS;
}

function parseHighlights(raw: string | undefined): string[] {
  if (!raw) return DEFAULT_HIGHLIGHTS;
  const list = raw
    .split(/\r?\n/)
    .map((s) => sanitizePlainText(s, 120))
    .filter(Boolean)
    .slice(0, 8);
  return list.length > 0 ? list : DEFAULT_HIGHLIGHTS;
}

function generateTicketNo(now = new Date()): string {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const ymd = bj.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `FB${ymd}${rand}`;
}

/**
 * 公开落地页配置接口（只读，不返回任何管理员隐私信息）
 * GET /api/user/landing-config?c=<channel_code>&g=<game_code>
 */
export const getLandingConfig = async (evt: H3Event) => {
  const query = getQuery(evt);
  const channelCode = sanitizePlainText(query.c ?? query.channel_code, 100);
  const requestedGameCode = sanitizePlainText(query.g ?? query.game_code, 50) || 'op';

  // 1. 读取游戏信息（复用 Games 表：图标、安卓/iOS 下载链接、简介）
  let gameRows = (await sql({
    query: `SELECT id, game_name, game_code, icon_url, supported_devices, ios_download_url, android_download_url, description
            FROM Games WHERE game_code = ? AND is_active = 1 LIMIT 1`,
    values: [requestedGameCode],
  })) as any[];

  if (gameRows.length === 0) {
    gameRows = (await sql({
      query: `SELECT id, game_name, game_code, icon_url, supported_devices, ios_download_url, android_download_url, description
              FROM Games WHERE is_active = 1 ORDER BY id ASC LIMIT 1`,
      values: [],
    })) as any[];
  }

  const gameRow = gameRows[0] || null;

  // 2. 校验推广代理码（仅返回有效性与启用状态，绝不暴露管理员账号名等内部信息）
  let channelInfo: {
    code: string;
    valid: boolean;
    is_active: boolean;
    message: string;
  };
  if (!channelCode) {
    channelInfo = {
      code: '',
      valid: false,
      is_active: false,
      message: '请通过有效代理的专属推广链接访问注册',
    };
  } else {
    const adminRows = (await sql({
      query: 'SELECT id, channel_code, is_active FROM Admins WHERE channel_code = ? LIMIT 1',
      values: [channelCode],
    })) as any[];
    if (adminRows.length === 0) {
      channelInfo = {
        code: channelCode,
        valid: false,
        is_active: false,
        message: '无效的代理推广码，请核对推广链接',
      };
    } else if (Number(adminRows[0].is_active) !== 1) {
      channelInfo = {
        code: channelCode,
        valid: false,
        is_active: false,
        message: '该代理账号已停用，暂时无法通过此链接注册',
      };
    } else {
      channelInfo = {
        code: adminRows[0].channel_code,
        valid: true,
        is_active: true,
        message: '注册成功后自动归属该推广链接对应的代理渠道',
      };
    }
  }

  // 3. 批量读取公开系统参数（严格白名单键，防止泄露任何内部密钥）
  const publicKeys = [
    'landing_banners',
    'landing_subtitle',
    'landing_tags',
    'landing_intro',
    'landing_notice',
    'landing_highlights',
    'kefu_line',
    'ptb_exchange_rate',
    'payment_message',
  ];
  const placeholders = publicKeys.map(() => '?').join(', ');
  const paramRows = (await sql({
    query: `SELECT \`key\`, content FROM SystemParams WHERE \`key\` IN (${placeholders})`,
    values: publicKeys,
  })) as Array<{ key: string; content: string }>;

  const paramMap: Record<string, string> = {};
  for (const row of paramRows) {
    paramMap[row.key] = String(row.content ?? '');
  }

  const ptbRate = Math.max(1, parseFloat(paramMap.ptb_exchange_rate || '10') || 10);

  return {
    code: 200,
    data: {
      game: {
        game_code: gameRow?.game_code || requestedGameCode,
        game_name: gameRow?.game_name || '启航',
        icon_url: gameRow?.icon_url || '/images/game-icon-op.png',
        supported_devices: gameRow?.supported_devices || 'All',
        android_download_url: sanitizeDownloadUrl(gameRow?.android_download_url),
        ios_download_url: sanitizeDownloadUrl(gameRow?.ios_download_url),
        description: gameRow?.description || '',
      },
      channel: channelInfo,
      landing: {
        banners: parseBanners(paramMap.landing_banners),
        subtitle: sanitizePlainText(paramMap.landing_subtitle, 80) || DEFAULT_SUBTITLE,
        tags: parseTags(paramMap.landing_tags),
        intro: sanitizePlainText(paramMap.landing_intro, 600) || gameRow?.description || DEFAULT_INTRO,
        notice: sanitizePlainText(paramMap.landing_notice, 600) || DEFAULT_NOTICE,
        highlights: parseHighlights(paramMap.landing_highlights),
      },
      benefits: {
        ptb_exchange_rate: ptbRate,
        monthly_card: { price: 328, daily_coins: 648, days: 30 },
        lifetime_card: { price: 980, daily_coins: 500 },
        payment_message: sanitizePlainText(paramMap.payment_message, 600),
      },
      contact: {
        kefu_line: sanitizePlainText(paramMap.kefu_line, 255),
      },
    },
  };
};

/**
 * 玩家公开留言板提交接口（只写不公开列表，保护玩家联系方式防同行扒客）
 * POST /api/user/feedback
 */
export const submitPlayerFeedback = async (evt: H3Event) => {
  const body = (await readBody(evt)) || {};

  // 1. 图形验证码校验
  const captchaToken = String(body.captcha_token || '').trim();
  const captchaInput = String(body.captcha_input || '').trim();
  const captchaOk = await verifyCaptcha(captchaToken, captchaInput);
  if (!captchaOk) {
    throw createError({ statusCode: 400, message: '验证码错误或已过期，请刷新重试' });
  }

  // 2. 字段校验与清洗
  const categoryRaw = sanitizePlainText(body.category, 32).toLowerCase();
  const category = ALLOWED_CATEGORIES.has(categoryRaw) ? categoryRaw : 'other';

  const contactTypeRaw = sanitizePlainText(body.contact_type, 20).toLowerCase();
  if (!ALLOWED_CONTACT_TYPES.has(contactTypeRaw)) {
    throw createError({ statusCode: 400, message: '请选择有效的联系方式类型' });
  }

  const contactValue = sanitizePlainText(body.contact_value, 100);
  if (contactValue.length < 3) {
    throw createError({ statusCode: 400, message: '请填写完整的联系方式（至少 3 个字符）' });
  }

  const content = sanitizePlainText(body.content, 500);
  if (content.length < 5) {
    throw createError({ statusCode: 400, message: '请填写至少 5 个字的留言说明' });
  }

  let accountHint = sanitizePlainText(body.account_hint, 100);
  let channelCode = sanitizePlainText(body.channel_code, 100);
  const gameCode = sanitizePlainText(body.game_code, 50) || 'op';
  const sourceUrl = sanitizePlainText(body.source_url, 255);

  // 3. 若玩家已登录会员中心，自动关联其 user_id 与 username / channel_code
  let userId: number | null = null;
  try {
    const authPayload = await requireAuth(evt);
    if (authPayload && Number.isInteger(Number(authPayload.userId))) {
      userId = Number(authPayload.userId);
      if (!accountHint && authPayload.username) {
        accountHint = sanitizePlainText(authPayload.username, 100);
      }
      if (!channelCode && authPayload.channelCode) {
        channelCode = sanitizePlainText(authPayload.channelCode, 100);
      }
    }
  } catch {
    // 未登录玩家允许直接留言
  }

  // 4. Redis IP 频控（同一 IP 每小时最多 5 条）
  const clientIp = getRequestClientIp(evt);
  if (clientIp && clientIp !== 'unknown') {
    try {
      const { getRedisCluster } = await import('../utils/redis-cluster');
      const redis = getRedisCluster();
      const key = `feedback_ip_limit:${clientIp}`;
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, FEEDBACK_RATE_LIMIT_WINDOW_SEC);
      }
      if (count > FEEDBACK_RATE_LIMIT_MAX) {
        throw createError({
          statusCode: 429,
          message: '留言提交过于频繁，请 1 小时后再试',
        });
      }
    } catch (rlErr: any) {
      if (rlErr?.statusCode === 429) throw rlErr;
      console.warn('[PlayerFeedback] Redis 限流检查异常，放行本次请求:', rlErr?.message || rlErr);
    }
  }

  const userAgent = sanitizePlainText(getHeader(evt, 'user-agent'), 255);
  const ticketNo = generateTicketNo();

  await sql({
    query: `INSERT INTO player_messages
      (ticket_no, category, contact_type, contact_value, account_hint, content, channel_code, game_code, user_id, ip_address, user_agent, source_url, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    values: [
      ticketNo,
      category,
      contactTypeRaw,
      contactValue,
      accountHint,
      content,
      channelCode,
      gameCode,
      userId,
      clientIp === 'unknown' ? '' : clientIp,
      userAgent,
      sourceUrl,
    ],
  });

  return {
    code: 200,
    message: '留言提交成功，我们的运营客服会第一时间联系您',
    data: {
      ticket_no: ticketNo,
    },
  };
};
