<template>
  <UModal
    :model-value="modelValue"
    @update:model-value="onModalUpdate"
    :ui="{ width: 'w-full sm:max-w-5xl' }"
    :prevent-close="sending"
  >
    <UCard>
      <template #header>
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <UIcon name="i-heroicons-table-cells" class="w-5 h-5 text-emerald-600" />
            <h3 class="text-lg font-semibold text-gray-900">表格批量导入发奖励</h3>
            <UBadge color="emerald" variant="subtle" size="xs">支持多人 · 多道具 · 跨服</UBadge>
          </div>
          <UButton
            color="gray"
            variant="ghost"
            icon="i-heroicons-x-mark"
            size="sm"
            :disabled="sending"
            @click="closeModal"
          />
        </div>
      </template>

      <div class="space-y-4">
        <!-- 默认邮件设置（表格留空时自动套用） -->
        <div class="p-4 bg-gray-50 border border-gray-200 rounded-lg space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="text-sm font-medium text-gray-800">默认邮件设置（表格中“邮件标题 / 邮件内容”留空时自动使用）</div>
            <span class="text-xs text-gray-500">
              默认区服：{{ defaultServerLabel }}
            </span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
            <UFormGroup label="默认邮件标题" class="md:col-span-2">
              <UInput
                v-model="defaultTitle"
                placeholder="例如：活动奖励发放"
                :maxlength="200"
                :disabled="sending"
              />
            </UFormGroup>
            <UFormGroup v-if="mode === 'wao'" label="默认平台">
              <USelectMenu
                v-model="defaultPlatform"
                :options="platformOptions"
                value-attribute="value"
                option-attribute="label"
                :disabled="sending"
              />
            </UFormGroup>
          </div>
          <UFormGroup label="默认邮件内容">
            <UTextarea
              v-model="defaultContent"
              placeholder="例如：亲爱的玩家，这是为您发放的奖励，请查收！"
              :rows="2"
              :maxlength="5000"
              :disabled="sending"
            />
          </UFormGroup>
        </div>

        <!-- 第一步：下载模板 -->
        <div class="p-4 bg-blue-50 border border-blue-200 rounded-lg">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="space-y-1">
              <div class="text-sm font-medium text-blue-900">第一步：下载发奖表格模板并填写</div>
              <p class="text-xs text-blue-700">
                每行对应一封发奖邮件，支持多人、跨服及多种道具。道具格式如
                <code class="px-1 py-0.5 bg-white rounded">{{ formatExampleText }}</code>
                （单行最多 {{ maxItemsPerRow }} 种道具，单表最多 {{ MAX_BATCH_REWARD_ROWS }} 行）。
              </p>
            </div>
            <UButton
              color="blue"
              variant="solid"
              size="sm"
              :disabled="sending"
              @click="downloadTemplate"
            >
              <UIcon name="i-heroicons-arrow-down-tray" class="w-4 h-4 mr-1" />
              下载表格模板 (.xlsx)
            </UButton>
          </div>
        </div>

        <!-- 第二步：上传文件 -->
        <div class="p-5 border-2 border-dashed border-gray-300 rounded-lg bg-gray-50 text-center space-y-3">
          <input
            ref="fileInputRef"
            type="file"
            accept=".xlsx,.xls,.csv"
            class="hidden"
            @change="handleFileChange"
          />
          <div class="flex flex-col items-center gap-2">
            <UIcon name="i-heroicons-document-arrow-up" class="w-8 h-8 text-gray-400" />
            <div class="text-sm text-gray-700">
              <span v-if="fileName" class="font-medium text-gray-900">已选择文件：{{ fileName }}</span>
              <span v-else>第二步：上传填好的 Excel / CSV 表格文件（上传后自动核验区服、角色与道具）</span>
            </div>
            <div class="flex flex-wrap items-center justify-center gap-2">
              <UButton
                color="primary"
                size="sm"
                :loading="parsing || validating"
                :disabled="sending"
                @click="triggerFilePicker"
              >
                <UIcon name="i-heroicons-arrow-up-tray" class="w-4 h-4 mr-1" />
                {{ fileName ? '重新选择文件' : '选择表格文件上传' }}
              </UButton>
              <UButton
                v-if="rows.length > 0 && !sending"
                color="gray"
                size="sm"
                variant="soft"
                @click="resetState"
              >
                清空
              </UButton>
            </div>
          </div>
        </div>

        <UAlert
          v-if="bannerError"
          color="red"
          icon="i-heroicons-exclamation-circle"
          :title="bannerError"
        />

        <!-- 发放进度条 -->
        <div v-if="sending || sendFinished" class="p-4 rounded-lg border space-y-2" :class="progressBoxClass">
          <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span class="font-semibold">
              {{ sending ? '正在批量发放奖励，请勿关闭页面...' : '批量发放已结束' }}
            </span>
            <span>
              已完成 {{ progress.done }} / {{ progress.total }} 条 ·
              成功 <b class="text-emerald-700">{{ progress.success }}</b> ·
              失败 <b class="text-red-600">{{ progress.failed }}</b>
              <template v-if="progress.unknown > 0">
                · 未确认 <b class="text-amber-700">{{ progress.unknown }}</b>
              </template>
            </span>
          </div>
          <div class="w-full h-2 bg-white/80 rounded-full overflow-hidden">
            <div
              class="h-full bg-emerald-500 transition-all duration-300"
              :style="{ width: `${progressPercent}%` }"
            />
          </div>
          <p v-if="progress.unknown > 0" class="text-xs text-amber-800">
            ⚠ 存在结果未确认的记录，请先核对「操作日志」与游戏内邮件，切勿直接重复发放！
          </p>
          <p v-if="auditWarning" class="text-xs text-amber-800">
            ⚠ 部分操作日志写入异常，请点击下方「导出全部结果」人工留存本次发放记录。
          </p>
          <div v-if="sendFinished" class="flex flex-wrap gap-2 pt-1">
            <UButton size="xs" color="blue" variant="soft" icon="i-heroicons-arrow-down-tray" @click="exportResults(false)">
              导出全部结果 (.xlsx)
            </UButton>
            <UButton
              v-if="progress.failed + progress.unknown > 0"
              size="xs"
              color="amber"
              variant="soft"
              icon="i-heroicons-arrow-down-tray"
              @click="exportResults(true)"
            >
              仅导出失败/未确认行 (.xlsx)
            </UButton>
          </div>
        </div>

        <!-- 预览与核对表格 -->
        <div v-if="rows.length > 0" class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-gray-700">共解析 <strong>{{ rows.length }}</strong> 条</span>
              <UBadge color="green" variant="subtle">通过 {{ validCount }} 条</UBadge>
              <UBadge v-if="errorCount > 0" color="red" variant="subtle">异常 {{ errorCount }} 条</UBadge>
              <UBadge v-if="validating" color="blue" variant="subtle">正在核验游戏角色...</UBadge>
            </div>
            <span v-if="errorCount > 0" class="text-xs text-red-600">
              请先修正表格中的异常行后重新上传（异常行清零后才允许发放）
            </span>
            <span v-else-if="!sendFinished && !sending && rows.length > 0" class="text-xs text-emerald-700">
              全部 {{ validCount }} 条校验通过，核对无误后点击下方“确认批量发放”
            </span>
          </div>

          <div class="max-h-96 overflow-auto border border-gray-200 rounded-lg">
            <table class="min-w-full divide-y divide-gray-200 text-xs">
              <thead class="bg-gray-100 sticky top-0 z-10">
                <tr>
                  <th class="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">行号</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">区服</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">收件角色</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600">发放道具</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600">邮件标题</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">
                    {{ sending || sendFinished ? '发放结果' : '校验结果' }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-white divide-y divide-gray-100">
                <tr
                  v-for="row in rows"
                  :key="row.rowNumber"
                  :class="rowHighlightClass(row)"
                >
                  <td class="px-3 py-2 text-gray-500 whitespace-nowrap">第{{ row.rowNumber }}行</td>
                  <td class="px-3 py-2 text-gray-800 whitespace-nowrap">
                    <div>{{ row.resolvedServerName || row.data.serverName || '-' }}</div>
                    <div v-if="row.data.serverIdentifier" class="text-[11px] text-gray-400 font-mono">
                      {{ row.data.serverIdentifier }}
                    </div>
                  </td>
                  <td class="px-3 py-2 whitespace-nowrap">
                    <div v-if="row.resolvedPlayerName" class="font-medium text-gray-900">
                      {{ row.resolvedPlayerName }}
                    </div>
                    <div class="font-mono text-[11px] text-gray-600">
                      {{ row.resolvedTargetId || row.data.targetInput || '-' }}
                    </div>
                  </td>
                  <td class="px-3 py-2 max-w-xs">
                    <div class="break-words text-gray-800">{{ formatRowItems(row.data.items) }}</div>
                  </td>
                  <td class="px-3 py-2 max-w-[160px] truncate text-gray-700" :title="row.data.title">
                    {{ row.data.title || '-' }}
                  </td>
                  <td class="px-3 py-2 min-w-[140px]">
                    <template v-if="sending || sendFinished">
                      <UBadge v-if="row.sendStatus === 'success'" color="green" size="xs">发放成功</UBadge>
                      <UBadge v-else-if="row.sendStatus === 'sending'" color="blue" size="xs">发送中...</UBadge>
                      <UBadge v-else-if="row.sendStatus === 'pending'" color="gray" size="xs">排队中</UBadge>
                      <div v-else-if="row.sendStatus === 'unknown'" class="text-amber-700">
                        <UBadge color="amber" size="xs" class="mb-0.5">结果未确认</UBadge>
                        <div>{{ row.sendMessage }}</div>
                      </div>
                      <div v-else class="text-red-600">
                        <UBadge color="red" size="xs" class="mb-0.5">发放失败</UBadge>
                        <div>{{ row.sendMessage }}</div>
                      </div>
                    </template>
                    <template v-else>
                      <UBadge v-if="row.errors.length === 0 && row.validated" color="green" size="xs">校验通过</UBadge>
                      <UBadge v-else-if="row.errors.length === 0" color="gray" size="xs">待核验</UBadge>
                      <div v-else class="text-red-600 space-y-0.5">
                        <div v-for="(err, idx) in row.errors" :key="idx">{{ err }}</div>
                      </div>
                    </template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs text-gray-500">
            所有发放操作均自动记录至「GM操作日志」以供审计。
          </div>
          <div class="flex items-center gap-2">
            <UButton color="gray" variant="ghost" :disabled="sending" @click="closeModal">
              {{ sendFinished ? '关闭' : '取消' }}
            </UButton>
            <UButton
              color="emerald"
              icon="i-heroicons-paper-airplane"
              :loading="sending"
              :disabled="!canSubmit"
              @click="confirmAndSend"
            >
              {{ sendFinished ? '本次表格已发放（如需重发请重新选表）' : `确认批量发放 (${validCount} 条)` }}
            </UButton>
          </div>
        </div>
      </template>
    </UCard>
  </UModal>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch } from 'vue';
