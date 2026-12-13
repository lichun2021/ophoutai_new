<template>
  <div class="welfare-shell">
    <!-- 主表单卡片（参照简洁表单交互） -->
    <section class="welfare-card">
      <header class="card-banner">
        <span class="banner-title">充值福利</span>
        <span class="banner-date">{{ claimDate || '-' }}</span>
      </header>

      <div class="card-body">
        <div class="sub-hero">
          <span class="sub-hero-badge">¥</span>
          <h2 class="sub-hero-title">今日充值奖励</h2>
        </div>

        <!-- 1. 分区 -->
        <div class="form-field">
          <label class="field-label">分区</label>
          <USelectMenu
            v-if="serverOptions.length > 0"
            v-model="selectedServerId"
            :options="serverOptions"
            value-attribute="value"
            option-attribute="label"
            placeholder="请选择分区"
            size="lg"
            @update:model-value="onServerChange"
          >
            <template #label>
              {{ serverOptions.find(s => s.value === selectedServerId)?.label || '请选择分区' }}
            </template>
          </USelectMenu>
          <div v-else class="readonly-input muted">
            {{ loading ? '正在加载分区...' : '暂无可用分区（请先进入游戏创建角色）' }}
          </div>
        </div>

        <!-- 2. 账号 -->
        <div class="form-field">
          <label class="field-label">账号</label>
          <div class="input-with-btn">
            <div class="readonly-input">{{ accountName }}</div>
            <button type="button" class="side-btn" :disabled="loading" @click="refreshStatus">
              {{ loading ? '获取中' : '刷新' }}
            </button>
          </div>
        </div>

        <!-- 3. 角色 -->
        <div class="form-field">
          <label class="field-label">角色</label>
          <USelectMenu
            v-if="charactersInSelectedServer.length > 0"
            v-model="selectedCharacterUuid"
            :options="roleOptions"
            value-attribute="value"
            option-attribute="label"
            placeholder="请选择接收奖励的角色"
            size="lg"
            @update:model-value="onCharacterChange"
          >
            <template #label>
              {{ roleOptions.find(r => r.value === selectedCharacterUuid)?.label || '请选择接收奖励的角色' }}
            </template>
          </USelectMenu>
          <div v-else class="readonly-input muted">
            {{ loading ? '正在加载角色...' : '当前分区暂无角色，请先创建游戏角色' }}
          </div>
        </div>

        <!-- 4. 今日现金消费金额 -->
        <div class="form-field">
          <label class="field-label">今日现金充值 / 消费金额</label>
          <div class="input-with-btn">
            <div class="readonly-input amount-input">
              <span class="amount-num">¥{{ formatMoney(todaySpend) }}</span>
              <span class="amount-tag">可领 {{ summary.claimableTiers }} 档 · 已领 {{ summary.claimedTiers }} 档</span>
            </div>
            <button type="button" class="side-btn" :disabled="loading" @click="refreshStatus">
              获取
            </button>
          </div>
        </div>

        <!-- 5. 奖励选择（分类 + 档位礼包下拉 + 物品预览框） -->
        <div class="form-field">
          <label class="field-label">奖励</label>

          <div class="readonly-input category-box">
            <span>今日充值奖励</span>
            <span class="category-tip">按今日现金消费达标领取，每档每日限领 1 次</span>
          </div>

          <div class="package-select-wrap">
            <USelectMenu
              v-if="packageDropdownOptions.length > 0"
              v-model="selectedPackageId"
              :options="packageDropdownOptions"
              value-attribute="value"
              option-attribute="label"
              placeholder="请选择要领取的档位礼包"
              size="lg"
            >
              <template #label>
                {{ packageDropdownOptions.find(o => o.value === selectedPackageId)?.label || '请选择要领取的档位礼包' }}
              </template>
            </USelectMenu>
            <div v-else class="readonly-input muted">
              {{ loading ? '正在加载奖励列表...' : '当前暂无启用的今日充值奖励礼包' }}
            </div>
          </div>

          <!-- 物品内容预览框（对照参考图灰色预览区） -->
          <div class="reward-preview-box">
            <template v-if="selectedPackageEntry">
              <div class="preview-items-text">
                {{ formatItemsInline(selectedPackageEntry.pkg.gift_items) }}
              </div>
              <p v-if="selectedPackageEntry.pkg.description" class="preview-desc">
                {{ selectedPackageEntry.pkg.description }}
              </p>
              <div class="preview-status-line" :class="`st-${selectedPackageEntry.tier.status}`">
                <template v-if="selectedPackageEntry.tier.status === 'claimable'">
                  已达标（满 ¥{{ formatTier(selectedPackageEntry.tier.tierAmount) }} 档）
                  <span v-if="selectedPackageEntry.tier.isMultiChoice">· 同档位多个礼包任选其一</span>
                </template>
                <template v-else-if="selectedPackageEntry.tier.status === 'claimed'">
                  今日已领取该档位「{{ selectedPackageEntry.tier.claimedPackageName }}」
                  <span v-if="selectedPackageEntry.tier.claimedRoleName">
                    （已发放到：{{ selectedPackageEntry.tier.claimedServerName || '' }} · {{ selectedPackageEntry.tier.claimedRoleName }}）
                  </span>
                </template>
                <template v-else-if="selectedPackageEntry.tier.status === 'delivering'">
                  该档位奖励正在发放确认中，请稍后前往游戏邮箱查收
                </template>
                <template v-else>
                  未达标：满 ¥{{ formatTier(selectedPackageEntry.tier.tierAmount) }} 可领，今日还差 ¥{{ formatMoney(selectedPackageEntry.tier.remainingAmount) }}
                </template>
              </div>
            </template>
            <template v-else>
              <span class="preview-placeholder">选择档位礼包后在此查看包含的物品明细</span>
            </template>
          </div>
        </div>

        <!-- 核对提醒 -->
        <div class="warning-strip">
          <UIcon name="i-heroicons-exclamation-triangle" class="w-4 h-4 shrink-0" />
          <span>领取后将直接发送到上方所选分区和角色的游戏邮箱；每档每日每账号限领 1 次，领取后不可更改收货角色。</span>
        </div>

        <!-- 主操作按钮 -->
        <div class="submit-row">
          <button
            type="button"
            class="claim-btn"
            :disabled="!canSubmitClaim || claiming"
            @click="openClaimConfirm"
          >
            {{ claimButtonText }}
          </button>
        </div>
      </div>
    </section>

    <!-- 下方全部档位进度一览（方便一眼看全所有档位，点击快速选中） -->
    <section v-if="tiers.length > 0" class="overview-card">
      <div class="overview-head">
        <h3>今日档位进度一览</h3>
        <span class="overview-sub">点击任意档位或礼包可快速选中</span>
      </div>

      <div class="tier-rows">
        <div
          v-for="tier in tiers"
          :key="tier.tierKey"
          class="tier-row"
          :class="{ active: selectedPackageEntry?.tier.tierKey === tier.tierKey, [`row-${tier.status}`]: true }"
          @click="quickSelectTier(tier)"
        >
          <div class="tier-row-top">
            <div class="tier-row-left">
              <span class="tier-amount-tag">满 ¥{{ formatTier(tier.tierAmount) }}</span>
              <span v-if="tier.isMultiChoice" class="tier-multi-tag">多选一</span>
            </div>
            <span class="tier-status-badge" :class="`badge-${tier.status}`">
              <template v-if="tier.status === 'claimable'">可领取</template>
              <template v-else-if="tier.status === 'claimed'">今日已领</template>
              <template v-else-if="tier.status === 'delivering'">发放中</template>
              <template v-else>差 ¥{{ formatMoney(tier.remainingAmount) }}</template>
            </span>
          </div>

          <div class="tier-pkg-pills">
            <button
              v-for="pkg in tier.packages"
              :key="pkg.id"
              type="button"
              class="pkg-pill"
              :class="{
                selected: selectedPackageId === pkg.id,
                claimed: pkg.is_claimed_package
              }"
              @click.stop="selectedPackageId = pkg.id"
            >
              {{ pkg.package_name }}
              <span v-if="pkg.is_claimed_package"> ✓</span>
            </button>
          </div>

          <div v-if="tier.status === 'claimed' && tier.claimedRoleName" class="tier-claimed-meta">
            已发放至：{{ tier.claimedServerName || '' }} · {{ tier.claimedRoleName }}
          </div>
        </div>
      </div>
    </section>

    <!-- 领取确认弹窗 -->
    <UModal v-model="showConfirmModal">
      <UCard v-if="selectedPackageEntry && selectedCharacter">
        <template #header>
          <div class="modal-header">
            <h3 class="modal-title">确认领取今日充值奖励</h3>
            <button type="button" class="modal-close" @click="showConfirmModal = false">
              <UIcon name="i-heroicons-x-mark" class="w-5 h-5" />
            </button>
          </div>
        </template>

        <div class="confirm-body">
          <div class="confirm-row">
            <span class="confirm-key">接收分区</span>
            <span class="confirm-val">{{ selectedCharacter.server_name }}</span>
          </div>
          <div class="confirm-row">
            <span class="confirm-key">接收角色</span>
            <span class="confirm-val strong">{{ selectedCharacter.character_name }}</span>
          </div>
          <div class="confirm-row">
            <span class="confirm-key">奖励档位</span>
            <span class="confirm-val">满 ¥{{ formatTier(selectedPackageEntry.tier.tierAmount) }} 档</span>
          </div>
          <div class="confirm-row">
            <span class="confirm-key">礼包名称</span>
            <span class="confirm-val strong">{{ selectedPackageEntry.pkg.package_name }}</span>
          </div>

          <div class="confirm-items-box">
            <p class="confirm-items-title">礼包物品明细</p>
            <ul class="confirm-items-list">
              <li v-for="(item, idx) in selectedPackageEntry.pkg.gift_items" :key="idx">
                <span>{{ item.name || `物品${item.i}` }}</span>
                <span class="qty">×{{ item.a }}</span>
              </li>
            </ul>
          </div>

          <div class="confirm-warn">
            确认后将通过游戏邮件发送到该角色。本账号今日该档位仅可领取 1 次，领取后无法更换或撤回。
          </div>
        </div>

        <template #footer>
          <div class="modal-actions">
            <UButton color="gray" variant="soft" :disabled="claiming" @click="showConfirmModal = false">
              取消
            </UButton>
            <UButton color="primary" :loading="claiming" @click="confirmClaim">
              确认发放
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

