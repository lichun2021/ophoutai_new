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
          <div class="grid grid-cols-1 gap-3">
            <UFormGroup label="默认邮件标题">
              <UInput
                v-model="defaultTitle"
                placeholder="例如：活动奖励发放"
                :maxlength="200"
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

        <!-- 发放进度条与失败重发汇总 -->
        <div v-if="sending || hasAttemptedSend" class="p-4 rounded-lg border space-y-2" :class="progressBoxClass">
          <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span class="font-semibold">
              {{ sending ? '正在批量发放奖励，请勿关闭页面...' : '批量发放已结束' }}
            </span>
            <span>
              本批 {{ progress.done }} / {{ progress.total }} 条 ·
              总成功 <b class="text-emerald-700">{{ overallSummary.success }}</b> ·
              失败 <b class="text-red-600">{{ overallSummary.failed }}</b>
              <template v-if="overallSummary.unknown > 0">
                · 未确认 <b class="text-amber-700">{{ overallSummary.unknown }}</b>
              </template>
              <template v-if="overallSummary.unissued > 0">
                · 未发放 <b class="text-gray-600">{{ overallSummary.unissued }}</b>
              </template>
            </span>
          </div>
          <div class="w-full h-2 bg-white/80 rounded-full overflow-hidden">
            <div
              class="h-full bg-emerald-500 transition-all duration-300"
              :style="{ width: `${progressPercent}%` }"
            />
          </div>
          <p v-if="overallSummary.failed > 0" class="text-xs text-red-700 leading-relaxed">
            ⚠ 存在 {{ overallSummary.failed }} 条发放失败。
            <template v-if="hasTimeoutFailure">
              若同一行重复发放仍报「IDIP 4283 请求超时」，大概率是该行包含<strong>游戏服中不存在或未配置的道具ID</strong>（导致游戏服处理异常无响应），请先核对游戏内邮件是否已到账，再排查或拆分问题道具ID后重试。
            </template>
            <template v-else>
              可直接勾选失败项点击「重新发送失败项」重试，或导出失败行修正道具配置后重新上传。
            </template>
          </p>
          <p v-if="overallSummary.unknown > 0" class="text-xs text-amber-800">
            ⚠ 存在结果未确认的记录，请先核对「GM操作日志」与游戏内邮件，切勿直接重复发放！
          </p>
          <p v-if="auditWarning" class="text-xs text-amber-800">
            ⚠ 部分操作日志写入异常，请点击下方「导出全部结果」人工留存本次发放记录。
          </p>
          <div v-if="!sending && hasAttemptedSend" class="flex flex-wrap gap-2 pt-1">
            <UButton
              v-if="failedSelectableRows.length > 0"
              size="xs"
              color="red"
              variant="solid"
              icon="i-heroicons-arrow-path"
              @click="retryFailedRows"
            >
              重新发送失败项 ({{ selectedFailedRows.length > 0 ? `已选 ${selectedFailedRows.length}` : failedSelectableRows.length }} 条)
            </UButton>
            <UButton size="xs" color="blue" variant="soft" icon="i-heroicons-arrow-down-tray" @click="exportResults(false)">
              导出全部结果 (.xlsx)
            </UButton>
            <UButton
              v-if="overallSummary.failed + overallSummary.unknown > 0"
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
              <UBadge color="primary" variant="subtle">已勾选 {{ selectedSendableRows.length }} 条</UBadge>
              <UBadge v-if="validating" color="blue" variant="subtle">正在核验游戏角色...</UBadge>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
              <UButton
                v-if="selectableRows.length > 0"
                size="2xs"
                color="gray"
                variant="soft"
                :disabled="sending || validating"
                @click="selectAllSendable"
              >
                全选可发 ({{ selectableRows.length }})
              </UButton>
              <UButton
                v-if="failedSelectableRows.length > 0"
                size="2xs"
                color="red"
                variant="soft"
                :disabled="sending || validating"
                @click="selectOnlyFailed"
              >
                仅选失败 ({{ failedSelectableRows.length }})
              </UButton>
              <UButton
                v-if="selectedSendableRows.length > 0"
                size="2xs"
                color="gray"
                variant="ghost"
                :disabled="sending || validating"
                @click="clearSelection"
              >
                取消全选
              </UButton>
            </div>
          </div>

          <div class="text-xs text-gray-500">
            <span v-if="errorCount > 0 && selectedSendableRows.length > 0" class="text-amber-700">
              已自动排除 {{ errorCount }} 条校验异常行；你可以自由勾选左侧复选框，仅发放已选中的 {{ selectedSendableRows.length }} 条记录。
            </span>
            <span v-else-if="errorCount > 0" class="text-red-600">
              当前没有可发放的有效勾选行，请修正异常行后重新上传。
            </span>
            <span v-else-if="!hasAttemptedSend && !sending && rows.length > 0" class="text-emerald-700">
              可勾选左侧复选框选择需要发放的礼包行，核对无误后点击下方“确认批量发放”。
            </span>
            <span v-else-if="hasAttemptedSend && !sending" class="text-gray-600">
              已发放成功的行已自动锁定防重复；可勾选失败行或此前未勾选的行进行补发。
            </span>
          </div>

          <div class="max-h-96 overflow-auto border border-gray-200 rounded-lg">
            <table class="min-w-full divide-y divide-gray-200 text-xs">
              <thead class="bg-gray-100 sticky top-0 z-10">
                <tr>
                  <th class="px-3 py-2 text-center font-medium text-gray-600 w-10">
                    <input
                      type="checkbox"
                      class="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                      :checked="allSelectableChecked"
                      :indeterminate.prop="someSelectableChecked && !allSelectableChecked"
                      :disabled="sending || validating || selectableRows.length === 0"
                      title="全选 / 取消全选可发放行"
                      @change="toggleSelectAll"
                    />
                  </th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">行号</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">区服</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">收件角色</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600">发放道具</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600">邮件标题</th>
                  <th class="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">
                    {{ sending || hasAttemptedSend ? '发放结果' : '校验结果' }}
                  </th>
                </tr>
              </thead>
              <tbody class="bg-white divide-y divide-gray-100">
                <tr
                  v-for="row in rows"
                  :key="row.rowNumber"
                  :class="rowHighlightClass(row)"
                >
                  <td class="px-3 py-2 text-center align-top">
                    <input
                      type="checkbox"
                      class="mt-0.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                      :checked="row.selected"
                      :disabled="sending || validating || !isRowSelectable(row)"
                      :title="getCheckboxTitle(row)"
                      @change="toggleRowSelected(row)"
                    />
                  </td>
                  <td class="px-3 py-2 text-gray-500 whitespace-nowrap align-top">第{{ row.rowNumber }}行</td>
                  <td class="px-3 py-2 text-gray-800 whitespace-nowrap align-top">
                    <div>{{ row.resolvedServerName || row.data.serverName || '-' }}</div>
                    <div v-if="row.data.serverIdentifier" class="text-[11px] text-gray-400 font-mono">
                      {{ row.data.serverIdentifier }}
                    </div>
                  </td>
                  <td class="px-3 py-2 whitespace-nowrap align-top">
                    <div v-if="row.resolvedPlayerName" class="font-medium text-gray-900">
                      {{ row.resolvedPlayerName }}
                    </div>
                    <div class="font-mono text-[11px] text-gray-600">
                      {{ row.resolvedTargetId || row.data.targetInput || '-' }}
                    </div>
                  </td>
                  <td class="px-3 py-2 max-w-xs align-top">
                    <div class="break-words text-gray-800">{{ formatRowItems(row.data.items) }}</div>
                  </td>
                  <td class="px-3 py-2 max-w-[160px] truncate text-gray-700 align-top" :title="row.data.title">
                    {{ row.data.title || '-' }}
                  </td>
                  <td class="px-3 py-2 min-w-[190px] max-w-[260px] align-top">
                    <template v-if="sending || hasAttemptedSend">
                      <UBadge v-if="row.sendStatus === 'success'" color="green" size="xs">发放成功</UBadge>
                      <UBadge v-else-if="row.sendStatus === 'sending'" color="blue" size="xs">发送中...</UBadge>
                      <UBadge v-else-if="row.sendStatus === 'pending'" color="gray" size="xs">排队中</UBadge>
                      <div v-else-if="row.sendStatus === 'unknown'" class="text-amber-700 space-y-0.5">
                        <UBadge color="amber" size="xs">结果未确认</UBadge>
                        <div class="break-words leading-snug">{{ row.sendMessage }}</div>
                      </div>
                      <div v-else-if="row.sendStatus === 'failed'" class="text-red-600 space-y-1">
                        <div class="flex items-center gap-1 flex-wrap">
                          <UBadge color="red" size="xs">发放失败</UBadge>
                          <UBadge v-if="(row.failCount || 0) >= 2" color="amber" variant="subtle" size="xs">
                            已连续失败 {{ row.failCount }} 次
                          </UBadge>
                        </div>
                        <div class="break-words leading-snug">{{ row.sendMessage }}</div>
                        <div
                          v-if="(row.failCount || 0) >= 2"
                          class="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-1 leading-snug"
                        >
                          多次失败通常为道具ID在游戏服不存在或未生效，建议先核对/拆分道具后再补发。
                        </div>
                      </div>
                      <div v-else-if="row.errors.length > 0" class="text-red-600 space-y-0.5">
                        <div v-for="(err, idx) in row.errors" :key="idx">{{ err }}</div>
                      </div>
                      <UBadge v-else color="gray" variant="subtle" size="xs">未勾选跳过</UBadge>
                    </template>
                    <template v-else>
                      <UBadge v-if="row.errors.length === 0 && row.validated && row.selected" color="green" size="xs">校验通过</UBadge>
                      <UBadge v-else-if="row.errors.length === 0 && row.validated && !row.selected" color="gray" variant="subtle" size="xs">暂不发放</UBadge>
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
              {{ hasAttemptedSend ? '关闭' : '取消' }}
            </UButton>
            <UButton
              v-if="hasAttemptedSend && failedSelectableRows.length > 0 && !sending"
              color="amber"
              icon="i-heroicons-arrow-path"
              @click="retryFailedRows"
            >
              重新发送失败项 ({{ selectedFailedRows.length > 0 ? selectedFailedRows.length : failedSelectableRows.length }} 条)
            </UButton>
            <UButton
              v-if="showPrimarySubmitButton"
              color="emerald"
              icon="i-heroicons-paper-airplane"
              :loading="sending"
              :disabled="!canSubmit"
              @click="confirmAndSend"
            >
              {{ primarySubmitLabel }}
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
  selected: boolean;
  sendStatus?: 'pending' | 'sending' | 'success' | 'failed' | 'unknown';
  sendMessage?: string;
  failCount?: number;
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
const hasAttemptedSend = ref(false);
const auditWarning = ref(false);
const bannerError = ref('');

