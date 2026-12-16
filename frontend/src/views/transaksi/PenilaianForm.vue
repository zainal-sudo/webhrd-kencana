<script setup lang="ts">
import { ref, reactive, computed, onMounted, watch } from "vue";
import { useRoute } from "vue-router";
import { useToast } from "vue-toastification";
import BaseForm from "@/components/BaseForm.vue";
import ColumnFilterPopup from "@/components/ColumnFilterPopup.vue";
import MsIcon from "@/components/MsIcon.vue";
import KaryawanLookupTable from "@/components/KaryawanLookupTable.vue";
import { useKaryawanLookup } from "@/composables/useKaryawanLookup";
import { useDialogFocus } from "@/composables/useDialogFocus";
import { useLiveSearch } from "@/composables/useLiveSearch";
import FText from "@/components/fields/FText.vue";
import FDate from "@/components/fields/FDate.vue";
import FSelect from "@/components/fields/FSelect.vue";
import { api as sourceApi, getErrorMessage } from "@/api/axios";
import { useTransactionReset } from "@/composables/useTransactionReset";
import { filterKey } from "@/utils/columnFilter";
import { todaySql } from "@/utils/format";
import type { LookupItem } from "@/types";

/**
 * Form Penilaian 3 Bulan — padanan `ufrmPenilaian3Bulan`.
 *
 * Header: Nomor (PB3.YYYYMM.NNNN otomatis), Tanggal, Pabrik, Tahun,
 * Periode bulan awal–akhir. Grid: NIK (+lookup), Nama, Jabatan, Departemen,
 * Bagian, Nilai (angka), Kriteria (A–E otomatis dari nilai), Keterangan.
 * Tombol "Muat Karyawan" mengisi grid dari karyawan aktif pabrik terpilih.
 * Modul ini tanpa otorisasi tanggal.
 */
interface Baris {
  nik: string;
  nama: string;
  jabatan: string;
  departemen: string;
  bagian: string;
  nilai: string;
  kriteria: string;
  keterangan: string;
}

type SortKey = "nik" | "nama" | "jabatan" | "bagian" | "nilai" | "kriteria" | "keterangan";

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

function kriteriaDariNilai(v: string): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) return "";
  if (n >= 46) return "A";
  if (n >= 36) return "B";
  if (n >= 26) return "C";
  if (n >= 16) return "D";
  return "E";
}

// Each cached form owns its initial route, including the document ID.
const route = { ...useRoute(), query: { ...useRoute().query }, params: { ...useRoute().params } };
const toast = useToast();
const karyawanLookup = useKaryawanLookup("/transaksi/penilaian-3-bulan/karyawan");

const nomorEdit = computed(() => String(route.query.id ?? ""));
const isEdit = computed(() => !!nomorEdit.value);

const values = reactive<Record<string, any>>({
  nomor: "",
  tanggal: todaySql(),
  pabrik: "",
  tahun: String(new Date().getFullYear()),
  periode: 1,
  periode2: 3,
});

const baris = ref<Baris[]>([{ nik: "", nama: "", jabatan: "", departemen: "", bagian: "", nilai: "", kriteria: "", keterangan: "" }]);
const memuat = ref(false);
const memuatKaryawan = ref(false);

const pabrikOptions = ref<{ label: string; value: string | number }[]>([]);

const cariOpen = ref(false);
const cariBaris = ref(-1);
const cariLoading = ref(false);
const kataCari = ref("");

const GRID_COLS: { key: SortKey; label: string; width?: string }[] = [
  { key: "nik", label: "NIK" },
  { key: "nama", label: "Nama" },
  { key: "jabatan", label: "Jabatan" },
  { key: "bagian", label: "Bagian" },
  { key: "nilai", label: "Nilai", width: "86px" },
  { key: "kriteria", label: "Krit.", width: "74px" },
  { key: "keterangan", label: "Keterangan" },
];

