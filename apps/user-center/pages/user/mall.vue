<template>
  <div class="mall-container">
    <!-- 页面标题 -->
    <div class="page-header">
      <div class="page-header-text">
        <h1>商城</h1>
        <p>精选礼包，助力游戏体验</p>
      </div>
      <!-- 购物车入口（右上角图标 + 数量角标） -->
      <button class="cart-entry" @click="cartStore.openDrawer()" :title="`购物车（${cartStore.totalCount}）`">
        <UIcon name="i-heroicons-shopping-cart" />
        <span v-if="cartStore.totalCount > 0" class="cart-badge">{{ cartStore.totalCount > 99 ? '99+' : cartStore.totalCount }}</span>
      </button>
    </div>

    <!-- 统计卡片 -->
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-icon">
          <UIcon name="i-heroicons-cube" />
        </div>
                  <div class="stat-content">
            <h4>商品总数</h4>
            <p class="stat-value">{{ products.length }}个</p>
          </div>
        </div>
        
        <div class="stat-card">
          <div class="stat-icon">
            <UIcon name="i-heroicons-fire" />
          </div>
          <div class="stat-content">
            <h4>热门礼包</h4>
            <p class="stat-value">{{ hotProductsCount }}个</p>
          </div>
        </div>

        <div class="stat-card">
          <div class="stat-icon">
            <UIcon name="i-heroicons-currency-yen" />
          </div>
          <div class="stat-content">
            <h4>当前余额</h4>
            <p class="stat-value">{{ formatCoins(authStore.userInfo?.platform_coins || 0) }}</p>
          </div>
      </div>
    </div>

    <!-- 商品分类页签 -->
    <div v-if="categories.length > 0" class="category-tabs">
      <div class="tab-container">
        <button 
          v-for="tab in categoryTabs" 
          :key="tab.key"
          @click="selectCategory(tab.key)"
          :class="['tab-button', { active: currentCategory === tab.key }]"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <!-- 商品列表 -->
    <div class="products-section">
      <!-- 时间礼包周限购刷新说明 -->
      <div v-if="currentCategory === 'weekly_limited'" class="weekly-category-banner">
        <UIcon name="i-heroicons-information-circle" class="banner-icon" />
        <div class="banner-text">
          <strong>时间礼包（周限购）说明：</strong>
          固定每周一凌晨 00:00（北京时间）自动刷新限购次数。
        </div>
      </div>

      <div v-if="loading" class="loading-state">
        <UIcon name="i-heroicons-arrow-path" class="animate-spin" />
        <p>加载中...</p>
      </div>

      <div v-else-if="products.length === 0" class="empty-state">
        <UIcon name="i-heroicons-shopping-bag" />
        <h3>暂无商品</h3>
        <p>当前分类暂时没有商品</p>
      </div>

      <div v-else class="products-list">
        <div
          v-for="product in products"
          :key="product.id"
          class="product-row"
        >
          <!-- 左：商品图片 -->
          <div class="product-image">
            <img
              :src="product.icon_url || '/default-gift.svg'"
              :alt="product.package_name"
              @error="handleImageError"
            />
            <!-- 限时/限期标签 -->
            <div v-if="product.category === 'limited' && product.end_time" class="time-badge limited-badge">
              <UIcon name="i-heroicons-clock" class="badge-icon" />
              <span>{{ getTimeRemaining(product.end_time) }}</span>
            </div>
            <div v-else-if="product.category === 'scheduled'" class="time-badge scheduled-badge">
              <UIcon name="i-heroicons-calendar-days" class="badge-icon" />
              <span>{{ getScheduledLabel(product) }}</span>
            </div>
            <div v-else-if="product.category === 'weekly_limited'" class="time-badge weekly-badge">
              <UIcon name="i-heroicons-arrow-path" class="badge-icon" />
              <span>每周一刷新</span>
            </div>
          </div>

          <!-- 中：商品信息 -->
          <div class="product-info">
            <h3 class="product-name">{{ product.package_name }}</h3>
            <div class="description-container">
              <p
                :class="{ 'scrolling': scrollingProducts[product.id] }"
                class="product-description"
                :style="getScrollStyle(product)"
                @click="toggleProductScroll(product.id)"
              >
                {{ product.description || '暂无描述' }}
              </p>
            </div>
            <!-- 限购提示（排除自动发放礼包） -->
            <div v-if="product.category === 'weekly_limited'" class="weekly-meta-group">
              <div
                v-if="(product.weekly_limit || product.max_per_user) > 0"
                class="purchase-limit-badge"
                :class="{ 'weekly-sold-out': isWeeklySoldOut(product) }"
              >
                <UIcon name="i-heroicons-shopping-cart" class="limit-icon" />
                <span v-if="isWeeklySoldOut(product)">
                  本周已买完（0 / {{ product.weekly_limit || product.max_per_user }} 份）
                </span>
                <span v-else>
                  本周剩余 {{ product.remaining_in_period ?? (product.weekly_limit || product.max_per_user) }} / {{ product.weekly_limit || product.max_per_user }} 份
                </span>
              </div>
              <div v-if="product.next_refresh_at" class="weekly-refresh-badge">
                <UIcon name="i-heroicons-clock" class="limit-icon" />
                <span>下次刷新：{{ formatWeeklyRefreshTime(product.next_refresh_at) }}（北京时间）</span>
              </div>
            </div>
            <div v-else-if="product.max_per_user && product.max_per_user > 0 && !isAutoGrantCategory(product.category)" class="purchase-limit-badge">
              <UIcon name="i-heroicons-shopping-cart" class="limit-icon" />
              <span v-if="product.category === 'daily_recharge'">限购 {{ product.max_per_user }} 次/日</span>
              <span v-else>限购 {{ product.max_per_user }} 个</span>
            </div>
            <!-- 自动发放礼包提示 -->
            <div v-if="isAutoGrantCategory(product.category)" class="auto-gift-notice-inline">
              <UIcon name="i-heroicons-gift" />
              <span v-if="product.category === 'daily'">每日消费自动发放</span>
              <span v-else>累计消费自动发放</span>
            </div>
          </div>

          <!-- 右：价格 + 加购/购买 -->
          <div class="product-actions">
            <!-- 自动发放礼包：只显示价格，无按钮 -->
            <div v-if="isAutoGrantCategory(product.category)" class="auto-gift-price">
              <img src="/logo-warm.svg" alt="平台币" class="coin-icon-auto" />
              <span>{{ formatCoins(product.price_platform_coins) }}</span>
            </div>
            <!-- 普通礼包 / 时间礼包：价格 + 立即购买/加入购物车 -->
            <div v-else class="row-actions">
              <div class="row-price">
                <template v-if="product.price_platform_coins > 0">
                  <img src="/logo-warm.svg" alt="平台币" class="coin-icon-button" />
                  <span>{{ formatCoins(product.price_platform_coins) }}</span>
                </template>
                <template v-else-if="product.price_real_money > 0">
                  <span class="money-symbol">¥</span>
                  <span>{{ formatMoney(product.price_real_money) }}</span>
                </template>
              </div>
              <div class="row-buttons">
                <UButton
                  @click.stop="buyProduct(product)"
                  :loading="purchaseLoading[product.id]"
                  :disabled="isWeeklySoldOut(product)"
                  :color="isWeeklySoldOut(product) ? 'gray' : 'primary'"
                  size="md"
                  class="row-buy-btn"
                >{{ isWeeklySoldOut(product) ? '本周已买完' : '立即购买' }}</UButton>
                <UButton
                  @click.stop="addToCart(product)"
                  :disabled="isWeeklySoldOut(product)"
                  color="orange"
                  variant="soft"
                  size="md"
                  class="row-cart-btn"
                >
                  <UIcon name="i-heroicons-shopping-cart" />
                  <span>加入购物车</span>
                </UButton>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 购买确认弹窗 -->
    <UModal v-model="showPurchaseModal">
      <UCard>
        <template #header>
          <div class="modal-header">
            <h3 class="text-lg font-semibold">确认购买</h3>
            <button @click="showPurchaseModal = false" class="close-button">
              <UIcon name="i-heroicons-x-mark" />
            </button>
          </div>
        </template>

          <div v-if="selectedProduct" class="purchase-modal-content">
          <div class="product-summary">
            <img 
              :src="selectedProduct.icon_url || '/default-gift.svg'" 
              :alt="selectedProduct.package_name"
              class="modal-product-image"
            />
            <div class="modal-product-info">
              <div class="modal-description-scroll">
                <p class="modal-description-text">{{ selectedProduct.description || '暂无描述' }}</p>
              </div>
            </div>
          </div>

          <!-- 角色选择下拉 -->
          <div class="detail-row character-row">
            <span>选择角色：<span class="required-mark">*</span></span>
            <div class="character-select">
              <USelectMenu
                v-model="selectedCharacterKey"
                :options="characterSelectOptions"
                value-attribute="value"
                option-attribute="label"
                placeholder="请选择角色"
              />
            </div>
          </div>
          
          <!-- 红色警告提示 -->
          <div class="character-warning">
            <UIcon name="i-heroicons-exclamation-triangle" class="warning-icon" />
            <span class="warning-text">⚠️ 请仔细选择角色，选择后物品将发送到该角色，请勿选错！</span>
          </div>
          
          <div v-if="!characterSelectOptions.length" class="character-empty">
            暂无可用角色，请先创建游戏角色
          </div>

          <div class="gift-name-row">
            <span class="gift-name-label">礼包名称：</span>
            <span class="gift-name-text">{{ selectedProduct.package_name }}</span>
          </div>

          <!-- 时间礼包周限购提示 -->
          <div v-if="selectedProduct.category === 'weekly_limited'" class="weekly-modal-notice">
            <div class="weekly-modal-notice-line">
              <UIcon name="i-heroicons-clock" />
              <span>
                周限购时间礼包：本周剩余
                <strong>{{ selectedProduct.remaining_in_period ?? (selectedProduct.weekly_limit || selectedProduct.max_per_user) }} / {{ selectedProduct.weekly_limit || selectedProduct.max_per_user }}</strong>
                份，下次刷新 {{ formatWeeklyRefreshTime(selectedProduct.next_refresh_at) }}（北京时间）
              </span>
            </div>
          </div>

          <div v-if="selectedProduct.gift_items && selectedProduct.gift_items.length > 0" class="gift-items">
            <h5>礼包内容</h5>
            <ul class="items-list">
              <li v-for="(item, index) in parseGiftItems(selectedProduct.gift_items)" :key="index" class="item-entry">
                <span class="item-order">{{ (index + 1).toString().padStart(2, '0') }}</span>
                <span class="item-name">{{ getItemNameSync(item.i) }}</span>
                <span class="item-qty">x{{ item.a }}</span>
              </li>
            </ul>
          </div>

          <div class="purchase-details">
            <div class="detail-row">
              <span>支付方式：</span>
            </div>
            <div class="payment-method-list">
              <button
                v-for="method in paymentMethods"
                :key="method.id"
                type="button"
                class="payment-method-button"
                :class="{ active: selectedPaymentMethod === method.id }"
                @click="selectedPaymentMethod = method.id"
              >
                <img :src="method.icon" :alt="method.name" />
                <span>{{ method.name }}</span>
              </button>
            </div>
            <div v-if="paymentMethods.length === 0" class="payment-warning">
              暂无可用支付方式，请联系管理员
            </div>

            <div class="detail-row">
              <span>商品价格：</span>
              <span v-if="selectedPaymentMethod === 'ptb'" class="price-with-icon">
                <img src="/logo-warm.svg" alt="平台币" class="coin-icon-small" />
                {{ formatCoins(selectedProduct.price_platform_coins) }}
              </span>
              <span v-else class="price-with-icon rmb">
                <span class="money-symbol">¥</span>
                {{ formatMoney(selectedProduct.price_real_money) }}
              </span>
            </div>

            <div v-if="selectedPaymentMethod === 'ptb'" class="detail-row">
              <span>当前余额：</span>
              <span class="balance price-with-icon">
                <img src="/logo-warm.svg" alt="平台币" class="coin-icon-small" />
                {{ formatCoins(authStore.userInfo?.platform_coins || 0) }}
              </span>
            </div>
          </div>
        </div>

        <template #footer>
          <div class="modal-single-action">
            <UButton 
              @click="confirmPurchase" 
              :loading="confirmLoading"
              color="primary"
              size="lg"
              block
            >
              {{ selectedPaymentMethod === 'ptb' ? '确认购买' : '前往支付' }}
            </UButton>
          </div>
        </template>
      </UCard>
    </UModal>

    <!-- 购物车抽屉面板（右侧滑出） -->
    <Teleport to="body">
      <Transition name="cart-fade">
        <div v-if="cartStore.drawerOpen" class="cart-overlay" @click="cartStore.closeDrawer()"></div>
      </Transition>
      <Transition name="cart-slide">
        <aside v-if="cartStore.drawerOpen" class="cart-drawer">
          <header class="cart-header">
            <h3>
              <UIcon name="i-heroicons-shopping-cart" />
              购物车
              <span v-if="cartStore.kindCount > 0" class="cart-header-count">{{ cartStore.kindCount }} 种 / {{ cartStore.totalCount }} 件</span>
            </h3>
            <button class="cart-close" @click="cartStore.closeDrawer()">
              <UIcon name="i-heroicons-x-mark" />
            </button>
          </header>

          <!-- 购物车为空 -->
          <div v-if="cartStore.items.length === 0" class="cart-empty">
            <UIcon name="i-heroicons-shopping-bag" class="cart-empty-icon" />
            <p>购物车空空如也</p>
            <span>从商品列表加入礼包吧</span>
          </div>

          <!-- 购物车商品列表 -->
          <div v-else class="cart-items">
            <div v-for="item in cartStore.items" :key="item.key" class="cart-item">
              <img :src="item.icon_url || '/default-gift.svg'" :alt="item.package_name" class="cart-item-img" @error="handleImageError" />
              <div class="cart-item-info">
                <h4>{{ item.package_name }}</h4>
                <div class="cart-item-price">
                  <template v-if="item.price_platform_coins > 0">
                    <img src="/logo-warm.svg" alt="平台币" class="coin-icon-small" />
                    <span>{{ formatCoins(item.price_platform_coins) }}</span>
                  </template>
                  <template v-else-if="item.price_real_money > 0">
                    <span class="money-symbol">¥</span>
                    <span>{{ formatMoney(item.price_real_money) }}</span>
                  </template>
                </div>
              </div>
              <div class="cart-item-controls">
                <div class="qty-control">
                  <button @click="cartStore.decrement(item.key)" :disabled="false" title="减少">−</button>
                  <span class="qty-value">{{ item.quantity }}</span>
                  <button
                    @click="cartStore.increment(item.key)"
                    :disabled="
                      (item.remaining_in_period !== undefined && item.remaining_in_period !== null && item.quantity >= item.remaining_in_period) ||
                      (item.max_per_user > 0 && item.quantity >= item.max_per_user)
                    "
                    title="增加"
                  >+</button>
                </div>
                <button class="cart-item-remove" @click="removeCartItem(item.key)" title="移除">
                  <UIcon name="i-heroicons-trash" />
                </button>
              </div>
            </div>
          </div>

          <!-- 底部合计 + 选角色 + 去结算（同一界面） -->
          <footer v-if="cartStore.items.length > 0" class="cart-footer">
            <div class="cart-total">
              <span class="cart-total-label">合计</span>
              <div class="cart-total-price">
                <img src="/logo-warm.svg" alt="平台币" class="coin-icon-small" />
                <span>{{ formatCoins(cartStore.totalPlatformCoins) }}</span>
              </div>
            </div>

            <!-- 当前余额 -->
            <div class="cart-balance-row" :class="{ insufficient: !balanceSufficient }">
              <span class="cart-balance-label">当前余额</span>
              <span class="cart-balance-value">
                <img src="/logo-warm.svg" alt="平台币" class="coin-icon-small" />
                {{ formatCoins(authStore.userInfo?.platform_coins || 0) }}
              </span>
            </div>
            <!-- 余额不足提示 -->
            <div v-if="!balanceSufficient" class="cart-balance-warn">
              <UIcon name="i-heroicons-exclamation-triangle" />
              <span>余额不足，请先<a @click="goToRecharge" class="cart-recharge-link">充值</a></span>
            </div>

            <!-- 抽屉内直接选角色 -->
            <div class="cart-character-row">
              <USelectMenu
                v-model="cartCharacterKey"
                :options="characterSelectOptions"
                value-attribute="value"
                option-attribute="label"
                placeholder="选择接收礼包的角色"
                class="cart-character-select"
                @click="ensureCharactersLoaded"
              />
            </div>
            <div v-if="characterSelectOptions.length === 0" class="cart-character-empty">
              暂无可用角色，请先创建游戏角色
            </div>

            <UButton
              @click="checkoutCart"
              :loading="checkoutLoading"
              color="primary"
              size="lg"
              block
              class="checkout-btn"
              :disabled="!canCheckout"
            >去结算（{{ cartStore.totalCount }} 件）</UButton>
          </footer>
        </aside>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useCookie } from '#app';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/store/auth';