const STORAGE_SERVER_KEY = 'welfare_selected_server_id';
const STORAGE_CHAR_KEY = 'welfare_selected_character_uuid';

const router = useRouter();
const authStore = useAuthStore();
const tips = useTips();

const loading = ref(false);
const claiming = ref(false);
const claimDate = ref('');
const accountName = ref('');
const characters = ref([]);
const todaySpend = ref(0);
const tiers = ref([]);
const summary = ref({
  totalTiers: 0,
  unlockedTiers: 0,
  claimableTiers: 0,
  claimedTiers: 0
});

const selectedServerId = ref(null);
const selectedCharacterUuid = ref('');
const selectedPackageId = ref(null);
const showConfirmModal = ref(false);

// 分区下拉选项（按账号已有角色去重）
const serverOptions = computed(() => {
  const map = new Map();
  for (const c of characters.value) {
    if (!map.has(c.server_id)) {
      map.set(c.server_id, c.server_name || `区服 ${c.server_id}`);
    }
  }
  return [...map.entries()].map(([value, label]) => ({ value, label }));
});

// 当前分区下的角色列表
const charactersInSelectedServer = computed(() =>
  characters.value.filter(c => Number(c.server_id) === Number(selectedServerId.value))
);

const roleOptions = computed(() =>
  charactersInSelectedServer.value.map(c => ({
    value: c.uuid,
    label: `${c.character_name}${c.character_level ? ` (Lv.${c.character_level})` : ''}`
  }))
);

