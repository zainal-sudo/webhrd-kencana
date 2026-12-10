<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { api } from "@/api/axios";
import PengajuanMobileView from "./PengajuanMobileView.vue";

/**
 * Halaman Approval Final HRD.
 *
 * Satu tempat untuk ijin/lembur. Setiap tab menampilkan:
 * - atas: pengajuan yang masih menunggu keputusan HRD
 * - bawah: riwayat pengajuan yang sudah diterima/ditolak
 */
const jenis = ref<"ijin" | "lembur">("ijin");
const menungguIjin = ref(0);
const menungguLembur = ref(0);
const aktifRef = ref<InstanceType<typeof PengajuanMobileView> | null>(null);
const riwayatRef = ref<InstanceType<typeof PengajuanMobileView> | null>(null);
let sigRingkasan = "";

function buatSigRingkasan(d: any): string {
  const terbaru = Array.isArray(d?.terbaru)
    ? d.terbaru.map((x: any) => `${x.jenis}:${x.tiket}:${x.status}:${x.tanpa_atasan ? 1 : 0}`).join("|")
    : "";
  return `${Number(d?.ijin || 0)}:${Number(d?.lembur || 0)}:${Number(d?.tanpa_atasan || 0)}:${Number(d?.aktif_total || 0)}|${terbaru}`;
}

function setelahApprovalAtas() {
  void muatRingkasan();
  riwayatRef.value?.refresh();
}

function terapkanRingkasan(d: any) {
  if (!d) return;
  menungguIjin.value = Number(d.ijin || 0);
  menungguLembur.value = Number(d.lembur || 0);
  sigRingkasan = buatSigRingkasan(d);
}

async function muatRingkasan() {
  try {
    const { data } = await api.get("/transaksi/approval-hrd/ringkasan");
    terapkanRingkasan(data?.data);
  } catch {
    // abaikan jika sedang offline/tidak punya akses
  }
}

function onRingkasanLive(ev: Event) {
  const d = (ev as CustomEvent).detail;
  if (!d) return;
  const nextSig = buatSigRingkasan(d);
  const berubah = sigRingkasan !== "" && nextSig !== sigRingkasan;
  terapkanRingkasan(d);
  if (berubah) {
    if (!aktifRef.value?.hasExpanded?.()) aktifRef.value?.refresh();
    if (!riwayatRef.value?.hasExpanded?.()) riwayatRef.value?.refresh();
  }
}

onMounted(() => {
  void muatRingkasan();
  window.addEventListener("hrd:ringkasan", onRingkasanLive);
});

onUnmounted(() => {
  window.removeEventListener("hrd:ringkasan", onRingkasanLive);
});
</script>

<template>
  <div class="approval-hrd">
    <div class="tabs" :class="{ 'is-lembur': jenis === 'lembur' }" role="tablist" aria-label="Jenis pengajuan">
      <span class="tab-slider" aria-hidden="true" />
      <button
        type="button"
        role="tab"
        :aria-selected="jenis === 'ijin'"
        :class="{ active: jenis === 'ijin' }"
        @click="jenis = 'ijin'"
      >
        <span>Ijin</span>
        <span
          v-if="menungguIjin > 0"
          class="tab-badge-hrd"
          :title="`${menungguIjin} pengajuan Ijin menunggu HRD`"
        >
          {{ menungguIjin > 99 ? "99+" : menungguIjin }}
        </span>
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="jenis === 'lembur'"
        :class="{ active: jenis === 'lembur' }"
        @click="jenis = 'lembur'"
      >
        <span>Lembur</span>
        <span
          v-if="menungguLembur > 0"
          class="tab-badge-hrd"
          :title="`${menungguLembur} pengajuan Lembur menunggu HRD`"
        >
          {{ menungguLembur > 99 ? "99+" : menungguLembur }}
        </span>
      </button>
    </div>

    <Transition name="tab-switch" mode="out-in">
      <div :key="jenis" class="tab-panel">
        <section class="section">
          <PengajuanMobileView
            ref="aktifRef"
            :jenis="jenis"
            mode="approval"
            default-status="semua"
            :show-period="false"
            :section-title="jenis === 'ijin' ? 'Pengajuan Ijin Karyawan' : 'Pengajuan Lembur Karyawan'"
            section-subtitle="Pantau pengajuan karyawan yang masih berjalan. Tiket yang sudah selesai (diterima/ditolak) atau dibatalkan pindah ke tabel bawah."
            @approved="setelahApprovalAtas"
          />
        </section>

        <section class="section">
          <PengajuanMobileView
            ref="riwayatRef"
            :jenis="jenis"
            mode="approval"
            fixed-status="riwayat"
            :show-period="false"
            :section-title="jenis === 'ijin' ? 'Ijin — Riwayat Selesai & Dibatalkan' : 'Lembur — Riwayat Selesai & Dibatalkan'"
            section-subtitle="Riwayat tiket yang sudah selesai (diterima, diterima sebagian, ditolak) atau dibatalkan pengaju."
          />
        </section>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.approval-hrd { padding: 8px 10px 16px; background: var(--ds-bg, #e8ecf1); min-height: 100%; }
.tabs {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
  padding: 4px;
  margin-bottom: 12px;
  background: #f1f5f9;
  border: 1px solid #cbd5e1;
  border-radius: 10px;
  box-sizing: border-box;
}
.tab-slider {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc(50% - 4px);
  border-radius: 7px;
  background: #1b5e9e;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.18);
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}
.tabs.is-lembur .tab-slider { transform: translateX(100%); }
.tabs button {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: none;
  background: transparent;
  color: #334155;
  padding: 9px 16px;
  font-size: 13px;
  font-weight: 700;
  border-radius: 7px;
  cursor: pointer;
  transition: color 180ms ease;
}
.tab-badge-hrd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #fef0c7;
  color: #92400e;
  border: 1px solid #f59e0b;
  font-size: 11px;
  font-weight: 800;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.tabs button:not(.active):hover { color: #0f172a; }
.tabs button:focus-visible { outline: 2px solid #1b5e9e; outline-offset: 2px; }
.tabs button.active { color: #fff; }
.tab-switch-enter-active,
.tab-switch-leave-active { transition: opacity 160ms ease, transform 180ms ease; }
.tab-switch-enter-from { opacity: 0; transform: translateY(4px); }
.tab-switch-leave-to { opacity: 0; transform: translateY(-4px); }
@media (prefers-reduced-motion: reduce) {
  .tab-slider, .tabs button, .tab-switch-enter-active, .tab-switch-leave-active { transition: none; }
}
.section + .section { margin-top: 14px; }
.section :deep(.browse-module-title) { font-size: 15px; }
/* Dua BaseBrowse bertumpuk dalam .content-area: bebaskan tinggi panel dan scroll chaining
   vertikal agar roda mouse/trackpad di atas tabel atau dropdown tetap menggulir halaman. */
.section :deep(.browse-panel) { height: auto; }
.section :deep(.table-wrap) { flex: none; overscroll-behavior-y: auto; }
</style>
