<template>
  <div class="welfare-page">
    <!-- 角色选择卡片 -->
    <section class="panel-card character-card">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">选择领奖角色</h2>
          <p class="panel-sub">按所选角色今日平台币消费计算档位，各角色每日独立限领</p>
        </div>
        <button class="refresh-pill" :disabled="loading" @click="refreshStatus">
          <UIcon name="i-heroicons-arrow-path" class="w-4 h-4" :class="{ 'animate-spin': loading }" />
          <span>刷新</span>
        </button>
      </div>

      <div v-if="characters.length > 0" class="character-picker">
        <USelectMenu
          v-model="selectedCharacterKey"
          :options="characterSelectOptions"
          value-attribute="value"
          option-attribute="label"
          placeholder="请选择接收奖励的角色"
          class="character-select"
          @update:model-value="onCharacterChange"
        >
          <template #label>
            {{ characterSelectOptions.find(o => o.value === selectedCharacterKey)?.label || '请选择接收奖励的角色' }}
          </template>
        </USelectMenu>
      </div>

      <div v-else-if="!loading" class="empty-inline">
        <span>暂无可用游戏角色，请先登录游戏创建角色后再来领取福利。</span>
      </div>

      <div class="warning-strip">
        <UIcon name="i-heroicons-exclamation-triangle" class="w-4 h-4 shrink-0" />
        <span>请仔细核对角色与区服，领取后奖励将通过游戏邮件直接发放到该角色，同档位每日仅可领取一次。</span>
      </div>
    </section>

    <!-- 今日消费进度总览 -->
    <section class="hero-card">
      <div class="hero-top">
        <div>
          <p class="hero-label">
            {{ selectedCharacter ? `${selectedCharacter.server_name} · ${selectedCharacter.character_name}` : '请先选择角色' }}
            <span class="date-chip">{{ claimDate || '-' }}</span>
          </p>
          <div class="hero-spend-row">
            <img src="/logo-warm.svg" alt="平台币" class="hero-coin" />
            <span class="hero-spend">{{ formatAmount(todaySpend) }}</span>
            <span class="hero-unit">今日消费（平台币）</span>
          </div>
        </div>
      </div>

      <div class="summary-chips">
        <div class="summary-chip">
          <span class="chip-num">{{ summary.totalTiers }}</span>
          <span class="chip-label">活动档位</span>
        </div>
        <div class="summary-chip highlight">
          <span class="chip-num">{{ summary.claimableTiers }}</span>
          <span class="chip-label">可领取</span>
        </div>
        <div class="summary-chip">
          <span class="chip-num">{{ summary.claimedTiers }}</span>
          <span class="chip-label">今日已领</span>
        </div>
      </div>

      <p class="rule-note">
        规则：角色今日平台币消费满对应档位即可领取，多档达标可逐档领取；同一档位若有多个礼包，每日每角色任选其一领取。
      </p>
    </section>

    <!-- 加载中 -->
    <div v-if="loading && tiers.length === 0" class="center-card">
      <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin" style="color: var(--primary)" />
      <p>正在加载今日充值福利...</p>
    </div>

    <!-- 空状态 -->
    <div v-else-if="tiers.length === 0" class="center-card">
      <span class="empty-emoji">🎁</span>
      <h3>暂无今日充值福利</h3>
      <p>当前未配置启用的「今天充值奖励」档位，请稍后再来查看</p>
    </div>

    <!-- 档位列表 -->
    <section v-else class="tiers-list">
      <div
        v-for="tier in tiers"
        :key="tier.tierKey"
        class="tier-card"
        :class="[`status-${tier.status}`]"
      >
        <div class="tier-header">
          <div class="tier-title-wrap">
            <span class="tier-badge">满 {{ formatAmount(tier.tierAmount) }} 档</span>
            <span v-if="tier.isMultiChoice" class="choice-tag">同档位任选 1 个</span>
          </div>
          <span class="status-pill" :class="`pill-${tier.status}`">
            <template v-if="tier.status === 'claimable'">可领取</template>
            <template v-else-if="tier.status === 'claimed'">今日已领</template>
            <template v-else-if="tier.status === 'delivering'">发放确认中</template>
            <template v-else>
              {{ selectedCharacter ? `还差 ${formatAmount(tier.remainingAmount)}` : '未达标' }}
            </template>
          </span>
        </div>

        <!-- 进度条 -->
        <div v-if="selectedCharacter && tier.status !== 'claimed'" class="tier-progress-wrap">
          <div class="tier-progress-track">
            <div class="tier-progress-fill" :style="{ width: `${tier.progressPercent}%` }"></div>
          </div>
          <span class="tier-progress-text">
            {{ formatAmount(Math.min(todaySpend, tier.tierAmount)) }} / {{ formatAmount(tier.tierAmount) }}
          </span>
        </div>

        <!-- 档位内礼包卡片 -->
        <div class="packages-grid" :class="{ single: tier.packages.length === 1 }">
          <div
            v-for="pkg in tier.packages"
            :key="pkg.id"
            class="pkg-card"
            :class="{
              selectable: tier.status === 'claimable' && tier.isMultiChoice && !!selectedCharacter,
              selected: tier.status === 'claimable' && selectedPackageByTier[tier.tierKey] === pkg.id,
              'claimed-pick': pkg.is_claimed_package,
              'claimed-other': (tier.status === 'claimed' || tier.status === 'delivering') && !pkg.is_claimed_package
            }"
            @click="selectPackageInTier(tier, pkg)"
          >
            <div class="pkg-top">
              <img
                :src="pkg.icon_url || '/default-gift.svg'"
                :alt="pkg.package_name"
                class="pkg-icon"
                @error="handleImageError"
              />
              <div class="pkg-info">
                <div class="pkg-name-row">
                  <h4 class="pkg-name">{{ pkg.package_name }}</h4>
                  <span v-if="pkg.is_claimed_package" class="picked-badge">✓ 已选领取</span>
                  <span
                    v-else-if="tier.status === 'claimable' && tier.isMultiChoice && selectedCharacter"
                    class="radio-indicator"
                    :class="{ checked: selectedPackageByTier[tier.tierKey] === pkg.id }"
                  ></span>
                </div>
                <p v-if="pkg.description" class="pkg-desc">{{ pkg.description }}</p>
              </div>
            </div>

            <!-- 物品明细 -->
            <div v-if="pkg.gift_items && pkg.gift_items.length > 0" class="items-wrap">
              <span
                v-for="(item, idx) in pkg.gift_items"
                :key="`${pkg.id}-${idx}`"
                class="item-chip"
              >
                {{ item.name || `物品${item.i}` }} ×{{ item.a }}
              </span>
            </div>
          </div>
        </div>

        <!-- 档位操作区 -->
        <div class="tier-footer">
          <template v-if="!selectedCharacter">
            <span class="footer-note">请先在上方选择接收奖励的角色</span>
          </template>
          <template v-else-if="tier.status === 'claimed'">
            <span class="footer-claimed">
              今日已领取：<strong>{{ tier.claimedPackageName || '该档位礼包' }}</strong>
            </span>
          </template>
          <template v-else-if="tier.status === 'delivering'">
            <span class="footer-delivering">
              正在向角色邮箱发放「{{ tier.claimedPackageName || '该档位礼包' }}」，请稍后查看游戏邮件
            </span>
          </template>
          <template v-else-if="tier.status === 'locked'">
            <span class="footer-note">
              当前角色今日还差 <strong>{{ formatAmount(tier.remainingAmount) }}</strong> 平台币消费即可领取
            </span>
            <button class="secondary-btn" @click="goToMall">去商城看看</button>
          </template>
          <template v-else>
            <span class="footer-note">
              <template v-if="tier.isMultiChoice">
                <template v-if="getSelectedPackageForTier(tier)">
                  已选择：<strong>{{ getSelectedPackageForTier(tier)?.package_name }}</strong>
                </template>
                <template v-else>
                  请点击上方任意一个礼包后再领取
                </template>
              </template>
              <template v-else>
                已达标，可立即领取到所选角色邮箱
              </template>
            </span>
            <UButton
              color="primary"
              size="md"
              :disabled="!getSelectedPackageForTier(tier) || claiming"
              @click="openClaimConfirm(tier)"
            >
              {{ tier.isMultiChoice ? '领取选中礼包' : '立即领取' }}
            </UButton>
          </template>
        </div>
      </div>
    </section>

    <!-- 领取确认弹窗 -->
    <UModal v-model="showConfirmModal">
      <UCard v-if="pendingClaim">
        <template #header>
          <div class="modal-header">
            <h3 class="modal-title">确认领取今日充值福利</h3>
            <button class="modal-close" @click="showConfirmModal = false">
              <UIcon name="i-heroicons-x-mark" class="w-5 h-5" />
            </button>
          </div>
        </template>

        <div class="confirm-body">
          <div class="confirm-row">
            <span class="confirm-key">接收角色</span>
            <span class="confirm-val">
              {{ selectedCharacter?.server_name }} · {{ selectedCharacter?.character_name }}
            </span>
          </div>
          <div class="confirm-row">
            <span class="confirm-key">领取档位</span>
            <span class="confirm-val">满 {{ formatAmount(pendingClaim.tier.tierAmount) }} 档</span>
          </div>
          <div class="confirm-row">
            <span class="confirm-key">选择礼包</span>
            <span class="confirm-val strong">{{ pendingClaim.pkg.package_name }}</span>
          </div>

          <div class="confirm-items-box">
            <p class="confirm-items-title">礼包物品明细</p>
            <ul class="confirm-items-list">
              <li v-for="(item, idx) in pendingClaim.pkg.gift_items" :key="idx">
                <span>{{ item.name || `物品${item.i}` }}</span>
                <span class="qty">×{{ item.a }}</span>
              </li>
            </ul>
          </div>

          <div class="confirm-warn">
            确认后将立即发送到该角色的游戏邮箱。同一角色每天每档仅限领取 1 次，领取后无法更换或撤回。
          </div>
        </div>

        <template #footer>
          <div class="modal-actions">
            <UButton color="gray" variant="soft" :disabled="claiming" @click="showConfirmModal = false">
              取消
            </UButton>
            <UButton color="primary" :loading="claiming" @click="confirmClaim">
              确认领取
            </UButton>
          </div>
        </template>
      </UCard>
    </UModal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/store/auth';
