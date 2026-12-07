<template>
  <div class="player-messages-page">
    <!-- 页面标题与操作 -->
    <div class="page-header">
      <div>
        <h2>玩家留言管理</h2>
        <p class="page-sub">仅超级管理员可见 · 集中跟进推广落地页「联系我们」提交的玩家线索</p>
      </div>
      <div v-if="isSuperAdmin" class="header-actions">
        <UButton
          to="/game-list"
          color="gray"
          variant="outline"
          icon="i-heroicons-arrow-down-tray"
        >
          配置下载链接
        </UButton>
        <UButton
          color="primary"
          variant="soft"
          icon="i-heroicons-photo"
          @click="openLandingConfigModal"
        >
          落地页宣传图与文案
        </UButton>
        <UButton
          color="gray"
          variant="outline"
          icon="i-heroicons-arrow-path"
          :loading="loading"
          @click="loadMessages"
        >
          刷新
        </UButton>
      </div>
    </div>

    <!-- 无权限提示 -->
    <UCard v-if="!isSuperAdmin" class="mb-4">
      <div class="text-center py-10">
        <div class="text-5xl mb-3">🚫</div>
        <h3 class="text-lg font-semibold text-gray-900 mb-2">无权限访问</h3>
        <p class="text-gray-600">玩家留言包含玩家私密联系方式，仅超级管理员可查看与处理。</p>
      </div>
    </UCard>

    <template v-else>
      <!-- 顶部 KPI 概览（可点击快速按状态筛选） -->
      <div class="kpi-grid">
        <button
          type="button"
          class="kpi-card"
          :class="{ 'kpi-active': filters.status === 'all' }"
          @click="quickFilterStatus('all')"
        >
          <span class="kpi-label">全部留言</span>
          <strong class="kpi-value text-gray-900">{{ summary.total }}</strong>
        </button>
        <button
          type="button"
          class="kpi-card kpi-pending"
          :class="{ 'kpi-active': filters.status === '0' }"
          @click="quickFilterStatus('0')"
        >
          <span class="kpi-label">待处理</span>
          <strong class="kpi-value text-red-600">{{ summary.pending }}</strong>
        </button>
        <button
          type="button"
          class="kpi-card kpi-processing"
          :class="{ 'kpi-active': filters.status === '1' }"
          @click="quickFilterStatus('1')"
        >
          <span class="kpi-label">跟进中</span>
          <strong class="kpi-value text-blue-600">{{ summary.processing }}</strong>
        </button>
        <button
          type="button"
          class="kpi-card kpi-resolved"
          :class="{ 'kpi-active': filters.status === '2' }"
          @click="quickFilterStatus('2')"
        >
          <span class="kpi-label">已解决</span>
          <strong class="kpi-value text-emerald-600">{{ summary.resolved }}</strong>
        </button>
        <button
          type="button"
          class="kpi-card kpi-ignored"
          :class="{ 'kpi-active': filters.status === '3' }"
          @click="quickFilterStatus('3')"
        >
          <span class="kpi-label">已忽略</span>
          <strong class="kpi-value text-gray-500">{{ summary.ignored }}</strong>
        </button>
      </div>

      <!-- 筛选条 -->
      <UCard class="mb-4">
        <div class="filter-bar">
          <USelect
            v-model="filters.status"
            :options="statusFilterOptions"
            option-attribute="label"
            value-attribute="value"
            class="w-36"
            @change="handleSearch"
          />
          <USelect
            v-model="filters.category"
            :options="categoryFilterOptions"
            option-attribute="label"
            value-attribute="value"
            class="w-36"
            @change="handleSearch"
          />
          <UInput
            v-model="filters.channel_code"
            placeholder="代理渠道码（精确）"
            icon="i-heroicons-tag"
            class="w-44"
            @keyup.enter="handleSearch"
          />
          <UInput
            v-model="filters.keyword"
            placeholder="搜索单号 / 联系方式 / 账号 / 内容"
            icon="i-heroicons-magnifying-glass"
            class="flex-1 min-w-[220px]"
            @keyup.enter="handleSearch"
          />
          <UButton color="primary" @click="handleSearch">查询</UButton>
          <UButton color="gray" variant="outline" @click="resetFilters">重置</UButton>
        </div>
      </UCard>

      <!-- 留言列表 -->
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-gray-900">留言线索列表</h3>
            <UBadge color="primary" variant="subtle">共 {{ total }} 条匹配记录</UBadge>
          </div>
        </template>

        <div v-if="loading" class="text-center py-10">
          <div class="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mx-auto mb-3"></div>
          <p class="text-sm text-gray-500">正在加载玩家留言...</p>
        </div>

        <div v-else-if="messages.length === 0" class="text-center py-12">
          <div class="text-4xl mb-3">📬</div>
          <h4 class="text-base font-semibold text-gray-800 mb-1">暂无匹配的留言记录</h4>
          <p class="text-sm text-gray-500">玩家在推广页「联系我们」提交留言后会实时出现在这里</p>
        </div>

        <div v-else class="overflow-x-auto">
          <table class="data-table">
            <thead>
              <tr>
                <th class="w-44">单号 / 时间</th>
                <th class="w-28">分类</th>
                <th class="w-52">联系方式</th>
                <th class="w-36">账号 / 渠道</th>
                <th>留言内容</th>
                <th class="w-44">处理状态与备注</th>
                <th class="w-24">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in messages" :key="item.id">
                <td>
                  <div class="font-mono text-xs font-semibold text-gray-900">{{ item.ticket_no }}</div>
                  <div class="text-xs text-gray-500 mt-1">{{ formatDate(item.created_at) }}</div>
                  <div v-if="item.ip_address" class="text-[11px] text-gray-400 mt-0.5">IP: {{ item.ip_address }}</div>
                </td>
                <td>
                  <UBadge :color="categoryColor(item.category)" variant="subtle" size="xs">
                    {{ categoryLabel(item.category) }}
                  </UBadge>
                </td>
                <td>
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <UBadge color="gray" variant="soft" size="xs">
                      {{ contactTypeLabel(item.contact_type) }}
                    </UBadge>
                    <span class="font-semibold text-gray-900 break-all">{{ item.contact_value }}</span>
                  </div>
                  <button
                    type="button"
                    class="copy-inline-btn mt-1"
                    @click="copyContact(item.contact_value, item.id)"
                  >
                    {{ copiedId === item.id ? '已复制 ✓' : '点击复制联系方式' }}
                  </button>
                </td>
                <td>
                  <div v-if="item.account_hint" class="text-xs text-gray-900 font-medium break-all">
                    {{ item.account_hint }}
                  </div>
                  <div v-else class="text-xs text-gray-400">未填账号</div>
                  <div v-if="item.user_id" class="text-[11px] text-emerald-600 mt-0.5">
                    已登录 UID #{{ item.user_id }}
                  </div>
                  <div class="text-[11px] text-gray-500 mt-0.5">
                    渠道: {{ item.channel_code || '-' }} / {{ item.game_code || 'op' }}
                  </div>
                </td>
                <td>
                  <p class="msg-content">{{ item.content }}</p>
                </td>
                <td>
                  <UBadge :color="statusColor(item.status)" variant="subtle" size="xs">
                    {{ statusLabel(item.status) }}
                  </UBadge>
                  <p v-if="item.admin_remark" class="text-xs text-gray-700 mt-1.5 whitespace-pre-wrap break-words">
                    {{ item.admin_remark }}
                  </p>
                  <div v-if="item.handled_by" class="text-[11px] text-gray-400 mt-1">
                    {{ item.handled_by }} · {{ formatDate(item.handled_at) }}
                  </div>
                </td>
                <td>
                  <UButton size="xs" color="primary" variant="outline" @click="openHandleModal(item)">
                    处理
                  </UButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="total > pageSize" class="flex justify-end mt-4">
          <UPagination v-model="page" :page-count="pageSize" :total="total" @update:model-value="loadMessages" />
        </div>
      </UCard>
    </template>

    <!-- 弹窗 1：处理留言 / 填写客服备注 -->
    <UModal v-model="handleModalOpen" :ui="{ width: 'w-full max-w-xl' }">
      <UCard v-if="activeMessage">
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-gray-900">处理玩家留言 · {{ activeMessage.ticket_no }}</h3>
            <UButton color="gray" variant="ghost" icon="i-heroicons-x-mark" size="xs" @click="handleModalOpen = false" />
          </div>
        </template>

        <div class="space-y-4">
          <div class="bg-gray-50 rounded-lg p-3 text-sm space-y-1.5">
            <div class="flex flex-wrap gap-3 text-xs text-gray-600">
              <span><strong>分类：</strong>{{ categoryLabel(activeMessage.category) }}</span>
              <span><strong>渠道：</strong>{{ activeMessage.channel_code || '无' }}</span>
              <span v-if="activeMessage.account_hint"><strong>账号：</strong>{{ activeMessage.account_hint }}</span>
            </div>
            <div class="text-sm text-gray-900">
              <strong>{{ contactTypeLabel(activeMessage.contact_type) }}：</strong>
              <span class="font-mono font-semibold">{{ activeMessage.contact_value }}</span>
            </div>
            <div class="text-gray-700 whitespace-pre-wrap pt-1 border-t border-gray-200">
              {{ activeMessage.content }}
            </div>
          </div>

          <UFormGroup label="处理状态" required>
            <USelect
              v-model="handleForm.status"
              :options="statusEditOptions"
              option-attribute="label"
              value-attribute="value"
            />
          </UFormGroup>

          <UFormGroup label="客服回访备注">
            <UTextarea
              v-model="handleForm.admin_remark"
              :rows="4"
              maxlength="500"
              placeholder="记录联系结果，例如：已加微信发送最新安卓包并引导首充..."
            />
          </UFormGroup>
        </div>

        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton color="gray" variant="outline" @click="handleModalOpen = false">取消</UButton>
            <UButton color="primary" :loading="handleSaving" @click="saveMessageHandle">保存处理结果</UButton>
          </div>
        </template>
      </UCard>
    </UModal>

    <!-- 弹窗 2：落地页宣传图与文案配置 -->
    <UModal v-model="configModalOpen" :ui="{ width: 'w-full max-w-4xl' }">
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <div>
              <h3 class="text-base font-semibold text-gray-900">推广落地页宣传图与文案配置</h3>
              <p class="text-xs text-gray-500 mt-0.5">
                修改后实时生效于 /user/register 推广页；安卓 / iOS 客户端下载链接请前往「游戏列表」维护。
              </p>
            </div>
            <UButton color="gray" variant="ghost" icon="i-heroicons-x-mark" size="xs" @click="configModalOpen = false" />
          </div>
        </template>

        <div v-if="configLoading" class="py-10 text-center text-sm text-gray-500">
          正在读取当前落地页配置...
        </div>

        <div v-else class="space-y-5 max-h-[70vh] overflow-y-auto pr-1">
          <!-- 头部宣传图配置（最多 4 张，推荐 2 张） -->
          <div>
            <div class="flex items-center justify-between mb-2">
              <label class="text-sm font-semibold text-gray-900">头部宣传图（建议 16:9，支持 /images/... 或 https://...）</label>
              <UButton
                v-if="landingForm.banners.length < 4"
                size="xs"
                color="primary"
                variant="soft"
                icon="i-heroicons-plus"
                @click="addBannerRow"
              >
                新增宣传图
              </UButton>
            </div>

            <div class="space-y-3">
              <div
                v-for="(banner, idx) in landingForm.banners"
                :key="idx"
                class="border border-gray-200 rounded-lg p-3 bg-gray-50/70"
              >
                <div class="flex items-center justify-between mb-2">
                  <span class="text-xs font-semibold text-gray-700">宣传图 #{{ idx + 1 }}</span>
                  <UButton
                    v-if="landingForm.banners.length > 1"
                    size="2xs"
                    color="red"
                    variant="ghost"
                    @click="removeBannerRow(idx)"
                  >
                    删除
                  </UButton>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
                  <div class="md:col-span-2 space-y-2">
                    <UInput v-model="banner.image" placeholder="图片地址，如 /images/hero-banner-1.jpg 或 https://..." />
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <UInput v-model="banner.title" placeholder="主标题（选填）" maxlength="60" />
                      <UInput v-model="banner.subtitle" placeholder="副标题（选填）" maxlength="100" />
                    </div>
                  </div>
                  <div class="banner-preview-box">
                    <img
                      v-if="banner.image"
                      :src="previewImageUrl(banner.image)"
                      alt="宣传图预览"
                      class="w-full h-full object-cover"
                    />
                    <span v-else class="text-xs text-gray-400">暂无预览</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <UFormGroup label="游戏副标题（显示在游戏名下方）">
              <UInput v-model="landingForm.landing_subtitle" maxlength="80" placeholder="集结伙伴，开启你的航海冒险" />
            </UFormGroup>
            <UFormGroup label="标签（英文或中文逗号分隔）">
              <UInput v-model="landingForm.landing_tags" maxlength="120" placeholder="伙伴养成,航海冒险,专属邀请" />
            </UFormGroup>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <UFormGroup label="游戏介绍">
              <UTextarea v-model="landingForm.landing_intro" :rows="4" maxlength="600" />
            </UFormGroup>
            <UFormGroup label="最新公告">
              <UTextarea v-model="landingForm.landing_notice" :rows="4" maxlength="600" />
            </UFormGroup>
          </div>

          <UFormGroup label="会员福利亮点（每行一条）">
            <UTextarea v-model="landingForm.landing_highlights" :rows="4" maxlength="800" />
          </UFormGroup>

          <UFormGroup label="官方客服直达链接或联系方式（kefu_line，选填）">
            <UInput v-model="landingForm.kefu_line" maxlength="255" placeholder="例如：微信客服号或 https://... 在线客服链接" />
          </UFormGroup>
        </div>

        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton color="gray" variant="outline" @click="configModalOpen = false">取消</UButton>
            <UButton color="primary" :loading="configSaving" @click="saveLandingConfig">保存配置</UButton>
          </div>
        </template>
      </UCard>
    </UModal>

    <UNotifications />
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { useAuthStore } from '~/store/auth';