import {
  BATCH_REWARD_SEND_CHUNK_SIZE,
  MAX_BATCH_REWARD_ROWS,
  buildBatchRewardResultWorkbookData,
  buildBatchRewardTemplateWorkbookData,
  parseBatchRewardRows,
  type BatchRewardGameMode,
  type BatchRewardItem,
  type BatchRewardServerOption,
  type ParsedBatchRewardRow
} from '~/utils/batchRewardSpreadsheet';

interface ModalRow extends ParsedBatchRewardRow {
  sendStatus?: 'pending' | 'sending' | 'success' | 'failed' | 'unknown';
  sendMessage?: string;
}

const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    mode: BatchRewardGameMode;
    servers: BatchRewardServerOption[];
    defaultServer?: string;
    items?: Array<{ id: string | number; name?: string; cn?: string; n?: string }>;
    authHeaders?: Record<string, string>;
  }>(),
  {
    defaultServer: '',
    items: () => [],
    authHeaders: () => ({})
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'completed', summary: { total: number; success: number; failed: number; unknown: number }): void;
}>();

const toast = useToast();

const fileInputRef = ref<HTMLInputElement | null>(null);
const fileName = ref('');
const parsing = ref(false);
const validating = ref(false);
const sending = ref(false);
const sendFinished = ref(false);
const auditWarning = ref(false);
const bannerError = ref('');