const defaultTitle = ref('系统奖励发放');
const defaultContent = ref('亲爱的玩家，这是为您发放的奖励，请前往邮箱查收！');

const rows = ref<ModalRow[]>([]);
const serverItemNames = ref<Record<string, string>>({});
const progress = reactive({ total: 0, done: 0, success: 0, failed: 0, unknown: 0 });

const maxItemsPerRow = computed(() => (props.mode === 'op' ? 6 : 10));
const formatExampleText = computed(() => '10001*10;10002*5');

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

// 单行是否可被勾选发送：必须校验通过，且尚未发放成功，也不处于结果未确认状态
const isRowSelectable = (row: ModalRow) =>
  row.errors.length === 0 &&
  row.validated === true &&
  row.sendStatus !== 'success' &&
  row.sendStatus !== 'unknown';

const getCheckboxTitle = (row: ModalRow) => {
  if (row.sendStatus === 'success') return '该行已发放成功，已锁定防止重复发放';
  if (row.sendStatus === 'unknown') return '结果未确认，请先核对游戏内邮件与GM日志';
  if (row.errors.length > 0) return '该行校验未通过，不可勾选发放';
  if (!row.validated) return '等待角色核验完成';
  return row.selected ? '取消勾选（暂不发放）' : '勾选此行参与发放';
};