const filterSets = reactive<Record<string, string[]>>({});
const openFilterKey = ref<SortKey | null>(null);
const filterAnchor = ref<HTMLElement | null>(null);
const sortKey = ref<SortKey | "">("");
const sortDir = ref<"asc" | "desc">("asc");
const activeRowIdx = ref<number | null>(null);
const gridBodyRef = ref<HTMLTableSectionElement | null>(null);

const adaFilterAktif = computed(
  () => Object.keys(filterSets).length > 0 || !!sortKey.value
);

function isFilterActive(key: SortKey): boolean {
  return (filterSets[key]?.length ?? 0) > 0;
}

function resetFilter() {
  for (const k of Object.keys(filterSets)) delete filterSets[k];
  openFilterKey.value = null;
  filterAnchor.value = null;
  sortKey.value = "";
  sortDir.value = "asc";
}

function toggleSort(key: SortKey) {
  if (sortKey.value !== key) {
    sortKey.value = key;
    sortDir.value = "asc";
  } else if (sortDir.value === "asc") {
    sortDir.value = "desc";
  } else {
    sortKey.value = "";
    sortDir.value = "asc";
  }
}

function sortIcon(key: SortKey): string {
  if (sortKey.value !== key) return "unfold_more";
  return sortDir.value === "asc" ? "arrow_upward" : "arrow_downward";
}

function toggleFilterPopup(key: SortKey, e: MouseEvent) {
  if (openFilterKey.value === key) {
    openFilterKey.value = null;
    filterAnchor.value = null;
    return;
  }
  filterAnchor.value = e.currentTarget as HTMLElement;
  openFilterKey.value = key;
}

function applyColumnFilter(key: SortKey, values: string[]) {
  if (!values.length) delete filterSets[key];
  else filterSets[key] = values;
  openFilterKey.value = null;
  filterAnchor.value = null;
}

function cocokFilter(item: Baris, idx: number, excludeKey?: SortKey): boolean {
  if (idx === activeRowIdx.value) return true;
  for (const [k, selected] of Object.entries(filterSets)) {
    if (k === excludeKey || !selected?.length) continue;
    const raw = String(item[k as SortKey] ?? "").trim();
    if (!selected.includes(filterKey(raw))) return false;
  }
  return true;
}

async function fetchDistinct(key: SortKey): Promise<(string | number | null)[]> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < baris.value.length; i++) {
    const item = baris.value[i];
    if (!cocokFilter(item, i, key)) continue;
    const raw = String(item[key] ?? "").trim();
    if (!seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  out.sort((a, b) => {
    if (a === "" && b === "") return 0;
    if (a === "") return 1;
    if (b === "") return -1;
    if (key === "nilai") {
      const na = Number(a.replace(",", "."));
      const nb = Number(b.replace(",", "."));
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    }
    return a.localeCompare(b, "id", { numeric: true, sensitivity: "base" });
  });
  return out;
}

const barisTampil = computed(() => {
  const rows = baris.value
    .map((item, idx) => ({ item, idx }))
    .filter(({ item, idx }) => cocokFilter(item, idx));

  if (sortKey.value) {
    const k = sortKey.value;
    const dir = sortDir.value === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      if (k === "nilai") {
        const sa = String(a.item.nilai ?? "").trim();
        const sb = String(b.item.nilai ?? "").trim();
        const na = sa === "" ? NaN : Number(sa.replace(",", "."));
        const nb = sb === "" ? NaN : Number(sb.replace(",", "."));
        const aKosong = !Number.isFinite(na);
        const bKosong = !Number.isFinite(nb);
        if (aKosong && bKosong) return a.idx - b.idx;
        if (aKosong) return 1;
        if (bKosong) return -1;
        return (na - nb) * dir;
      }
      const cmp = String(a.item[k] || "").localeCompare(String(b.item[k] || ""), "id", { numeric: true, sensitivity: "base" });
      return cmp !== 0 ? cmp * dir : a.idx - b.idx;
    });
  }
  return rows;
});

