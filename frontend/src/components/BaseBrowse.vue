<script setup lang="ts">
import { ref, shallowRef, reactive, computed, onMounted, onActivated, onUnmounted, watch } from "vue";
import { useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MsIcon from "@/components/MsIcon.vue";
import DateInput from "@/components/fields/DateInput.vue";
import ColumnFilterPopup from "@/components/ColumnFilterPopup.vue";
import { api, getErrorMessage } from "@/api/axios";
import { useTabsStore } from "@/stores/tabsStore";
import { formatTanggal, formatTanggalWaktu, todaySql } from "@/utils/format";
import { fotoUrl } from "@/utils/foto";
import type { BrowseColumn } from "@/types";
import { columnFilterParams, columnExcludeParams } from "@/utils/columnFilter";
import { useUnsavedChanges } from "@/composables/useUnsavedChanges";

const props = withDefaults(
  defineProps<{
    moduleTitle: string;
    moduleSubtitle?: string;
    endpoint: string;
    columns?: BrowseColumn[];
    searchPlaceholder?: string;
    hasPeriod?: boolean;
    periodStartKey?: string;
    periodEndKey?: string;
    primaryKey: string;
    /** Identitas render majemuk; tidak mengubah parameter Edit/Hapus. */
    rowKey?: (row: Record<string, any>) => string | number;
    /** Bangun kolom dinamis berdasar periode aktif (mis. tabel kalender
     *  Absensi Periode yang 1 kolom tiap tanggal). Bila tidak diisi, kolom
     *  memakai prop `columns` apa adanya. */
    columnsBuilder?: (start: string, end: string) => BrowseColumn[];
    addLabel?: string;
    addFormPath?: string;
    editFormPath?: string;
    /** Optional presentation label; editing behavior stays unchanged. */
    editButtonLabel?: string;
    /** Custom display title; record identity remains primaryKey. */
    editTabTitle?: (row: Record<string, any>) => string;
    canDelete?: boolean;
    /** Sembunyikan seluruh kolom Aksi untuk laporan read-only. */
    showActions?: boolean;
    /** Opt-in tampilan dua aksi sejajar, mengikuti tombol di Transaksi Ijin. */
    pairedActions?: boolean;
    /** tampilkan tombol print di tiap baris (emit 'print' dengan data baris) */
    printable?: boolean;
    defaultStart?: string;
    /** Default "Sampai" untuk periode; kosong = hari ini. */
    defaultEnd?: string;
    /** Isi awal kotak pencarian (mis. dari deep-link query tab lain); kosong = kosong. */
    initialSearch?: string;
    /** Jumlah baris per halaman. Naikkan turunkan sesuai kepadatan tabel. */
    perPage?: number;
    /** tampilkan tombol Export Excel (GET endpoint + ?export=xlsx) */
    exportable?: boolean;
    /** nama file export (default = judul modul) */
    exportName?: string;
    /** parameter query tambahan yang selalu dikirim (mis. { detail: 1 }) */
    extraQuery?: Record<string, any>;
    /** Filter kolom awal, menggunakan key dari filterKey(). */
    initialFilters?: Record<string, string[]>;
    /** Pilihan tetap untuk kolom enumerasi, tidak menyempit mengikuti hasil tabel. */
    filterValues?: Record<string, (string | number | null)[]>;
    /** Excel-style Blank choice; disable only for an endpoint that cannot support blank flags. */
    combineBlankValues?: boolean;
    /** Muat ulang saat kembali ke browse keep-alive; aktif secara default. */
    refreshOnActivate?: boolean;
    /** Opt-in dense columns; all existing browse layouts retain their defaults. */
    compact?: boolean;
    /** Lebar kolom aksi mode compact; default mempertahankan layout existing. */
    actionWidth?: number;
    /** Opt-in inline detail slot. Disabled for all existing modules. */
    expandable?: boolean;
    expandLabel?: string;
    animateExpansion?: boolean;
    rowNumberLabel?: string;
    /** Letakkan nomor urut setelah kolom pertama (mis. TGL di Pinjaman). */
    rowNumberAfterFirstColumn?: boolean;
    /** Opt-in summary above the toolbar that scrolls away with table rows. */
    scrollableHeader?: boolean;
    /** Kelas CSS tambahan per baris (mis. tandai karyawan sudah keluar). */
    rowClass?: (row: Record<string, any>, index: number) => string | undefined;
  }>(),
  {
    moduleSubtitle: "",
    searchPlaceholder: "Cari...",
    initialSearch: "",
    hasPeriod: false,
    periodStartKey: "start_date",
    periodEndKey: "end_date",
    columns: () => [],
    addLabel: "Tambah",
    editButtonLabel: "Edit",
    canDelete: true,
    showActions: true,
    pairedActions: false,
    printable: false,
    perPage: 25,
    exportable: true,
    exportName: "",
    extraQuery: () => ({}),
    refreshOnActivate: true,
    combineBlankValues: true,
    compact: false,
    actionWidth: 144,
    expandable: false,
    expandLabel: 'Rencana Potongan',
    animateExpansion: false,
    rowNumberLabel: 'No',
    rowNumberAfterFirstColumn: false,
    scrollableHeader: false,
  }
);

const emit = defineEmits<{
  /** Optional module summaries refresh with the same successful browse lifecycle. */
  (e: "loaded", pagination?: Record<string, any>): void;
  (e: "load-start"): void;
  (e: "load-error"): void;
  (e: "filters-change", filters: Record<string, string[]>): void;
  (e: "print", row: Record<string, any>): void;
  /** Dipanggil saat thumbnail foto diklik. Kolom harus bertipe "image". */
  (e: "preview-image", row: Record<string, any>): void;
}>();

const router = useRouter();
const toast = useToast();
const tabsStore = useTabsStore();

const rows = ref<Record<string, any>[]>([]);
const loading = ref(false);
const search = ref(props.initialSearch || "");
const startDate = ref(props.defaultStart || "");
const endDate = ref(props.defaultEnd || todaySql());
const page = ref(1);
const perPage = ref(props.perPage);
const total = ref(0);
const lastPage = ref(1);
const tableWrap = ref<HTMLElement | null>(null);
const tableWrapWidth = ref(0);
const scrollRegion = ref<HTMLElement | null>(null);
const toolbar = ref<HTMLElement | null>(null);
const toolbarHeight = ref(0);
let toolbarObserver: ResizeObserver | undefined;
let wrapObserver: ResizeObserver | undefined;
onMounted(() => {
  if (props.scrollableHeader && toolbar.value) {
    const measure = () => { toolbarHeight.value = toolbar.value?.offsetHeight ?? 0; };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      toolbarObserver = new ResizeObserver(measure);
      toolbarObserver.observe(toolbar.value);
    }
  }
  if (props.expandable && tableWrap.value) {
    const measureWrap = () => { tableWrapWidth.value = tableWrap.value?.clientWidth ?? 0; };
    measureWrap();
    if (typeof ResizeObserver !== 'undefined') {
      wrapObserver = new ResizeObserver(measureWrap);
      wrapObserver.observe(tableWrap.value);
    }
  }
});
const pageInput = ref(1);
const visiblePages = computed(() => {
  const count = Math.min(5, lastPage.value);
  const start = Math.max(1, Math.min(page.value - 2, lastPage.value - count + 1));
  return Array.from({ length: count }, (_, i) => start + i);
});
watch(page, (value) => { pageInput.value = value; });

