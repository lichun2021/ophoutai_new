import { useBase, createRouter, defineEventHandler, getMethod, getRequestURL, readBody, getQuery, getCookie, setCookie, createError, setResponseStatus, type H3Event } from "h3";
import { verifyApiSignature } from '../utils/apiSign';
import * as UserCtrl from '../controller/user';
import * as PaymentCtrl from '../controller/payment';
import * as UserClientCtrl from '../controller/userClient';
import * as CDKCtrl from '../controller/cdk';
import * as BenefitsCtrl from '../controller/benefits';
import * as LandingCtrl from '../controller/landing';
import * as RechargeWelfareCtrl from '../controller/rechargeWelfare';
import { listActive, listCdkRedeemable } from '../model/gameServers';
import * as SystemParamsCtrl from '../controller/systemParams';
import * as PaymentSettingsCtrl from '../controller/paymentSettings';
import { generateCaptcha, verifyCaptcha } from '../utils/captcha';
import { isAuthCookieSecure } from '@quantum/shared/server/utils/jwt';
import { withLoginResponseLog } from '@quantum/shared/server/utils/loginResponseLog';
import { getRequestClientIp } from '../utils/requestIp';

const router = createRouter();

// 获取当前时间字符串（北京时间）
function nowStr(): string {
  return new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}

// 日志包装函数
const withLogging = (handler: Function, apiName: string) => {
  return defineEventHandler(async (event: H3Event) => {
    const startTime = Date.now();
    const ipAddress = getRequestClientIp(event);
    const method = getMethod(event);
    const url = getRequestURL(event);

    let requestBody: any = {};
    let queryParams: any = {};
    try {
      if (method === 'POST' || method === 'PUT') {
        requestBody = await readBody(event);
      }
      queryParams = getQuery(event);
    } catch (e) {
      requestBody = {};
    }

    console.log(`[${nowStr()}] [API] ${method} ${url.pathname} | IP: ${ipAddress}`);

    let response: any = {};
    let error: any = null;
    let statusCode = 200;

    try {
      try {
        const url = getRequestURL(event);
        const method = getMethod(event) || 'GET';
        const pathname = url.pathname.replace(/\/$/, '');

        // 用户中心公开接口，跳过签名
        const skipSignature = (
          pathname === '/api/user/login' ||
          pathname === '/api/user/register' ||
          pathname === '/api/user/captcha' ||
          pathname === '/api/user/check' ||
          pathname === '/api/user/check-channel' ||
          pathname === '/api/user/landing-config' ||
          pathname === '/api/user/feedback' ||
          // pathname === '/api/user/token' ||  // 已禁用
          pathname === '/api/client/cdk/servers' ||
          pathname === '/api/client/cdk/redeem' ||
          pathname === '/api/client/servers' ||
          pathname === '/api/client/balance' ||       // 有自己的 Authorization header 鉴权
          pathname === '/api/payment/cashier-notify' ||
          pathname === '/api/payment/third-party-notify'
        );
        if (!skipSignature) {
          await verifyApiSignature(event, url.pathname, method, queryParams, requestBody);
        }
      } catch (sigErr: any) {
        throw createError({ statusCode: 401, statusMessage: sigErr?.statusMessage || 'invalid_sign' });
      }
      response = await handler(event);
    } catch (e: any) {
      error = e;
      statusCode = e.statusCode || 500;
      response = {
        success: false,
        message: e.statusMessage || e.message || "系统错误",
        data: null
      };
      try { setResponseStatus(event, statusCode); } catch { }
    }

    if (error) {
      console.error(`[API] 错误: ${error.message}`);
    }
    console.log('==========================================');
    return response;
  });
};

// ========== 用户认证接口 ==========

/**
 * 第三方 token 快速注册（已禁用 - 存在安全风险）
 * @route GET /api/user/token
 * @deprecated 此接口已禁用，请使用 /api/user/register
 */
// router.get('/user/token', defineEventHandler(UserCtrl.quickreg));

/**
 * 用户检查（第三方跳转用）
 * @route POST /api/user/check
 */