const defaultTitle = ref('系统奖励发放');
const defaultContent = ref('亲爱的玩家，这是为您发放的奖励，请前往邮箱查收！');
const defaultPlatform = ref<'android' | 'ios'>('android');
const platformOptions = [
  { label: 'Android', value: 'android' },
  { label: 'iOS', value: 'ios' }
];

const rows = ref<ModalRow[]>([]);
const serverItemNames = ref<Record<string, string>>({});
const progress = reactive({ total: 0, done: 0, success: 0, failed: 0, unknown: 0 });

const maxItemsPerRow = computed(() => (props.mode === 'op' ? 6 : 10));
const formatExampleText = computed(() =>
  props.mode === 'wao' ? '67174458*100;68550658_4*1' : '10001*10;10002*5'
);

const defaultServerLabel = computed(() => {
  if (!props.defaultServer) return '未指定（请在表格“区服”列填写）';
  const found = props.servers.find(
    s =>
      String(s.identifier) === String(props.defaultServer) ||
      String(s.bname || '') === String(props.defaultServer) ||
      String(s.server_id ?? '') === String(props.defaultServer)
  );
  return found ? `${found.name} (${found.identifier})` : props.defaultServer;
});

const localItemNameMap = computed(() => {
  const map: Record<string, string> = {};
  for (const it of props.items || []) {
    if (it && it.id !== undefined && it.id !== null) {
      map[String(it.id)] = String(it.name || it.cn || it.n || '');
    }
  }
  return map;
});