let editingInput: HTMLInputElement | null = null;

function fokusSel(col: "nilai" | "keterangan", visibleIdx: number) {
  if (visibleIdx < 0 || visibleIdx >= barisTampil.value.length) return;
  const el = gridBodyRef.value?.querySelector<HTMLInputElement>(
    `input[data-grid-col="${col}"][data-visible-row="${visibleIdx}"]`
  );
  if (el) {
    editingInput = null;
    el.focus();
    el.select();
  }
}

function onGridBlur(rowIdx: number, e: FocusEvent) {
  if (activeRowIdx.value === rowIdx) activeRowIdx.value = null;
  if (editingInput === e.currentTarget) editingInput = null;
}

function onGridKeydown(col: "nilai" | "keterangan", visibleIdx: number, e: KeyboardEvent) {
  if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
  const input = e.currentTarget as HTMLInputElement;
  if (e.key === "F2") {
    e.preventDefault();
    editingInput = input;
    return;
  }
  if (e.key === "Escape" && editingInput === input) {
    e.preventDefault();
    editingInput = null;
    input.select();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    fokusSel(col, visibleIdx + (e.shiftKey ? -1 : 1));
    return;
  }
  if (e.shiftKey || editingInput === input) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    fokusSel(col, visibleIdx + (e.key === "ArrowDown" ? 1 : -1));
  } else if (e.key === "ArrowRight" && col === "nilai") {
    e.preventDefault();
    fokusSel("keterangan", visibleIdx);
  } else if (e.key === "ArrowLeft" && col === "keterangan") {
    e.preventDefault();
    fokusSel("nilai", visibleIdx);
  }
}

const resetState = useTransactionReset({ values, baris }, {
  isEdit: () => isEdit.value,
  blocked: () => memuat.value || memuatKaryawan.value || cariLoading.value || karyawanLookup.loading,
  afterRestore: () => {
    cariOpen.value = false;
    cariBaris.value = -1;
    kataCari.value = "";
    activeRowIdx.value = null;
    editingInput = null;
    resetFilter();
    karyawanLookup.clear();
  },
});
const api = resetState.trackApi(sourceApi);

async function muatLookup() {
  try {
    const { data } = await api.get("/master/lookup");
    const d = data.data || {};
    pabrikOptions.value = ((d.pabrik || []) as LookupItem[]).map((r) => ({
      label: `${r.Kode} - ${r.Nama}`,
      value: String(r.Kode),
    }));
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat opsi pabrik"));
  }
}

async function muatNomor() {
  if (resetState.restoring.value) return;
  if (isEdit.value) return;
  try {
    const { data } = await api.get("/transaksi/penilaian-3-bulan/nomor", { params: { tanggal: values.tanggal } });
    values.nomor = data.data?.nomor || "";
  } catch {
    /* abaikan */
  }
}

async function muatEdit() {
  if (!isEdit.value) return;
  memuat.value = true;
  try {
    const { data } = await api.get("/transaksi/penilaian-3-bulan/form", { params: { nomor: nomorEdit.value } });
    const d = data.data;
    Object.assign(values, {
      nomor: d.nomor, tanggal: String(d.tanggal).slice(0, 10), pabrik: d.pabrik || "",
      tahun: String(d.tahun ?? new Date().getFullYear()), periode: d.periode ?? 1, periode2: d.periode2 ?? 3,
    });
    baris.value = (d.detail || []).map((r: any) => ({
      nik: r.nik, nama: r.nama || "", jabatan: r.jabatan || "", departemen: r.departemen || "",
      bagian: r.bagian || "", nilai: String(r.nilai ?? ""), kriteria: r.kriteria || "", keterangan: r.keterangan || "",
    }));
    if (!baris.value.length) tambahBaris();
    resetState.capture();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat data"));
  } finally {
    memuat.value = false;
  }
}

