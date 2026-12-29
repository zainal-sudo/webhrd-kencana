<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseBrowse from "@/components/BaseBrowse.vue";
import PengajuanMobileDetail from "@/components/PengajuanMobileDetail.vue";
import type { BrowseColumn } from "@/types";

import { useAuthStore } from "@/stores/authStore";

/**
 * Monitor/approval pengajuan ijin/lembur dari aplikasi karyawan.
 *
 * `mode="monitor"` (default) READ-ONLY: menampilkan tiket, tahapan approval,
 * daftar karyawan, dan lampiran (setelah Manager setuju).
 * `mode="approval"` dipakai halaman Approval Final HRD: default status
 * `menunggu_hrd`, tetapi bisa memilih status lain untuk monitor/read-only.
 * Tombol Setujui/Tolak hanya tampil bila user punya hak edit `frmApprovalHrd`.
 */
const props = withDefaults(
  defineProps<{
    jenis: "ijin" | "lembur";
    mode?: "monitor" | "approval";
    fixedStatus?: string;
    defaultStatus?: string;
    sectionTitle?: string;
    sectionSubtitle?: string;
    showPeriod?: boolean;
  }>(),
  { mode: "monitor", showPeriod: undefined }
);

const emit = defineEmits<{ (e: "approved"): void }>();
const auth = useAuthStore();
const browse = ref<InstanceType<typeof BaseBrowse> | null>(null);
const defaultStart = computed(() => {
  const d = new Date();
  d.setMonth(d.getMonth() - 6);
  d.setDate(1);
  return d.toISOString().slice(0, 10);
});
const defaultEnd = computed(() => {
  const d = new Date();
  d.setDate(d.getDate() + 90);
  return d.toISOString().slice(0, 10);
});

const isIjin = computed(() => props.jenis === "ijin");
const isApproval = computed(() => props.mode === "approval");
const statusFilter = ref(props.fixedStatus || props.defaultStatus || "menunggu_hrd");
const hasFixedStatus = computed(() => !!props.fixedStatus);
const isRiwayatNik = computed(() => statusFilter.value === "riwayat_nik");
const usePeriod = computed(() => props.showPeriod ?? !isApproval.value);

watch(() => props.jenis, () => {
  browse.value?.refresh();
});
watch(() => props.fixedStatus, (v) => {
  if (v) statusFilter.value = v;
});
const bolehApprove = computed(() => isApproval.value && auth.can("frmApprovalHrd", "edit"));

const endpoint = computed(() =>
  isApproval.value
    ? `/transaksi/approval-hrd/${props.jenis}`
    : `/transaksi/pengajuan-mobile/${props.jenis}`
);

const title = computed(() => {
  if (props.sectionTitle) return props.sectionTitle;
  if (isApproval.value) return isIjin.value ? "SIP Approval — Ijin" : "SIP Approval — Lembur";
  return isIjin.value ? "Pengajuan Ijin — Aplikasi Karyawan" : "Pengajuan Lembur — Aplikasi Karyawan";
});

const subtitle = computed(() => {
  if (props.sectionSubtitle) return props.sectionSubtitle;
  if (!isApproval.value) return "Monitor pengajuan dari aplikasi karyawan. Read-only: approval tetap diproses di aplikasi.";
  if (statusFilter.value === "menunggu_hrd") return "Antrian HRD: tiket yang sudah disetujui Atasan dan Manager. Keputusan HRD disimpan oleh HRIS ke DB lokal.";
  if (statusFilter.value === "riwayat") return "Riwayat pengajuan yang sudah diputus HRD.";
  if (statusFilter.value === "semua") return "Pantau seluruh proses pengajuan karyawan. Baris Menunggu HRD tampil di paling atas; HRD dapat mengubah data atau memproses langsung.";
  return "Monitor pengajuan aplikasi berdasarkan status terpilih. HRD dapat mengubah data atau memproses langsung tiket yang belum final.";
});

const extraQuery = computed(() => {
  if (!isApproval.value) return undefined;
  if (statusFilter.value === "semua") return { status: "semua" };
  return { status: statusFilter.value || "menunggu_hrd" };
});

function onStatusChange() {
  nextTick(() => browse.value?.refresh({ resetPage: true }));
}