import { useTips } from '@/composables/useTips';

definePageMeta({ middleware: 'auth', layout: 'user' });

const STORAGE_CHAR_KEY = 'welfare_selected_character_key';

const router = useRouter();
const authStore = useAuthStore();
const tips = useTips();

const loading = ref(false);
const claiming = ref(false);
const claimDate = ref('');
const characters = ref([]);
const selectedCharacterKey = ref('');
const todaySpend = ref(0);
const tiers = ref([]);
const summary = ref({
  totalTiers: 0,
  unlockedTiers: 0,
  claimableTiers: 0,
  claimedTiers: 0
});

const selectedPackageByTier = ref({});
const showConfirmModal = ref(false);
const pendingClaim = ref(null);

const getCharacterKey = (c) => (c ? `${c.server_id}:${c.uuid}` : '');

const characterSelectOptions = computed(() =>
  characters.value.map(c => ({
    value: getCharacterKey(c),
    label: `${c.server_name} · ${c.character_name}${c.character_level ? ` (Lv.${c.character_level})` : ''}`
  }))
);

const selectedCharacter = computed(() =>
  characters.value.find(c => getCharacterKey(c) === selectedCharacterKey.value) || null
);

const formatAmount = (val) => {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

const handleImageError = (event) => {
  event.target.src = '/default-gift.svg';
};

const goToMall = () => router.push('/user/mall');

const syncDefaultSingleTierSelections = (tierList) => {
  const next = { ...selectedPackageByTier.value };
  for (const tier of tierList) {
    if (tier.packages.length === 1) {
      next[tier.tierKey] = tier.packages[0].id;
    } else if (next[tier.tierKey] && !tier.packages.some(p => p.id === next[tier.tierKey])) {
      delete next[tier.tierKey];
    }
  }
  selectedPackageByTier.value = next;
};

const loadStatus = async (charOverride = null) => {
  loading.value = true;
  try {
    const targetChar = charOverride || selectedCharacter.value;
    const query = {};
    if (targetChar) {
      query.character_uuid = targetChar.uuid;
      query.server_id = targetChar.server_id;
    }

    const res = await $fetch('/api/client/recharge-welfare/status', { query });
    if (res?.code !== 200 || !res?.data) {
      tips.error(res?.message || '获取充值福利失败');
      return;
    }

    const data = res.data;
    claimDate.value = data.claim_date || '';
    characters.value = Array.isArray(data.characters) ? data.characters : [];
    todaySpend.value = Number(data.today_spend || 0);
    tiers.value = Array.isArray(data.tiers) ? data.tiers : [];
    summary.value = data.summary || {
      totalTiers: tiers.value.length,
      unlockedTiers: 0,
      claimableTiers: 0,
      claimedTiers: 0
    };
    syncDefaultSingleTierSelections(tiers.value);

    // 首次进入且有角色时，若未显式选中则恢复上次记忆或自动选中第一个角色并拉取该角色消费
    if (!targetChar && characters.value.length > 0) {
      if (data.selected_character) {
        selectedCharacterKey.value = getCharacterKey(data.selected_character);
        try { localStorage.setItem(STORAGE_CHAR_KEY, selectedCharacterKey.value); } catch {}
      } else {
        let savedKey = '';
        try { savedKey = localStorage.getItem(STORAGE_CHAR_KEY) || ''; } catch {}
        const matched = characters.value.find(c => getCharacterKey(c) === savedKey) || characters.value[0];
        if (matched) {
          selectedCharacterKey.value = getCharacterKey(matched);
          try { localStorage.setItem(STORAGE_CHAR_KEY, selectedCharacterKey.value); } catch {}
          await loadStatus(matched);
        }
      }
    }
  } catch (err) {
    console.error('加载充值福利失败:', err);
    tips.error('加载充值福利失败，请稍后重试');
  } finally {
    loading.value = false;
  }
};

const refreshStatus = () => loadStatus();

const onCharacterChange = (newKey) => {
  selectedCharacterKey.value = newKey;
  selectedPackageByTier.value = {};
  try { localStorage.setItem(STORAGE_CHAR_KEY, newKey); } catch {}
  const chosen = characters.value.find(c => getCharacterKey(c) === newKey) || null;
  if (chosen) {
    loadStatus(chosen);
  }
};

const selectPackageInTier = (tier, pkg) => {
  if (!selectedCharacter.value) return;
  if (tier.status !== 'claimable') return;
  selectedPackageByTier.value = {
    ...selectedPackageByTier.value,
    [tier.tierKey]: pkg.id
  };
};

const getSelectedPackageForTier = (tier) => {
  if (!tier || !Array.isArray(tier.packages) || tier.packages.length === 0) return null;
  if (tier.packages.length === 1) return tier.packages[0];
  const selectedId = selectedPackageByTier.value[tier.tierKey];
  return tier.packages.find(p => p.id === selectedId) || null;
};

const openClaimConfirm = (tier) => {
  if (!selectedCharacter.value) {
    tips.warning('请先选择接收奖励的角色');
    return;
  }
  const pkg = getSelectedPackageForTier(tier);
  if (!pkg) {
    tips.warning('请先在该档位中选择一个要领取的礼包');
    return;
  }
  pendingClaim.value = { tier, pkg };
  showConfirmModal.value = true;
};

const confirmClaim = async () => {
  if (!pendingClaim.value || !selectedCharacter.value || claiming.value) return;
  claiming.value = true;
  try {
    const res = await $fetch('/api/client/recharge-welfare/claim', {
      method: 'POST',
      body: {
        package_id: pendingClaim.value.pkg.id,
        character_uuid: selectedCharacter.value.uuid,
        server_id: selectedCharacter.value.server_id
      }
    });

    if (res?.code === 200) {
      tips.success(res.message || '领取成功！奖励已发送到角色邮箱');
      showConfirmModal.value = false;
      pendingClaim.value = null;
      await loadStatus();
    } else if (res?.code === 202) {
      tips.info(res.message || '奖励发放处理中，请稍后前往游戏邮箱查收');
      showConfirmModal.value = false;
      pendingClaim.value = null;
      await loadStatus();
    } else {
      tips.error(res?.message || '领取失败');
      await loadStatus();
    }
  } catch (err) {
    console.error('领取充值福利失败:', err);
    tips.error(err?.data?.message || '领取失败，请稍后重试');
  } finally {
    claiming.value = false;
  }
};

onMounted(async () => {
  if (!authStore.isLoggedIn || !authStore.isUser) {
    router.push('/user/login');
    return;
  }
  await loadStatus();
});
</script>

<style scoped>
.welfare-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.panel-card {
  background: var(--surface-container);
  border-radius: var(--radius-lg);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.panel-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--on-surface);
}