import { useCartStore } from '@/store/cart';
import { useTips } from '@/composables/useTips';

// 页面元数据
definePageMeta({
  middleware: 'auth',
  layout: 'user'
});

const router = useRouter();
const authStore = useAuthStore();
const tips = useTips();
const cartStore = useCartStore();

// 持久化区服与角色 UUID，旧索引只用于首次迁移。
const lastCharacterIndexCookie = useCookie('mall_last_character_index', {
  path: '/',
  sameSite: 'lax',
  maxAge: 60 * 60 * 24 * 30 // 30天
});
const lastCharacterKeyCookie = useCookie('mall_last_character_key', {
  path: '/',
  sameSite: 'lax',
  maxAge: 60 * 60 * 24 * 30
});

// 响应式数据
const products = ref([]);
const categories = ref([]);
const currentCategory = ref('general');
const loading = ref(false);
const showPurchaseModal = ref(false);
const selectedProduct = ref(null);
const purchaseLoading = ref({});
const confirmLoading = ref(false);
const scrollingProducts = ref({});
const paymentMethods = ref([]);
const selectedPaymentMethod = ref('ptb');

const characterList = ref([]);
const getCharacterKey = character => `${character.server_id}:${character.uuid}`;
const characterSelectOptions = computed(() =>
  characterList.value.map(char => ({
    value: getCharacterKey(char),
    label: `${char.server_name}-${char.uuid}${char.character_name && char.character_name !== char.uuid ? `-${char.character_name}` : ''} (Lv.${char.character_level || 1})`,
    subuser_id: char.subuser_id,
    server_id: char.server_id
  }))
);
const selectedCharacterKey = ref(null);
const selectedCharacter = computed(() =>
  characterList.value.find(c => getCharacterKey(c) === selectedCharacterKey.value)
);