const validCount = computed(() => rows.value.filter(r => r.errors.length === 0 && r.validated).length);
const errorCount = computed(() => rows.value.filter(r => r.errors.length > 0).length);
const selectableRows = computed(() => rows.value.filter(isRowSelectable));
const selectedSendableRows = computed(() => rows.value.filter(r => r.selected && isRowSelectable(r)));
const failedSelectableRows = computed(() => rows.value.filter(r => r.sendStatus === 'failed' && isRowSelectable(r)));
const selectedFailedRows = computed(() => failedSelectableRows.value.filter(r => r.selected));

const allSelectableChecked = computed(
  () => selectableRows.value.length > 0 && selectedSendableRows.value.length === selectableRows.value.length
);
const someSelectableChecked = computed(() => selectedSendableRows.value.length > 0);

const overallSummary = computed(() => {
  let success = 0;
  let failed = 0;
  let unknown = 0;
  let unissued = 0;
  for (const r of rows.value) {
    if (r.sendStatus === 'success') success++;
    else if (r.sendStatus === 'failed') failed++;
    else if (r.sendStatus === 'unknown') unknown++;
    else if (r.errors.length === 0 && r.validated) unissued++;
  }
  return { success, failed, unknown, unissued };
});

const hasTimeoutFailure = computed(() =>
  rows.value.some(r => r.sendStatus === 'failed' && /超时|timeout/i.test(String(r.sendMessage || '')))
);

