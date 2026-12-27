<template>
  <div class="home-page">

    <!-- 用户欢迎卡片 -->
    <div class="hero-card">
      <div class="hero-bg-orb"></div>
      <div class="hero-content">
        <div class="hero-left">
          <p class="hero-greeting">欢迎回来 👋</p>
          <h2 class="hero-username">{{ authStore.userInfo?.username || '用户' }}</h2>
          <div class="hero-balance">
            <img src="/logo-warm.svg" alt="coin" class="hero-coin" />
            <span class="hero-amount">{{ formatBalance(authStore.userInfo?.platform_coins) }}</span>
            <span class="hero-unit">平台币</span>
          </div>
        </div>
        <div class="hero-right">
          <button class="refresh-btn" @click="refreshBalance" :class="{ spinning: refreshing }">
            <UIcon name="i-heroicons-arrow-path" class="w-4 h-4" />
          </button>
        </div>
      </div>

      <!-- 快捷操作 -->
      <div class="quick-actions">
        <button class="qa-btn primary" @click="recharge">
          <span class="qa-icon">💳</span>
          <span>充值</span>
        </button>
        <button class="qa-btn" @click="goToMall">
          <span class="qa-icon">🎁</span>
          <span>商城</span>
        </button>
        <button class="qa-btn" @click="goToRechargeWelfare">
          <span class="qa-icon">🎉</span>
          <span>充值福利</span>
        </button>
        <button class="qa-btn" @click="goToRechargeRecords">
          <span class="qa-icon">📋</span>
          <span>充值记录</span>
        </button>
      </div>
    </div>

    <!-- 角色封禁提醒（有处于封禁中的角色时置顶展示） -->
    <div v-if="bannedCharacters.length > 0" class="ban-notice-card">
      <div class="ban-notice-head">
        <span class="ban-notice-icon">🚫</span>
        <div>
          <h3 class="ban-notice-title">角色封禁提醒</h3>
          <p class="ban-notice-sub">您名下有 {{ bannedCharacters.length }} 个游戏角色当前处于封禁状态</p>
        </div>
      </div>
      <div class="ban-notice-list">
        <div v-for="char in bannedCharacters" :key="`${char.server_id}-${char.uuid}`" class="ban-notice-item">
          <div class="ban-item-top">
            <span class="ban-item-name">{{ char.character_name || char.uuid }}</span>
            <span class="ban-item-server">{{ char.server_name || `服务器${char.server_id}` }}</span>
            <span class="ban-item-tag">{{ char.is_permanent ? '永久封禁' : `剩余 ${char.remaining_text}` }}</span>
          </div>
          <div class="ban-item-detail">
            <p v-if="char.reason"><strong>封禁原因：</strong>{{ char.reason }}</p>
            <p v-else><strong>封禁原因：</strong>违反游戏规则</p>
            <p v-if="!char.is_permanent && char.ban_until_text">
              <strong>预计解封：</strong>{{ char.ban_until_text }}
            </p>
          </div>
        </div>
      </div>
    </div>

    <!-- 统计卡片 -->
    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-icon-wrap" style="background: linear-gradient(135deg, var(--primary), var(--primary-container));">
          <span>💰</span>
        </div>
        <div class="stat-body">
          <p class="stat-label">近3天充值</p>
          <p class="stat-value">¥{{ formatRecharge(stats.totalRecharge) }}</p>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon-wrap" style="background: linear-gradient(135deg, var(--secondary-dim), var(--secondary));">
          <span>🛒</span>
        </div>
        <div class="stat-body">
          <p class="stat-label">近3天购买</p>
          <p class="stat-value">{{ stats.purchaseCount }}<small>次</small></p>
        </div>
      </div>
    </div>

    <!-- 最近订单 -->
    <div class="section-card">
      <div class="section-head">
        <h3 class="section-title">最近订单</h3>
        <span class="section-hint">近3天 · 近3笔</span>
      </div>

      <div v-if="recentOrders.length > 0" class="order-list">
        <div v-for="order in recentOrders" :key="order.id" class="order-item">
          <div class="order-left">
            <p class="order-name">{{ order.item_name || '平台币充值' }}</p>
            <p class="order-date">{{ formatDate(order.created_at) }}</p>
            <span class="order-badge" :class="order.status">{{ getOrderStatusText(order.status) }}</span>
          </div>
          <div class="order-right">
            <img src="/logo-warm.svg" alt="coin" class="order-coin" />
            <span class="order-amount">{{ formatBalance(order.amount) }}</span>
          </div>
        </div>
      </div>

      <div v-else class="empty-block">
        <span class="empty-emoji">📭</span>
        <p>暂无购买记录</p>
        <button class="mini-btn" @click="goToMall">前往商城</button>
      </div>

      <button class="view-all-btn" @click="viewAllOrders">查看全部购买记录 →</button>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/store/auth';
import { useTips } from '@/composables/useTips';

definePageMeta({ middleware: 'auth', layout: 'user' });

const router = useRouter();
const authStore = useAuthStore();
const tips = useTips();