async function muatKaryawanBtn() {
  if (!values.pabrik) {
    toast.error("Pabrik wajib dipilih dulu");
    return;
  }
  memuatKaryawan.value = true;
  try {
    const { data } = await api.get("/transaksi/penilaian-3-bulan/muat-karyawan", { params: { pabrik: values.pabrik } });
    const rows = data.data || [];
    if (!rows.length) {
      toast.error("Tidak ada karyawan aktif untuk pabrik ini");
      return;
    }
    baris.value = rows.map((r: any) => ({
      nik: r.nik, nama: r.nama || "", jabatan: r.jabatan || "", departemen: r.departemen || "",
      bagian: r.bagian || "", nilai: "", kriteria: "", keterangan: "",
    }));
    toast.success(`${rows.length} karyawan dimuat ke grid`);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat karyawan"));
  } finally {
    memuatKaryawan.value = false;
  }
}

function tambahBaris() {
  if (Object.keys(filterSets).length > 0) {
    for (const k of Object.keys(filterSets)) delete filterSets[k];
  }
  baris.value.push({ nik: "", nama: "", jabatan: "", departemen: "", bagian: "", nilai: "", kriteria: "", keterangan: "" });
}

function hapusBaris(i: number) {
  activeRowIdx.value = null;
  if (baris.value.length <= 1) {
    baris.value[0] = { nik: "", nama: "", jabatan: "", departemen: "", bagian: "", nilai: "", kriteria: "", keterangan: "" };
    return;
  }
  baris.value.splice(i, 1);
}

function onNilai(i: number) {
  baris.value[i].kriteria = kriteriaDariNilai(baris.value[i].nilai);
}

function bukaCari(i: number) {
  cariBaris.value = i;
  kataCari.value = baris.value[i]?.nik || "";
  cariOpen.value = true;
  cariNik();
}

async function cariNik() {
  cariLoading.value = true;
  try {
    await karyawanLookup.search(kataCari.value, { pabrik: values.pabrik });
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal mencari karyawan"));
  } finally {
    cariLoading.value = false;
  }
}

function pilihKaryawan(row: Record<string, any>) {
  if (cariBaris.value < 0) return;
  const nik = String(row.Nik ?? "");
  if (baris.value.some((b, i) => i !== cariBaris.value && b.nik === nik)) {
    toast.error("Karyawan ini sudah dimasukkan pada baris lain");
    return;
  }
  Object.assign(baris.value[cariBaris.value], { nik, nama: row.Nama || "", jabatan: row.Jabatan || "", bagian: row.Bagian || "" });
  cariOpen.value = false;
}

async function simpan(): Promise<string> {
  const terisi = baris.value.filter((b) => String(b.nik || "").trim());
  if (!values.tanggal) throw new Error("Tanggal wajib diisi");
  if (!values.pabrik) throw new Error("Pabrik wajib dipilih");
  if (!terisi.length) throw new Error("Minimal satu karyawan harus dimasukkan");

  const detail = terisi.map((b) => {
    const raw = String(b.nilai ?? "").trim();
    let nilai: number | null = null;
    if (raw !== "") {
      const parsed = Number(raw.replace(",", "."));
      if (!Number.isFinite(parsed)) throw new Error(`Nilai ${b.nik} harus berupa angka`);
      nilai = parsed;
    }
    return {
      nik: String(b.nik).trim(),
      jabatan: b.jabatan || "",
      bagian: b.bagian || "",
      nilai,
      keterangan: b.keterangan || "",
    };
  });

  const body: Record<string, any> = {
    tanggal: String(values.tanggal).slice(0, 10),
    pabrik: values.pabrik,
    tahun: parseInt(String(values.tahun), 10),
    periode: Number(values.periode),
    periode2: Number(values.periode2),
    detail,
  };
  if (isEdit.value) body.nomor = nomorEdit.value;

  try {
    const { data } = isEdit.value
      ? await api.put("/transaksi/penilaian-3-bulan", body)
      : await api.post("/transaksi/penilaian-3-bulan", body);
    return `${data.message} — ${data.data?.jumlah || terisi.length} karyawan`;
  } catch (e) {
    throw new Error(getErrorMessage(e));
  }
}

