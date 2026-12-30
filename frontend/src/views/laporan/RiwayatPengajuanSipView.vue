<script setup lang="ts">
import { ref } from "vue";
import PengajuanMobileView from "@/views/transaksi/PengajuanMobileView.vue";

/**
 * Laporan Riwayat Pengajuan SIP (Ijin & Lembur).
 * Menampilkan tiket yang sudah selesai (diterima, diterima sebagian, ditolak) atau dibatalkan pengaju.
 */
const jenis = ref<"ijin" | "lembur">("ijin");
</script>

<template>
  <div class="riwayat-sip">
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
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="jenis === 'lembur'"
        :class="{ active: jenis === 'lembur' }"
        @click="jenis = 'lembur'"
      >
        <span>Lembur</span>
      </button>
    </div>

    <Transition name="tab-switch" mode="out-in">
      <div :key="jenis" class="tab-panel">
        <section class="section">
          <PengajuanMobileView
            :jenis="jenis"
            mode="approval"
            fixed-status="riwayat"
            :show-period="false"
            :section-title="jenis === 'ijin' ? 'Riwayat Pengajuan Ijin SIP' : 'Riwayat Pengajuan Lembur SIP'"
            section-subtitle="Riwayat tiket yang sudah selesai (diterima, diterima sebagian, ditolak) atau dibatalkan pengaju."
          />
        </section>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.riwayat-sip {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 8px 10px 10px;
  background: var(--ds-bg, #e8ecf1);
  box-sizing: border-box;
  overflow: hidden;
}
.tabs {
  flex-shrink: 0;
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
  box-shadow: 0 1px 3px rgba(27, 94, 158, 0.25);
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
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
  padding: 9px 16px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: #475569;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: color 180ms ease;
}
.tabs button:not(.active):hover { color: #0f172a; }
.tabs button:focus-visible { outline: 2px solid #1b5e9e; outline-offset: 2px; }
.tabs button.active { color: #fff; }
.tab-switch-enter-active,
.tab-switch-leave-active { transition: opacity 160ms ease, transform 180ms ease; }
.tab-switch-enter-from { opacity: 0; transform: translateY(4px); }
.tab-switch-leave-to { opacity: 0; transform: translateY(-4px); }
.tab-panel {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.section {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
</style>