const columns = computed<BrowseColumn[]>(() => {
  if (isRiwayatNik.value) {
    return isIjin.value
      ? [
          { key: "Status_Label", label: "Status", width: "110px" },
          { key: "Tiket", label: "Tiket", width: "155px" },
          { key: "Tanggal", label: "Tanggal Ijin", type: "date", width: "105px" },
          { key: "Jenis_Ijin", label: "Jenis", width: "120px" },
          { key: "Nik", label: "NIK", width: "105px" },
          { key: "Nama", label: "Nama" },
          { key: "Pabrik", label: "Pabrik", width: "75px" },
          { key: "Departemen", label: "Departemen", width: "145px" },
          { key: "Alasan_HRD", label: "Alasan" },
          { key: "Pada_HRD", label: "Diputus Pada", type: "datetime", width: "140px" },
        ]
      : [
          { key: "Status_Label", label: "Status", width: "110px" },
          { key: "Tiket", label: "Tiket", width: "155px" },
          { key: "Tanggal", label: "Tanggal Lembur", type: "date", width: "110px" },
          { key: "Nik", label: "NIK", width: "105px" },
          { key: "Nama", label: "Nama" },
          { key: "Pabrik", label: "Pabrik", width: "75px" },
          { key: "Departemen", label: "Departemen", width: "145px" },
          { key: "Bagian", label: "Bagian", width: "120px" },
          { key: "Jenis_Kerja", label: "Jenis Kerja" },
          { key: "Panggilan", label: "Jenis Lembur", width: "140px" },
          { key: "Alasan_HRD", label: "Alasan" },
          { key: "Pada_HRD", label: "Diputus Pada", type: "datetime", width: "140px" },
        ];
  }
  return isIjin.value
    ? [
        { key: "Status_Label", label: "Status", width: "135px" },
        { key: "Tiket", label: "Tiket", width: "155px" },
        { key: "Tanggal", label: "Tanggal Ijin", type: "date", width: "105px" },
        { key: "Jenis_Ijin", label: "Jenis", width: "120px" },
        { key: "Nik", label: "NIK Pengaju", width: "115px" },
        { key: "Nama", label: "Nama Pengaju" },
        { key: "Pabrik", label: "Pabrik", width: "75px" },
        { key: "Departemen", label: "Departemen", width: "145px" },
        { key: "Alasan", label: "Alasan" },
        { key: "Jml_Nik", label: "Jml. Karyawan", width: "120px", align: "right", filterValueType: "number" },
        { key: "Lampiran", label: "Lampiran", width: "95px" },
      ]
    : [
        { key: "Status_Label", label: "Status", width: "135px" },
        { key: "Tiket", label: "Tiket", width: "165px" },
        { key: "Tanggal", label: "Tanggal Lembur", type: "date", width: "110px" },
        { key: "Nik", label: "NIK Pengaju", width: "115px" },
        { key: "Nama", label: "Nama Pengaju" },
        { key: "Pabrik", label: "Pabrik", width: "75px" },
        { key: "Departemen", label: "Departemen", width: "145px" },
        { key: "Jenis_Kerja", label: "Jenis Kerja" },
        { key: "Panggilan", label: "Jenis Lembur", width: "140px" },
        { key: "Jml_Nik", label: "Jml. Karyawan", width: "120px", align: "right", filterValueType: "number" },
        { key: "Jml_Baris", label: "Jml. Jadwal", width: "100px", align: "right", filterValueType: "number" },
      ];
});

const OPSI_STATUS_FILTER = [
  { title: "Semua Aktif", value: "semua" },
  { title: "Menunggu HRD", value: "menunggu_hrd" },
  { title: "Tanpa Atasan", value: "tanpa_atasan" },
  { title: "Menunggu Manager", value: "menunggu_manager" },
  { title: "Menunggu Atasan", value: "menunggu_atasan" },
];

function kelasStatus(status: string, tanpaAtasan?: boolean): string {
  if (tanpaAtasan) return "tanpa-atasan";
  if (status === "diterima") return "ok";
  if (status === "ditolak") return "no";
  if (status === "dibatalkan") return "neutral";
  if (status === "menunggu_hrd") return "hrd";
  if (status === "menunggu_manager") return "manager";
  if (status === "menunggu_atasan") return "atasan";
  if (status === "sebagian") return "part";
  return "wait";
}

function teksLampiran(row: Record<string, any>): string {
  if (row?.Lampiran === "Ada" || row?.Lampiran === "Tidak Ada") return row.Lampiran;
  return Number(row?.Jml_Lampiran) > 0 ? "Ada" : "Tidak Ada";
}