// Kolom aktif: dinamis (bila `columnsBuilder` diberikan) atau statis.
const cols = computed<BrowseColumn[]>(() => {
  if (props.columnsBuilder) return props.columnsBuilder(startDate.value, endDate.value);
  return props.columns;
});

// Urutan hanya hidup selama instance browse ini aktif. Kolom baru dari builder
// periode (mis. tanggal kalender) otomatis masuk mengikuti urutan defaultnya.
const columnOrder = ref<string[]>([]);
const draggingColumn = ref<string | null>(null);
const dropColumn = ref<string | null>(null);
const orderedCols = computed(() => {
  const current = cols.value;
  const keys = new Set(current.map((col) => col.key));
  const retained = columnOrder.value.filter((key) => keys.has(key));
  const missing = current.map((col) => col.key).filter((key) => !retained.includes(key));
  const order = [...retained, ...missing];
  if (order.join("\0") !== columnOrder.value.join("\0")) columnOrder.value = order;
  const byKey = new Map(current.map((col) => [col.key, col]));
  return order.map((key) => byKey.get(key)!).filter(Boolean);
});

function moveColumn(targetKey: string) {
  if (!draggingColumn.value || draggingColumn.value === targetKey) return;
  const next = [...orderedCols.value];
  const from = next.findIndex((col) => col.key === draggingColumn.value);
  const to = next.findIndex((col) => col.key === targetKey);
  if (from < 0 || to < 0) return;
  next.splice(to, 0, ...next.splice(from, 1));
  columnOrder.value = next.map((col) => col.key);
}

function finishColumnDrag() {
  draggingColumn.value = null;
  dropColumn.value = null;
}

// Lebar minimal tabel mengikuti lebar kolom (kolom hari sempit seperti sel).
function colWidth(c: BrowseColumn): number {
  const n = parseInt(c.width || "", 10);
  return isNaN(n) ? 0 : n;
}
const tableMinWidth = computed<string>(
  () => props.compact
    ? 36 + (props.expandable ? 36 : 0) + (props.showActions ? props.actionWidth : 0) + orderedCols.value.reduce((sum, col) => sum + colWidth(col), 0) + "px"
    : 42 + (props.expandable ? 36 : 0) + (props.showActions ? 80 : 0) + orderedCols.value.reduce((s, c) => s + colWidth(c), 0) + "px"
);
function colStyle(col: BrowseColumn): Record<string, string> {
  const width = col.width || 'auto';
  return { width, minWidth: width, maxWidth: width };
}

// â”€â”€ Sort & filter per kolom (server-side, popup checklist di header) â”€â”€
const sortBy = ref<string | null>(null);
const sortDir = ref<"asc" | "desc" | null>(null);
const filterSets = reactive<Record<string, string[]>>(
  Object.fromEntries(Object.entries(props.initialFilters || {}).map(([key, values]) => [key, [...values]]))
);
/** Kolom yang memakai filter invers: simpan hanya nilai yang disembunyikan. */
const excludedSets = reactive<Record<string, string[]>>({});
const openFilterKey = ref<string | null>(null);
const filterAnchor = shallowRef<HTMLElement | null>(null);

const hasActiveFilters = computed(() =>
  [filterSets, excludedSets].some((sets) =>
    Object.values(sets).some((arr) => Array.isArray(arr) && arr.length > 0)
  )
);

function isSortable(col: BrowseColumn): boolean {
  return col.sortable !== false;
}

function isFilterable(col: BrowseColumn): boolean {
  return col.filterable !== false;
}

function toggleSort(col: BrowseColumn) {
  if (!isSortable(col)) return;
  if (sortBy.value !== col.key) {
    sortBy.value = col.key;
    sortDir.value = "asc";
  } else if (sortDir.value === "asc") {
    sortDir.value = "desc";
  } else {
    sortBy.value = null;
    sortDir.value = null;
  }
  page.value = 1;
  fetchData();
}

function sortIcon(col: BrowseColumn): string {
  if (sortBy.value !== col.key || !sortDir.value) return "unfold_more";
  return sortDir.value === "asc" ? "arrow_upward" : "arrow_downward";
}

function clearFilters() {
  for (const k of Object.keys(filterSets)) {
    delete filterSets[k];
  }
  for (const k of Object.keys(excludedSets)) {
    delete excludedSets[k];
  }
  page.value = 1;
  emit("filters-change", { ...filterSets });
  fetchData();
}

function toggleFilterPopup(col: BrowseColumn, event: MouseEvent) {
  if (!isFilterable(col)) return;
  filterAnchor.value = event.currentTarget as HTMLElement;
  openFilterKey.value = openFilterKey.value === col.key ? null : col.key;
}

function isFilterActive(col: BrowseColumn): boolean {
  return (filterSets[col.key]?.length ?? 0) > 0 || (excludedSets[col.key]?.length ?? 0) > 0;
}

async function fetchDistinct(col: BrowseColumn): Promise<(string | number | null)[]> {
  if (props.filterValues?.[col.key]) return [...props.filterValues[col.key]];
  const params: Record<string, any> = { ...props.extraQuery, distinct: col.key };
  if (search.value.trim()) params.search = search.value.trim();
  if (props.hasPeriod && startDate.value && endDate.value) {
    params[props.periodStartKey] = startDate.value;
    params[props.periodEndKey] = endDate.value;
  }
  // Sertakan filter kolom lain agar daftar menyempit (seperti Excel),
  // kecuali kolom ini sendiri.
  for (const [k, arr] of Object.entries(filterSets)) {
    if (k !== col.key && Array.isArray(arr) && arr.length > 0) {
      Object.assign(params, columnFilterParams(k, arr));
    }
  }
  for (const [k, arr] of Object.entries(excludedSets)) {
    if (k !== col.key && Array.isArray(arr) && arr.length > 0) {
      Object.assign(params, columnExcludeParams(k, arr));
    }
  }
  const { data } = await api.get(props.endpoint, { params });
  return (data.data || []) as (string | number | null)[];
}