onMounted(async () => {
  await muatLookup();
  await muatEdit();
  if (!isEdit.value) await muatNomor();
  await resetState.initialize();
});

watch(
  () => values.tanggal,
  () => {
    if (!isEdit.value) muatNomor();
  }
);
const liveSearch = useLiveSearch(cariNik, { enabled: () => cariOpen.value, invalidate: () => karyawanLookup.invalidate() });
// Fokuskan kotak pencarian saat dialog dibuka — bisa langsung ketik tanpa klik dulu.
const cariInput = useDialogFocus(() => cariOpen.value);
</script>

<template>
  <BaseForm
    :title="isEdit ? `Ubah Penilaian ${nomorEdit}` : 'Tambah Penilaian 3 Bulan'"
    subtitle="Nomor PB3.YYYYMM.NNNN dibuat otomatis per bulan — kriteria A–E dari nilai"
    icon="reviews"
    :crumbs="[{ label: 'Penilaian 3 Bulan', path: '/transaksi/penilaian-3-bulan' }, { label: isEdit ? 'Ubah' : 'Tambah' }]"
    :save-fn="simpan"
    :reset-fn="resetState.reset"
    :reset-disabled="resetState.disabled.value"
    return-path="/transaksi/penilaian-3-bulan"
    new-form-path="/transaksi/penilaian-3-bulan/form" transaction-module="frmPenilaian3Bulan"
    save-label="Simpan Penilaian"
  >
    <template #form-content>
      <div v-if="memuat" class="loading">Memuat data...</div>
      <template v-else>
        <fieldset class="fs">
          <legend>Dokumen</legend>
          <div class="grid">
            <FText v-model="values.nomor" label="Nomor" disabled placeholder="Otomatis" />
            <FDate v-model="values.tanggal" label="Tanggal" required />
            <FSelect v-model="values.pabrik" label="Pabrik" required searchable :options="pabrikOptions" />
            <FText v-model="values.tahun" label="Tahun" required type="number" />
            <FSelect
              v-model="values.periode"
              label="Periode Bulan Awal"
              searchable
              :options="BULAN.map((b, i) => ({ label: `${i + 1} - ${b}`, value: i + 1 }))"
            />
            <FSelect
              v-model="values.periode2"
              label="Periode Bulan Akhir"
              searchable
              :options="BULAN.map((b, i) => ({ label: `${i + 1} - ${b}`, value: i + 1 }))"
            />
          </div>
          <div class="aksi-row">
            <button class="btn-mini btn-load" type="button" :disabled="memuatKaryawan" @click="muatKaryawanBtn">
              <svg
                class="load-svg"
                :class="{ spinning: memuatKaryawan }"
                viewBox="0 0 24 24"
                width="15"
                height="15"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
                <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                <path d="M16 16h5v5" />
              </svg>
              <span>{{ memuatKaryawan ? "Memuat..." : "Muat Karyawan Pabrik" }}</span>
            </button>
          </div>
          <p class="note">Kriteria: ≥46 A, ≥36 B, ≥26 C, ≥16 D, &lt;16 E (dihitung otomatis dari nilai).</p>
        </fieldset>

        <fieldset class="fs">
          <legend>Nilai Karyawan ({{ baris.filter((b) => b.nik).length }} orang)</legend>
          <table class="grid-tbl">
            <thead>
              <tr>
                <th class="ctr-th" style="width: 34px">No</th>
                <th
                  v-for="col in GRID_COLS"
                  :key="col.key"
                  class="sortable"
                  :class="{ sorted: sortKey === col.key }"
                  :style="col.width ? { width: col.width } : undefined"
                  title="Klik untuk mengurutkan"
                  @click="toggleSort(col.key)"
                >
                  <div class="th-content">
                    <span class="th-label">{{ col.label }}</span>
                    <span class="th-controls">
                      <MsIcon :name="sortIcon(col.key)" :size="13" className="th-sort" />
                      <button
                        class="th-filter"
                        type="button"
                        :class="{ active: isFilterActive(col.key) || openFilterKey === col.key }"
                        :title="`Filter ${col.label}`"
                        :aria-label="`Filter ${col.label}`"
                        @click.stop="toggleFilterPopup(col.key, $event)"
                      >
                        <MsIcon :name="isFilterActive(col.key) ? 'filter_alt' : 'filter_list'" :size="13" />
                        <span v-if="isFilterActive(col.key)" class="filter-dot"></span>
                      </button>
                    </span>
                  </div>
                  <ColumnFilterPopup
                    v-if="openFilterKey === col.key && filterAnchor"
                    :anchor="filterAnchor"
                    :col-label="col.label"
                    combine-blank-values
                    :selected="filterSets[col.key] || []"
                    :fetch-values="() => fetchDistinct(col.key)"
                    @apply="(vals) => applyColumnFilter(col.key, vals)"
                    @close="openFilterKey = null"
                    @click.stop
                  />
                </th>
                <th class="ctr-th" style="width: 50px">Aksi</th>
              </tr>
            </thead>
            <tbody ref="gridBodyRef">
              <tr v-if="!barisTampil.length">
                <td colspan="9" class="empty-grid">Tidak ada baris yang cocok dengan filter.</td>
              </tr>
              <tr v-for="(row, visIdx) in barisTampil" :key="row.idx">
                <td class="ctr">{{ visIdx + 1 }}</td>
                <td>
                  <div class="nik-sel">
                    <input v-model="row.item.nik" placeholder="NIK" />
                    <button class="btn-nik-cari" type="button" title="Cari karyawan" aria-label="Cari karyawan" @click="bukaCari(row.idx)">
                      <svg class="cari-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="11" cy="11" r="7" />
                        <path d="m20 20-3.5-3.5" />
                      </svg>
                    </button>
                  </div>
                </td>
                <td><input v-model="row.item.nama" placeholder="Nama" /></td>
                <td><input v-model="row.item.jabatan" placeholder="Jabatan" /></td>
                <td><input v-model="row.item.bagian" placeholder="Bagian" /></td>
                <td>
                  <input
                    v-model="row.item.nilai"
                    placeholder="0"
                    data-grid-col="nilai"
                    :data-visible-row="visIdx"
                    @input="onNilai(row.idx)"
                    @focus="activeRowIdx = row.idx"
                    @blur="onGridBlur(row.idx, $event)"
                    @keydown="onGridKeydown('nilai', visIdx, $event)"
                  />
                </td>
                <td class="ctr"><b>{{ row.item.kriteria }}</b></td>
                <td>
                  <input
                    v-model="row.item.keterangan"
                    placeholder="Keterangan"
                    data-grid-col="keterangan"
                    :data-visible-row="visIdx"
                    @focus="activeRowIdx = row.idx"
                    @blur="onGridBlur(row.idx, $event)"
                    @keydown="onGridKeydown('keterangan', visIdx, $event)"
                  />
                </td>
                <td class="ctr"><button class="btn-mini del" type="button" title="Hapus baris" aria-label="Hapus baris" @click="hapusBaris(row.idx)"><MsIcon name="close" :size="20" /></button></td>
              </tr>
            </tbody>
          </table>
          <div class="aksi-row">
            <button class="btn-mini" type="button" @click="tambahBaris">+ Tambah baris</button>
            <button v-if="adaFilterAktif" class="btn-mini" type="button" @click="resetFilter">Reset Filter / Sort</button>
            <span class="gf-info">
              <template v-if="adaFilterAktif">Tampil {{ barisTampil.length }} / {{ baris.length }} baris · </template>
              Keyboard: <b>Enter / ↓</b> baris berikutnya, <b>Shift+Enter / ↑</b> baris sebelumnya, <b>← / →</b> Nilai ↔ Keterangan, <b>F2</b> edit teks
            </span>
          </div>
        </fieldset>
      </template>
    </template>
  </BaseForm>

  <v-dialog v-model="cariOpen" max-width="760" scrollable>
    <v-card rounded="false">
      <v-card-title class="dlg-head">
        <span>Cari Karyawan</span>
        <v-btn icon="close" size="small" variant="text" @click="cariOpen = false" />
      </v-card-title>
      <v-card-text class="dlg-body">
        <div class="cari-bar">
          <input ref="cariInput" v-model="kataCari" placeholder="NIK / nama / jabatan / bagian / pabrik..." @input="liveSearch.schedule" @keyup.enter="liveSearch.run" />
          <button class="btn-mini primary" type="button" :disabled="cariLoading" @click="liveSearch.run">
            {{ cariLoading ? "Mencari..." : "Cari" }}
          </button>
        </div>
        <KaryawanLookupTable :lookup="karyawanLookup" :columns="['Nik','Nama','Jabatan','Bagian','Pabrik','Status']" @select="pilihKaryawan" />
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.fs { border: 1px solid var(--ds-border, #b0b8c4); background: #fff; padding: 10px 12px 14px; margin-bottom: 12px; }
.fs > legend { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; color: var(--ds-primary, #3b5998); padding: 0 6px; }
.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 14px; }
.note { font-size: 12px; color: #7a5b16; margin: 8px 0 0; }
.aksi-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
.btn-mini { height: 26px; padding: 0 10px; border: 1px solid var(--ds-border, #b0b8c4); background: #fff; font-family: "Plus Jakarta Sans", sans-serif; font-size: 11px; font-weight: 700; cursor: pointer; color: var(--ds-on-surface, #1b2d4a); }
.btn-mini.btn-load { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 8px; transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease, transform 0.12s ease, box-shadow 0.18s ease; }
.btn-mini.btn-load:hover:not(:disabled) { background: #f2f5fb; border-color: var(--ds-primary-200, #9aaad0); color: var(--ds-primary, #3b5998); box-shadow: 0 0 0 3px rgb(59 89 152 / 7%), 0 2px 10px rgb(59 89 152 / 6%); }
.btn-mini.btn-load:active:not(:disabled) { transform: translateY(1px) scale(0.98); background: var(--ds-primary-100, #d8e2f3); box-shadow: none; }
.load-svg { flex-shrink: 0; transition: transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1); }
.btn-mini.btn-load:hover:not(:disabled) .load-svg { transform: rotate(180deg); }
.btn-mini.btn-load:active:not(:disabled) .load-svg { transform: rotate(220deg) scale(0.92); }
.load-svg.spinning { animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.btn-mini.primary { background: var(--ds-primary, #3b5998); border-color: var(--ds-primary-dark, #2c4472); color: #fff; }
.btn-mini.del { color: #dc2626; }
.btn-mini:disabled { opacity: 0.6; cursor: not-allowed; }
.loading { padding: 24px; text-align: center; font-size: 12px; color: #6b7a90; }
table.grid-tbl { width: 100%; border-collapse: collapse; font-size: 11px; }
table.grid-tbl th { background: var(--ds-surface-variant, #e0e4ea); color: var(--ds-on-surface, #1b2d4a); border: 1px solid var(--ds-border, #b0b8c4); padding: 5px 6px; text-align: left; font-weight: 800; white-space: nowrap; }
table.grid-tbl th.ctr-th { text-align: center; }
table.grid-tbl th.sortable { cursor: pointer; user-select: none; transition: background-color 0.12s ease; }
table.grid-tbl th.sortable:hover { background: var(--ds-primary-50, #e8edf5); color: var(--ds-primary, #3b5998); }
table.grid-tbl th.sorted { background: var(--ds-primary-50, #e8edf5); color: var(--ds-primary, #3b5998); }
.th-content { display: flex; align-items: center; gap: 6px; }
.th-label { flex: 1; text-align: inherit; }
.th-controls { display: inline-flex; align-items: center; justify-content: flex-end; flex-shrink: 0; gap: 2px; margin-left: auto; }
.th-sort { opacity: 0.55; }
th.sorted .th-sort { opacity: 1; color: var(--ds-primary, #3b5998); }
.th-filter { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border: none; background: transparent; color: #5a6a7e; cursor: pointer; position: relative; border-radius: 3px; }
.th-filter:hover { background: rgb(59 89 152 / 12%); color: var(--ds-primary, #3b5998); }
.th-filter.active { color: var(--ds-primary, #3b5998); }
.th-filter .filter-dot { position: absolute; top: 1px; right: 1px; width: 6px; height: 6px; border-radius: 50%; background: #e8871e; }
table.grid-tbl td { border: 1px solid #d5dbe3; padding: 2px; }
table.grid-tbl td.ctr { text-align: center; }
table.grid-tbl td.empty-grid { text-align: center; color: #6b7a90; padding: 14px; font-style: italic; }
table.grid-tbl input { width: 100%; border: 1px solid transparent; padding: 4px 6px; font-size: 11px; font-family: "Plus Jakarta Sans", sans-serif; }
table.grid-tbl input:focus { border-color: var(--ds-primary, #3b5998); outline: none; background: var(--ds-primary-50, #eef3fb); }
.gf-info { margin-left: auto; font-size: 11px; color: #5a6a7e; }
.nik-sel { display: flex; align-items: center; gap: 3px; }
.btn-nik-cari { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 26px; height: 26px; padding: 0; border: 1px solid var(--ds-border-light, #c4cad3); border-radius: 6px; background: #fff; color: #5a6a7e; cursor: pointer; transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.12s ease, box-shadow 0.16s ease; }
.btn-nik-cari:hover { background: #f2f5fb; border-color: var(--ds-primary-200, #9aaad0); color: var(--ds-primary, #3b5998); box-shadow: 0 0 0 3px rgb(59 89 152 / 7%), 0 2px 8px rgb(59 89 152 / 6%); }
.btn-nik-cari:active { transform: scale(0.92); background: var(--ds-primary-100, #d8e2f3); box-shadow: none; }
.cari-svg { transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1); }
.btn-nik-cari:hover .cari-svg { transform: scale(1.12) rotate(-8deg); }
.dlg-head { display: flex; justify-content: space-between; align-items: center; font-size: 13px; font-weight: 800; padding: 8px 12px; background: var(--ds-surface-variant, #e0e4ea); }
.dlg-body { background: #fff; padding: 12px 14px; }
.cari-bar { display: flex; gap: 6px; margin-bottom: 10px; }
.cari-bar input { flex: 1; height: 28px; border: 1px solid var(--ds-border, #b0b8c4); padding: 0 8px; font-size: 12px; font-family: "Plus Jakarta Sans", sans-serif; }
table.mini { width: 100%; border-collapse: collapse; font-size: 11px; }
table.mini th { background: var(--ds-surface-variant, #e0e4ea); border: 1px solid var(--ds-border, #b0b8c4); padding: 5px 7px; text-align: left; font-weight: 800; }
table.mini td { border: 1px solid #d5dbe3; padding: 4px 7px; }
table.mini tr.klik:hover { background: var(--ds-primary-lighten-1, #dbe4f3); cursor: pointer; }
table.mini .empty { text-align: center; color: #8995a6; padding: 10px; }
</style>