// ========== 购物车结算相关 ==========
const cartCharacterKey = ref(null);
const checkoutCharacter = computed(() =>
  characterList.value.find(c => getCharacterKey(c) === cartCharacterKey.value)
);
const checkoutLoading = ref(false);
const charactersLoaded = ref(false);

// 余额是否足够支付购物车合计（平台币）
const balanceSufficient = computed(() => {
  const balance = Number(authStore.userInfo?.platform_coins || 0);
  return balance >= cartStore.totalPlatformCoins;
});
// 结算按钮是否可点：有商品 + 选了角色 + 余额足够 + 未在结算中
const canCheckout = computed(() =>
  cartStore.items.length > 0 &&
  !!cartCharacterKey.value &&
  !!checkoutCharacter.value &&
  balanceSufficient.value &&
  !checkoutLoading.value
);

// 抽屉内首次点选角色时加载角色列表
const ensureCharactersLoaded = async () => {
  if (charactersLoaded.value) return;
  await loadUserCharacters();
  // 沿用上次单买选择的角色
  if (selectedCharacterKey.value && characterSelectOptions.value.some(o => o.value === selectedCharacterKey.value)) {
    cartCharacterKey.value = selectedCharacterKey.value;
  }
  charactersLoaded.value = true;
};

const hotProductsCount = computed(() => {
  // 假设价格超过500平台币的为热门商品
  return products.value.filter(product => product.price_platform_coins >= 500).length;
});

const isRmbCategory = (category) => ['general', 'hero_super_weapon', 'daily_recharge', 'limited', 'scheduled', 'weekly_limited'].includes(category);
const isAutoGrantCategory = (category) => ['daily', 'cumulative'].includes(category);

const CATEGORY_TABS = [
  { key: 'general', label: '通用礼包' },
  { key: 'hero_super_weapon', label: '英雄超武' },
  { key: 'daily_recharge', label: '每日必买' },
  { key: 'daily', label: '每日消费' },
  { key: 'cumulative', label: '累计消费' },
  { key: 'limited', label: '限时礼包' },
  { key: 'scheduled', label: '限期礼包' },
  { key: 'weekly_limited', label: '时间礼包' }
];

// 动态生成分类页签
const categoryTabs = computed(() => {
  const available = categories.value.length > 0 ? categories.value : CATEGORY_TABS.map(tab => tab.key);
  return CATEGORY_TABS.filter(tab => available.includes(tab.key));
});

// 方法
const formatCoins = (coins) => {
  if (!coins) return '0';
  return Math.floor(parseFloat(coins)).toString();
};

const formatMoney = (money) => {
  const value = Number(money || 0);
  return value.toFixed(2);
};

const handleImageError = (event) => {
  event.target.src = '/default-gift.svg';
};

const toggleProductScroll = (productId) => {
  scrollingProducts.value[productId] = !scrollingProducts.value[productId];
};

const getScrollStyle = (product) => {
  if (!scrollingProducts.value[product.id]) return {};
  
  // 计算动画时长，基于文字长度
  const textLength = product.description?.length || 0;
  const duration = Math.max(6, Math.min(15, textLength * 0.05));
  
  return {
    animationDuration: `${duration}s`
  };
};

// 计算剩余时间（限时礼包）
const getTimeRemaining = (endTime) => {
  if (!endTime) return '';
  
  const now = new Date();
  const end = new Date(endTime);
  const diff = end.getTime() - now.getTime();
  
  if (diff <= 0) return '已结束';
  
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  
  if (days > 0) return `剩${days}天${hours}时`;
  if (hours > 0) return `剩${hours}时${minutes}分`;
  return `剩${minutes}分`;
};

// 获取限期礼包标签（限期礼包）
const getScheduledLabel = (product) => {
  if (!product.available_weekdays) {
    return '未设置日期';
  }
  
  const weekdayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const availableDays = String(product.available_weekdays).split(',').map(d => parseInt(d.trim())).filter(d => d >= 1 && d <= 7);
  
  if (availableDays.length === 0) {
    return '未设置日期';
  }
  
  // 只有一天（单选模式）
  if (availableDays.length === 1) {
    return `${weekdayNames[availableDays[0] - 1]}限定`;
  }
  
  // 兼容旧数据：如果是多天
  if (availableDays.length === 7) {
    return '每天可用';
  }
  
  if (availableDays.length <= 3) {
    const dayLabels = availableDays.map(day => weekdayNames[day - 1]);
    return dayLabels.join('/');
  } else {
    const firstDay = weekdayNames[availableDays[0] - 1];
    return `${firstDay}等${availableDays.length}天`;
  }
};

// 定时更新倒计时
const timeUpdateInterval = ref(null);

const startTimeUpdate = () => {
  // 每分钟更新一次倒计时
  timeUpdateInterval.value = setInterval(() => {
    // 强制重新渲染，更新所有倒计时
    if (products.value.length > 0) {
      products.value = [...products.value];
    }
  }, 60000); // 60秒更新一次
};

const isWeeklySoldOut = (product) => {
  if (!product || product.category !== 'weekly_limited') return false;
  const limit = Number(product.weekly_limit ?? product.max_per_user ?? 0);
  if (limit <= 0) return false;
  if (product.remaining_in_period === undefined || product.remaining_in_period === null) return false;
  return Number(product.remaining_in_period) <= 0;
};

const formatWeeklyRefreshTime = (nextRefreshAt) => {
  if (!nextRefreshAt) return '每周一 00:00';
  const str = String(nextRefreshAt).trim();
  return str.length >= 16 ? str.slice(0, 16) : str;
};

const buyProduct = async (product) => {
  if (isWeeklySoldOut(product)) {
    tips.error(`本周已达限购上限，下次刷新：${formatWeeklyRefreshTime(product.next_refresh_at)}（北京时间）`);
    return;
  }
  selectedProduct.value = product;
  // 默认选中平台币支付
  selectedPaymentMethod.value = 'ptb';
  showPurchaseModal.value = true;
  // 不再强制重置角色选择，如果cookie里有上次的选择会在 loadUserCharacters 里恢复
  await loadUserCharacters();
  await ensurePaymentMethods();
  await ensureItemNameCache();
};

// ========== 购物车方法 ==========
// 加入购物车（带动画反馈）
const addToCart = (product) => {
  if (!product) return;
  // 自动发放类礼包不支持加入购物车
  if (isAutoGrantCategory(product.category)) {
    tips.error('该礼包为自动发放，无需购买');
    return;
  }
  if (isWeeklySoldOut(product)) {
    tips.error(`本周已达限购上限，下次刷新：${formatWeeklyRefreshTime(product.next_refresh_at)}（北京时间）`);
    return;
  }
  cartStore.add(product, 1);
  tips.success(`已加入购物车：${product.package_name}`);
};