function applyFilterSet(col: BrowseColumn, values: string[], hidden?: string[]) {
  // Pakai filter invers hanya bila nilai yang disembunyikan lebih sedikit.
  // Ini mencegah URL berisi ratusan/ribuan nilai yang memutus koneksi
  // (axios menampilkan "Network Error") saat menyembunyikan Blank / "-".
  if (hidden && hidden.length > 0 &&
      (hidden.length < values.length || values.length > 200)) {
    delete filterSets[col.key];
    excludedSets[col.key] = [...hidden];
  } else {
    delete excludedSets[col.key];
    if (values.length === 0) delete filterSets[col.key];
    else filterSets[col.key] = values;
  }
  openFilterKey.value = null;
  page.value = 1;
  emit("filters-change", { ...filterSets });
  fetchData();
}

const deleteDialog = ref(false);
const deleting = ref(false);
useUnsavedChanges({ dirty: () => false, state: () => null, busy: () => deleting.value });
const deletingKey = ref<string | null>(null);
const deletingLabel = ref("");
const expandedKeys = ref(new Set<string | number>());
const columnCount = computed(() => cols.value.length + 1 + (props.showActions ? 1 : 0) + (props.expandable ? 1 : 0));

let loadRequest = 0;
async function fetchData(keepExpanded = false) {
  if (timeoutId.value !== undefined) {
    window.clearTimeout(timeoutId.value);
    timeoutId.value = undefined;
  }
  const silent = keepExpanded && rows.value.length > 0;
  if (!keepExpanded) expandedKeys.value = new Set();
  const request = ++loadRequest;
  if (!silent) loading.value = true;
  emit("load-start");
  try {
    const { data } = await api.get(props.endpoint, { params: buildParams(true) });
    if (request !== loadRequest) return;
    const nextRows = data.data || [];
    if (keepExpanded && expandedKeys.value.size > 0) {
      const ada = new Set(nextRows.map((r: any) => r[props.primaryKey]));
      const next = new Set([...expandedKeys.value].filter((k) => ada.has(k)));
      if (next.size !== expandedKeys.value.size) expandedKeys.value = next;
    }
    rows.value = nextRows;
    emit("loaded", data.pagination);
    // Foto yang sebelumnya gagal dimuat dicoba ulang — berkasnya bisa saja
    // baru saja diunggah/diperbaiki di server bukti.
    for (const k of Object.keys(brokenFotos)) delete brokenFotos[k];
    const p = data.pagination;
    if (p) {
      total.value = p.total;
      page.value = p.page;
      perPage.value = p.per_page;
      lastPage.value = p.last_page || 1;
      pageInput.value = page.value;
    }
  } catch (e: any) {
    if (request !== loadRequest) return;
    emit("load-error");
    toast.error(getErrorMessage(e));
  } finally {
    if (request === loadRequest && !silent) loading.value = false;
  }
}

const timeoutId = ref<number | undefined>(undefined);
function onSearch() {
  // Invalidasi sejak input berubah, bukan setelah debounce selesai.
  ++loadRequest;
  if (timeoutId.value !== undefined) window.clearTimeout(timeoutId.value);
  rows.value = [];
  expandedKeys.value = new Set();
  loading.value = true;
  page.value = 1;
  total.value = 0;
  lastPage.value = 1;
  timeoutId.value = window.setTimeout(() => {
    timeoutId.value = undefined;
    fetchData();
  }, 350);
}

function rowIdentity(row: Record<string, any>, index: number) {
  return props.rowKey ? props.rowKey(row) : row[props.primaryKey] ?? index;
}

// Periode berubah (Dari/Sampai) tidak lagi auto-fetch untuk laporan absensi yang berat.
// Klik tombol Refresh/Cari diperlukan untuk memuat data.
watch(
  () => [startDate.value, endDate.value],
  () => {
    // Tidak auto-fetch saat ganti tanggal
  }
);

// Proyeksi join bisa identik tanpa ID detail di API. Pertahankan semua baris,
// tetapi beri ordinal per identitas (bukan index global) agar key Vue unik.
// Hanya opt-in rowKey; identitas/action browse lain tetap seperti sebelumnya.
const renderRowKeys = computed(() => {
  const occurrences = new Map<string | number, number>();
  return rows.value.map((row, index) => {
    const key = rowIdentity(row, index);
    if (!props.rowKey) return key;
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    return JSON.stringify([key, occurrence]);
  });
});

onUnmounted(() => {
  toolbarObserver?.disconnect();
  wrapObserver?.disconnect();
  ++loadRequest;
  if (timeoutId.value !== undefined) window.clearTimeout(timeoutId.value);
});

function refresh(opts?: { keepExpanded?: boolean; resetPage?: boolean }) {
  if (opts?.resetPage) page.value = 1;
  fetchData(Boolean(opts?.keepExpanded));
}

/** Parameter query bersama: pencarian, periode, sort & filter kolom. */
function buildParams(includePaging: boolean): Record<string, any> {
  const params: Record<string, any> = {};
  if (includePaging) {
    params.page = page.value;
    params.per_page = perPage.value;
  }
  if (search.value.trim()) params.search = search.value.trim();
  if (sortBy.value && sortDir.value) {
    params.sort_by = sortBy.value;
    params.sort_dir = sortDir.value;
  }
  for (const [k, arr] of Object.entries(filterSets)) {
    if (Array.isArray(arr) && arr.length > 0) Object.assign(params, columnFilterParams(k, arr));
  }
  for (const [k, arr] of Object.entries(excludedSets)) {
    if (Array.isArray(arr) && arr.length > 0) Object.assign(params, columnExcludeParams(k, arr));
  }
  if (props.hasPeriod && startDate.value && endDate.value) {
    params[props.periodStartKey] = startDate.value;
    params[props.periodEndKey] = endDate.value;
  }
  for (const [k, v] of Object.entries(props.extraQuery || {})) {
    if (v !== undefined && v !== null && v !== "") params[k] = v;
  }
  return params;
}

const exporting = ref(false);

/**
 * Unduh seluruh data (maks 50 ribu baris) sesuai filter aktif sebagai
 * berkas .xlsx â€” lewat endpoint yang sama + `?export=xlsx`.
 */