function kelasBaris(row: Record<string, any>): string | undefined {
  if (isRiwayatNik.value) return undefined;
  if (row?.Tanpa_Atasan) return "row-tanpa-atasan";
  const st = String(row?.Status || "");
  if (st === "menunggu_hrd") return "row-menunggu-hrd";
  if (st === "menunggu_manager") return "row-menunggu-manager";
  if (st === "menunggu_atasan") return "row-menunggu-atasan";
  return undefined;
}

function setelahApproval(payload?: { tiketSelesai?: boolean }) {
  browse.value?.refresh({ keepExpanded: !payload?.tiketSelesai });
  emit("approved");
}

defineExpose({
  refresh: () => browse.value?.refresh(),
  hasExpanded: () => Boolean(browse.value?.hasExpanded?.()),
});
</script>

<template>
  <BaseBrowse
    ref="browse"
    :module-title="title"
    :module-subtitle="subtitle"
    :endpoint="endpoint"
    :columns="columns"
    :primary-key="isRiwayatNik ? 'Id' : 'Tiket'"
    :show-actions="false"
    :exportable="false"
    :has-period="usePeriod"
    :default-start="usePeriod ? defaultStart : undefined"
    :default-end="usePeriod ? defaultEnd : undefined"
    :per-page="25"
    expandable
    expand-label="Detail pengajuan"
    search-placeholder="Cari tiket / NIK / nama..."
    :extra-query="extraQuery"
    :row-class="isRiwayatNik ? undefined : kelasBaris"
  >
    <template v-if="isApproval" #module-icon>
      <img src="/img/sip.png" alt="Logo SIP" width="28" height="28" class="sip-title-logo" />
    </template>

    <template v-if="isApproval && !hasFixedStatus" #toolbar-extra>
      <div class="status-filter">
        <span>Status</span>
        <v-select
          v-model="statusFilter"
          :items="OPSI_STATUS_FILTER"
          item-title="title"
          item-value="value"
          density="compact"
          variant="outlined"
          menu-icon="mdi-chevron-down"
          hide-details
          :menu-props="{ contentClass: 'hrd-select-menu' }"
          class="hrd-select"
          @update:model-value="onStatusChange"
        />
      </div>
      <div v-if="$slots['toolbar-right']" class="toolbar-right-slot">
        <slot name="toolbar-right" />
      </div>
    </template>
    <template #cell="{ row, column, text }">
      <span
        v-if="column.key === 'Status_Label'"
        class="status-pill"
        :class="kelasStatus(row.Status, row.Tanpa_Atasan)"
      >
        {{ row.Status_Label || text }}
      </span>
      <span
        v-else-if="column.key === 'Lampiran'"
        class="status-pill"
        :class="teksLampiran(row) === 'Ada' ? 'ok' : 'neutral'"
      >
        {{ teksLampiran(row) }}
      </span>
      <span v-else-if="column.key === 'Panggilan'" class="jenis-lembur-cell">
        <template v-if="row.Panggilan === 'Biasa & Panggilan'">
          <span class="status-pill neutral">Biasa</span>
          <span class="status-pill wait">Panggilan</span>
        </template>
        <span v-else class="status-pill" :class="row.Panggilan === 'Panggilan' ? 'wait' : 'neutral'">
          {{ row.Panggilan || "Biasa" }}
        </span>
      </span>
      <template v-else-if="column.key === 'Alasan_HRD'">{{ text || "-" }}</template>
      <template v-else>{{ text }}</template>
    </template>

    <template #expanded-row="{ row }">
      <PengajuanMobileDetail
        :jenis="jenis"
        :tiket="row.Tiket"
        :mode="mode"
        :boleh-approve="bolehApprove"
        @approved="setelahApproval"
      />
    </template>
  </BaseBrowse>
</template>