const stats = ref({ totalRecharge: 0, purchaseCount: 0 });
const recentOrders = ref([]);
const bannedCharacters = ref([]);
const refreshing = ref(false);

const formatBalance = (v) => { if (!v) return '0'; return Math.floor(parseFloat(v)).toString(); };
const formatRecharge = (v) => { if (!v) return '0.00'; return parseFloat(v).toFixed(2); };
const formatDate = (d) => { if (!d) return '-'; return new Date(d).toLocaleDateString('zh-CN'); };
const getOrderStatusText = (s) => ({ pending: '待付款', paid: '已付款', completed: '已完成', cancelled: '已取消', failed: '支付失败' }[s] || '未知');

const refreshBalance = async () => {
  refreshing.value = true;
  try {
    const ok = await authStore.refreshBalance();
    tips[ok ? 'success' : 'warning'](ok ? '余额已刷新' : '刷新失败');
  } catch { tips.error('刷新失败'); } finally { refreshing.value = false; }
};

const recharge = () => router.push('/user/cashier');
const goToMall = () => router.push('/user/mall');
const goToRechargeRecords = () => router.push('/user/recharge');
const goToRechargeWelfare = () => router.push('/user/recharge-welfare');
const viewAllOrders = () => router.push('/user/orders');

const loadUserData = async () => {
  try {
    if (!authStore.userInfo?.id) return;
    const res = await $fetch('/api/client/user/home-stats', { query: { user_id: authStore.userInfo.id } });
    if (res.code === 200) {
      stats.value = { totalRecharge: res.data.totalRecharge || 0, purchaseCount: res.data.purchaseCount || 0 };
      bannedCharacters.value = Array.isArray(res.data.bannedCharacters) ? res.data.bannedCharacters : [];
      recentOrders.value = (res.data.recentOrders || []).map(r => ({
        id: r.id,
        item_name: r.product_name,
        amount: r.amount,
        status: r.payment_status === 3 ? 'completed' : r.payment_status === 1 ? 'pending' : 'failed',
        created_at: r.created_at
      }));
    }
  } catch { stats.value = { totalRecharge: 0, purchaseCount: 0 }; recentOrders.value = []; bannedCharacters.value = []; }
};

onMounted(async () => {
  if (!authStore.isLoggedIn || !authStore.isUser) { router.push('/user/login'); return; }
  await authStore.refreshBalance();
  loadUserData();
});
</script>

<style scoped>
.home-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ============ Hero 卡片 ============ */
.hero-card {
  position: relative;
  background: linear-gradient(135deg, var(--primary) 0%, var(--primary-dim) 100%);
  border-radius: var(--radius-lg);
  padding: 28px 24px 20px;
  overflow: hidden;
  box-shadow: 0 8px 32px rgba(168,50,6,0.25);
  color: var(--on-primary);
}

.hero-bg-orb {
  position: absolute;
  right: -40px; top: -40px;
  width: 200px; height: 200px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(168,50,6,0.3), transparent 70%);
  pointer-events: none;
}

.hero-content {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 24px;
  position: relative;
}