// 移除购物车项（带提示）
const removeCartItem = (key) => {
  cartStore.remove(key);
};

// 去结算：直接在抽屉内用已选角色逐个下单（不再单独弹选角色窗）
const checkoutCart = async () => {
  if (cartStore.items.length === 0) {
    tips.error('购物车为空');
    return;
  }
  if (!cartCharacterKey.value || !checkoutCharacter.value) {
    tips.error('请先选择要接收物品的角色！');
    return;
  }
  // 余额校验：合计平台币必须 ≤ 当前余额
  if (!balanceSufficient.value) {
    tips.error('平台币余额不足，请先充值');
    return;
  }
  if (checkoutLoading.value) return;

  checkoutLoading.value = true;
  const userId = authStore.userInfo?.id || authStore.id;
  if (!userId) {
    tips.error('用户信息获取失败');
    checkoutLoading.value = false;
    return;
  }
  const character = checkoutCharacter.value;

  // 复制一份当前购物车项，结算过程中清空 UI 但保留本次清单用于结果汇总
  const itemsToBuy = cartStore.items.map(i => ({ ...i }));
  let successCount = 0;
  let failCount = 0;
  let lastBalance = authStore.userInfo?.platform_coins || 0;
  const failures = [];

  for (const item of itemsToBuy) {
    for (let n = 0; n < item.quantity; n++) {
      try {
        const response = await $fetch('/api/client/gift-packages/purchase', {
          method: 'POST',
          body: {
            user_id: userId,
            package_id: item.package_id,
            character_uuid: character.uuid,
            server_id: character.server_id,
          },
        });
        if (response.code === 200) {
          successCount++;
          if (response.data?.new_balance !== undefined) {
            lastBalance = response.data.new_balance;
          }
        } else {
          failCount++;
          failures.push({ name: item.package_name, msg: response.message || '失败' });
          // 平台币余额不足时停止后续，避免无效请求
          if (response.code === 400 && response.message && response.message.includes('平台币余额不足')) {
            break;
          }
        }
      } catch (e) {
        failCount++;
        failures.push({ name: item.package_name, msg: e?.data?.message || e?.message || '网络错误' });
      }
      // 限速间隔：后端 purchase 接口对同一 user+package 1 秒限速一次，批量结算时每件间隔 1.1s 避免被拒
      await new Promise(r => setTimeout(r, 1100));
    }
    // 若中途余额不足已 break 出内层，外层也停
    if (failures.some(f => f.msg.includes('平台币余额不足'))) break;
  }

  // 更新余额
  if (lastBalance !== (authStore.userInfo?.platform_coins || 0)) {
    authStore.platformCoins = lastBalance;
    if (authStore.userInfo) {
      authStore.userInfo = { ...authStore.userInfo, platform_coins: lastBalance };
      localStorage.setItem('auth_userInfo', JSON.stringify(authStore.userInfo));
    }
  }

  // 已成功的从购物车移除；失败的全部保留（按剩余数量重置）
  // 简化策略：成功的整项移除；若某项部分成功，保留失败数量
  for (const item of itemsToBuy) {
    // 统计该项失败数
    const itemFailures = failures.filter(f => f.name === item.package_name).length;
    if (itemFailures === 0) {
      // 全部成功，从购物车移除
      cartStore.remove(item.key);
    } else if (itemFailures < item.quantity) {
      // 部分成功，保留剩余数量
      cartStore.setQuantity(item.key, itemFailures);
    } else {
      // 全部失败，保留原数量
    }
  }

  // 结果汇总
  let summary = `成功 ${successCount} 件`;
  if (failCount > 0) summary += `，失败 ${failCount} 件`;
  if (failCount > 0 && failures[0]) summary += `（${failures[0].msg}）`;
  if (successCount > 0) tips.success(summary);
  else tips.error(summary);

  // 全部成功则关闭抽屉
  if (failCount === 0) {
    cartStore.closeDrawer();
  }
  if (successCount > 0) {
    await loadProducts();
  }
  checkoutLoading.value = false;
};

const parseGiftItems = (giftItems) => {
  try {
    if (typeof giftItems === 'string') {
      return JSON.parse(giftItems);
    }
    return giftItems || [];
  } catch (e) {
    return [];
  }
};

// 物品名称映射缓存
const itemNameCache = ref({});
const itemNamesLoaded = ref(false);

const ensureItemNameCache = async () => {
  if (itemNamesLoaded.value) return;
  try {
    const response = await $fetch('/api/user/item-config', {
      query: { action: 'list', pageSize: 20000 }
    });
    const list = response?.data?.list || response?.data || response?.list || [];
    if (Array.isArray(list) && list.length > 0) {
      const cache = {};
      list.forEach((item) => {
        const key = item.id != null ? String(item.id) : null;
        if (!key) return;
        const name = item.cn || item.n || item.name || item.desc || `道具${key}`;
        cache[key] = name;
      });
      itemNameCache.value = cache;
      itemNamesLoaded.value = true;
    }
  } catch (error) {
    console.error('获取物品配置失败:', error);
  }
};

const getItemNameSync = (itemId) => {
  const cache = itemNameCache.value;
  const key = itemId != null ? String(itemId) : '';
  return cache[key] || `道具${itemId}`;
};

const getPaymentMethodName = (method) => {
  const nameMap = {
    wx: '微信支付',
    zfb: '支付宝',
    ptb: '平台币',
    djq: '代金券',
    kf: '客服'
  };
  return nameMap[method] || method;
};

const getDefaultIcon = (method) => {
  const iconMap = {
    wx: '/wx.png',
    zfb: '/zfb.png',
    ptb: '/platform-coin.svg',
    djq: '/djq.png',
    kf: '/kf.png'
  };
  return iconMap[method] || '/default.png';
};

const goToRecharge = () => {
  showPurchaseModal.value = false;
  cartStore.closeDrawer();
  router.push('/user/cashier');
};

const confirmPurchase = async () => {
  if (!selectedProduct.value) return;
  
  // 强制检查角色选择
  if (!selectedCharacterKey.value || !selectedCharacter.value) {
    tips.error('请先选择要接收物品的角色！');
    return;
  }
  if (selectedPaymentMethod.value !== 'ptb') {
    await submitRmbPurchase();
    return;
  }

  // 防止重复提交
  if (confirmLoading.value) {
    console.log('正在处理中，请勿重复点击');
    return;
  }
  
  confirmLoading.value = true;
  try {
    const userId = authStore.userInfo?.id || authStore.id;
    if (!userId) {
      tips.error('用戶信息獲取失敗');
      return;
    }
    const character = selectedCharacter.value;
    
    // 调试信息
    console.log('selectedProduct:', selectedProduct.value);
    console.log('购买参数:', {
      user_id: userId,
      package_id: selectedProduct.value.package_id || selectedProduct.value.id,
      character_uuid: character?.uuid,
      server_id: character?.server_id,
      character: character
    });
    
    // 🔒 不再传递quantity参数，后端强制为1
    const requestBody = {
      user_id: userId,
      package_id: selectedProduct.value.package_id || selectedProduct.value.id,
      character_uuid: character.uuid,
      server_id: character.server_id
    };
    
    const response = await $fetch('/api/client/gift-packages/purchase', {
      method: 'POST',
      body: requestBody
    });
    if (response.code === 200) {
      tips.success('购买成功！');
      const boughtPkgId = selectedProduct.value.package_id || selectedProduct.value.id;
      const weeklyStatus = response.data?.weekly_limit_status;
      if (weeklyStatus && boughtPkgId) {
        products.value = products.value.map(p =>
          String(p.package_id || p.id) === String(boughtPkgId)
            ? {
                ...p,
                period_key: weeklyStatus.period_key,
                weekly_limit: weeklyStatus.weekly_limit,
                purchased_in_period: weeklyStatus.purchased_in_period,
                remaining_in_period: weeklyStatus.remaining_in_period,
                next_refresh_at: weeklyStatus.next_refresh_at,
              }
            : p
        );
      }
      showPurchaseModal.value = false;
      selectedProduct.value = null;
      // 直接用服务端返回的新余额更新，无需再调 balance 接口
      const newBalance = response.data?.new_balance;
      if (newBalance !== undefined) {
        authStore.platformCoins = newBalance;
        if (authStore.userInfo) {
          authStore.userInfo = { ...authStore.userInfo, platform_coins: newBalance };
          localStorage.setItem('auth_userInfo', JSON.stringify(authStore.userInfo));
        }
      }
    } else {
      // 平台币余额不足的特殊提示
      if (response.code === 400 && response.message && response.message.includes('平台币余额不足')) {
        tips.error('平台币余额不足，请先购买平台币');
      } else {
        tips.error(response.message || '购买失败');
      }
    }
  } catch (error) {
    console.error('购买失败:', error);
    tips.error('购买失败，请稍后重试');
  } finally {
    confirmLoading.value = false;
  }
};