const canSubmit = computed(
  () =>
    !parsing.value &&
    !validating.value &&
    !sending.value &&
    selectedSendableRows.value.length > 0
);

const hasNonFailedSelectedRows = computed(() =>
  selectedSendableRows.value.some(r => r.sendStatus !== 'failed')
);

const showPrimarySubmitButton = computed(() => {
  if (sending.value) return true;
  if (!hasAttemptedSend.value) return true;
  return hasNonFailedSelectedRows.value || failedSelectableRows.value.length === 0;
});

const primarySubmitLabel = computed(() => {
  if (!hasAttemptedSend.value) {
    return `确认批量发放 (${selectedSendableRows.value.length} 条)`;
  }
  if (selectedSendableRows.value.length > 0) {
    return `补发已勾选 (${selectedSendableRows.value.length} 条)`;
  }
  if (selectableRows.value.length > 0) {
    return '请勾选需补发的礼包行';
  }
  return '本次表格已全部发放';
});

const progressPercent = computed(() => {
  if (!progress.total) return 0;
  return Math.min(100, Math.round((progress.done / progress.total) * 100));
});

const progressBoxClass = computed(() => {
  if (sending.value) return 'bg-blue-50 border-blue-200 text-blue-900';
  if (overallSummary.value.failed > 0 || overallSummary.value.unknown > 0) {
    return 'bg-amber-50 border-amber-200 text-amber-900';
  }
  return 'bg-emerald-50 border-emerald-200 text-emerald-900';
});

const rowHighlightClass = (row: ModalRow) => {
  if (sending.value || hasAttemptedSend.value) {
    if (row.sendStatus === 'failed') return 'bg-red-50';
    if (row.sendStatus === 'unknown') return 'bg-amber-50';
    if (row.sendStatus === 'success') return 'bg-emerald-50/40';
    if (!row.selected && row.errors.length === 0) return 'opacity-65 bg-gray-50/60';
    return row.errors.length > 0 ? 'bg-red-50/60' : '';
  }
  if (row.errors.length > 0) return 'bg-red-50';
  if (!row.selected) return 'opacity-60 bg-gray-50/70';
  return '';
};

const toggleRowSelected = (row: ModalRow) => {
  if (!isRowSelectable(row)) return;
  row.selected = !row.selected;
};

const toggleSelectAll = (event: Event) => {
  const checked = (event.target as HTMLInputElement).checked;
  for (const row of rows.value) {
    if (isRowSelectable(row)) {
      row.selected = checked;
    }
  }
};

const selectAllSendable = () => {
  for (const row of rows.value) {
    row.selected = isRowSelectable(row);
  }
};

const selectOnlyFailed = () => {
  for (const row of rows.value) {
    row.selected = row.sendStatus === 'failed' && isRowSelectable(row);
  }
};

