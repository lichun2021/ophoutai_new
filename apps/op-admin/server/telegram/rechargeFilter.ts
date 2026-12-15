// Telegram 统计过滤工具：排除支付宝成功订单（仅过滤真实 SQL 数据，不伪造数据）

const ALIAS_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * 判断支付方式是否为支付宝（兼容中文、英文和代码）
 */
export const isAlipayPaymentWay = (paymentWay?: string | null): boolean => {
    if (!paymentWay) return false;
    const raw = String(paymentWay).trim();
    if (!raw) return false;
    const lower = raw.toLowerCase();
    return raw.includes('支付宝') || lower.includes('alipay') || lower.startsWith('zfb');
};

/**
 * 判断一条订单记录是否应纳入 WAO Telegram 统计（仅排除支付宝成功订单）
 */
export const shouldIncludeTelegramRechargeOrder = (order: {
    payment_way?: string | null;
    payment_status?: number | null;
}): boolean => {
    return !(order.payment_status === 3 && isAlipayPaymentWay(order.payment_way));
};

/**
 * 生成 NULL 安全的 SQL 条件：排除支付宝成功订单（payment_status = 3 且 payment_way 为支付宝）
 */
export const buildExcludeAlipaySuccessSql = (tableAlias = ''): string => {
    const alias = tableAlias.trim();
    if (alias && !ALIAS_PATTERN.test(alias)) {
        throw new Error(`Invalid SQL table alias: ${tableAlias}`);
    }
    const prefix = alias ? `${alias}.` : '';
    return `(${prefix}payment_status IS NULL OR ${prefix}payment_status <> 3 OR ${prefix}payment_way IS NULL OR (${prefix}payment_way NOT LIKE '%支付宝%' AND LOWER(${prefix}payment_way) NOT LIKE '%alipay%' AND LOWER(${prefix}payment_way) NOT LIKE 'zfb%'))`;
};