const submitRmbPurchase = async () => {
  if (!selectedProduct.value) return;
  if (!selectedPaymentMethod.value || selectedPaymentMethod.value === 'ptb') {
    tips.error('请选择支付方式');
    return;
  }
  const availableRmbMethods = paymentMethods.value.filter(m => m.id !== 'ptb');
  if (availableRmbMethods.length === 0) {
    tips.error('暂无可用支付方式');
    return;
  }
  
  // 防止重复提交
  if (confirmLoading.value) {
    console.log('正在处理中，请勿重复点击');
    return;
  }
  
  confirmLoading.value = true;
  try {
    const userInfo = authStore.userInfo;
    if (!userInfo?.username) {
      tips.error('用户信息获取失败');
      return;
    }
    const character = selectedCharacter.value;
    if (!character) {
      tips.error('请选择角色');
      return;
    }

    const transactionId = `${selectedPaymentMethod.value}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // 简化元数据，避免 server_url 过长导致数据库插入失败
    const meta = {
      pid: selectedProduct.value.package_id || selectedProduct.value.id,  // package_id
      cid: character.uuid,             // character_uuid
      sid: character.server_id || 1    // server_id
    };
    const metaEncoded = encodeURIComponent(JSON.stringify(meta));

    const sdkParams = {
      z: selectedPaymentMethod.value,
      f: userInfo.username,
      p: Number(selectedProduct.value.price_real_money || 0).toFixed(2),
      j: userInfo.game_code || 'hzwqh',
      k: `礼包-${selectedProduct.value.package_name}`,
      l: `购买礼包：${selectedProduct.value.package_name}`,
      y: transactionId,
      h: String(character.server_id || 1),
      c: 'web',
      tr: character.subuser_id || '',
      xx: transactionId,
      os: 'web',
      d: userInfo.game_code || 'hzwqh',
      e: userInfo.channel_code || '',
      x: userInfo.thirdparty_uid || userInfo.username,
      server_url: `gift://${metaEncoded}`,
      role_id: character.uuid,
      // gift 订单无需走平台币收银台逻辑
      cashier_payment: 'false'
    };

    const response = await $fetch('/api/user/cashier/pay', {
      method: 'POST',
      body: sdkParams
    });

    if (response.code === 1) {
      tips.success('订单创建成功，请完成付款');
      showPurchaseModal.value = false;
      selectedProduct.value = null;
      

      
      if (response.data) {
        window.location.href = response.data;
      }
    } else {
      tips.error(response.msg || '支付订单创建失败');
    }
  } catch (error) {
    console.error('创建礼包支付订单失败:', error);
    const message = error?.data?.message || error?.message || '下单失败，请稍后重试';
    tips.error(message);
  } finally {
    confirmLoading.value = false;
  }
};


// 获取子账号和角色
const loadUserCharacters = async () => {
  const userId = authStore.userInfo?.id || authStore.id;
  if (!userId) return;
  const res = await $fetch('/api/client/getUserCharacters', { query: { user_id: userId } });
  if (res.code === 200) {
    const list = res.data.characters || [];
    characterList.value = list;
    if (list.length > 0) {
      const rememberedIndex = list.findIndex(character => getCharacterKey(character) === lastCharacterKeyCookie.value);
      const legacyIndex = lastCharacterKeyCookie.value ? -1 : parseInt(lastCharacterIndexCookie.value);
      const validLegacyIndex = !isNaN(legacyIndex) && legacyIndex >= 0 && legacyIndex < list.length;

      let targetIndex;
      if (rememberedIndex >= 0) {
        targetIndex = rememberedIndex;
      } else if (validLegacyIndex) {
        targetIndex = legacyIndex;
      } else {
        // 如果cookie没有值,选择等级最高的角色
        const sortedByLevel = [...list].sort((a, b) => {
          const levelA = a.character_level || 0;
          const levelB = b.character_level || 0;
          return levelB - levelA; // 降序排列,等级高的在前
        });
        const highestLevelChar = sortedByLevel[0];
        targetIndex = list.findIndex(c => getCharacterKey(c) === getCharacterKey(highestLevelChar));
        // 如果找不到(理论上不会),则使用0
        if (targetIndex < 0) targetIndex = 0;
      }
      
      selectedCharacterKey.value = getCharacterKey(list[targetIndex]);
      lastCharacterKeyCookie.value = selectedCharacterKey.value;
      lastCharacterIndexCookie.value = null;
    } else {
      selectedCharacterKey.value = null;
    }
  } else {
    characterList.value = [];
    selectedCharacterKey.value = null;
  }
};

// 列表排序变化时，仍记住同一区服的角色。
watch(selectedCharacterKey, (val) => {
  if (val && characterSelectOptions.value.some(option => option.value === val)) {
    lastCharacterKeyCookie.value = val;
  }
});

const ensurePaymentMethods = async () => {
  if (paymentMethods.value.length === 0) {
    await loadPaymentMethods();
  }
};

const loadPaymentMethods = async () => {
  try {
    const response = await $fetch('/api/user/payment-settings/active');
    const activeSettings = response.data || [];
    //const filtered = activeSettings.filter(setting => ['wx', 'zfb'].includes(setting.payment_method));
    const filtered = [];
    const methods = [];
    // 平台币支付始终可选
    methods.push({
      id: 'ptb',
      name: getPaymentMethodName('ptb'),
      icon: getDefaultIcon('ptb')
    });

    // 追加已开启的微信/支付宝
    filtered.forEach(setting => {
      methods.push({
        id: setting.payment_method,
        name: setting.name || getPaymentMethodName(setting.payment_method),
        icon: setting.icon_url || getDefaultIcon(setting.payment_method)
      });
    });

    paymentMethods.value = methods;
    selectedPaymentMethod.value = 'ptb';
  } catch (error) {
    console.error('加载支付方式失败:', error);
    tips.error('加载支付方式失败');
  }
};

// 监听下拉变化
// 选择分类
const selectCategory = (category) => {
  currentCategory.value = category;
  loadProducts();
};

// 加载商品分类
const loadCategories = async () => {
  try {
    const response = await $fetch('/api/client/gift-packages/categories');
    if (response.code === 200) {
      categories.value = response.data || [];
      const tabs = categoryTabs.value;
      if (tabs.length > 0) {
        currentCategory.value = tabs[0].key;
      }
    } else {
      console.error('获取分类列表失败:', response.message);
    }
  } catch (error) {
    console.error('加载分类失败:', error);
  }
};

// 加载商品列表
const loadProducts = async () => {
  loading.value = true;
  try {
    // 调用真实的API获取礼包列表
    const url = currentCategory.value 
      ? `/api/client/gift-packages?category=${encodeURIComponent(currentCategory.value)}`
      : '/api/client/gift-packages';
    
    const response = await $fetch(url);
    
    if (response.code === 200) {
      products.value = (response.data || []).map(item => ({
        ...item,
        price_real_money: Number(item.price_real_money || 0),
        price_platform_coins: Number(item.price_platform_coins || 0)
      }));
    } else {
      console.error('获取礼包列表失败:', response.message);
      tips.error(response.message || '获取礼包列表失败');
    }
  } catch (error) {
    console.error('加载商品失败:', error);
    tips.error('加载商品失败');
  } finally {
    loading.value = false;
  }
};

// 页面加载时初始化
onMounted(() => {
  loadCategories();
  loadProducts();
  ensurePaymentMethods();
  ensureItemNameCache();
  loadUserCharacters();
  cartStore.init(); // 初始化购物车（从 localStorage 恢复）
  startTimeUpdate(); // 启动倒计时更新
});

// 页面卸载时清理定时器
onUnmounted(() => {
  if (timeUpdateInterval.value) {
    clearInterval(timeUpdateInterval.value);
  }
  console.log('[页面卸载] 页面清理完成');
  // 注：支付询单由后端定时任务自动处理，无需前端定时器
});
</script>

<style scoped>
.mall-container {
  padding: 16px;
  max-width: 1200px;
  margin: 0 auto;
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 24px;
}