router.post('/user/check', defineEventHandler(UserCtrl.checkUser));

/**
 * 验证代理账号状态
 * @route GET /api/user/check-channel
 */
router.get('/user/check-channel', defineEventHandler(UserCtrl.checkChannelStatus));

/**
 * 推广落地页公开配置
 * @route GET /api/user/landing-config
 */
router.get('/user/landing-config', withLogging(LandingCtrl.getLandingConfig, '获取落地页公开配置'));

/**
 * 联系我们 - 玩家公开留言提交（只写不公开列表）
 * @route POST /api/user/feedback
 */
router.post('/user/feedback', withLogging(LandingCtrl.submitPlayerFeedback, '玩家留言提交'));

/**
 * 用户网页登录
 * @route POST /api/user/login
 */
router.post('/user/login', defineEventHandler(withLoginResponseLog('User Login', async (event) => {
  const result: any = await UserCtrl.userLogin(event);
  try {
    const ok = !!(result && result.data && result.data.user);
    if (ok) {
      setCookie(event, 'auth_logged_in', 'true', {
        httpOnly: true,
        secure: isAuthCookieSecure(),
        sameSite: 'lax',
        path: '/',
      });
      setCookie(event, 'auth_is_user', 'true', {
        httpOnly: true,
        secure: isAuthCookieSecure(),
        sameSite: 'lax',
        path: '/',
      });
    }
  } catch { }
  return result;
})));

/**
 * 获取图形验证码
 * @route GET /api/user/captcha
 */
router.get('/user/captcha', defineEventHandler(async () => {
  return generateCaptcha();
}));

/**
 * 用户注册（带验证码校验 + IP 频率限制）
 * @route POST /api/user/register
 */
router.post('/user/register', withLogging(async (event: H3Event) => {
  const clientIp = getRequestClientIp(event);

  // 安全验证（图形验证码，答案只在后端保存，一次性使用）
  const body = await readBody(event);
  const captchaInput = String(body?.captcha_input || '').trim();
  const captchaOk = await verifyCaptcha(String(body?.captcha_token || ''), captchaInput);
  if (!captchaOk) {
    throw createError({ statusCode: 400, statusMessage: '验证码错误，请重试' });
  }

  // ---- IP 注册频率限制：同一IP 8小时内只允许注册一次 ----
  const REGISTER_IP_LIMIT_TTL = 8 * 60 * 60; // 28800 秒
  const ipLimitKey = `reg_ip_limit:${clientIp}`;
  let ipLocked = false;
  if (clientIp && clientIp !== 'unknown') {
    const { getRedisCluster } = await import('../utils/redis-cluster');
    const redis = getRedisCluster();
    const locked = await redis.set(ipLimitKey, '1', 'EX', REGISTER_IP_LIMIT_TTL, 'NX');
    if (!locked) {
      const ttl = await redis.ttl(ipLimitKey);
      const remainHours = Math.floor(ttl / 3600);
      const remainMins = Math.ceil((ttl % 3600) / 60);
      const waitMsg = remainHours > 0
        ? `${remainHours} 小时 ${remainMins} 分钟`
        : `${remainMins} 分钟`;
      console.warn(`[${nowStr()}] [注册拒绝] IP ${clientIp} 限制期内重复注册，剩余 ${ttl}s`);
      return { status: 'fail', message: `该IP注册过于频繁，请 ${waitMsg} 后再试` };
    }
    ipLocked = true;
  }
  // ---- END IP 限制 ----

  // 调用注册逻辑；如果业务校验失败，释放本次IP锁，避免输错参数锁8小时
  const result: any = await UserCtrl.register(event);
  if (ipLocked && result?.status !== 'success') {
    try {
      const { getRedisCluster } = await import('../utils/redis-cluster');
      const redis = getRedisCluster();
      await redis.del(ipLimitKey);
    } catch { }
  }
  if (result?.status === 'success' && ipLocked) {
    console.log(`[${nowStr()}] [注册] IP ${clientIp} 已锁定，8小时内不可再注册`);
  }
  return result;
}, '用户注册接口'));