const validCount = computed(() => rows.value.filter(r => r.errors.length === 0 && r.validated).length);
const errorCount = computed(() => rows.value.filter(r => r.errors.length > 0).length);
const canSubmit = computed(
  () =>
    !parsing.value &&
    !validating.value &&
    !sending.value &&
    !sendFinished.value &&
    rows.value.length > 0 &&
    errorCount.value === 0 &&
    validCount.value === rows.value.length
);

const progressPercent = computed(() => {
  if (!progress.total) return 0;
  return Math.min(100, Math.round((progress.done / progress.total) * 100));
});

const progressBoxClass = computed(() => {
  if (sending.value) return 'bg-blue-50 border-blue-200 text-blue-900';
  if (progress.failed > 0 || progress.unknown > 0) return 'bg-amber-50 border-amber-200 text-amber-900';
  return 'bg-emerald-50 border-emerald-200 text-emerald-900';
});

const rowHighlightClass = (row: ModalRow) => {
  if (sending.value || sendFinished.value) {
    if (row.sendStatus === 'failed') return 'bg-red-50';
    if (row.sendStatus === 'unknown') return 'bg-amber-50';
    if (row.sendStatus === 'success') return 'bg-emerald-50/40';
    return '';
  }
  return row.errors.length > 0 ? 'bg-red-50' : '';
};

const formatRowItems = (items: BatchRewardItem[]) => {
  if (!Array.isArray(items) || items.length === 0) return '-';
  return items
    .map(it => {
      const key = String(it.i);
      const name = serverItemNames.value[key] || localItemNameMap.value[key];
      return name ? `${name}(${key})×${it.a}` : `ID:${key}×${it.a}`;
    })
    .join('、');
};

const resetState = () => {
  fileName.value = '';
  rows.value = [];
  serverItemNames.value = {};
  bannerError.value = '';
  sendFinished.value = false;
  auditWarning.value = false;
  Object.assign(progress, { total: 0, done: 0, success: 0, failed: 0, unknown: 0 });
  if (fileInputRef.value) {
    fileInputRef.value.value = '';
  }
};

const closeModal = () => {
  if (sending.value) return;
  emit('update:modelValue', false);
};

const onModalUpdate = (val: boolean) => {
  if (!val && sending.value) return;
  emit('update:modelValue', val);
};

watch(
  () => props.modelValue,
  (open) => {
    if (open && !sending.value) {
      resetState();
    }
  }
);

const triggerFilePicker = () => {
  fileInputRef.value?.click();
};