async function exportExcel() {
  exporting.value = true;
  try {
    const params = { ...buildParams(false), export: "xlsx", columns: orderedCols.value.map((col) => col.key) };
    const res = await api.get(props.endpoint, { params, responseType: "blob", timeout: 300000 });
    const nama =
      (props.exportName || props.moduleTitle || "data")
        .replace(/[\\/:*?"<>|]/g, "")
        .trim()
        .replace(/\s+/g, "-") || "data";
    const tanggal = new Date().toISOString().slice(0, 10);
    const url = window.URL.createObjectURL(new Blob([res.data]));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${nama}_${tanggal}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
    toast.success("Berkas Excel berhasil diunduh");
  } catch (e: any) {
    toast.error(getErrorMessage(e, "Gagal mengunduh Excel"));
  } finally {
    exporting.value = false;
  }
}

function goToPage(p: number) {
  if (loading.value || !Number.isFinite(p)) return;
  const target = Math.max(1, Math.min(lastPage.value, Math.trunc(p)));
  pageInput.value = target;
  if (target === page.value) return;
  page.value = target;
  const scroller = props.scrollableHeader ? scrollRegion.value : tableWrap.value;
  if (scroller) scroller.scrollTop = 0;
  fetchData();
}

function jumpToPage() {
  goToPage(Number(pageInput.value));
  pageInput.value = page.value;
}

function addNew() {
  if (!props.addFormPath) return;
  const label = props.addLabel.trim();
  const routeTitle = router.resolve(props.addFormPath).meta.title;
  const title = /^Tambah\s+\S/i.test(label)
    ? label
    : typeof routeTitle === "string" && routeTitle.trim()
      ? routeTitle
      : `Tambah ${label && !/^Tambah$/i.test(label) ? label : props.moduleTitle}`;
  tabsStore.stageTab({
    title,
    path: props.addFormPath,
    icon: "mdi mdi-plus-box-outline",
    closable: true,
  });
  router.push(props.addFormPath);
}

function editRow(row: Record<string, any>) {
  if (!props.editFormPath) return;
  const id = row[props.primaryKey];
  const query = { id };
  tabsStore.stageTab({
    title: props.editTabTitle?.(row) || `Edit ${id}`,
    path: props.editFormPath,
    query,
    icon: "mdi mdi-pencil-box-outline",
    closable: true,
  });
  router.push({ path: props.editFormPath, query });
}

function confirmDelete(row: Record<string, any>) {
  deletingKey.value = row[props.primaryKey];
  deletingLabel.value =
    row[cols.value.find((c) => c.key === "Nama")?.key || props.primaryKey] || "";
  deleteDialog.value = true;
}

async function doDelete() {
  if (!deletingKey.value || deleting.value) return;
  deleting.value = true;
  try {
    await api.delete(`${props.endpoint}/${encodeURIComponent(deletingKey.value)}`);
    toast.success("Data berhasil dihapus");
    deleteDialog.value = false;
    refreshAfterDelete();
  } catch (e: any) {
    toast.error(getErrorMessage(e));
  } finally { deleting.value = false; }
}

/** Optional module-specific delete confirmation can reuse the standard refresh. */
function refreshAfterDelete() {
  if (rows.value.length === 1 && page.value > 1) page.value -= 1;
  fetchData();
}
defineExpose({ refresh, refreshAfterDelete, hasExpanded: () => expandedKeys.value.size > 0, getQueryParams: () => buildParams(false) });

function toggleExpand(row: Record<string, any>) {
  const key = row[props.primaryKey];
  const next = new Set(expandedKeys.value);
  if (next.has(key)) next.delete(key); else next.add(key);
  expandedKeys.value = next;
}

// Animate only opt-in detail panels; leave the other browse modules unchanged.
const expansionAnimations = new WeakMap<Element, Animation[]>();
function cancelExpansion(row: Element) {
  expansionAnimations.get(row)?.forEach(animation => animation.cancel());
  expansionAnimations.delete(row);
}
function animateDetail(row: Element, done: () => void, opening: boolean) {
  cancelExpansion(row);
  const content = row.querySelector<HTMLElement>('.expanded-content');
  const cell = row.querySelector<HTMLElement>('td');
  if (!props.animateExpansion || !row.isConnected || !content || !cell || !content.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    done();
    return;
  }
  const height = `${content.getBoundingClientRect().height}px`;
  const padding = getComputedStyle(cell);
  const frames = [
    { height: '0px', opacity: 0, transform: 'translateY(-6px)', overflow: 'hidden' },
    { height, opacity: 1, transform: 'translateY(0)', overflow: 'hidden' },
  ];
  const cellFrames = [
    { paddingTop: '0px', paddingBottom: '0px' },
    { paddingTop: padding.paddingTop, paddingBottom: padding.paddingBottom },
  ];
  if (!opening) { frames.reverse(); cellFrames.reverse(); }
  const options: KeyframeAnimationOptions = { duration: opening ? 260 : 200, easing: 'cubic-bezier(.22, 1, .36, 1)' };
  const animations = [content.animate(frames, options), cell.animate(cellFrames, options)];
  expansionAnimations.set(row, animations);
  Promise.all(animations.map(animation => animation.finished)).then(() => {
    if (expansionAnimations.get(row) !== animations) return;
    expansionAnimations.delete(row);
    done();
  }).catch(() => {
    if (expansionAnimations.get(row) === animations) {
      expansionAnimations.delete(row);
      if (!opening) done();
    }
  });
}
function enterDetail(row: Element, done: () => void) { animateDetail(row, done, true); }
function leaveDetail(row: Element, done: () => void) { animateDetail(row, done, false); }

/** Kelas baris: belang ganjil + kustom per modul (mis. karyawan keluar). */
function rowCls(row: Record<string, any>, idx: number) {
  const custom = props.rowClass ? props.rowClass(row, idx) : "";
  return [{ odd: idx % 2 === 1 }, custom];
}

function cellText(row: Record<string, any>, col: BrowseColumn): string {
  let v = row[col.key];
  if (v === null || v === undefined) return "";
  if (col.type === "image") return "";
  if (col.type === "date") {
    return formatTanggal(v);
  }
  if (col.type === "datetime") {
    return formatTanggalWaktu(v);
  }
  if (col.type === "number") {
    const number = Number(v);
    return Number.isFinite(number) ? number.toFixed(1) : String(v);
  }
  return String(v);
}

// â”€â”€ Thumbnail foto â”€â”€
// `brokenFotos` diisi saat <img> gagal dimuat (nama file ada di DB tapi berkas
// tidak ada di server bukti/) supaya menampilkan ikon, bukan gambar rusak.
const brokenFotos = reactive<Record<string, boolean>>({});

function thumbKey(row: Record<string, any>, col: BrowseColumn): string {
  return `${row[props.primaryKey] ?? ""}|${col.key}`;
}

function isBroken(row: Record<string, any>, col: BrowseColumn): boolean {
  return !!brokenFotos[thumbKey(row, col)];
}

function markBroken(row: Record<string, any>, col: BrowseColumn) {
  brokenFotos[thumbKey(row, col)] = true;
}

function openFoto(row: Record<string, any>, col: BrowseColumn) {
  if (!row[col.key] || isBroken(row, col)) return;
  emit("preview-image", row);
}

const fromRow = ref(0);
watch(
  () => [page.value, perPage.value, total.value],
  () => {
    if (total.value === 0) {
      fromRow.value = 0;
      return;
    }
    fromRow.value = (page.value - 1) * perPage.value + 1;
  },
  { immediate: true }
);

const toRow = ref(0);
watch(
  () => [page.value, perPage.value, total.value],
  () => {
    toRow.value = Math.min(page.value * perPage.value, total.value);
  },
  { immediate: true }
);

onMounted(() => {
  fetchData();
});

let firstActivation = true;
onActivated(() => {
  // Aktivasi pertama sudah mengambil data melalui onMounted.
  if (firstActivation) {
    firstActivation = false;
    return;
  }
  if (props.refreshOnActivate) fetchData();
});
</script>

<template>
  <div class="browse-panel" :class="{ compact, 'paired-actions': pairedActions, 'standard-actions': pairedActions, 'scrollable-header': scrollableHeader, 'compact-rows': endpoint === '/absensi' || endpoint.startsWith('/transaksi/') }" :style="scrollableHeader ? { '--browse-toolbar-height': `${toolbarHeight}px` } : undefined">
    <div ref="scrollRegion" class="browse-scroll-region">
    <div v-if="scrollableHeader" class="scroll-header"><slot name="scroll-header" /></div>
    <!-- Toolbar -->
    <div ref="toolbar" class="toolbar">
      <div class="toolbar-left">
        <slot name="module-icon">
          <span class="module-icon">
            <MsIcon name="table_view" :size="16" />
          </span>
        </slot>
        <span class="module-title">{{ moduleTitle }}</span>
        <slot name="module-subtitle">
          <span v-if="moduleSubtitle" class="module-sub">{{ moduleSubtitle }}</span>
        </slot>
      </div>
      <div class="toolbar-right">
        <slot name="toolbar-before-search"></slot>
        <div v-if="hasPeriod" class="period-fields">
          <label>Dari</label>
          <DateInput v-model="startDate" aria-label="Tanggal awal" />
          <label>Sampai</label>
          <DateInput v-model="endDate" aria-label="Tanggal akhir" />
        </div>

        <div class="search-box">
          <MsIcon name="search" :size="15" />
          <input
            v-model="search"
            class="browse-search-input"
            type="text"
            :placeholder="searchPlaceholder"
            @input="onSearch"
          />
        </div>

        <button
          v-if="hasActiveFilters"
          class="tool-btn ghost active"
          title="Bersihkan semua filter kolom"
          @click="clearFilters"
        >
          <MsIcon name="filter_list_off" :size="15" />
          <span class="filter-dot"></span>
        </button>

        <button class="tool-btn ghost" title="Muat ulang" @click="refresh()">
          <MsIcon name="refresh" :size="15" />
        </button>

        <button
          v-if="exportable"
          class="tool-btn ghost"
          title="Unduh data (sesuai filter aktif) sebagai Excel"
          :disabled="exporting"
          @click="exportExcel"
        >
          <MsIcon :name="exporting ? 'progress_activity' : 'download'" :size="15" />
          <span>{{ exporting ? "Menyiapkan..." : "Excel" }}</span>
        </button>

        <!-- Layout-only extension; default actions and navigation stay unchanged. -->
        <slot name="toolbar-actions" :add-new="addNew" :add-form-path="addFormPath" :add-label="addLabel">
          <slot name="toolbar-before-add"></slot>
          <button v-if="addFormPath" class="tool-btn primary" @click="addNew">
            <MsIcon name="add" :size="15" />
            <span>{{ addLabel }}</span>
          </button>
        </slot>

        <!-- Tombol tambahan modul (mis. Ijin: tombol Kolektif V2 ala Delphi) -->
        <slot name="toolbar-extra"></slot>
      </div>
    </div>

    <!-- Table -->
    <div
      ref="tableWrap"
      class="table-wrap"
      :style="tableWrapWidth ? { '--browse-viewport-w': `${tableWrapWidth}px` } : undefined"
    >
      <table class="browse-table" :style="{ minWidth: tableMinWidth }">
        <colgroup v-if="compact">
          <col v-if="expandable" style="width: 36px; min-width: 36px; max-width: 36px" />
          <col v-if="!rowNumberAfterFirstColumn || !orderedCols.length" style="width: 36px; min-width: 36px; max-width: 36px" />
          <template v-for="(col, colIndex) in orderedCols" :key="col.key">
            <col :style="colStyle(col)" />
            <col v-if="rowNumberAfterFirstColumn && colIndex === 0" style="width: 36px; min-width: 36px; max-width: 36px" />
          </template>
          <col v-if="showActions" :style="{ width: `${actionWidth}px`, minWidth: `${actionWidth}px`, maxWidth: `${actionWidth}px` }" />
        </colgroup>
        <thead>
          <tr>
            <th v-if="expandable" class="expand-col"><span class="sr-only">{{ expandLabel }}</span></th>
            <th v-if="!rowNumberAfterFirstColumn || !cols.length" class="num-col">{{ rowNumberLabel }}</th>
            <template v-for="(col, colIndex) in orderedCols" :key="col.key">
            <th
              :draggable="true"
              :class="{ sortable: isSortable(col), sorted: sortBy === col.key, 'column-dragging': draggingColumn === col.key, 'column-drop-target': dropColumn === col.key }"
              :style="{ textAlign: col.align || 'left' }"
              :title="isSortable(col) ? 'Seret untuk memindahkan kolom — Klik untuk mengurutkan' : 'Seret untuk memindahkan kolom'"
              @dragstart="draggingColumn = col.key"
              @dragover.prevent="dropColumn = col.key"
              @drop.prevent="moveColumn(col.key); finishColumnDrag()"
              @dragend="finishColumnDrag"
              @click="toggleSort(col)"
            >
              <div class="th-content">
              <span class="th-label">{{ col.label }}</span>
              <span v-if="isSortable(col) || isFilterable(col)" class="th-controls">
              <MsIcon
                v-if="isSortable(col)"
                :name="sortIcon(col)"
                :size="13"
                className="th-sort"
              />
              <button
                v-if="isFilterable(col)"
                class="th-filter"
                :class="{ active: isFilterActive(col) || openFilterKey === col.key }"
                title="Filter kolom ini"
                @click.stop="toggleFilterPopup(col, $event)"
              >
                <MsIcon :name="isFilterActive(col) ? 'filter_alt' : 'filter_list'" :size="13" />
                <span v-if="isFilterActive(col)" class="filter-dot"></span>
              </button>
              </span>
              </div>
              <ColumnFilterPopup
                v-if="openFilterKey === col.key && filterAnchor"
                :anchor="filterAnchor"
                :col-label="col.label"
                :column-type="col.type"
                :combine-blank-values="combineBlankValues"
                :filter-value-type="col.filterValueType || (col.type === 'date' || col.type === 'datetime' ? 'date' : col.type === 'number' || col.type === 'align-right' ? 'number' : 'string')"
                :selected="filterSets[col.key] || []"
                :excluded="excludedSets[col.key] || []"
                :fetch-values="() => fetchDistinct(col)"
                @apply="(vals, hidden) => applyFilterSet(col, vals, hidden)"
                @close="openFilterKey = null"
                @click.stop
              />
            </th>
            <th v-if="rowNumberAfterFirstColumn && colIndex === 0" class="num-col">{{ rowNumberLabel }}</th>
            </template>
            <th v-if="showActions" class="action-col">Aksi</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading">
            <td class="state-cell" :colspan="columnCount">
              <span class="spinner"></span> Memuat data...
            </td>
          </tr>
          <tr v-else-if="rows.length === 0">
            <td class="state-cell" :colspan="columnCount">
              <MsIcon name="inbox" :size="20" />
              Tidak ada data ditemukan
            </td>
          </tr>
          <template v-for="(row, idx) in rows" :key="renderRowKeys[idx]">
          <tr
            :class="rowCls(row, idx)"
          >
            <td v-if="expandable" class="expand-col">
              <button type="button" class="expand-btn" :disabled="loading" :aria-expanded="expandedKeys.has(row[primaryKey])" :aria-label="`${expandedKeys.has(row[primaryKey]) ? 'Tutup' : 'Buka'} ${expandLabel} ${row[primaryKey]}`" @click="toggleExpand(row)">
                <MsIcon :name="expandedKeys.has(row[primaryKey]) ? 'expand_less' : 'expand_more'" :size="18" />
              </button>
            </td>
            <td v-if="!rowNumberAfterFirstColumn || !cols.length" class="num-col">{{ (page - 1) * perPage + idx + 1 }}</td>
            <template v-for="(col, colIndex) in orderedCols" :key="col.key">
            <td
               :class="{ 'foto-cell': col.type === 'image', 'numeric-cell': col.align === 'right', 'nowrap-cell': col.key === 'Nik' }"
              :style="{ textAlign: col.align || 'left' }"
            >
              <!-- Kolom foto: thumbnail lazy-load, klik untuk preview penuh -->
              <template v-if="col.type === 'image'">
                <button
                  v-if="row[col.key] && !isBroken(row, col)"
                  class="foto-thumb"
                  title="Lihat foto"
                  @click="openFoto(row, col)"
                >
                  <img
                    :src="fotoUrl(row[col.key])"
                    :alt="row[col.key]"
                    loading="lazy"
                    decoding="async"
                    @error="markBroken(row, col)"
                  />
                </button>
                <span v-else-if="row[col.key]" class="foto-missing" title="Berkas tidak ditemukan">
                  <MsIcon name="broken_image" :size="16" />
                </span>
                <span v-else class="foto-empty-cell">-</span>
              </template>
              <template v-else>
                <slot name="cell" :row="row" :column="col" :text="cellText(row, col)">{{ cellText(row, col) }}</slot>
              </template>
            </td>
            <td v-if="rowNumberAfterFirstColumn && colIndex === 0" class="num-col">{{ (page - 1) * perPage + idx + 1 }}</td>
            </template>
            <td v-if="showActions" class="action-col">
              <div class="row-actions">
                <slot name="row-actions" :row="row"></slot>
                <button
                  v-if="printable"
                  class="row-btn print"
                  title="Cetak"
                  @click="emit('print', row)"
                >
                  <MsIcon name="print" :size="14" />
                </button>
                <button
                  v-if="editFormPath"
                  class="row-btn edit"
                  :title="editButtonLabel"
                  :aria-label="editButtonLabel"
                  @click="editRow(row)"
                >
                  <MsIcon name="edit" :size="14" />
                </button>
                <slot name="row-actions-end" :row="row"></slot>
                <button
                  v-if="canDelete"
                  class="row-btn del"
                  title="Hapus"
                  @click="confirmDelete(row)"
                >
                  <MsIcon name="delete" :size="14" />
                </button>
              </div>
            </td>
          </tr>
          <Transition :css="false" @enter="enterDetail" @leave="leaveDetail" @enter-cancelled="cancelExpansion" @leave-cancelled="cancelExpansion">
            <tr v-if="expandable && expandedKeys.has(row[primaryKey])" class="expanded-row">
              <td :colspan="columnCount"><div class="expanded-content"><slot name="expanded-row" :row="row" /></div></td>
            </tr>
          </Transition>
          </template>
        </tbody>
      </table>
    </div>

    <!-- Footer -->
    </div>
    <div class="browse-foot">
      <div class="foot-info">
        Menampilkan <strong>{{ fromRow }}-{{ toRow }}</strong> dari
        <strong>{{ total }}</strong> data
      </div>
      <div class="pager">
        <button class="page-btn" title="Halaman pertama" aria-label="Halaman pertama"
          :disabled="loading || page <= 1" @click="goToPage(1)">
          <MsIcon name="keyboard_double_arrow_left" :size="14" />
        </button>
        <button
          class="page-btn"
          title="Halaman sebelumnya"
          aria-label="Halaman sebelumnya"
          :disabled="loading || page <= 1"
          @click="goToPage(page - 1)"
        >
          <MsIcon name="chevron_left" :size="14" />
        </button>
        <button v-for="p in visiblePages" :key="p" class="page-btn page-number"
          :class="{ active: p === page }" :aria-current="p === page ? 'page' : undefined"
          :aria-label="`Halaman ${p}`" :disabled="loading" @click="goToPage(p)">{{ p }}</button>
        <button
          class="page-btn"
          title="Halaman berikutnya"
          aria-label="Halaman berikutnya"
          :disabled="loading || page >= lastPage"
          @click="goToPage(page + 1)"
        >
          <MsIcon name="chevron_right" :size="14" />
        </button>
        <button class="page-btn" title="Halaman terakhir" aria-label="Halaman terakhir"
          :disabled="loading || page >= lastPage" @click="goToPage(lastPage)">
          <MsIcon name="keyboard_double_arrow_right" :size="14" />
        </button>
        <label class="page-info page-jump">
          <span>Hal</span>
          <input v-model.number="pageInput" type="number" min="1" :max="lastPage"
            :disabled="loading" aria-label="Lompat ke halaman" @change="jumpToPage"
            @keydown.enter.prevent="jumpToPage" />
          <span>/ {{ lastPage || 1 }}</span>
        </label>
      </div>
    </div>

    <!-- Hapus -> konfirmasi -->
    <v-dialog v-model="deleteDialog" max-width="400" persistent>
      <v-card rounded="false">
        <v-card-item class="py-3">
          <div class="d-flex align-center">
            <span class="material-symbols-outlined" style="color: #dc2626; margin-right: 8px">delete</span>
            <v-card-title class="text-body-1 font-weight-bold pa-0">Hapus Data</v-card-title>
          </div>
        </v-card-item>
        <v-card-text class="text-body-2">
          Apakah Anda yakin ingin menghapus data
          <strong>{{ deletingLabel }}</strong>? Tindakan ini tidak dapat dibatalkan.
        </v-card-text>
        <v-card-actions class="pa-4 pt-2">
          <v-spacer />
          <v-btn variant="text" color="grey-darken-2" @click="deleteDialog = false">Batal</v-btn>
          <v-btn color="error" variant="flat" @click="doDelete">Hapus</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.browse-panel {
  height: 100%;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ds-border, #b0b8c4);
  border-radius: 12px;
  background: var(--ds-surface, #f0f3f8);
  display: flex;
  flex-direction: column;
}
.browse-scroll-region { display: contents; }
.scrollable-header .browse-scroll-region { display: block; flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.scrollable-header .scroll-header { position: sticky; left: 0; padding-bottom: 12px; }
.scrollable-header .toolbar { position: sticky; top: 0; left: 0; z-index: 5; }
.scrollable-header .table-wrap { overflow: visible; }
.scrollable-header .browse-table th { top: var(--browse-toolbar-height, 0px); z-index: 3; }
.toolbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  background: var(--ds-surface-variant, #e0e4ea);
  border-bottom: 1px solid var(--ds-border, #b0b8c4);
  flex-wrap: wrap;
}
.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
}
.module-icon {
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--ds-primary, #3b5998);
  color: #fff;
}
.module-title {
  font-size: 13px;
  font-weight: 800;
  color: var(--ds-on-surface, #1b2d4a);
}
.module-sub {
  font-size: 11px;
  color: #6b7a90;
  border-left: 1px solid #b0b8c4;
  padding-left: 8px;
}
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.period-fields {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid var(--ds-border, #b0b8c4);
  border-radius: 8px;
  background: #fff;
}
.period-fields label {
  font-size: 10px;
  font-weight: 700;
  color: #55637a;
  text-transform: uppercase;
}
.period-fields :deep(input[type="text"]) {
  border: 1px solid #c3cad4;
  border-radius: 6px;
  padding: 3px 28px 3px 6px;
  width: 130px;
  font-size: 11px;
  font-family: "Plus Jakarta Sans", sans-serif;
  background: #fff;
}
.search-box {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--ds-border, #b0b8c4);
  border-radius: 8px;
  background: #fff;
  padding: 0 8px;
  height: 28px;
  color: #6b7a90;
  width: 340px;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
.search-box:focus-within {
  border-color: var(--ds-primary, #3b5998);
  outline: none !important;
  box-shadow: inset 0 0 0 1px var(--ds-primary, #3b5998);
}
.search-box input {
  border: none;
  outline: none;
  font-size: 12px;
  font-family: "Plus Jakarta Sans", sans-serif;
  flex: 1;
  width: 100%;
  min-width: 0;
  background: transparent;
}
.search-box input:focus,
.search-box input:focus-visible {
  border: none !important;
  outline: none !important;
  box-shadow: none !important;
}
.tool-btn {
  height: 28px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--ds-border, #b0b8c4);
  font-family: "Plus Jakarta Sans", sans-serif;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  border-radius: 8px;
}
.tool-btn.ghost {
  background: #fff;
  color: var(--ds-on-surface, #1b2d4a);
}
.tool-btn.ghost:hover {
  background: var(--ds-surface-variant, #e0e4ea);
}
.tool-btn.primary {
  background: var(--ds-primary, #3b5998);
  border-color: var(--ds-primary-dark, #2c4472);
  color: #fff;
}
.tool-btn.primary:hover {
  background: var(--ds-primary-darken-1, #2c4472);
}
.table-wrap {
  overflow: auto;
  flex: 1;
  min-height: 0;
  overscroll-behavior: contain;
}
.browse-table {
  width: 100%;
  min-width: max-content; /* isi > halaman → tetap scroll; isi < halaman → bentang penuh */
  table-layout: auto;
  /* Collapsed borders scroll with the body and expose a seam above sticky th. */
  border-collapse: separate;
  border-spacing: 0;
  font-size: 12px;
}
.compact .browse-table { table-layout: auto; font-size: 11px; }
.compact .browse-table th { padding: 5px 6px; white-space: nowrap; line-height: 1.25; }
.compact .th-content { gap: 3px; }
.compact .th-label { white-space: nowrap; overflow-wrap: normal; }
.compact th:not(.sorted) .th-sort { display: none; }
.compact .browse-table td { padding: 5px 6px; white-space: normal; overflow-wrap: anywhere; }
.compact .browse-table td.numeric-cell { white-space: nowrap; overflow-wrap: normal; }
.compact .browse-table td.nowrap-cell { white-space: nowrap; overflow-wrap: normal; }
.compact .row-actions { gap: 4px; flex-wrap: nowrap; }
.compact .row-actions > * { flex-shrink: 0; }
.compact .num-col { width: 36px; }
.compact .action-col { width: 144px; min-width: 144px; }
.expand-col { width: 36px; text-align: center !important; }
.expand-btn { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border: 1px solid var(--ds-border-light, var(--ds-border)); border-radius: 6px; background: var(--ds-surface-raised); color: var(--ds-text); cursor: pointer; }
.expand-btn:hover { background: var(--ds-surface-inset); }
.expand-btn:focus-visible { outline: 2px solid var(--ds-primary); outline-offset: 2px; }
.browse-table .expanded-row > td { padding: 10px 12px 10px 48px; background: var(--ds-surface); }
.expanded-content { max-width: min(920px, calc(100vw - 140px)); position: sticky; left: 12px; white-space: normal; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
.browse-table th {
  background: var(--ds-primary-dark, #243656);
  color: #fff;
  font-weight: 700;
  padding: 6px 8px;
  text-align: left;
  white-space: nowrap;
  border: 1px solid #1b2d4a;
  border-left-width: 0;
  background-clip: border-box;
  position: sticky;
  top: 0;
  z-index: 2;
  /* Sticky header cells can paint a light seam between narrow columns in
     Chromium. Draw the separator inside each cell so the table underneath
     never shows through. */
  box-shadow: inset -1px 0 #1b2d4a, inset 0 -1px #1b2d4a;
}
.browse-table thead th:first-child { box-shadow: inset 1px 0 #1b2d4a, inset -1px 0 #1b2d4a, inset 0 -1px #1b2d4a; }
.browse-table th:not(.num-col):not(.action-col),
.browse-table td:not(.num-col):not(.action-col):not(.expand-col) {
  width: fit-content;
}
.browse-table th.num-col,
.browse-table th.action-col {
  text-align: center;
}

.browse-table th.sortable {
  cursor: pointer;
  user-select: none;
}
.browse-table th[draggable="true"] { cursor: grab; }
.browse-table th.column-dragging { opacity: .45; }
.browse-table th.column-drop-target { box-shadow: inset 3px 0 0 var(--ds-primary, #3b5998), inset -1px 0 #1b2d4a, inset 0 -1px #1b2d4a; }
.browse-table th.sortable:hover {
  background: #2e4468;
}
.browse-table th.sorted {
  background: #31496f;
}
.th-content {
  display: flex;
  align-items: center;
  gap: 8px;
}
.th-label {
  flex: 1;
  text-align: inherit;
}
.th-controls {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  flex-shrink: 0;
  gap: 2px;
  margin-left: auto;
}
/* Ikon sort di header (dipulihkan — selalu terlihat; samar saat tidak
 * aktif, penuh pada kolom tersortir). */
.th-sort {
  opacity: 0.55;
}
th.sorted .th-sort {
  opacity: 1;
}
.th-filter {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.55);
  cursor: pointer;
  position: relative;
  border-radius: 3px;
}
.th-filter:hover {
  background: rgba(255, 255, 255, 0.15);
  color: #fff;
}
.th-filter.active {
  color: #ffd28a;
}
.th-filter .filter-dot {
  position: absolute;
  top: 1px;
  right: 1px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #e8871e;
}
.tool-btn.active {
  background: #dbe4f3;
  border-color: var(--ds-primary, #3b5998);
  color: var(--ds-primary, #3b5998);
  position: relative;
}
.filter-dot {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #e8871e;
}
.browse-table td {
  padding: 5px 8px;
  border: 1px solid #d7dde5;
  border-top-width: 0;
  border-left-width: 0;
  color: var(--ds-on-surface, #1b2d4a);
  white-space: nowrap;
}
.browse-table tr > :first-child { border-left-width: 1px; }
/* Preserve the original 35px transaction/attendance rows with larger hover buttons. */
.compact-rows .browse-table > tbody > tr:not(.expanded-row) > td:not([colspan]) {
  box-sizing: border-box;
  height: 35px;
  vertical-align: middle;
}
.compact-rows .browse-table > tbody > tr:not(.expanded-row) > td.action-col {
  padding-top: 1px;
  padding-bottom: 1px;
}
/* â”€â”€ Kolom foto â”€â”€
   Thumbnail sengaja kecil (40x30) dan padding sel diperketat supaya baris
   hanya tumbuh ~10px dari baris biasa. Kolom ini diletakkan paling depan di
   view masing-masing supaya tidak perlu scroll horizontal. */
.foto-cell {
  text-align: center !important;
  width: 52px;
  min-width: 52px;
  padding: 2px 6px !important;
}
.foto-thumb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 30px;
  padding: 0;
  border: 1px solid var(--ds-border, #b0b8c4);
  border-radius: 6px;
  background: #fff;
  overflow: hidden;
  cursor: zoom-in;
}
.foto-thumb:hover {
  border-color: var(--ds-primary, #3b5998);
  box-shadow: 0 0 0 2px rgba(59, 89, 152, 0.2);
}
.foto-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.foto-missing {
  display: inline-flex;
  color: #94a3b8;
  cursor: not-allowed;
}
.foto-empty-cell {
  color: #9aa7b8;
}
.browse-table tbody tr:nth-child(even) {
  background: #fff;
}
.browse-table tbody tr:nth-child(odd) {
  background: #eef1f6;
}
.browse-table tbody tr:hover {
  background: var(--ds-primary-lighten-1, #dbe4f3) !important;
}
.num-col {
  text-align: center;
  width: 42px;
  color: #6b7a90;
}
.action-col {
  text-align: center;
  width: 80px;
  min-width: 80px;
  /* Tempel di kanan agar ikon Edit/Hapus selalu terlihat
     walau tabel lebar (mis. Karyawan 10 kolom) dan harus scroll horizontal */
  position: sticky;
  right: 0;
  z-index: 1;
}
thead th.action-col {
  z-index: 3;
  background: var(--ds-primary-dark, #243656);
}
tbody td.action-col {
  background: #fff;
  border-left: 1px solid #b0b8c4;
  box-shadow: -2px 0 5px rgba(15, 26, 46, 0.08);
}
tbody tr.odd td.action-col {
  background: #eef1f6;
}
tbody tr:hover td.action-col {
  background: var(--ds-primary-lighten-1, #dbe4f3) !important;
}
.row-actions {
  display: flex;
  justify-content: center;
  gap: 4px;
}
.paired-actions .action-col {
  width: 80px;
  min-width: 80px;
  max-width: 80px;
  padding-left: 6px;
  padding-right: 6px;
}
.paired-actions .action-col .row-actions {
  justify-content: center;
  align-items: center;
}
.row-btn {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  border-radius: 6px;
}
.row-btn.edit {
  color: var(--ds-primary, #3b5998);
}
.row-btn.print {
  color: #0f766e;
}
.row-btn.del {
  color: #dc2626;
}
.state-cell {
  text-align: center;
  padding: 34px !important;
  color: #6b7a90;
  font-size: 12px;
}
.spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid var(--ds-border, #b0b8c4);
  border-top-color: var(--ds-primary, #3b5998);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
  vertical-align: -2px;
  margin-right: 6px;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.browse-foot {
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border-top: 1px solid var(--ds-border, #b0b8c4);
  background: var(--ds-surface-variant, #e0e4ea);
}
.foot-info {
  font-size: 11px;
  color: #55637a;
}
.pager {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.page-btn {
  width: 26px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--ds-border, #b0b8c4);
  border-radius: 6px;
  background: #fff;
  cursor: pointer;
  color: var(--ds-on-surface, #1b2d4a);
}
.page-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.page-info {
  font-size: 11px;
  color: #55637a;
}
.page-btn.active {
  background: var(--ds-primary, #3b5998);
  border-color: var(--ds-primary, #3b5998);
  color: #fff;
  font-weight: 700;
}
.page-jump {
  display: flex;
  align-items: center;
  gap: 5px;
}
.page-jump input {
  width: 52px;
  height: 24px;
  border: 1px solid var(--ds-border, #b0b8c4);
  border-radius: 6px;
  background: #fff;
  text-align: center;
  color: var(--ds-on-surface, #1b2d4a);
}
</style>