/**
 * 关联游戏 wuid
 * @route POST /api/user/reg
 */
router.post('/user/reg', withLogging(UserCtrl.updateSubUserWuid, '关联游戏wuid'));

/**
 * 根据第三方 UID 获取用户信息
 * @route GET /api/user/get/:thirdparty_uid
 */
router.get('/user/get/:thirdparty_uid', withLogging(UserCtrl.getNewOne, '根据第三方UID获取用户'));

/**
 * 获取用户订单（GET）
 * @route GET /api/user/undo/:thirdparty_uid
 */
router.get('/user/undo/:thirdparty_uid', defineEventHandler(UserCtrl.getorders));

/**
 * 获取用户订单（POST）
 * @route POST /api/user/undop
 */
router.post('/user/undop', defineEventHandler(UserCtrl.getpostorders));

// ========== 用户侧系统参数（只读公开）==========

router.get('/user/system-params/ptb_exchange_rate', defineEventHandler(SystemParamsCtrl.getPublicPTBRate));
router.get('/user/system-params/:key', defineEventHandler(SystemParamsCtrl.getPublicParamByKey));

// ========== 用户侧支付设置（只读）==========

router.get('/user/payment-settings/active', defineEventHandler(PaymentSettingsCtrl.getActivePaymentSettingsForUser));

// ========== 用户侧物品配置（只读）==========

router.get('/user/item-config', defineEventHandler(async (event: H3Event) => {
  const { getAllItems, searchItems } = await import('../utils/itemConfig');
  const q: any = getQuery(event) || {};
  const action = String(q.action || 'list');
  const page = Number(q.page) || 1;
  const pageSize = Math.min(Number(q.pageSize) || 1000, 20000);
  if (action === 'search') {
    const term = String(q.q || '').trim();
    if (!term) {
      return { success: true, data: { list: [], total: 0, page, pageSize, totalPages: 0 } };
    }
    const results = searchItems(term);
    const total = results.length;
    const offset = (page - 1) * pageSize;
    const paged = results.slice(offset, offset + pageSize).map(r => ({ id: r.id, n: r.name, cn: r.name }));
    return { success: true, data: { list: paged, total, page, pageSize, totalPages: Math.ceil(total / pageSize) } };
  }
  const all = getAllItems();
  const total = all.length;
  const offset = (page - 1) * pageSize;
  const paged = all.slice(offset, offset + pageSize).map(it => ({ id: it.id, n: it.name, cn: it.name }));
  return { success: true, data: { list: paged, total, page, pageSize, totalPages: Math.ceil(total / pageSize) } };
}));

// ========== 收银台支付接口 ==========

/**
 * 收银台支付（用户登录后调用）
 * @route POST /api/user/cashier/pay
 */
router.post('/user/cashier/pay', defineEventHandler(PaymentCtrl.doPayment));

/**
 * 支付订单询单
 * @route POST /api/user/payment/query
 */
router.post('/user/payment/query', defineEventHandler(PaymentCtrl.queryPaymentOrder));

// ========== 客户端用户接口 ==========

router.get('/client/user/profile', withLogging(UserClientCtrl.getUserProfile, '客户端-获取当前用户个人信息'));
router.get('/client/user/home-stats', withLogging(UserClientCtrl.getUserHomeStats, '客户端-获取首页统计'));
router.get('/client/me', withLogging(UserClientCtrl.getCurrentUser, '客户端-当前用户会话校验'));
router.get('/client/user/stats', withLogging(UserClientCtrl.getUserStats, '客户端-获取个人资料统计'));

// ========== 余额接口 ==========

router.get('/client/balance', withLogging(UserClientCtrl.getUserBalance, '客户端-获取余额'));

// ========== 礼包商城接口 ==========