.panel-sub {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--on-surface-variant);
}

.refresh-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  border: none;
  background: var(--surface-container-low);
  color: var(--on-surface);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}

.character-picker {
  max-width: 440px;
}

.warning-strip {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: rgba(234, 88, 12, 0.1);
  color: #c2410c;
  font-size: 12px;
  line-height: 1.5;
}

.empty-inline {
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--surface-container-low);
  font-size: 13px;
  color: var(--on-surface-variant);
}

/* Hero 总览卡 */
.hero-card {
  background: linear-gradient(135deg, var(--primary) 0%, var(--primary-dim) 100%);
  color: var(--on-primary);
  border-radius: var(--radius-lg);
  padding: 22px 20px;
  box-shadow: 0 8px 28px rgba(168, 50, 6, 0.22);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.hero-label {
  margin: 0 0 8px;
  font-size: 13px;
  opacity: 0.92;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.date-chip {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
}

.hero-spend-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.hero-coin {
  width: 24px;
  height: 24px;
  align-self: center;
}

.hero-spend {
  font-size: 34px;
  font-weight: 800;
  line-height: 1.1;
}

.hero-unit {
  font-size: 13px;
  opacity: 0.9;
}

.summary-chips {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.summary-chip {
  background: rgba(255, 255, 255, 0.14);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.summary-chip.highlight {
  background: rgba(255, 255, 255, 0.24);
}

.chip-num {
  font-size: 18px;
  font-weight: 800;
}

.chip-label {
  font-size: 11px;
  opacity: 0.88;
}

.rule-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  opacity: 0.9;
}

.center-card {
  background: var(--surface-container);
  border-radius: var(--radius-lg);
  padding: 52px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  color: var(--on-surface-variant);
}

.empty-emoji {
  font-size: 44px;
}

.center-card h3 {
  margin: 0;
  font-size: 16px;
  color: var(--on-surface);
}

.center-card p {
  margin: 0;
  font-size: 13px;
}

/* 档位卡片 */
.tiers-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.tier-card {
  background: var(--surface-container);
  border-radius: var(--radius-lg);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  border: 1px solid transparent;
}

.tier-card.status-claimable {
  border-color: rgba(168, 50, 6, 0.32);
}

.tier-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.tier-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.tier-badge {
  font-size: 15px;
  font-weight: 800;
  color: var(--on-surface);
}

.choice-tag {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(168, 50, 6, 0.12);
  color: var(--primary);
}

.status-pill {
  font-size: 12px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
}

.pill-claimable {
  background: rgba(22, 163, 74, 0.14);
  color: #15803d;
}

.pill-claimed {
  background: var(--surface-container-low);
  color: var(--on-surface-variant);
}

.pill-delivering {
  background: rgba(37, 99, 235, 0.14);
  color: #1d4ed8;
}

.pill-locked {
  background: var(--surface-container-low);
  color: var(--on-surface-variant);
}

.tier-progress-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.tier-progress-track {
  flex: 1;
  height: 8px;
  border-radius: 999px;
  background: var(--surface-container-low);
  overflow: hidden;
}

.tier-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--primary), var(--primary-container));
  transition: width 0.25s ease;
}