const selectedCharacter = computed(() =>
  charactersInSelectedServer.value.find(c => c.uuid === selectedCharacterUuid.value) || null
);

// 拍平全部档位礼包用于下拉选择
const flatPackageEntries = computed(() => {
  const list = [];
  for (const tier of tiers.value) {
    for (const pkg of tier.packages || []) {
      list.push({ tier, pkg });
    }
  }
  return list;
});

const packageDropdownOptions = computed(() =>
  flatPackageEntries.value.map(({ tier, pkg }) => {
    let statusPrefix = '未达标';
    if (tier.status === 'claimable') statusPrefix = '可领取';
    else if (tier.status === 'claimed') statusPrefix = pkg.is_claimed_package ? '已领取' : '同档已领';
    else if (tier.status === 'delivering') statusPrefix = '发放中';
    return {
      value: pkg.id,
      label: `【${statusPrefix}】满¥${formatTier(tier.tierAmount)} · ${pkg.package_name}`
    };
  })
);

const selectedPackageEntry = computed(() =>
  flatPackageEntries.value.find(entry => entry.pkg.id === selectedPackageId.value) || null
);

const canSubmitClaim = computed(() => {
  if (!selectedCharacter.value || !selectedPackageEntry.value) return false;
  return selectedPackageEntry.value.tier.status === 'claimable';
});

