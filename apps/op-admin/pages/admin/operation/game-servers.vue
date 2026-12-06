<template>
  <div class="page">
    <div class="page-header">
      <h2 id="world-list-title" class="title">区服列表</h2>
      <button type="button" class="btn primary" :disabled="busy" @click="openForm()">新建区服</button>
    </div>

    <div v-if="listError" class="notice" role="alert">
      {{ listError }}
      <button type="button" class="btn ghost" :disabled="busy" @click="fetchList">重新加载</button>
    </div>
    <p v-if="publishError" class="notice" role="alert">{{ publishError }}</p>
    <div class="card">
      <div tabindex="0" role="region" aria-labelledby="world-list-title" class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th scope="col">区服 ID</th>
              <th scope="col">名称</th>
              <th scope="col">游戏数据库</th>
              <th scope="col">战斗数据库</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.server_id">
              <td class="mono">{{ row.server_id }}</td>
              <td>{{ row.name }}</td>
              <td :class="['mono', { muted: !row.game_db }]">{{ row.game_db || '未配置' }}</td>
              <td :class="['mono', { muted: !row.fighting_db }]">{{ row.fighting_db || '未配置' }}</td>
              <td>
                <div class="row-actions">
                  <button type="button" class="btn ghost" :disabled="busy" @click="openForm(row)">编辑</button>
                  <button type="button" class="btn primary" :disabled="busy || !!listError" @click="publish(row)">
                    {{ publishingId === row.server_id ? '正在发布…' : '发布到 OP' }}
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!rows.length && !listError">
              <td colspan="5" class="empty">{{ loading ? '正在加载区服…' : '暂无区服' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <dialog ref="dialog" class="modal" aria-labelledby="world-form-title" @cancel.prevent="closeForm">
      <form @submit.prevent="submit">
        <div class="modal-header">
          <h3 id="world-form-title">{{ editing ? '编辑区服' : '新建区服' }}</h3>
        </div>
        <div class="modal-body">
          <p v-if="formError" class="notice" role="alert">{{ formError }}</p>
          <fieldset :disabled="saving">
            <legend class="visually-hidden">{{ editing ? '编辑区服配置' : '新建区服配置' }}</legend>
            <div class="form-row">
              <label for="world-id">区服 ID <span aria-hidden="true" class="req">*</span></label>
              <input
                id="world-id"
                name="server_id"
                v-model.number="serverId"
                type="number"
                min="1"
                max="2147483647"
                step="1"
                required
                :disabled="!!editing"
                @input="formError = ''"
              />
            </div>
            <div class="form-row">
              <label for="world-name">名称 <span aria-hidden="true" class="req">*</span></label>
              <input
                id="world-name"
                name="name"
                v-model="name"
                type="text"
                required
                maxlength="100"
                placeholder="例如：一区"
                @input="formError = ''"
              />
            </div>
            <div class="form-row">
              <label for="world-game-db">
                游戏数据库（game_db）<span v-if="dbRequired" aria-hidden="true" class="req">*</span>
              </label>
              <input
                id="world-game-db"
                name="game_db"
                v-model="gameDb"
                type="text"
                class="mono"
                maxlength="64"
                pattern="[A-Za-z0-9_-]{1,64}"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                :required="dbRequired"
                placeholder="例如：gameDb"
                aria-describedby="world-db-hint"
                @input="formError = ''"
              />
            </div>
            <div class="form-row">
              <label for="world-fighting-db">
                战斗数据库（fighting_db）<span v-if="dbRequired" aria-hidden="true" class="req">*</span>
              </label>
              <input
                id="world-fighting-db"
                name="fighting_db"
                v-model="fightingDb"
                type="text"
                class="mono"
                maxlength="64"
                pattern="[A-Za-z0-9_-]{1,64}"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                :required="dbRequired"
                placeholder="例如：fightingDb"
                aria-describedby="world-db-hint"
                @input="formError = ''"
              />
            </div>
            <p id="world-db-hint" class="hint">
              {{ editing
                ? '未发布到 OP 前可修改数据库连接池；若该区服已在 OP 创建，发布时仅允许改名，不可变更数据库。'
                : '须填写游戏服 config.js 中已配置的 gameDbs / fightingDbs 连接池键名（如 gameDb、fightingDb）。' }}
            </p>
          </fieldset>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn ghost" :disabled="saving" @click="closeForm">取消</button>
          <button type="submit" class="btn primary" :disabled="saving || unchanged">{{ saving ? '正在保存…' : '保存' }}</button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'

type World = {
  server_id: number
  name: string
  game_db: string
  fighting_db: string
}
type Result = { success: boolean; message?: string }

const DB_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const toast = useToast()
const rows = ref<World[]>([])
const dialog = ref<HTMLDialogElement | null>(null)
const editing = ref<World | null>(null)
const serverId = ref<number | ''>('')
const name = ref('')
const gameDb = ref('')
const fightingDb = ref('')
const loading = ref(true)
const saving = ref(false)
const publishingId = ref<number | null>(null)
const busy = computed(() => loading.value || saving.value || publishingId.value !== null)
const listError = ref('')
const formError = ref('')
const publishError = ref('')

const dbRequired = computed(() => {
  if (!editing.value) return true
  if (editing.value.game_db || editing.value.fighting_db) return true
  return Boolean(gameDb.value.trim() || fightingDb.value.trim())
})

const unchanged = computed(() => {
  if (!editing.value) return false
  return name.value.trim() === editing.value.name
    && gameDb.value.trim() === editing.value.game_db
    && fightingDb.value.trim() === editing.value.fighting_db
})

function isValidDbKey(value: string): boolean {
  return DB_KEY_PATTERN.test(value) && !FORBIDDEN_KEYS.has(value)
}

function message(error: any, fallback: string): string {
  if (error?.statusCode === 401) return '登录已过期，请重新登录。'
  if (error?.statusCode === 403) return String(error?.data?.message || error?.data?.statusMessage || '当前账号没有区服管理权限。')
  return String(error?.data?.message || error?.data?.statusMessage || error?.message || fallback)
}

async function fetchList() {
  loading.value = true
  listError.value = ''
  try {
    const result = await $fetch<Result & { data: World[] }>('/api/admin/servers', { credentials: 'include' })
    if (!result?.success || !Array.isArray(result.data)) throw new Error(result?.message || '加载区服列表失败')
    rows.value = result.data.map(row => ({
      server_id: row.server_id,
      name: row.name,
      game_db: typeof row.game_db === 'string' ? row.game_db : '',
      fighting_db: typeof row.fighting_db === 'string' ? row.fighting_db : '',
    }))
  } catch (error) {
    listError.value = message(error, '加载区服列表失败')
  } finally {
    loading.value = false
  }
}

async function openForm(row?: World) {
  if (busy.value || dialog.value?.open) return
  editing.value = row ?? null
  serverId.value = row?.server_id ?? ''
  name.value = row?.name ?? ''
  gameDb.value = row?.game_db ?? ''
  fightingDb.value = row?.fighting_db ?? ''
  formError.value = ''
  publishError.value = ''
  await nextTick()
  dialog.value?.showModal()
}

async function publish({ server_id, name, game_db, fighting_db }: World) {
  if (busy.value || listError.value || dialog.value?.open) return
  const dbSummary = game_db && fighting_db
    ? `（游戏库：${game_db}，战斗库：${fighting_db}）`
    : '（未配置数据库，仅适用于 OP 已存在区服改名）'
  if (!window.confirm(`将区服 ${server_id}「${name}」${dbSummary}发布到 OP？`)) return
  publishingId.value = server_id
  publishError.value = ''
  try {
    const result = await $fetch<Result & World>('/api/admin/servers/publish', {
      method: 'POST', credentials: 'include', retry: 0,
      body: {
        server_id,
        expectedName: name,
        expectedGameDb: game_db,
        expectedFightingDb: fighting_db,
      },
    })
    if (
      result?.success !== true
      || result.server_id !== server_id
      || result.name !== name
      || result.game_db !== game_db
      || result.fighting_db !== fighting_db
    ) {
      throw new Error(result?.message || 'OP 未确认该区服配置，请核对发布结果。')
    }
    toast.add({
      title: '已发布到 OP',
      description: game_db && fighting_db
        ? `${server_id} · ${name}（${game_db} / ${fighting_db}）`
        : `${server_id} · ${name}`,
      color: 'green',
    })
    await fetchList()
  } catch (error) {
    publishError.value = message(error, '区服发布失败')
    if ((error as { statusCode?: number })?.statusCode === 409) await fetchList()
  } finally {
    publishingId.value = null
  }
}

function closeForm() {
  if (!saving.value) dialog.value?.close()
}

async function submit() {
  if (saving.value || !dialog.value?.open) return
  const original = editing.value
  const id = original?.server_id ?? serverId.value
  const newName = name.value.trim()
  const newGameDb = gameDb.value.trim()
  const newFightingDb = fightingDb.value.trim()

  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
    formError.value = '请填写有效的区服 ID。'
    return
  }
  if (!newName || newName.length > 100) {
    formError.value = '区服名称须为 1 至 100 个字符。'
    return
  }
  if (dbRequired.value) {
    if (!newGameDb) {
      formError.value = '请填写游戏数据库（game_db）。'
      return
    }
    if (!newFightingDb) {
      formError.value = '请填写战斗数据库（fighting_db）。'
      return
    }
  }
  if (Boolean(newGameDb) !== Boolean(newFightingDb)) {
    formError.value = '游戏数据库和战斗数据库须同时填写。'
    return
  }
  if (newGameDb && !isValidDbKey(newGameDb)) {
    formError.value = '游戏数据库配置名须为 1 至 64 位字母、数字、下划线或短横线。'
    return
  }
  if (newFightingDb && !isValidDbKey(newFightingDb)) {
    formError.value = '战斗数据库配置名须为 1 至 64 位字母、数字、下划线或短横线。'
    return
  }
  if (original && unchanged.value) return

  saving.value = true
  formError.value = ''
  try {
    const result = await $fetch<Result>(original ? '/api/admin/servers/update' : '/api/admin/servers/create', {
      method: 'POST', credentials: 'include', retry: 0,
      body: original
        ? {
            server_id: id,
            name: newName,
            game_db: newGameDb,
            fighting_db: newFightingDb,
            expectedName: original.name,
            expectedGameDb: original.game_db,
            expectedFightingDb: original.fighting_db,
          }
        : {
            server_id: id,
            name: newName,
            game_db: newGameDb,
            fighting_db: newFightingDb,
          },
    })
    if (!result?.success) throw new Error(result?.message || '保存失败')
    dialog.value?.close()
    toast.add({
      title: original ? '区服已更新' : '区服已创建',
      description: newGameDb && newFightingDb
        ? `${id} · ${newName}（${newGameDb} / ${newFightingDb}）`
        : `${id} · ${newName}`,
      color: 'green',
    })
    await fetchList()
  } catch (error) {
    formError.value = message(error, '保存失败')
    if ((error as { statusCode?: number })?.statusCode === 409) await fetchList()
  } finally {
    saving.value = false
  }
}

onMounted(fetchList)
</script>

<style scoped>
.page { padding: 20px; display: flex; flex-direction: column; gap: 16px; }
.page-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.title, .modal-header h3 { margin: 0; font-weight: 700; }
.title { font-size: 20px; }
.card { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 16px; box-shadow: 0 4px 12px rgba(0,0,0,0.04); }
.table-wrapper { overflow-x: auto; max-inline-size: 100%; }
.table-wrapper:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; border-radius: 8px; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #f3f4f6; font-size: 13px; overflow-wrap: anywhere; }
th { color: #6b7280; font-weight: 600; background: #f9fafb; white-space: nowrap; }
tbody tr:hover { background: #f9fafb; }
.mono { font-family: ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace; }
.muted { color: #9ca3af; }
.btn { border: none; border-radius: 8px; padding: 8px 12px; font-size: 13px; cursor: pointer; }
.btn.primary { background: #2563eb; color: #fff; }
.row-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.btn.ghost { background: #f3f4f6; color: #111827; }
.btn:hover:not(:disabled) { filter: brightness(0.97); }
.btn:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.empty { text-align: center; color: #6b7280; padding: 22px; }
.notice { margin: 0; border-radius: 8px; padding: 10px 12px; color: #b91c1c; background: #fef2f2; font-size: 13px; }
.modal { margin: auto; padding: 0; border: 0; border-radius: 12px; width: min(460px, calc(100% - 32px)); max-height: 92vh; background: #fff; box-shadow: 0 12px 34px rgba(0,0,0,0.15); overflow: auto; }
.modal:modal { overscroll-behavior: contain; }
.modal::backdrop { overflow: hidden; overscroll-behavior: contain; background: rgba(0,0,0,0.4); }
.modal-header { padding: 18px 20px; border-bottom: 1px solid #e5e7eb; }
.modal-body { padding: 18px 20px; }
.modal-body .notice { margin-bottom: 14px; }
fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 14px; min-width: 0; }
.visually-hidden { position: absolute; clip-path: inset(50%); overflow: hidden; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; white-space: nowrap; }
.form-row { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.form-row label { font-size: 13px; color: #374151; }
.req { color: #dc2626; }
.form-row input { border: 1px solid #d1d5db; border-radius: 8px; padding: 9px 10px; font-size: 13px; min-width: 0; }
.form-row input:focus-visible { border-color: #2563eb; outline: 2px solid #dbeafe; }
.hint { margin: 0; font-size: 12px; line-height: 1.5; color: #6b7280; }
.modal-footer { padding: 14px 20px; display: flex; justify-content: flex-end; gap: 8px; border-top: 1px solid #e5e7eb; }
@media (max-width: 640px) { .page { padding: 14px; } }
</style>