.tier-progress-text {
  font-size: 12px;
  font-weight: 600;
  color: var(--on-surface-variant);
  white-space: nowrap;
}

/* 档位内礼包 */
.packages-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.packages-grid.single {
  grid-template-columns: 1fr;
}

.pkg-card {
  background: var(--surface-container-low);
  border: 2px solid transparent;
  border-radius: var(--radius-md);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: all 0.18s ease;
}

.pkg-card.selectable {
  cursor: pointer;
}

.pkg-card.selectable:hover {
  border-color: rgba(168, 50, 6, 0.45);
}

.pkg-card.selected {
  border-color: var(--primary);
  background: rgba(168, 50, 6, 0.06);
}

.pkg-card.claimed-pick {
  border-color: rgba(22, 163, 74, 0.45);
  background: rgba(22, 163, 74, 0.06);
}

.pkg-card.claimed-other {
  opacity: 0.55;
}

.pkg-top {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.pkg-icon {
  width: 52px;
  height: 52px;
  border-radius: var(--radius-sm);
  object-fit: cover;
  flex-shrink: 0;
  background: var(--surface-container);
}

.pkg-info {
  flex: 1;
  min-width: 0;
}

.pkg-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pkg-name {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--on-surface);
}

.pkg-desc {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--on-surface-variant);
  line-height: 1.45;
}