const downloadTemplate = async () => {
  try {
    const XLSX = await import('xlsx');
    const sampleItemIds: Array<string | number> = [];
    if (props.items && props.items.length > 0) {
      if (props.mode === 'wao') {
        const plain = props.items.find(it => /^\d+$/.test(String(it.id)));
        const underscore = props.items.find(it => /^\d+_\d+$/.test(String(it.id)));
        if (plain) sampleItemIds.push(plain.id);
        if (underscore) sampleItemIds.push(underscore.id);
      }
      for (const it of props.items) {
        if (sampleItemIds.length >= 2) break;
        if (!sampleItemIds.includes(it.id)) sampleItemIds.push(it.id);
      }
    }

    const firstServer =
      props.servers.find(
        s =>
          String(s.identifier) === String(props.defaultServer) ||
          String(s.bname || '') === String(props.defaultServer)
      ) || props.servers[0];

    const { templateSheetRows, guideSheetRows, textColumnIndexes } =
      buildBatchRewardTemplateWorkbookData({
        mode: props.mode,
        sampleServer: firstServer ? String(firstServer.identifier) : '',
        sampleItemIds
      });

    const wb = XLSX.utils.book_new();
    const wsTemplate = XLSX.utils.aoa_to_sheet(templateSheetRows);

    // 将区服和玩家标识列设为文本格式，避免 Excel 把长 ID 转成科学计数法
    const range = XLSX.utils.decode_range(wsTemplate['!ref'] || 'A1');
    for (let R = 1; R <= range.e.r; R++) {
      for (const C of textColumnIndexes) {
        const refAddr = XLSX.utils.encode_cell({ r: R, c: C });
        const cell = wsTemplate[refAddr];
        if (cell) {
          cell.t = 's';
          cell.z = '@';
          cell.v = String(cell.v ?? '');
        }
      }
    }

    wsTemplate['!cols'] = [
      { wch: 16 },
      { wch: 26 },
      { wch: 32 },
      { wch: 22 },
      { wch: 38 },
      { wch: 12 }
    ];
    XLSX.utils.book_append_sheet(wb, wsTemplate, '批量发奖模板');

    const wsGuide = XLSX.utils.aoa_to_sheet(guideSheetRows);
    wsGuide['!cols'] = [{ wch: 22 }, { wch: 20 }, { wch: 80 }];
    XLSX.utils.book_append_sheet(wb, wsGuide, '填写说明');

    XLSX.writeFile(wb, '批量发奖励导入模板.xlsx');
    toast.add({ title: '模板已下载', description: '请按表头和填写说明录入后上传', color: 'green' });
  } catch (error: any) {
    console.error('[BatchReward] 生成模板失败:', error);
    toast.add({ title: '模板生成失败', description: error?.message || '', color: 'red' });
  }
};