const clearSelection = () => {
  for (const row of rows.value) {
    row.selected = false;
  }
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
  hasAttemptedSend.value = false;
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

    rows.value = parsed.rows.map(r => ({
      ...r,
      validated: false,
      selected: false,
      failCount: 0
    }));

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
          const isValid = check.valid === true && mergedErrors.length === 0;
          return {
            ...row,
            errors: mergedErrors,
            validated: isValid,
            selected: isValid, // 校验通过默认勾选，运营可按需取消个别礼包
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

const executeSendForRows = async (
  targetRows: ModalRow[],
  options: { isRetry?: boolean; syncSelectionToTargets?: boolean } = {}
) => {
  const { isRetry = false, syncSelectionToTargets = false } = options;
  if (sending.value || targetRows.length === 0) return;

  const uniqueServers = new Set(targetRows.map(r => r.data.serverIdentifier));
  const uniqueTargets = new Set(
    targetRows.map(r => `${r.data.serverIdentifier}::${r.resolvedTargetId || r.data.targetInput}`)
  );

  const hasRetryTimeout = targetRows.some(
    r => r.sendStatus === 'failed' && /超时|timeout/i.test(String(r.sendMessage || ''))
  );
  const confirmText = isRetry
    ? `即将重新发送 ${targetRows.length} 封失败的奖励邮件（涉及 ${uniqueServers.size} 个区服、${uniqueTargets.size} 名角色）。${
        hasRetryTimeout
          ? '\n\n⚠️ 注意：上次失败包含“IDIP 4283 请求超时”，通常是该行存在游戏服无效道具ID或接口无响应，请确认玩家游戏内邮箱未收到后再重试！'
          : ''
      }\n\n确认立即重发吗？`
    : `即将批量发放已勾选的 ${targetRows.length} 封奖励邮件（涉及 ${uniqueServers.size} 个区服、${uniqueTargets.size} 名角色），发送后不可撤回，确认立即发放吗？`;

  if (!confirm(confirmText)) return;

  if (syncSelectionToTargets) {
    for (const r of rows.value) {
      if (isRowSelectable(r)) {
        r.selected = targetRows.includes(r);
      }
    }
  }

  sending.value = true;
  auditWarning.value = false;
  bannerError.value = '';
  Object.assign(progress, {
    total: targetRows.length,
    done: 0,
    success: 0,
    failed: 0,
    unknown: 0
  });

  for (const row of targetRows) {
    row.sendStatus = 'pending';
    row.sendMessage = '';
  }

  try {
    for (let start = 0; start < targetRows.length; start += BATCH_REWARD_SEND_CHUNK_SIZE) {
      const end = Math.min(start + BATCH_REWARD_SEND_CHUNK_SIZE, targetRows.length);
      const chunkRows = targetRows.slice(start, end);
      const payloadRows: any[] = [];

      for (const r of chunkRows) {
        r.sendStatus = 'sending';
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

        for (const row of chunkRows) {
          const matched = resultMap.get(row.rowNumber);
          if (!matched) {
            row.sendStatus = 'unknown';
            row.sendMessage = res?.message || '此行发放结果未确认，请先核对操作日志与游戏内邮件';
            row.selected = false;
            progress.unknown++;
          } else if (matched.status === 'unknown') {
            row.sendStatus = 'unknown';
            row.sendMessage = matched.message || '发送结果未确认，请核对游戏内邮件，勿直接重试';
            row.selected = false;
            progress.unknown++;
          } else if (matched.success) {
            row.sendStatus = 'success';
            row.sendMessage = matched.message || '发放成功';
            row.selected = false; // 成功后取消勾选并锁定，防止误重发
            progress.success++;
          } else {
            row.sendStatus = 'failed';
            row.sendMessage = matched.message || '发放失败';
            row.failCount = (row.failCount || 0) + 1;
            row.selected = true; // 失败行保持勾选，方便一键重发
            progress.failed++;
          }
          progress.done++;
        }
      } catch (chunkErr: any) {
        const errMsg = chunkErr?.data?.message || chunkErr?.message || '请求中断，发送结果未确认，请先核对操作日志';
        for (const row of chunkRows) {
          row.sendStatus = 'unknown';
          row.sendMessage = errMsg;
          row.selected = false;
          progress.unknown++;
          progress.done++;
        }
      }
    }

    hasAttemptedSend.value = true;
    emit('completed', {
      total: progress.total,
      success: progress.success,
      failed: progress.failed,
      unknown: progress.unknown
    });

    if (progress.failed === 0 && progress.unknown === 0) {
      toast.add({
        title: isRetry ? '失败项重发全部完成' : '批量发奖全部完成',
        description: `本批成功发放 ${progress.success} 封奖励邮件`,
        color: 'green'
      });
    } else {
      const hasRepeatedTimeout = targetRows.some(
        r => r.sendStatus === 'failed' && (r.failCount || 0) >= 2
      );
      toast.add({
        title: isRetry ? '失败项重发结束（仍有失败）' : '批量发奖结束（存在失败项）',
        description: hasRepeatedTimeout
          ? `成功 ${progress.success}，失败 ${progress.failed}。同一行多次失败通常为游戏服缺少对应道具ID，请核对并拆分道具。`
          : `成功 ${progress.success}，失败 ${progress.failed}${progress.unknown > 0 ? `，未确认 ${progress.unknown}` : ''}，可点击「重新发送失败项」重试`,
        color: 'amber'
      });
    }
  } finally {
    sending.value = false;
  }
};

const confirmAndSend = async () => {
  if (!canSubmit.value) return;
  const targets = selectedSendableRows.value;
  const isPureRetry = targets.length > 0 && targets.every(r => r.sendStatus === 'failed');
  await executeSendForRows(targets, { isRetry: isPureRetry });
};

const retryFailedRows = async () => {
  if (sending.value) return;
  const targets =
    selectedFailedRows.value.length > 0 ? selectedFailedRows.value : failedSelectableRows.value;
  if (targets.length === 0) return;
  await executeSendForRows(targets, { isRetry: true, syncSelectionToTargets: true });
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
        sendStatus: r.sendStatus || (r.errors.length > 0 ? 'invalid' : 'skipped'),
        sendMessage:
          r.sendMessage ||
          (r.errors.length > 0 ? r.errors.join('；') : r.sendStatus ? '' : '未勾选跳过')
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