.page-header-text {
  text-align: center;
  flex: 1;
}

.page-header h1 {
  margin: 0 0 8px;
  font-size: 28px;
  font-weight: 700;
  color: var(--on-surface);
}

.page-header p {
  margin: 0;
  color: var(--on-surface-variant);
  font-size: 16px;
}

/* 购物车入口图标 */
.cart-entry {
  position: relative;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  border: 1px solid rgba(127, 230, 219, 0.4);
  background: var(--surface-container);
  color: var(--primary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
  cursor: pointer;
  transition: all 0.2s;
  flex-shrink: 0;
}
.cart-entry:hover {
  background: var(--secondary-container, rgba(127, 230, 219, 0.15));
  transform: scale(1.05);
}
.cart-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 10px;
  background: #e76f51;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  line-height: 20px;
  text-align: center;
  box-shadow: 0 0 0 2px var(--surface-container-low, #fff);
}

/* 统计卡片 */
.stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 16px;
  margin-bottom: 32px;
}

.stat-card {
  background: var(--surface-container-low);
  border-radius: var(--radius-sm);
  padding: 20px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  display: flex;
  align-items: center;
  gap: 12px;
}

.stat-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: linear-gradient(135deg, var(--primary) 0%, var(--primary-dim) 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--on-primary);
  font-size: 18px;
  flex-shrink: 0;
}

.stat-content h4 {
  margin: 0 0 6px;
  font-size: 12px;
  color: var(--on-surface-variant);
  font-weight: 500;
}

.stat-value {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--on-surface);
}

/* 分类页签样式 */
.category-tabs {
  margin-bottom: 24px;
  padding: 0 4px;
}

.tab-container {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding: 8px 0;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.tab-container::-webkit-scrollbar {
  display: none;
}

.tab-button {
  flex-shrink: 0;
  padding: 12px 20px;
  border: 2px solid var(--surface-container-high);
  background: var(--surface-container-low);
  border-radius: var(--radius-lg);
  font-size: 14px;
  font-weight: 500;
  color: var(--on-surface-variant);
  cursor: pointer;
  transition: all 0.3s ease;
  white-space: nowrap;
  position: relative;
  overflow: hidden;
}

.tab-button:hover {
  border-color: var(--primary);
  color: var(--primary);
  background: rgba(102, 126, 234, 0.05);
  transform: translateY(-1px);
}

.tab-button.active {
  border-color: var(--primary);
  background: linear-gradient(135deg, var(--primary) 0%, var(--primary-dim) 100%);
  color: var(--on-primary);
  font-weight: 600;
  box-shadow: 0 4px 12px rgba(102, 126, 234, 0.3);
}

.tab-button.active::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: linear-gradient(135deg, rgba(255,255,255,0.2) 0%, rgba(255,255,255,0.1) 100%);
  pointer-events: none;
}

.products-section {
  margin-bottom: 32px;
}

.loading-state,
.empty-state {
  text-align: center;
  padding: 64px 24px;
  background: var(--surface-container-low);
  border-radius: var(--radius-sm);
}

.loading-state UIcon {
  font-size: 32px;
  color: var(--primary);
  margin-bottom: 16px;
}

.empty-state UIcon {
  font-size: 64px;
  color: var(--on-surface-variant);
  margin-bottom: 24px;
}

.empty-state h3 {
  margin: 0 0 12px;
  font-size: 20px;
  color: var(--on-surface);
}

.empty-state p {
  margin: 0;
  color: var(--on-surface-variant);
}

.products-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.product-row {
  display: flex;
  align-items: stretch;
  gap: 20px;
  background: var(--surface-container-low);
  border-radius: var(--radius-sm);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  transition: all 0.3s;
  padding: 16px;
  overflow: hidden;
}
.product-row:hover {
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);
  transform: translateY(-2px);
}

/* 左：商品图片（横向行内小图） */
.product-row .product-image {
  position: relative;
  width: 120px;
  height: 120px;
  flex-shrink: 0;
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.product-row .product-image img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.product-row .time-badge {
  top: 6px;
  right: 6px;
  padding: 3px 8px;
  font-size: 11px;
}
.product-row .badge-icon {
  font-size: 11px;
}

/* 时间标签样式 */
.time-badge {
  position: absolute;
  top: 12px;
  right: 12px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: var(--radius-lg);
  font-size: 13px;
  font-weight: 600;
  backdrop-filter: blur(10px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
  animation: badge-pulse 2s ease-in-out infinite;
  z-index: 1;
}

.badge-icon {
  font-size: 14px;
}

/* 限时礼包标签（红色主题） */
.limited-badge {
  background: linear-gradient(135deg, rgba(239, 68, 68, 0.95) 0%, rgba(220, 38, 38, 0.95) 100%);
  color: var(--on-primary);
  border: 1px solid rgba(255, 255, 255, 0.3);
}

/* 限期礼包标签（紫色主题） */
.scheduled-badge {
  background: linear-gradient(135deg, rgba(139, 92, 246, 0.95) 0%, rgba(124, 58, 237, 0.95) 100%);
  color: var(--on-primary);
  border: 1px solid rgba(255, 255, 255, 0.3);
}

/* 时间礼包（周限购）标签（靛青主题） */
.weekly-badge {
  background: linear-gradient(135deg, rgba(79, 70, 229, 0.95) 0%, rgba(67, 56, 202, 0.95) 100%);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.3);
}

.weekly-category-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 12px 14px;
  margin-bottom: 16px;
  border-radius: 10px;
  background: rgba(79, 70, 229, 0.08);
  border: 1px solid rgba(79, 70, 229, 0.25);
  color: var(--on-surface);
  font-size: 13px;
  line-height: 1.5;
}

.weekly-category-banner .banner-icon {
  color: #4f46e5;
  font-size: 18px;
  flex-shrink: 0;
  margin-top: 1px;
}

.weekly-meta-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
}

.purchase-limit-badge.weekly-sold-out {
  background: rgba(239, 68, 68, 0.12);
  color: #dc2626;
  border-color: rgba(239, 68, 68, 0.35);
}

.weekly-refresh-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  background: rgba(79, 70, 229, 0.1);
  color: #4338ca;
  border: 1px solid rgba(79, 70, 229, 0.22);
}

.weekly-modal-notice {
  margin: 10px 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(79, 70, 229, 0.06);
  border: 1px solid rgba(79, 70, 229, 0.22);
  font-size: 12px;
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.weekly-modal-notice-line {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--on-surface);
}

/* 标签脉动动画 */
@keyframes badge-pulse {
  0%, 100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.05);
  }
}

.product-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.product-name {
  margin: 0 0 8px;
  font-size: 18px;
  font-weight: 600;
  color: var(--on-surface);
}

.description-container {
  height: 3.6em; /* 固定3行高度 */
  overflow: hidden;
  margin: 0 0 8px;
  position: relative;
  cursor: pointer;
  border-radius: 4px;
  transition: background-color 0.3s ease;
}

.description-container:hover {
  background-color: rgba(102, 126, 234, 0.05);
}

.product-description {
  margin: 0;
  font-size: 14px;
  color: var(--on-surface-variant);
  line-height: 1.2;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
  word-wrap: break-word;
  transition: all 0.5s ease;
  padding: 2px;
}

.product-description.scrolling {
  display: block;
  -webkit-line-clamp: unset;
  line-clamp: unset;
  animation: smooth-scroll 8s ease-in-out infinite;
  background: linear-gradient(180deg, transparent 0%, rgba(102, 126, 234, 0.1) 50%, transparent 100%);
}

@keyframes smooth-scroll {
  0% {
    transform: translateY(0);
  }
  20% {
    transform: translateY(0);
  }
  80% {
    transform: translateY(calc(-100% + 3.4em));
  }
  100% {
    transform: translateY(0);
  }
}

.modal-description-scroll {
  margin-bottom: 16px;
  max-height: none;
  overflow: visible;
  padding-right: 0;
}

.modal-description-text {
  margin: 0;
  font-size: 14px;
  color: var(--on-surface-variant);
  line-height: 1.5;
  word-wrap: break-word;
}

.gift-name-row {
  margin: 12px 0 8px;
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.gift-name-label {
  font-size: 14px;
  color: var(--on-surface-variant);
  font-weight: 500;
}

.gift-name-text {
  font-size: 18px;
  color: var(--on-surface);
  font-weight: 700;
  flex: 1;
}

.gift-items {
  margin: 10px 0 20px;
  padding: 18px 22px;
  background: var(--surface);
  border: 1px solid var(--surface-container-high);
  border-radius: var(--radius-md);
}

.gift-items h5 {
  margin: 0 0 12px;
  font-size: 15px;
  font-weight: 600;
  color: var(--on-surface);
}

.items-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.item-entry {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 18px;
  background: var(--surface-container-low);
  border-radius: var(--radius-sm);
  border: 1px solid var(--surface-container-low);
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.05);
}