definePageMeta({
  layout: 'default',
});

const authStore = useAuthStore();
const toast = useToast();

const isSuperAdmin = computed(() => {
  const permissions = authStore.permissions;
  return Boolean(authStore.isLoggedIn && !authStore.isUser && permissions && permissions.level === 0);
});

const loading = ref(false);
const messages = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const copiedId = ref(null);

const summary = reactive({
  total: 0,
  pending: 0,
  processing: 0,
  resolved: 0,
  ignored: 0,
});

const filters = reactive({
  status: 'all',
  category: 'all',
  channel_code: '',
  keyword: '',
});

const statusFilterOptions = [
  { label: '全部状态', value: 'all' },
  { label: '待处理', value: '0' },
  { label: '跟进中', value: '1' },
  { label: '已解决', value: '2' },
  { label: '已忽略', value: '3' },
];

const statusEditOptions = [
  { label: '待处理', value: 0 },
  { label: '跟进中', value: 1 },
  { label: '已解决', value: 2 },
  { label: '已忽略', value: 3 },
];

const categoryFilterOptions = [
  { label: '全部分类', value: 'all' },
  { label: '下载安装', value: 'download' },
  { label: '账号问题', value: 'account' },
  { label: '充值与福利', value: 'payment' },
  { label: '代理合作', value: 'agent' },
  { label: '游戏反馈', value: 'bug' },
  { label: '其他咨询', value: 'other' },
];