const claimButtonText = computed(() => {
  if (claiming.value) return '发放中...';
  if (!selectedCharacter.value) return '请先选择分区与角色';
  if (!selectedPackageEntry.value) return '请选择奖励礼包';
  const status = selectedPackageEntry.value.tier.status;
  if (status === 'claimed') return '该档位今日已领取';
  if (status === 'delivering') return '奖励发放确认中';
  if (status === 'locked') {
    return `今日现金消费还差 ¥${formatMoney(selectedPackageEntry.value.tier.remainingAmount)}`;
  }
  return '领取奖励';
});

const formatMoney = (val) => {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '0.00';
  return num.toFixed(2);
};

const formatTier = (val) => {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

const formatItemsInline = (items) => {
  if (!Array.isArray(items) || items.length === 0) return '暂无物品配置';
  return items.map(it => `${it.name || `物品${it.i}`} x ${it.a}`).join('   ');
};

const syncDefaultSelections = () => {
  // 1. 恢复或默认选中分区与角色
  if (serverOptions.value.length > 0) {
    let savedSid = null;
    try {
      const raw = localStorage.getItem(STORAGE_SERVER_KEY);
      if (raw) savedSid = Number(raw);
    } catch {}

    const currentValid = serverOptions.value.some(s => s.value === selectedServerId.value);
    if (!currentValid) {
      const matched = serverOptions.value.find(s => s.value === savedSid) || serverOptions.value[0];
      selectedServerId.value = matched.value;
    }

    const roles = charactersInSelectedServer.value;
    if (roles.length > 0) {
      let savedUuid = '';
      try { savedUuid = localStorage.getItem(STORAGE_CHAR_KEY) || ''; } catch {}
      const roleValid = roles.some(r => r.uuid === selectedCharacterUuid.value);
      if (!roleValid) {
        const matchedRole = roles.find(r => r.uuid === savedUuid) || roles[0];
        selectedCharacterUuid.value = matchedRole.uuid;
      }
    } else {
      selectedCharacterUuid.value = '';
    }
  } else {
    selectedServerId.value = null;
    selectedCharacterUuid.value = '';
  }

  // 2. 默认选中第一个「可领取」礼包，若无则保留已选项或选第一个礼包
  const entries = flatPackageEntries.value;
  if (entries.length === 0) {
    selectedPackageId.value = null;
    return;
  }
  const hasCurrent = entries.some(e => e.pkg.id === selectedPackageId.value);
  if (!hasCurrent) {
    const firstClaimable = entries.find(e => e.tier.status === 'claimable');
    selectedPackageId.value = (firstClaimable || entries[0]).pkg.id;
  }
};

const loadStatus = async () => {
  loading.value = true;
  try {
    const res = await $fetch('/api/client/recharge-welfare/status');
    if (res?.code !== 200 || !res?.data) {
      tips.error(res?.message || '获取充值福利失败');
      return;
    }

    const data = res.data;
    claimDate.value = data.claim_date || '';
    accountName.value = data.account_name || authStore.userInfo?.username || authStore.name || '';
    characters.value = Array.isArray(data.characters) ? data.characters : [];
    todaySpend.value = Number(data.today_spend || 0);
    tiers.value = Array.isArray(data.tiers) ? data.tiers : [];
    summary.value = data.summary || {
      totalTiers: tiers.value.length,
      unlockedTiers: 0,
      claimableTiers: 0,
      claimedTiers: 0
    };
    syncDefaultSelections();
  } catch (err) {
    console.error('加载充值福利失败:', err);
    tips.error('加载充值福利失败，请稍后重试');
  } finally {
    loading.value = false;
  }
};

const refreshStatus = () => loadStatus();

const onServerChange = (newSid) => {
  selectedServerId.value = newSid;
  try { localStorage.setItem(STORAGE_SERVER_KEY, String(newSid)); } catch {}
  const roles = characters.value.filter(c => Number(c.server_id) === Number(newSid));
  selectedCharacterUuid.value = roles.length > 0 ? roles[0].uuid : '';
  if (selectedCharacterUuid.value) {
    try { localStorage.setItem(STORAGE_CHAR_KEY, selectedCharacterUuid.value); } catch {}
  }
};

const onCharacterChange = (newUuid) => {
  selectedCharacterUuid.value = newUuid;
  try { localStorage.setItem(STORAGE_CHAR_KEY, String(newUuid)); } catch {}
};

const quickSelectTier = (tier) => {
  if (!tier?.packages?.length) return;
  const claimedPkg = tier.packages.find(p => p.is_claimed_package);
  selectedPackageId.value = (claimedPkg || tier.packages[0]).id;
};

const openClaimConfirm = () => {
  if (!canSubmitClaim.value) return;
  showConfirmModal.value = true;
};

const confirmClaim = async () => {
  if (!selectedPackageEntry.value || !selectedCharacter.value || claiming.value) return;
  claiming.value = true;
  try {
    const res = await $fetch('/api/client/recharge-welfare/claim', {
      method: 'POST',
      body: {
        package_id: selectedPackageEntry.value.pkg.id,
        character_uuid: selectedCharacter.value.uuid,
        server_id: selectedCharacter.value.server_id
      }
    });

    if (res?.code === 200) {
      tips.success(res.message || '领取成功！奖励已发送到角色邮箱');
      showConfirmModal.value = false;
      await loadStatus();
    } else if (res?.code === 202) {
      tips.info(res.message || '奖励发放处理中，请稍后前往游戏邮箱查收');
      showConfirmModal.value = false;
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
  accountName.value = authStore.userInfo?.username || authStore.name || '';
  await loadStatus();
});
</script>

<style scoped>
.welfare-shell {
  max-width: 680px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 主卡片（参照参考图的橙顶白卡表单样式） */
.welfare-card {
  background: var(--surface-container);
  border-radius: var(--radius-lg);
  overflow: hidden;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.08);
}

.card-banner {
  background: linear-gradient(135deg, #f97316 0%, var(--primary) 100%);
  color: #fff;
  padding: 16px 22px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.banner-title {
  font-size: 17px;
  font-weight: 800;
  letter-spacing: 0.5px;
}

.banner-date {
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.2);
}

.card-body {
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.sub-hero {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 4px 0 8px;
}

.sub-hero-badge {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 2px solid #0284c7;
  color: #0284c7;
  font-size: 18px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.sub-hero-title {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--on-surface);
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.field-label {
  font-size: 14px;
  font-weight: 600;
  color: var(--on-surface);
}

.input-with-btn {
  display: flex;
  align-items: stretch;
  gap: 8px;
}

.readonly-input {
  flex: 1;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background: var(--surface-container-low);
  color: var(--on-surface);
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid rgba(0, 0, 0, 0.08);
}

.readonly-input.muted {
  color: var(--on-surface-variant);
}

.amount-input {
  flex-wrap: wrap;
}

.amount-num {
  font-size: 18px;
  font-weight: 800;
  color: var(--primary);
}

.amount-tag {
  font-size: 12px;
  color: var(--on-surface-variant);
}

.side-btn {
  padding: 0 18px;
  min-width: 72px;
  border-radius: var(--radius-sm);
  border: 1px solid #0284c7;
  background: transparent;
  color: #0284c7;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}

.side-btn:hover:not(:disabled) {
  background: rgba(2, 132, 199, 0.08);
}

.side-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.category-box {
  border-color: rgba(2, 132, 199, 0.45);
  background: rgba(2, 132, 199, 0.04);
  font-weight: 600;
  flex-wrap: wrap;
}

.category-tip {
  font-size: 12px;
  font-weight: 400;
  color: var(--on-surface-variant);
}

.package-select-wrap {
  margin-top: 2px;
}

/* 物品预览框（对照参考图底部灰色框） */
.reward-preview-box {
  min-height: 88px;
  padding: 14px;
  border-radius: var(--radius-sm);
  background: var(--surface-container-low);
  border: 1px solid rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.preview-items-text {
  font-size: 14px;
  font-weight: 600;
  color: var(--on-surface);
  line-height: 1.65;
  word-break: break-word;
}

.preview-desc {
  margin: 0;
  font-size: 12px;
  color: var(--on-surface-variant);
}

.preview-status-line {
  font-size: 12px;
  font-weight: 600;
  padding-top: 6px;
  border-top: 1px dashed rgba(0, 0, 0, 0.08);
}

.preview-status-line.st-claimable {
  color: #15803d;
}

.preview-status-line.st-claimed {
  color: var(--on-surface-variant);
}

.preview-status-line.st-delivering {
  color: #1d4ed8;
}

.preview-status-line.st-locked {
  color: #c2410c;
}

.preview-placeholder {
  font-size: 13px;
  color: var(--on-surface-variant);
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

.submit-row {
  padding-top: 4px;
}

.claim-btn {
  width: 100%;
  height: 46px;
  border: none;
  border-radius: var(--radius-md);
  background: linear-gradient(135deg, #f97316 0%, var(--primary) 100%);
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  transition: opacity 0.18s, transform 0.15s;
}

.claim-btn:hover:not(:disabled) {
  opacity: 0.95;
  transform: translateY(-1px);
}

.claim-btn:disabled {
  background: var(--surface-container-low);
  color: var(--on-surface-variant);
  cursor: not-allowed;
  transform: none;
}

/* 全部档位一览 */
.overview-card {
  background: var(--surface-container);
  border-radius: var(--radius-lg);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.overview-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.overview-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--on-surface);
}

.overview-sub {
  font-size: 12px;
  color: var(--on-surface-variant);
}

.tier-rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tier-row {
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--surface-container-low);
  border: 2px solid transparent;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: border-color 0.15s;
}

.tier-row.active {
  border-color: var(--primary);
}

.tier-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.tier-row-left {
  display: flex;
  align-items: center;
  gap: 6px;
}

.tier-amount-tag {
  font-size: 14px;
  font-weight: 800;
  color: var(--on-surface);
}

.tier-multi-tag {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(168, 50, 6, 0.12);
  color: var(--primary);
  font-weight: 600;
}

.tier-status-badge {
  font-size: 12px;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 999px;
}

.badge-claimable {
  background: rgba(22, 163, 74, 0.14);
  color: #15803d;
}

.badge-claimed {
  background: rgba(100, 116, 139, 0.14);
  color: var(--on-surface-variant);
}

.badge-delivering {
  background: rgba(37, 99, 235, 0.14);
  color: #1d4ed8;
}

.badge-locked {
  background: rgba(234, 88, 12, 0.1);
  color: #c2410c;
}

.tier-pkg-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pkg-pill {
  border: 1px solid rgba(0, 0, 0, 0.1);
  background: var(--surface-container);
  color: var(--on-surface);
  font-size: 12px;
  font-weight: 600;
  padding: 5px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.pkg-pill.selected {
  border-color: var(--primary);
  color: var(--primary);
  background: rgba(168, 50, 6, 0.07);
}

.pkg-pill.claimed {
  border-color: rgba(22, 163, 74, 0.45);
  color: #15803d;
}

.tier-claimed-meta {
  font-size: 12px;
  color: var(--on-surface-variant);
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