.picked-badge {
  font-size: 11px;
  font-weight: 700;
  color: #15803d;
  white-space: nowrap;
}

.radio-indicator {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2px solid var(--on-surface-variant);
  flex-shrink: 0;
  position: relative;
}

.radio-indicator.checked {
  border-color: var(--primary);
}

.radio-indicator.checked::after {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: var(--primary);
}

.items-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.item-chip {
  font-size: 12px;
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--surface-container);
  color: var(--on-surface);
}

/* 档位底部 */
.tier-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 10px;
  border-top: 1px solid rgba(0, 0, 0, 0.06);
}

.footer-note {
  font-size: 12px;
  color: var(--on-surface-variant);
}

.footer-claimed {
  font-size: 13px;
  color: #15803d;
}

.footer-delivering {
  font-size: 13px;
  color: #1d4ed8;
}

.secondary-btn {
  border: none;
  border-radius: 999px;
  padding: 6px 14px;
  font-size: 12px;
  font-weight: 600;
  background: var(--surface-container-low);
  color: var(--primary);
  cursor: pointer;
}

/* 确认弹窗 */
.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.modal-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.modal-close {
  border: none;
  background: transparent;
  cursor: pointer;
  color: var(--on-surface-variant);
}

.confirm-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.confirm-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}

.confirm-key {
  color: var(--on-surface-variant);
}

.confirm-val {
  color: var(--on-surface);
  text-align: right;
}

.confirm-val.strong {
  font-weight: 700;
  color: var(--primary);
}

.confirm-items-box {
  background: var(--surface-container-low);
  border-radius: var(--radius-sm);
  padding: 12px;
}

.confirm-items-title {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 700;
  color: var(--on-surface-variant);
}

.confirm-items-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}

.confirm-items-list li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.confirm-items-list .qty {
  font-weight: 700;
  color: var(--primary);
}

.confirm-warn {
  font-size: 12px;
  color: #c2410c;
  background: rgba(234, 88, 12, 0.1);
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  line-height: 1.5;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
</style>