const CATEGORY_MAP = {
  download: { label: '下载安装', color: 'blue' },
  account: { label: '账号问题', color: 'amber' },
  payment: { label: '充值与福利', color: 'emerald' },
  agent: { label: '代理合作', color: 'purple' },
  bug: { label: '游戏反馈', color: 'rose' },
  other: { label: '其他咨询', color: 'gray' },
};

const CONTACT_MAP = {
  wechat: '微信',
  qq: 'QQ',
  phone: '手机',
  telegram: 'Telegram',
  line: 'LINE',
};

const STATUS_MAP = {
  0: { label: '待处理', color: 'red' },
  1: { label: '跟进中', color: 'blue' },
  2: { label: '已解决', color: 'emerald' },
  3: { label: '已忽略', color: 'gray' },
};

const categoryLabel = (c) => CATEGORY_MAP[c]?.label || c || '其他';
const categoryColor = (c) => CATEGORY_MAP[c]?.color || 'gray';
const contactTypeLabel = (t) => CONTACT_MAP[t] || t || '-';
const statusLabel = (s) => STATUS_MAP[Number(s)]?.label || '未知';
const statusColor = (s) => STATUS_MAP[Number(s)]?.color || 'gray';

function formatDate(val) {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function loadMessages() {
  if (!isSuperAdmin.value) return;
  loading.value = true;
  try {
    const query = {
      page: page.value,
      pageSize: pageSize.value,
    };
    if (filters.status !== 'all') query.status = filters.status;
    if (filters.category !== 'all') query.category = filters.category;
    if (filters.channel_code.trim()) query.channel_code = filters.channel_code.trim();
    if (filters.keyword.trim()) query.keyword = filters.keyword.trim();

    const res = await $fetch('/api/admin/player-messages', { query });
    const d = res?.data || {};
    messages.value = d.list || [];
    total.value = Number(d.total || 0);
    if (d.summary) {
      Object.assign(summary, d.summary);
    }
  } catch (err) {
    toast.add({
      title: '加载失败',
      description: err?.data?.message || err?.message || '获取玩家留言列表失败',
      color: 'red',
    });
  } finally {
    loading.value = false;
  }
}

function handleSearch() {
  page.value = 1;
  loadMessages();
}

function quickFilterStatus(statusVal) {
  filters.status = statusVal;
  page.value = 1;
  loadMessages();
}

function resetFilters() {
  filters.status = 'all';
  filters.category = 'all';
  filters.channel_code = '';
  filters.keyword = '';
  page.value = 1;
  loadMessages();
}

async function copyContact(val, id) {
  try {
    await navigator.clipboard.writeText(String(val || ''));
    copiedId.value = id;
    toast.add({ title: '已复制联系方式', description: String(val || ''), color: 'green' });
    setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null;
    }, 2000);
  } catch {
    toast.add({ title: '复制失败', description: '请手动选中复制', color: 'amber' });
  }
}