<style scoped>
.sip-title-logo {
  width: 28px;
  height: 28px;
  object-fit: contain;
  display: block;
  flex-shrink: 0;
}
.status-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 800;
  white-space: nowrap;
}
.status-pill.ok { background: #e3f4e9; color: #17663a; }
.status-pill.no { background: #fde8e8; color: #a32424; }
.status-pill.neutral { background: #eef1f5; color: #475569; }
.status-pill.wait { background: #fdf1d6; color: #8a5c00; }
.status-pill.hrd { background: #fef0c7; color: #92400e; border: 1px solid #f59e0b; }
.status-pill.tanpa-atasan { background: #f1f5f9; color: #334155; border: 1px dashed #64748b; }
.status-pill.manager { background: #ede9fe; color: #5b21b6; }
.status-pill.atasan { background: #e0f2fe; color: #0369a1; }
.status-pill.part { background: #ccfbf1; color: #0f766e; }
.jenis-lembur-cell { display: inline-flex; align-items: center; gap: 4px; flex-wrap: nowrap; }

:deep(tr.row-menunggu-hrd td) { background: #fffbeb !important; }
:deep(tr.row-menunggu-hrd:hover td) { background: #fef3c7 !important; }
:deep(tr.row-menunggu-hrd > td:first-child) { box-shadow: inset 3px 0 0 #d97706; }
:deep(tr.row-tanpa-atasan td) { background: #f8fafc !important; }
:deep(tr.row-tanpa-atasan:hover td) { background: #f1f5f9 !important; }
:deep(tr.row-tanpa-atasan > td:first-child) { box-shadow: inset 3px 0 0 #64748b; }
:deep(tr.row-menunggu-manager td) { background: #faf5ff; }
:deep(tr.row-menunggu-atasan td) { background: #f5faff; }

:root[data-theme="dark"] .status-pill.ok { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; }
:root[data-theme="dark"] .status-pill.no { background: rgba(239, 68, 68, 0.22); color: #fca5a5; }
:root[data-theme="dark"] .status-pill.hrd { background: rgba(245, 158, 11, 0.24); color: #fcd34d; border-color: rgba(245, 158, 11, 0.55); }
:root[data-theme="dark"] .status-pill.tanpa-atasan { background: rgba(148, 163, 184, 0.2); color: #e2e8f0; border: 1px dashed rgba(148, 163, 184, 0.65); }
:root[data-theme="dark"] .status-pill.manager { background: rgba(139, 92, 246, 0.22); color: #c4b5fd; }
:root[data-theme="dark"] .status-pill.atasan { background: rgba(14, 165, 233, 0.22); color: #7dd3fc; }
:root[data-theme="dark"] .status-pill.part { background: rgba(20, 184, 166, 0.22); color: #5eead4; }
:root[data-theme="dark"] :deep(tr.row-menunggu-hrd td) { background: rgba(245, 158, 11, 0.12) !important; }
:root[data-theme="dark"] :deep(tr.row-menunggu-hrd:hover td) { background: rgba(245, 158, 11, 0.18) !important; }
:root[data-theme="dark"] :deep(tr.row-tanpa-atasan td) { background: rgba(148, 163, 184, 0.1) !important; }
:root[data-theme="dark"] :deep(tr.row-tanpa-atasan:hover td) { background: rgba(148, 163, 184, 0.16) !important; }
:root[data-theme="dark"] :deep(tr.row-menunggu-manager td) { background: rgba(139, 92, 246, 0.08); }
:root[data-theme="dark"] :deep(tr.row-menunggu-atasan td) { background: rgba(14, 165, 233, 0.08); }

.status-filter {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #334155;
}
:deep(.toolbar-right) {
  width: 100%;
}
.toolbar-right-slot {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.status-filter span { font-weight: 600; white-space: nowrap; }
.hrd-select { min-width: 165px; --v-input-control-height: 30px; }
.hrd-select :deep(.v-field) { font-size: 12px; background: var(--ds-surface-raised, #fff); --v-field-padding-start: 10px; --v-field-padding-end: 6px; }
.hrd-select :deep(.v-field__input) { min-height: 30px; padding-top: 0; padding-bottom: 0; align-items: center; }
.hrd-select :deep(.v-field .v-field__input > input) { top: 0; bottom: 0; height: 100%; align-self: center; margin: 0; padding-top: 0; padding-bottom: 0; }
.hrd-select :deep(.v-field__append-inner) { padding-top: 0; align-items: center; }
.hrd-select :deep(.v-field__append-inner .v-icon) { font-size: 16px; }

/* Kunci card detail agar pas dengan viewport tabel dan tetap diam saat tabel di-scroll ke samping. */
:deep(.browse-table .expanded-row > td) {
  padding: 10px 12px;
}
:deep(.expanded-content) {
  position: sticky;
  left: 12px;
  width: min(980px, calc(var(--browse-viewport-w, calc(100vw - 280px)) - 24px));
  max-width: min(980px, calc(var(--browse-viewport-w, calc(100vw - 280px)) - 24px));
  box-sizing: border-box;
}
</style>