.item-order {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: linear-gradient(135deg, var(--surface-container-low), #e0f2ff);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--primary);
  font-weight: 600;
  font-size: 13px;
}

.item-name {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--on-surface);
}

.item-qty {
  font-size: 14px;
  font-weight: 700;
  color: var(--primary-dim);
}



.price-section {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.current-price {
  font-size: 20px;
  font-weight: 700;
  color: var(--primary);
  display: flex;
  align-items: center;
  gap: 6px;
}

.coin-icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.coin-icon-small {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.price-with-icon {
  display: flex;
  align-items: center;
  gap: 4px;
}

.price-with-icon.rmb {
  color: var(--on-surface);
  font-weight: 600;
}

.product-actions {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: stretch;
  min-width: 180px;
  gap: 10px;
}

/* 横向行右侧操作区 */
.row-actions {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
.row-price {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: 18px;
  font-weight: 700;
  color: var(--primary);
}
.row-buttons {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.row-buy-btn { width: 100%; }
.row-cart-btn { width: 100%; }
.row-cart-btn :deep(span) { display: inline-flex; align-items: center; gap: 4px; }

/* 自动发放礼包行内提示 */
.auto-gift-notice-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  color: var(--on-surface-variant);
  margin-top: 4px;
}

.price-buy-button {
  position: relative;
}

.button-content {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
}

.button-price {
  display: flex;
  align-items: center;
  gap: 4px;
  font-weight: 700;
}

.money-symbol {
  font-weight: 700;
  font-size: 16px;
}

.coin-icon-button {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.button-text {
  font-weight: 600;
}

/* ========== 购物车抽屉 ========== */
.cart-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 1000;
}
.cart-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 420px;
  max-width: 90vw;
  background: var(--surface-container-low, #fff);
  box-shadow: -8px 0 32px rgba(0, 0, 0, 0.15);
  z-index: 1001;
  display: flex;
  flex-direction: column;
}
.cart-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.08);
}
.cart-header h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  color: var(--on-surface);
  display: flex;
  align-items: center;
  gap: 8px;
}
.cart-header-count {
  font-size: 13px;
  font-weight: 500;
  color: var(--on-surface-variant);
}
.cart-close {
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  border-radius: 50%;
  cursor: pointer;
  color: var(--on-surface-variant);
  font-size: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s;
}
.cart-close:hover { background: rgba(0, 0, 0, 0.06); }

.cart-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--on-surface-variant);
  padding: 40px;
  text-align: center;
}
.cart-empty-icon { font-size: 56px; opacity: 0.4; }
.cart-empty p { margin: 0; font-size: 16px; color: var(--on-surface); }
.cart-empty span { font-size: 13px; }