// ---- 跟进处理弹窗 ----
const handleModalOpen = ref(false);
const handleSaving = ref(false);
const activeMessage = ref(null);
const handleForm = reactive({
  status: 1,
  admin_remark: '',
});

function openHandleModal(item) {
  activeMessage.value = item;
  handleForm.status = Number(item.status || 0);
  handleForm.admin_remark = item.admin_remark || '';
  handleModalOpen.value = true;
}

async function saveMessageHandle() {
  if (!activeMessage.value) return;
  handleSaving.value = true;
  try {
    await $fetch(`/api/admin/player-messages/${activeMessage.value.id}`, {
      method: 'PUT',
      body: {
        status: Number(handleForm.status),
        admin_remark: handleForm.admin_remark,
      },
    });
    toast.add({ title: '处理状态已更新', color: 'green' });
    handleModalOpen.value = false;
    await loadMessages();
  } catch (err) {
    toast.add({
      title: '更新失败',
      description: err?.data?.message || err?.message || '更新留言状态失败',
      color: 'red',
    });
  } finally {
    handleSaving.value = false;
  }
}

// ---- 落地页配置弹窗 ----
const configModalOpen = ref(false);
const configLoading = ref(false);
const configSaving = ref(false);
const landingForm = reactive({
  banners: [],
  landing_subtitle: '',
  landing_tags: '',
  landing_intro: '',
  landing_notice: '',
  landing_highlights: '',
  kefu_line: '',
});