const handleFileChange = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  resetState();
  fileName.value = file.name;
  parsing.value = true;

  try {
    const XLSX = await import('xlsx');
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array', raw: false });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('表格文件不包含任何工作表');
    }
    const worksheet = workbook.Sheets[firstSheetName];
    const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, {
      defval: '',
      raw: false
    });
    if (rawRows.length === 0) {
      bannerError.value = '表格中没有解析到数据行，请检查模板内容';
      return;
    }

    const validItemIds =
      props.mode !== 'op' && props.items && props.items.length > 0
        ? new Set(props.items.map(it => String(it.id)))
        : undefined;

    const parsed = parseBatchRewardRows(rawRows, {
      mode: props.mode,
      servers: props.servers,
      defaultServerIdentifier: props.defaultServer,
      defaultTitle: defaultTitle.value,
      defaultContent: defaultContent.value,
      defaultPlatform: defaultPlatform.value,
      validItemIds
    });

    if (parsed.truncated) {
      bannerError.value = `表格共 ${parsed.totalRawRows} 行，超过单次上限 ${MAX_BATCH_REWARD_ROWS} 行，请拆分为多个表格后再上传`;
      return;
    }

    if (parsed.rows.length === 0) {
      bannerError.value = '表格中没有有效的发奖数据行';
      return;
    }

    rows.value = parsed.rows.map(r => ({ ...r, validated: false }));

    // 自动调用后端只读校验接口核验每个角色与物品库
    const rowsToValidate = rows.value
      .filter(r => r.errors.length === 0)
      .map(r => ({
        rowNumber: r.rowNumber,
        serverIdentifier: r.data.serverIdentifier,
        serverRaw: r.data.serverRaw,
        targetInput: r.data.targetInput,
        items: r.data.items,
        title: r.data.title,
        content: r.data.content,
        platform: r.data.platform
      }));

    if (rowsToValidate.length > 0) {
      validating.value = true;
      try {
        const res: any = await $fetch('/api/gm/batch-reward/validate', {
          method: 'POST',
          headers: props.authHeaders,
          credentials: 'include',
          retry: 0,
          body: { rows: rowsToValidate }
        });

        if (!res?.success || !Array.isArray(res?.data?.rows)) {
          bannerError.value = res?.message || '后端角色校验失败，请稍后重试';
          return;
        }

        if (res.data.itemNames && typeof res.data.itemNames === 'object') {
          serverItemNames.value = { ...serverItemNames.value, ...res.data.itemNames };
        }

        const resultByRow = new Map<number, any>();
        for (const item of res.data.rows) {
          resultByRow.set(Number(item.rowNumber), item);
        }

        rows.value = rows.value.map(row => {
          const check = resultByRow.get(row.rowNumber);
          if (!check) return row;
          const mergedErrors = [...row.errors];
          if (Array.isArray(check.errors)) {
            for (const msg of check.errors) {
              if (!mergedErrors.includes(msg)) mergedErrors.push(msg);
            }
          }
          return {
            ...row,
            errors: mergedErrors,
            validated: check.valid === true && mergedErrors.length === 0,
            resolvedPlayerName: check.resolvedPlayerName || row.resolvedPlayerName,
            resolvedTargetId: check.resolvedTargetId || row.resolvedTargetId,
            resolvedOpenId: check.resolvedOpenId || row.resolvedOpenId,
            resolvedServerName: check.serverName || row.resolvedServerName,
            data: {
              ...row.data,
              serverIdentifier: check.serverIdentifier || row.data.serverIdentifier,
              serverName: check.serverName || row.data.serverName,
              platform: check.platform || row.data.platform
            }
          };
        });
      } catch (err: any) {
        console.error('[BatchReward] 后端预校验失败:', err);
        bannerError.value = err?.data?.message || err?.message || '后端预校验失败，请稍后重试';
      } finally {
        validating.value = false;
      }
    }
  } catch (error: any) {
    console.error('[BatchReward] 解析表格失败:', error);
    bannerError.value = `解析表格失败：${error?.message || '请确认文件格式为 .xlsx / .xls / .csv'}`;
  } finally {
    parsing.value = false;
    input.value = '';
  }
};

