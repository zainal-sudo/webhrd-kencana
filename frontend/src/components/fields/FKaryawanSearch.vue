<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount, nextTick } from "vue";
import { api } from "@/api/axios";

type KaryawanOption = {
  Nik: string;
  Nama: string;
  Jabatan?: string;
  Pabrik?: string;
  Bagian?: string;
};

const props = withDefaults(
  defineProps<{
    modelValue: string | null | undefined;
    label: string;
    required?: boolean;
    disabled?: boolean;
    placeholder?: string;
    /** Tampilkan hanya karyawan aktif. Default true. */
    aktifOnly?: boolean;
    /** Filter jabatan mengandung "manager". */
    hanyaManager?: boolean;
    /** Label awal (mis. nama manager saat edit). */
    initialLabel?: string;
  }>(),
  {
    required: false,
    disabled: false,
    placeholder: "Ketik NIK / nama karyawan...",
    aktifOnly: true,
    hanyaManager: false,
    initialLabel: "",
  }
);

const emit = defineEmits<{
  "update:modelValue": [value: string | null];
  "update:initialLabel": [value: string];
}>();

const query = ref("");
const open = ref(false);
const loading = ref(false);
const options = ref<KaryawanOption[]>([]);
const selectedLabel = ref(props.initialLabel || "");
const root = ref<HTMLElement | null>(null);
const inputWrap = ref<HTMLElement | null>(null);
const dropdownStyle = ref<Record<string, string>>({});
let timer: ReturnType<typeof setTimeout> | null = null;
let reqSeq = 0;

function labelFor(row: KaryawanOption): string {
  const jab = row.Jabatan ? ` · ${row.Jabatan}` : "";
  const pab = row.Pabrik ? ` · ${row.Pabrik}` : "";
  return `${row.Nik} - ${row.Nama}${jab}${pab}`;
}