function previewImageUrl(url) {
  const s = String(url || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  // 本地相对路径位于 user-center，若同域或已配置绝对 URL 可直接显示
  return s;
}

function addBannerRow() {
  if (landingForm.banners.length >= 4) return;
  landingForm.banners.push({ image: '', title: '', subtitle: '' });
}

function removeBannerRow(idx) {
  if (landingForm.banners.length <= 1) return;
  landingForm.banners.splice(idx, 1);
}

async function openLandingConfigModal() {
  configModalOpen.value = true;
  configLoading.value = true;
  try {
    const res = await $fetch('/api/admin/landing-config');
    const d = res?.data || {};
    landingForm.banners = Array.isArray(d.banners) && d.banners.length > 0
      ? d.banners.map((b) => ({ image: b.image || '', title: b.title || '', subtitle: b.subtitle || '' }))
      : [{ image: '/images/hero-banner-1.jpg', title: '', subtitle: '' }];
    landingForm.landing_subtitle = d.landing_subtitle || '';
    landingForm.landing_tags = d.landing_tags || '';
    landingForm.landing_intro = d.landing_intro || '';
    landingForm.landing_notice = d.landing_notice || '';
    landingForm.landing_highlights = d.landing_highlights || '';
    landingForm.kefu_line = d.kefu_line || '';
  } catch (err) {
    toast.add({
      title: '读取配置失败',
      description: err?.data?.message || err?.message || '无法加载落地页配置',
      color: 'red',
    });
  } finally {
    configLoading.value = false;
  }
}

async function saveLandingConfig() {
  configSaving.value = true;
  try {
    await $fetch('/api/admin/landing-config', {
      method: 'POST',
      body: {
        banners: landingForm.banners,
        landing_subtitle: landingForm.landing_subtitle,
        landing_tags: landingForm.landing_tags,
        landing_intro: landingForm.landing_intro,
        landing_notice: landingForm.landing_notice,
        landing_highlights: landingForm.landing_highlights,
        kefu_line: landingForm.kefu_line,
      },
    });
    toast.add({ title: '落地页配置已保存', description: '玩家刷新推广页即可看到最新内容', color: 'green' });
    configModalOpen.value = false;
  } catch (err) {
    toast.add({
      title: '保存失败',
      description: err?.data?.message || err?.message || '请检查图片地址格式（需以 / 或 http(s):// 开头）',
      color: 'red',
    });
  } finally {
    configSaving.value = false;
  }
}

onMounted(() => {
  if (!isSuperAdmin.value) {
    toast.add({
      title: '无权限访问',
      description: '仅超级管理员可查看玩家留言',
      color: 'red',
    });
    navigateTo('/home');
    return;
  }
  loadMessages();
});
</script>

<style scoped>
.player-messages-page {
  @apply p-6;
}

.page-header {
  @apply flex flex-wrap justify-between items-start gap-4 mb-5;
}

.page-header h2 {
  @apply text-2xl font-bold text-gray-900;
}

.page-sub {
  @apply text-sm text-gray-500 mt-1;
}

.header-actions {
  @apply flex flex-wrap gap-2;
}

.kpi-grid {
  @apply grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4;
}

.kpi-card {
  @apply bg-white border border-gray-200 rounded-xl p-4 text-left transition-all cursor-pointer flex flex-col gap-1 shadow-sm;
}

.kpi-card:hover {
  @apply border-primary-300 shadow;
}

.kpi-active {
  @apply ring-2 ring-primary-500 border-primary-500 bg-primary-50/30;
}

.kpi-label {
  @apply text-xs font-medium text-gray-500;
}

.kpi-value {
  @apply text-2xl font-bold;
}

.filter-bar {
  @apply flex flex-wrap items-center gap-3;
}

.data-table {
  @apply w-full border-collapse;
}

.data-table th {
  @apply text-left p-3 border-b border-gray-200 bg-gray-50 font-semibold text-gray-900 text-xs whitespace-nowrap;
}

.data-table td {
  @apply p-3 border-b border-gray-100 text-sm text-gray-700 align-top;
}

.msg-content {
  @apply text-sm text-gray-800 whitespace-pre-wrap break-words max-w-md leading-relaxed;
}

.copy-inline-btn {
  @apply text-xs text-primary-600 hover:text-primary-700 hover:underline bg-transparent border-0 p-0 cursor-pointer;
}

.banner-preview-box {
  @apply w-full rounded-md overflow-hidden bg-gray-100 border border-gray-200 flex items-center justify-center;
  aspect-ratio: 16 / 9;
}
</style>