router.get('/client/gift-packages', withLogging(UserClientCtrl.getPublicGiftPackages, '客户端-获取礼包列表'));
router.get('/client/gift-packages/categories', withLogging(UserClientCtrl.getGiftPackageCategories, '客户端-获取礼包分类'));
router.post('/client/gift-packages/purchase', withLogging(UserClientCtrl.userPurchaseGiftPackage, '客户端-平台币购买礼包'));
router.get('/client/packages', withLogging(UserClientCtrl.getAvailableGiftPackages, '客户端-获取可用礼包'));
router.get('/client/player-gift-packages', withLogging(UserClientCtrl.getPlayerGiftPackageRecords, '客户端-获取玩家礼包记录'));

// ========== 历史记录接口 ==========

router.get('/client/purchase-history', withLogging(UserClientCtrl.getUserPurchaseHistory, '客户端-获取购买记录'));
router.get('/client/recharge-history', withLogging(UserClientCtrl.getUserRechargeHistory, '客户端-获取充值记录'));
router.get('/client/spend-history', withLogging(UserClientCtrl.getUserPlatformCoinSpendHistory, '客户端-获取平台币消费记录'));

// ========== 权益中心接口 ==========

router.get('/client/benefits/monthly-card/status', withLogging(BenefitsCtrl.getMonthlyCardStatus, '权益-月卡状态'));
router.post('/client/benefits/monthly-card/claim', withLogging(BenefitsCtrl.claimMonthlyCard, '权益-领取月卡'));
// 签到功能已停用

// ========== 每日充值福利接口 ==========

router.get('/client/recharge-welfare/status', withLogging(RechargeWelfareCtrl.getRechargeWelfareStatus, '充值福利-查询今日状态'));
router.post('/client/recharge-welfare/claim', withLogging(RechargeWelfareCtrl.claimRechargeWelfare, '充值福利-领取档位礼包'));

// ========== 角色信息 ==========

router.get('/client/getUserCharacters', withLogging(UserClientCtrl.getUserCharacters, '客户端-获取角色列表'));

// ========== 游戏服务器列表（公开）==========

router.get('/client/servers', withLogging(async () => {
  const active = await listActive();
  const data = active
    .map(s => ({ name: s.name, bname: s.bname, server_id: s.server_id ?? null }))
    .filter(s => s.name && (s.server_id != null || s.bname));
  return { success: true, data };
}, '客户端获取服务器列表'));

// ========== CDK 兑换（公开，无需登录）==========

router.post('/client/cdk/redeem', defineEventHandler(CDKCtrl.redeem));

router.get('/client/cdk/servers', withLogging(async () => {
  const active = await listCdkRedeemable();
  const data = active
    .map(s => ({ name: s.name, bname: s.bname, server_id: s.server_id ?? null }))
    .filter(s => s.name && (s.server_id != null || s.bname));
  return { success: true, data };
}, 'CDK获取服务器列表'));

// ========== 充值链接（SDK 调用）==========

router.post('/rechargeurl/get', defineEventHandler(() => ({
  code: 410,
  msg: '接口已停用',
  data: null
})));

// ========== 支付状态查询 ==========

router.get('/payment/check/:tranId', withLogging(PaymentCtrl.checkOrder, '检查订单状态'));
router.get('/payment/trans/:transaction_id', defineEventHandler(PaymentCtrl.getPaymentByTransId));
router.get('/payment/user', defineEventHandler(PaymentCtrl.getPaymentByUserID));

// ========== 支付回调（第三方通知）==========
// 众合支付等第三方使用 POST JSON 回调，同时注册 GET 和 POST

router.get('/payment/third-party-notify', withLogging(PaymentCtrl.handleThirdPartyNotify, '第三方支付回调通知-GET'));
router.post('/payment/third-party-notify', withLogging(PaymentCtrl.handleThirdPartyNotify, '第三方支付回调通知-POST'));
router.get('/payment/cashier-notify', withLogging(PaymentCtrl.handleCashierPaymentNotify, '收银台支付回调通知-GET'));
router.post('/payment/cashier-notify', withLogging(PaymentCtrl.handleCashierPaymentNotify, '收银台支付回调通知-POST'));

export default useBase('/api', router.handler);