.cart-items {
  flex: 1;
  overflow-y: auto;
  padding: 12px 20px;
}
.cart-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
}
.cart-item-img {
  width: 56px;
  height: 56px;
  border-radius: var(--radius-sm);
  object-fit: cover;
  flex-shrink: 0;
}
.cart-item-info {
  flex: 1;
  min-width: 0;
}
.cart-item-info h4 {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 600;
  color: var(--on-surface);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cart-item-price {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--primary);
}
.cart-item-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.qty-control {
  display: flex;
  align-items: center;
  border: 1px solid rgba(0, 0, 0, 0.15);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.qty-control button {
  width: 28px;
  height: 28px;
  border: none;
  background: var(--surface-container, #f5f5f5);
  color: var(--on-surface);
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.2s;
}
.qty-control button:hover:not(:disabled) { background: rgba(127, 230, 219, 0.2); }
.qty-control button:disabled { opacity: 0.4; cursor: not-allowed; }
.qty-value {
  min-width: 32px;
  text-align: center;
  font-size: 14px;
  font-weight: 600;
  padding: 0 4px;
}
.cart-item-remove {
  width: 30px;
  height: 30px;
  border: none;
  background: transparent;
  color: var(--error, #e76f51);
  cursor: pointer;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s;
}
.cart-item-remove:hover { background: rgba(231, 111, 81, 0.12); }

.cart-footer {
  padding: 16px 20px;
  border-top: 1px solid rgba(0, 0, 0, 0.08);
  background: var(--surface-container, #fafafa);
}
.cart-total {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.cart-total-label { font-size: 15px; color: var(--on-surface-variant); }
.cart-total-price {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 20px;
  font-weight: 700;
  color: var(--primary);
}
.price-plus { margin: 0 2px; color: var(--on-surface-variant); }

/* 余额显示 */
.cart-balance-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
  font-size: 13px;
}
.cart-balance-label { color: var(--on-surface-variant); }
.cart-balance-value {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 600;
  color: var(--on-surface);
}
.cart-balance-row.insufficient .cart-balance-value { color: var(--error, #e76f51); }

/* 余额不足提示 */
.cart-balance-warn {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  padding: 8px 10px;
  background: rgba(231, 111, 81, 0.1);
  border-radius: var(--radius-sm);
  font-size: 12px;
  color: var(--error, #e76f51);
}
.cart-recharge-link {
  color: var(--primary);
  font-weight: 600;
  text-decoration: underline;
  cursor: pointer;
  margin-left: 2px;
}

/* 抽屉底部角色选择 */
.cart-character-row {
  margin: 10px 0 8px;
}
.cart-character-select { width: 100%; }
.cart-character-empty {
  font-size: 12px;
  color: var(--error, #e76f51);
  margin-bottom: 8px;
  text-align: center;
}
.checkout-btn { width: 100%; }

/* 抽屉过渡动画 */
.cart-fade-enter-active, .cart-fade-leave-active { transition: opacity 0.25s; }
.cart-fade-enter-from, .cart-fade-leave-to { opacity: 0; }
.cart-slide-enter-active, .cart-slide-leave-active { transition: transform 0.3s ease; }
.cart-slide-enter-from, .cart-slide-leave-to { transform: translateX(100%); }

/* 结算弹窗内容 */
.checkout-modal-content { padding: 4px 0; }
.checkout-summary { margin: 0 0 16px; font-size: 14px; color: var(--on-surface-variant); }

.auto-gift-notice {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px;
  background: linear-gradient(135deg, var(--surface-container-low) 0%, var(--surface-container) 100%);
  border: 1px solid var(--secondary-dim);
  border-radius: 8px;
  color: var(--on-secondary);
  font-size: 14px;
  font-weight: 500;
}

.auto-gift-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: stretch;
}

.auto-gift-price {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 16px;
  font-weight: 700;
  color: var(--primary);
}

.coin-icon-auto {
  width: 18px;
  height: 18px;
}

/* 限购提示样式 - 统一样式（显示在商品卡片中） */
.purchase-limit-badge {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px 12px;
  margin-bottom: 8px;
  background: linear-gradient(135deg, var(--error-container) 0%, var(--surface-container-high) 100%);
  border: 1px solid var(--error);
  border-radius: 6px;
  font-size: 12px;
  color: var(--error);
  font-weight: 600;
}

.purchase-limit-badge .limit-icon,
.purchase-limit-badge svg {
  width: 14px;
  height: 14px;
  color: var(--error);
  flex-shrink: 0;
}


.character-row {
  align-items: center;
}

.character-select {
  flex: 1;
}

.character-select :deep(.nui-select-menu) {
  width: 100%;
}

.character-empty {
  margin-top: 4px;
  font-size: 12px;
  color: var(--error);
}

/* 必填标记 */
.required-mark {
  color: var(--error);
  font-weight: bold;
  margin-left: 2px;
  font-size: 16px;
}

/* 角色选择警告提示 */
.character-warning {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  background: linear-gradient(135deg, #fff5f5 0%, var(--error-container) 100%);
  border: 2px solid var(--error);
  border-radius: 8px;
  margin: 12px 0;
  box-shadow: 0 2px 8px rgba(229, 62, 62, 0.15);
  animation: pulse-warning 2s ease-in-out infinite;
}

@keyframes pulse-warning {
  0%, 100% {
    border-color: var(--error);
  }
  50% {
    border-color: var(--error);
  }
}

.character-warning .warning-icon {
  color: var(--error);
  font-size: 20px;
  flex-shrink: 0;
}

.character-warning .warning-text {
  color: var(--error);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
  flex: 1;
}

/* 购买弹窗样式 */
.purchase-modal-content {
  padding: 16px 0;
}

.product-summary {
  display: flex;
  gap: 16px;
  margin-bottom: 16px;
}

.modal-product-image {
  width: 84px;
  height: 84px;
  border-radius: 10px;
  object-fit: cover;
  flex-shrink: 0;
}

.modal-product-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.modal-product-info p {
  margin: 0;
  font-size: 14px;
  color: var(--on-surface-variant);
  line-height: 1.5;
}

.modal-price {
  font-size: 20px;
  font-weight: 700;
  color: var(--primary);
  display: flex;
  align-items: center;
  gap: 6px;
}

.purchase-details {
  margin-bottom: 16px;
}

.detail-row {
  display: flex;
  justify-content: space-between;
  padding: 8px 0;
}

.detail-row.total {
  border-top: 1px solid var(--surface-container-high);
  margin-top: 8px;
  padding-top: 16px;
  font-weight: 600;
}

.payment-method-list {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 12px;
}

.payment-method-button {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border: 1px solid var(--surface-container-high);
  border-radius: 10px;
  background: var(--surface-container-low);
  cursor: pointer;
  transition: all 0.2s ease;
}

.payment-method-button img {
  width: 28px;
  height: 28px;
}

.payment-method-button:hover {
  border-color: var(--primary);
}

.payment-method-button.active {
  border-color: var(--primary);
  background: rgba(102, 126, 234, 0.08);
  box-shadow: 0 2px 8px rgba(102, 126, 234, 0.18);
}

.payment-warning {
  margin-top: 8px;
  color: var(--error);
  font-size: 13px;
}

.balance {
  color: var(--secondary-dim);
}

.total-amount {
  color: var(--primary);
  font-size: 18px;
}

.insufficient-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  background: var(--error-container);
  border-radius: 8px;
  color: var(--error);
  margin-bottom: 16px;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.close-button {
  background: none;
  border: none;
  padding: 8px;
  cursor: pointer;
  border-radius: 6px;
  color: var(--on-surface-variant);
  font-size: 20px;
  transition: all 0.3s ease;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  min-height: 32px;
}

.close-button:hover {
  background-color: var(--surface);
  color: var(--error);
  transform: scale(1.1);
}

.modal-single-action {
  width: 100%;
}

/* 响应式设计 */
@media (max-width: 768px) {
  .mall-container {
    padding: 12px;
  }

  .page-header h1 {
    font-size: 24px;
  }

  .page-header {
    margin-bottom: 20px;
  }

  /* 统计卡片移动端优化 */
  .stats-grid {
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    margin-bottom: 20px;
  }

  .stat-card {
    padding: 12px;
    gap: 8px;
    flex-direction: column;
    text-align: center;
  }

  .stat-icon {
    width: 32px;
    height: 32px;
    font-size: 14px;
  }

  .stat-content h4 {
    font-size: 10px;
    margin-bottom: 4px;
  }

  .stat-value {
    font-size: 16px;
  }
  
  /* 分类页签移动端优化 */
  .category-tabs {
    margin-bottom: 20px;
    padding: 0 2px;
  }
  
  .tab-container {
    gap: 6px;
    padding: 6px 0;
  }
  
  .tab-button {
    padding: 8px 16px;
    font-size: 13px;
    border-radius: var(--radius-lg);
  }
  
  /* 商品网格移动端优化 */
  .products-list {
    gap: 10px;
  }

  .product-row {
    gap: 12px;
    padding: 12px;
  }

  .product-row .product-image {
    width: 84px;
    height: 84px;
  }

  /* 移动端时间标签适配 */
  .time-badge {
    top: 6px;
    right: 6px;
    padding: 3px 6px;
    font-size: 10px;
    gap: 3px;
  }

  .badge-icon {
    font-size: 11px;
  }

  .product-info {
    padding: 0;
  }

  .product-name {
    font-size: 15px;
    margin-bottom: 4px;
  }

  .product-actions {
    min-width: 140px;
  }
  .row-price { font-size: 16px; }

  .description-container {
    height: 2.4em;
    margin-bottom: 8px;
  }

  .product-description {
    font-size: 12px;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .product-description.scrolling {
    animation: smooth-scroll-mobile 6s ease-in-out infinite;
  }

  @keyframes smooth-scroll-mobile {
    0% {
      transform: translateY(0);
    }
    20% {
      transform: translateY(0);
    }
    80% {
      transform: translateY(calc(-100% + 2.2em));
    }
    100% {
      transform: translateY(0);
    }
  }

  .current-price {
    font-size: 16px;
    gap: 4px;
  }

  .coin-icon {
    width: 16px;
    height: 16px;
  }

  .price-section {
    margin-bottom: 12px;
  }

  .product-actions {
    min-width: 130px;
  }

  .product-actions :deep(.btn) {
    height: 36px;
    font-size: 13px;
  }
  .row-buttons {
    gap: 6px;
  }
  .row-buy-btn, .row-cart-btn { font-size: 13px; }
  
  .product-summary {
    flex-direction: column;
  }
  
  .modal-single-action {
    width: 100%;
  }

  .close-button {
    min-width: 28px;
    min-height: 28px;
    font-size: 18px;
  }
  
  /* 移动端警告提示优化 */
  .character-warning {
    padding: 10px;
    gap: 6px;
    margin: 10px 0;
  }
  
  .character-warning .warning-icon {
    font-size: 18px;
  }
  
  .character-warning .warning-text {
    font-size: 13px;
  }
}

/* 小屏设备进一步优化 */
@media (max-width: 480px) {
  .mall-container {
    padding: 8px;
  }

  /* 统计卡片更紧凑 */
  .stats-grid {
    gap: 6px;
    margin-bottom: 16px;
  }

  .stat-card {
    padding: 10px;
    gap: 6px;
  }

  .stat-icon {
    width: 28px;
    height: 28px;
    font-size: 12px;
  }

  .stat-content h4 {
    font-size: 9px;
  }

  .stat-value {
    font-size: 14px;
  }

  /* 分类页签更紧凑 */
  .category-tabs {
    margin-bottom: 16px;
    padding: 0 1px;
  }
  
  .tab-container {
    gap: 4px;
    padding: 4px 0;
  }
  
  .tab-button {
    padding: 6px 12px;
    font-size: 12px;
    border-radius: 16px;
  }

  /* 超小屏：保持横向行紧凑布局，缩小图片和操作区 */
  .products-list {
    gap: 8px;
  }

  .product-row {
    gap: 10px;
    padding: 10px;
    border-radius: 8px;
    align-items: flex-start;
  }

  .product-row .product-image {
    width: 64px;
    height: 64px;
    border-radius: 6px;
    align-self: center;
    flex-shrink: 0;
  }

  /* 小屏幕时间标签适配 */
  .time-badge {
    top: 4px;
    right: 4px;
    padding: 2px 5px;
    font-size: 9px;
    gap: 2px;
  }

  .badge-icon {
    font-size: 9px;
  }

  .product-info {
    padding: 0;
    min-width: 0;
    flex: 1;
  }

  .product-name {
    font-size: 14px;
    margin-bottom: 4px;
    white-space: normal;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .description-container {
    height: 3.2em;
    margin-bottom: 6px;
  }

  .product-description {
    font-size: 12px;
  }

  .current-price {
    font-size: 14px;
  }

  .coin-icon {
    width: 14px;
    height: 14px;
  }

  .price-section {
    margin-bottom: 8px;
  }

  .product-actions {
    min-width: 84px;
    gap: 4px;
  }

  .product-actions :deep(.btn) {
    height: 28px;
    font-size: 11px;
    padding: 0 6px;
    line-height: 1;
  }
  .row-price { font-size: 13px; margin-bottom: 2px; }
  /* 超小屏两个按钮上下排列，给中间商品信息多留空间 */
  .row-buttons { flex-direction: column; gap: 5px; }
  .row-buy-btn, .row-cart-btn { width: 100%; }
  .row-cart-btn :deep(span) { gap: 3px; font-size: 11px; justify-content: center; }

  /* 超小屏购物车抽屉全宽 */
  .cart-drawer {
    width: 100vw;
  }
  
  /* 超小屏幕警告提示进一步优化 */
  .character-warning {
    padding: 8px;
    gap: 6px;
    margin: 8px 0;
  }
  
  .character-warning .warning-icon {
    font-size: 16px;
  }
  
  .character-warning .warning-text {
    font-size: 12px;
  }
}
</style> 