const confirmAndSend = async () => {
  if (!canSubmit.value) return;

  const uniqueServers = new Set(rows.value.map(r => r.data.serverIdentifier));
  const uniqueTargets = new Set(
    rows.value.map(r => `${r.data.serverIdentifier}::${r.resolvedTargetId || r.data.targetInput}`)
  );
  const confirmed = confirm(
    `即将批量发放 ${rows.value.length} 封奖励邮件（涉及 ${uniqueServers.size} 个区服、${uniqueTargets.size} 名角色），发送后不可撤回，确认立即发放吗？`
  );
  if (!confirmed) return;

  sending.value = true;
  sendFinished.value = false;
  auditWarning.value = false;
  bannerError.value = '';
  Object.assign(progress, {
    total: rows.value.length,
    done: 0,
    success: 0,
    failed: 0,
    unknown: 0
  });

  rows.value = rows.value.map(r => ({ ...r, sendStatus: 'pending', sendMessage: '' }));

  try {
    for (let start = 0; start < rows.value.length; start += BATCH_REWARD_SEND_CHUNK_SIZE) {
      const end = Math.min(start + BATCH_REWARD_SEND_CHUNK_SIZE, rows.value.length);
      const chunkIndices: number[] = [];
      const payloadRows: any[] = [];

      for (let i = start; i < end; i++) {
        chunkIndices.push(i);
        rows.value[i].sendStatus = 'sending';
        const r = rows.value[i];
        payloadRows.push({
          rowNumber: r.rowNumber,
          serverIdentifier: r.data.serverIdentifier,
          targetInput: r.resolvedTargetId || r.data.targetInput,
          items: r.data.items,
          title: r.data.title,
          content: r.data.content,
          platform: r.data.platform
        });
      }

      try {
        const res: any = await $fetch('/api/gm/batch-reward/send', {
          method: 'POST',
          headers: props.authHeaders,
          credentials: 'include',
          retry: 0,
          body: { rows: payloadRows }
        });

        const resList: any[] = Array.isArray(res?.results)
          ? res.results
          : Array.isArray(res?.data?.results)
            ? res.data.results
            : [];

        if (res?.auditWarning || res?.data?.auditWarning) {
          auditWarning.value = true;
        }

        const resultMap = new Map<number, any>();
        for (const item of resList) {
          resultMap.set(Number(item.rowNumber), item);
        }

        for (const i of chunkIndices) {
          const row = rows.value[i];
          const matched = resultMap.get(row.rowNumber);
          if (!matched) {
            row.sendStatus = 'unknown';
            row.sendMessage = res?.message || '此行发放结果未确认，请先核对操作日志与游戏内邮件';
            progress.unknown++;
          } else if (matched.status === 'unknown') {
            row.sendStatus = 'unknown';
            row.sendMessage = matched.message || '发送结果未确认，请核对游戏内邮件，勿直接重试';
            progress.unknown++;
          } else if (matched.success) {
            row.sendStatus = 'success';
            row.sendMessage = matched.message || '发放成功';
            progress.success++;
          } else {
            row.sendStatus = 'failed';
            row.sendMessage = matched.message || '发放失败';
            progress.failed++;
          }
          progress.done++;
        }
      } catch (chunkErr: any) {
        const errMsg = chunkErr?.data?.message || chunkErr?.message || '请求中断，发送结果未确认，请先核对操作日志';
        for (const i of chunkIndices) {
          rows.value[i].sendStatus = 'unknown';
          rows.value[i].sendMessage = errMsg;
          progress.unknown++;
          progress.done++;
        }
      }
    }

    sendFinished.value = true;
    emit('completed', {
      total: progress.total,
      success: progress.success,
      failed: progress.failed,
      unknown: progress.unknown
    });

    if (progress.failed === 0 && progress.unknown === 0) {
      toast.add({
        title: '批量发奖全部完成',
        description: `已成功发放 ${progress.success} 封奖励邮件`,
        color: 'green'
      });
    } else {
      toast.add({
        title: '批量发奖结束（存在异常）',
        description: `成功 ${progress.success}，失败 ${progress.failed}${progress.unknown > 0 ? `，未确认 ${progress.unknown}` : ''}`,
        color: 'amber'
      });
    }
  } finally {
    sending.value = false;
  }
};

const exportResults = async (onlyFailed: boolean) => {
  try {
    const XLSX = await import('xlsx');
    const sheetRows = buildBatchRewardResultWorkbookData(
      props.mode,
      rows.value.map(r => ({
        rowNumber: r.rowNumber,
        serverName: r.resolvedServerName || r.data.serverName,
        serverIdentifier: r.data.serverIdentifier,
        targetInput: r.resolvedTargetId || r.data.targetInput,
        resolvedPlayerName: r.resolvedPlayerName,
        items: r.data.items,
        itemsDisplay: formatRowItems(r.data.items),
        title: r.data.title,
        content: r.data.content,
        platform: r.data.platform,
        sendStatus: r.sendStatus,
        sendMessage: r.sendMessage
      })),
      onlyFailed
    );

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(sheetRows);
    ws['!cols'] = [
      { wch: 14 },
      { wch: 24 },
      { wch: 28 },
      { wch: 22 },
      { wch: 30 },
      { wch: 16 },
      { wch: 14 },
      { wch: 36 }
    ];
    XLSX.utils.book_append_sheet(wb, ws, onlyFailed ? '失败行(可修正补发)' : '批量发奖结果');
    const ts = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
    XLSX.writeFile(wb, `${onlyFailed ? '批量发奖失败行' : '批量发奖结果'}_${ts}.xlsx`);
  } catch (error: any) {
    toast.add({ title: '导出失败', description: error?.message || '', color: 'red' });
  }
};
</script>