.hero-greeting { margin: 0 0 4px; font-size: 13px; color: rgba(255,255,255,0.8); font-weight: 500; }
.hero-username { margin: 0 0 14px; font-size: 22px; font-weight: 800; color: #fff; }
.hero-balance { display: flex; align-items: baseline; gap: 6px; }
.hero-coin { width: 28px; height: 28px; }
.hero-amount { font-size: 40px; font-weight: 900; color: #fff; line-height: 1; }
.hero-unit { font-size: 14px; color: rgba(255,255,255,0.7); }

.refresh-btn {
  padding: 8px;
  background: rgba(255,255,255,0.2);
  border: 1px solid rgba(255,255,255,0.25);
  border-radius: 10px;
  color: #fff;
  cursor: pointer;
  transition: all 0.2s;
}
.refresh-btn:hover { background: rgba(255,255,255,0.3); }
.refresh-btn.spinning :deep(svg) { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

.quick-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  position: relative;
}

.qa-btn {
  flex: 1 1 88px;
  display: flex; align-items: center; justify-content: center; gap: 6px;
  padding: 12px 8px;
  background: rgba(255,255,255,0.18);
  border: 1px solid rgba(255,255,255,0.25);
  border-radius: var(--radius-md);
  color: #fff;
  font-size: 13px; font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.2s;
}
.qa-btn:hover { background: rgba(255,255,255,0.28); transform: translateY(-1px); }
.qa-btn.primary {
  background: rgba(255,255,255,0.3);
  border-color: rgba(255,255,255,0.4);
  color: #fff;
}
.qa-icon { font-size: 18px; }

/* ============ 角色封禁提醒 ============ */
.ban-notice-card {
  background: #fff1f0;
  border: 1px solid #ffa39e;
  border-radius: var(--radius-lg);
  padding: 16px 18px;
  color: #a8071a;
}
.ban-notice-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.ban-notice-icon { font-size: 22px; flex-shrink: 0; }
.ban-notice-title { margin: 0; font-size: 15px; font-weight: 700; color: #cf1322; }
.ban-notice-sub { margin: 2px 0 0; font-size: 12px; color: #a8071a; opacity: 0.85; }
.ban-notice-list { display: flex; flex-direction: column; gap: 10px; }
.ban-notice-item {
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid rgba(255, 163, 158, 0.7);
  border-radius: 12px;
  padding: 12px 14px;
}
.ban-item-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 6px;
}
.ban-item-name { font-size: 14px; font-weight: 700; color: #262626; }
.ban-item-server {
  font-size: 12px;
  color: #595959;
  background: #f5f5f5;
  padding: 2px 8px;
  border-radius: 999px;
}
.ban-item-tag {
  margin-left: auto;
  font-size: 12px;
  font-weight: 700;
  color: #cf1322;
  background: #ffccc7;
  padding: 2px 10px;
  border-radius: 999px;
}
.ban-item-detail {
  font-size: 13px;
  line-height: 1.55;
  color: #595959;
}
.ban-item-detail p { margin: 2px 0; word-break: break-word; }

/* ============ 统计行 ============ */
.stats-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.stat-card {
  background: var(--surface-container);
  /* no-line rule */;
  border-radius: 16px;
  padding: 18px;
  display: flex;
  align-items: center;
  gap: 14px;
}

.stat-icon-wrap {
  width: 46px; height: 46px; border-radius: var(--radius-sm);
  display: flex; align-items: center; justify-content: center;
  font-size: 22px; flex-shrink: 0;
  box-shadow: 0 4px 12px rgba(0,0,0,0.3);
}

.stat-label { margin: 0 0 4px; font-size: 12px; color: var(--on-surface-variant); }
.stat-value {
  margin: 0; font-size: 22px; font-weight: 800; color: var(--on-surface);
}
.stat-value small { font-size: 13px; font-weight: 500; color: var(--on-surface-variant); margin-left: 2px; }

/* ============ 订单区 ============ */
.section-card {
  background: var(--surface-container);
  /* no-line rule */;
  border-radius: var(--radius-lg);
  padding: 20px;
}

.section-head {
  display: flex; align-items: center; gap: 10px;
  margin-bottom: 16px;
}
.section-title { margin: 0; font-size: 16px; font-weight: 700; color: var(--on-surface); }
.section-hint {
  font-size: 11px; color: var(--on-surface-variant);
  background: var(--outline-variant);
  padding: 2px 8px; border-radius: var(--radius-lg);
}

.order-list { display: flex; flex-direction: column; }

.order-item {
  display: flex; justify-content: space-between; align-items: center;
  padding: 14px 0;
  border-bottom: 1px solid var(--outline-variant);
}
.order-item:last-child { border-bottom: none; }

.order-name { margin: 0 0 4px; font-size: 15px; color: var(--on-surface); font-weight: 600; }
.order-date { margin: 0 0 6px; font-size: 12px; color: var(--on-surface-variant); }

.order-badge {
  font-size: 11px; padding: 2px 10px; border-radius: var(--radius-lg); font-weight: 600;
}
.order-badge.completed { background: rgba(127,230,219,0.15); color: var(--secondary); }
.order-badge.pending { background: rgba(168,50,6,0.15); color: var(--primary); }
.order-badge.paid { background: rgba(0,184,148,0.15); color: var(--secondary-dim); }
.order-badge.cancelled, .order-badge.failed { background: rgba(186,26,26,0.15); color: var(--error); }

.order-right { display: flex; align-items: center; gap: 4px; }
.order-coin { width: 16px; height: 16px; }
.order-amount { font-size: 16px; font-weight: 700; color: var(--primary); }

.empty-block {
  display: flex; flex-direction: column; align-items: center;
  gap: 10px; padding: 32px 0; text-align: center;
}
.empty-emoji { font-size: 40px; }
.empty-block p { margin: 0; color: var(--on-surface-variant); font-size: 14px; }
.mini-btn {
  padding: 8px 20px;
  background: linear-gradient(135deg, var(--primary), var(--primary-container));
  border: none; border-radius: var(--radius-lg);
  color: var(--on-primary); font-size: 13px; font-weight: 600;
  cursor: pointer; transition: all 0.2s;
}
.mini-btn:hover { transform: translateY(-1px); box-shadow: 0 4px 16px rgba(168,50,6,0.4); }

.view-all-btn {
  width: 100%; margin-top: 14px; padding: 12px;
  background: rgba(168,50,6,0.1);
  border: 1px solid rgba(168,50,6,0.25);
  border-radius: var(--radius-sm);
  color: var(--primary-container); font-size: 13px; font-weight: 600;
  cursor: pointer; transition: all 0.2s;
}
.view-all-btn:hover { background: rgba(168,50,6,0.18); }

@media (max-width: 480px) {
  .hero-amount { font-size: 36px; }
  .stats-row { grid-template-columns: 1fr 1fr; gap: 10px; }
  .stat-card { padding: 14px; }
}
</style>