function updateDropdownPosition() {
  const el = inputWrap.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const viewportH = window.innerHeight || document.documentElement.clientHeight;
  const spaceBelow = viewportH - rect.bottom - 8;
  const spaceAbove = rect.top - 8;
  const desired = 280;
  const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
  const maxH = Math.max(140, Math.min(desired, openUp ? spaceAbove : spaceBelow));
  const width = Math.max(280, rect.width);
  let left = rect.left;
  const maxLeft = window.innerWidth - width - 8;
  if (left > maxLeft) left = Math.max(8, maxLeft);
  if (left < 8) left = 8;

  const style: Record<string, string> = {
    position: "fixed",
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${maxH}px`,
    zIndex: "4000",
  };
  if (openUp) {
    style.bottom = `${Math.max(8, viewportH - rect.top + 4)}px`;
  } else {
    style.top = `${rect.bottom + 4}px`;
  }
  dropdownStyle.value = style;
}

async function fetchOptions(search: string) {
  const seq = ++reqSeq;
  loading.value = true;
  try {
    const params: Record<string, any> = {
      search: search || undefined,
      per_page: 20,
      aktif: props.aktifOnly ? "1" : "0",
    };
    if (props.hanyaManager) params.hanya_manager = "1";
    const { data } = await api.get("/master/karyawan/lookup", { params });
    if (seq !== reqSeq) return;
    options.value = Array.isArray(data?.data) ? data.data : [];
  } catch {
    if (seq !== reqSeq) return;
    options.value = [];
  } finally {
    if (seq === reqSeq) loading.value = false;
  }
}

function scheduleFetch() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    void fetchOptions(query.value.trim());
  }, 250);
}

async function openDropdown() {
  if (props.disabled) return;
  open.value = true;
  await nextTick();
  updateDropdownPosition();
}

function onFocus() {
  void openDropdown();
  if (!options.value.length) void fetchOptions(query.value.trim());
}

function onInput(e: Event) {
  query.value = (e.target as HTMLInputElement).value;
  if (!open.value) void openDropdown();
  else updateDropdownPosition();
  scheduleFetch();
}

function select(row: KaryawanOption) {
  emit("update:modelValue", row.Nik);
  selectedLabel.value = `${row.Nik} - ${row.Nama}`;
  emit("update:initialLabel", selectedLabel.value);
  query.value = "";
  open.value = false;
}

function clear() {
  emit("update:modelValue", null);
  selectedLabel.value = "";
  emit("update:initialLabel", "");
  query.value = "";
  options.value = [];
  open.value = false;
}

async function resolveInitialLabel() {
  if (!props.modelValue) {
    selectedLabel.value = "";
    return;
  }
  if (selectedLabel.value) return;
  // Coba cari nama dari NIK terpilih.
  try {
    const params: Record<string, any> = {
      search: String(props.modelValue),
      per_page: 10,
      aktif: "0",
    };
    if (props.hanyaManager) params.hanya_manager = "1";
    const { data } = await api.get("/master/karyawan/lookup", { params });
    const rows: KaryawanOption[] = Array.isArray(data?.data) ? data.data : [];
    const exact = rows.find((r) => String(r.Nik) === String(props.modelValue));
    if (exact) {
      selectedLabel.value = `${exact.Nik} - ${exact.Nama}`;
      emit("update:initialLabel", selectedLabel.value);
    } else {
      selectedLabel.value = String(props.modelValue);
    }
  } catch {
    selectedLabel.value = String(props.modelValue);
  }
}

function onDocClick(e: MouseEvent) {
  if (!root.value) return;
  if (!root.value.contains(e.target as Node)) open.value = false;
}

function onViewportChange() {
  if (open.value) updateDropdownPosition();
}

watch(open, (v) => {
  if (v) {
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    void nextTick(updateDropdownPosition);
  } else {
    window.removeEventListener("resize", onViewportChange);
    window.removeEventListener("scroll", onViewportChange, true);
  }
});

watch(() => props.modelValue, () => { void resolveInitialLabel(); });
watch(() => props.initialLabel, (v) => { if (v) selectedLabel.value = v; });

onMounted(() => {
  document.addEventListener("mousedown", onDocClick);
  void resolveInitialLabel();
});
onBeforeUnmount(() => {
  document.removeEventListener("mousedown", onDocClick);
  window.removeEventListener("resize", onViewportChange);
  window.removeEventListener("scroll", onViewportChange, true);
  if (timer) clearTimeout(timer);
});
</script>

<template>
  <div ref="root" class="fk-search">
    <label class="fk-label">
      <span>{{ label }}</span>
      <span v-if="required" class="req">*</span>
    </label>

    <div v-if="modelValue && !open" class="selected-row">
      <div class="selected-value" :title="selectedLabel || String(modelValue)">
        {{ selectedLabel || modelValue }}
      </div>
      <button v-if="!disabled" type="button" class="btn-clear" title="Hapus pilihan" @click="clear">×</button>
      <button v-if="!disabled" type="button" class="btn-change" @click="query = ''; void openDropdown()">Ganti</button>
    </div>

    <div v-else ref="inputWrap" class="input-wrap">
      <input
        :value="query"
        type="text"
        :class="['fk-input', { 'has-clear': modelValue && !disabled }]"
        :placeholder="placeholder"
        :disabled="disabled"
        autocomplete="off"
        @focus="onFocus"
        @input="onInput"
      />
      <button v-if="modelValue && !disabled" type="button" class="btn-clear input-clear" title="Hapus pilihan" @click="clear">×</button>
    </div>

    <div v-if="open && !disabled" class="dropdown" :style="dropdownStyle">
      <div v-if="loading" class="dd-state">Mencari...</div>
      <div v-else-if="!options.length" class="dd-state">Karyawan tidak ditemukan.</div>
      <button
        v-for="row in options"
        :key="row.Nik"
        type="button"
        class="dd-item"
        @mousedown.prevent="select(row)"
      >
        <span class="dd-nik">{{ row.Nik }}</span>
        <span class="dd-nama">{{ row.Nama }}</span>
        <span class="dd-meta">{{ row.Jabatan || '-' }}<template v-if="row.Pabrik"> · {{ row.Pabrik }}</template></span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.fk-search { position: relative; }
.fk-label { display: block; font-size: 12px; font-weight: 700; color: var(--ds-text, #24364d); margin-bottom: 4px; }
.req { color: #c62828; margin-left: 2px; }
.fk-input, .selected-value {
  width: 100%; box-sizing: border-box;
  border: 1px solid var(--ds-border, #b0b8c4); border-radius: 4px;
  padding: 7px 10px; font-size: 13px; background: #fff; color: var(--ds-text, #24364d);
}
.fk-input.has-clear { padding-right: 40px; }
.fk-input:focus { outline: none; border-color: #4a90d9; box-shadow: 0 0 0 2px rgba(74,144,217,.12); }
.fk-input:disabled { background: #f3f5f7; color: #7a8796; }
.input-wrap { position: relative; }
.input-clear { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); width: 28px; min-width: 28px; height: 28px; border-radius: 4px; }
.selected-row { display: flex; gap: 6px; align-items: stretch; }
.selected-value { flex: 1; background: #f7fafc; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.btn-clear, .btn-change {
  border: 1px solid var(--ds-border, #b0b8c4); background: #fff; color: #334155;
  border-radius: 4px; font-size: 12px; cursor: pointer;
}
.btn-change { padding: 0 10px; }
.btn-clear {
  width: 32px; min-width: 32px; padding: 0 0 2px 0;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 18px; line-height: 1; color: #64748b;
}
.btn-clear:hover, .btn-change:hover { background: #f1f5f9; }
.dropdown {
  position: absolute; z-index: 30; left: 0; right: 0; margin-top: 2px;
  background: #fff; border: 1px solid var(--ds-border, #b0b8c4); border-radius: 4px;
  box-shadow: 0 8px 20px rgba(15,23,42,.12); max-height: 260px; overflow: auto;
}
.dd-state { padding: 10px; font-size: 12px; color: #64748b; }
.dd-item {
  width: 100%; text-align: left; border: 0; border-bottom: 1px solid #eef2f7;
  background: #fff; padding: 8px 10px; cursor: pointer; display: grid;
  grid-template-columns: 110px minmax(0,1fr); gap: 2px 10px;
}
.dd-item:last-child { border-bottom: 0; }
.dd-item:hover { background: #f0f7ff; }
.dd-nik { font-size: 12px; font-weight: 700; color: #0f172a; }
.dd-nama { font-size: 12px; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dd-meta { grid-column: 1 / -1; font-size: 11px; color: #64748b; }
</style>
