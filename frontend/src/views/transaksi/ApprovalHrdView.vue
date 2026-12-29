<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { api } from "@/api/axios";
import PengajuanMobileView from "./PengajuanMobileView.vue";

/**
 * Halaman Approval Final HRD.
 *
 * Satu tempat untuk ijin/lembur yang masih berjalan.
 * Tiket yang sudah selesai/ditolak/dibatalkan pindah ke Laporan -> Riwayat Pengajuan SIP.
 */
const jenis = ref<"ijin" | "lembur">("ijin");
const menungguIjin = ref(0);
const menungguLembur = ref(0);
const aktifRef = ref<InstanceType<typeof PengajuanMobileView> | null>(null);
let sigRingkasan = "";

interface AntreanManager {
  nik: string;
  nama: string;
  telp: string | null;
  jenkel: number | null;
  pabrik: string | null;
  pabrik_nama: string | null;
  departemen_nama: string | null;
  jabatan_nama: string | null;
  ijin: number;
  lembur: number;
  total: number;
}

const modalNoticeOpen = ref(false);
const memuatManager = ref(false);
const antreanManager = ref<AntreanManager[]>([]);
const sipUrl = ref("");

async function muatAntreanManager() {
  memuatManager.value = true;
  try {
    const { data } = await api.get("/transaksi/approval-hrd/antrean-manager");
    antreanManager.value = Array.isArray(data?.data?.managers) ? data.data.managers : [];
    sipUrl.value = String(data?.data?.sip_url || "").trim();
  } catch {
    antreanManager.value = [];
  } finally {
    memuatManager.value = false;
  }
}

function bukaModalNotice() {
  modalNoticeOpen.value = true;
  void muatAntreanManager();
}

function sapaanManager(jenkel: number | null): string {
  if (jenkel === 1) return "Bapak";
  if (jenkel === 2) return "Ibu";
  return "Bapak/Ibu";
}

const GELAR_SINGKATAN = new Set([
  "SE", "SH", "ST", "SP", "SS", "SM", "SKM", "SIP", "SAG", "SPI", "SPT", "STP",
  "SPD", "SPSI", "SSOS", "SAK", "SMN", "SKOM", "SHUM", "SHUT", "SKEP", "SFARM", "SGZ", "STR", "STRT",
  "MM", "MT", "MH", "ME", "MP", "MS", "MSI", "MPD", "MBA", "MSC", "MKOM", "MAK", "MKN", "MKES", "MHUM", "MPSI", "MFARM", "MKEP",
  "AMD", "AMDK", "AMDT", "AMDAK", "AMDP", "AMDKOM", "AMDKEP", "AMDFARM", "AMKEP", "AMK", "AMKL", "AMKG",
  "DR", "DRG", "DRH", "DRS", "DRA", "IR", "PROF", "PHD", "APT", "NS", "BDN", "AK", "CA", "CPA", "BKP",
  "II", "III", "IV", "HRD", "GA", "IT", "HO", "MKT", "QC", "QA", "PPIC", "CRM",
]);

function formatNamaManager(v: unknown): string {
  const s = String(v || "").trim();
  if (!s) return "";
  const idxKoma = s.indexOf(",");
  const bagianNama = idxKoma >= 0 ? s.slice(0, idxKoma) : s;
  const bagianGelar = idxKoma >= 0 ? s.slice(idxKoma) : "";

  const namaRapi = bagianNama
    .split(/\s+/)
    .map((token) => {
      const bersih = token.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
      if (bersih && GELAR_SINGKATAN.has(bersih)) return token.toUpperCase();
      if (/^(?:s|m|a|dr|ir|ph)\.[a-z]+(?:\.[a-z]+)*\.?$/i.test(token)) return token.toUpperCase();
      // Singkatan inisial seperti "M.", "A.", "R." atau 2 huruf konsonan seperti "TJ" tetap kapital.
      if (/^[A-Z]\.$/.test(token) || (/^[A-Z]{2,3}$/.test(token) && !/[AEIOU]/.test(token))) {
        return token;
      }
      return token
        .toLowerCase()
        .replace(/(^|[\s\-./(])([a-z\u00C0-\u024F])/g, (_, sep, ch) => sep + ch.toUpperCase());
    })
    .join(" ");

  return bagianGelar ? `${namaRapi}${bagianGelar.toUpperCase()}` : namaRapi;
}

function susunPesanWa(m: AntreanManager): string {
  const jam = new Date().getHours();
  const waktu = jam < 11 ? "pagi" : jam < 15 ? "siang" : jam < 18 ? "sore" : "malam";
  const sapaan = sapaanManager(m.jenkel);
  const namaRapi = formatNamaManager(m.nama) || m.nama;
  const rincian: string[] = [];
  if (m.ijin > 0) rincian.push(`- Izin: ${m.ijin} pengajuan`);
  if (m.lembur > 0) rincian.push(`- Lembur: ${m.lembur} pengajuan`);
  const barisLink = sipUrl.value ? `Link SIP: ${sipUrl.value}\n` : "";
  return [
    `Selamat ${waktu} ${sapaan} ${namaRapi},`,
    "",
    `Diinformasikan saat ini terdapat pengajuan karyawan di SIP yang menunggu persetujuan ${sapaan}:`,
    ...rincian,
    `(Total: ${m.total} pengajuan)`,
    "",
    "Mohon berkenan untuk melakukan persetujuan sebelum pukul 12.00 WIB. Apabila melewati pukul 12.00 WIB belum diproses, maka pengajuan akan langsung ditindaklanjuti (bypass) oleh pihak HRD.",
    "",
    `${barisLink}Terima kasih.`,
  ].join("\n");
}

function bukaWaManager(m: AntreanManager) {
  const teks = encodeURIComponent(susunPesanWa(m));
  window.open(`https://wa.me/?text=${teks}`, "_blank", "noopener");
}

function inisialManager(nama: string): string {
  const bersih = formatNamaManager(nama).split(",")[0].trim();
  const bagian = bersih.split(/\s+/).filter(Boolean);
  if (bagian.length >= 2) return (bagian[0][0] + bagian[1][0]).toUpperCase();
  return bersih.slice(0, 2).toUpperCase() || "M";
}

function buatSigRingkasan(d: any): string {
  const terbaru = Array.isArray(d?.terbaru)
    ? d.terbaru.map((x: any) => `${x.jenis}:${x.tiket}:${x.status}:${x.tanpa_atasan ? 1 : 0}`).join("|")
    : "";
  return `${Number(d?.ijin || 0)}:${Number(d?.lembur || 0)}:${Number(d?.tanpa_atasan || 0)}:${Number(d?.aktif_total || 0)}|${terbaru}`;
}

function setelahApprovalAtas() {
  void muatRingkasan();
  void muatAntreanManager();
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
    void muatAntreanManager();
  }
}

onMounted(() => {
  void muatRingkasan();
  void muatAntreanManager();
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
            section-subtitle="Pantau pengajuan karyawan yang masih berjalan. Tiket yang sudah selesai (diterima/ditolak) atau dibatalkan pindah ke menu Laporan → Riwayat Pengajuan SIP."
            @approved="setelahApprovalAtas"
          >
            <template #toolbar-right>
              <button
                type="button"
                class="notice-mgr-btn"
                :class="{ 'has-pending': antreanManager.length > 0 }"
                title="Kirim pengingat WhatsApp ke Manager yang memiliki antrean persetujuan"
                @click="bukaModalNotice"
              >
                <v-icon size="16">mdi-whatsapp</v-icon>
                <span>Notice Manager</span>
                <span v-if="antreanManager.length > 0" class="notice-mgr-badge">
                  {{ antreanManager.length }}
                </span>
              </button>
            </template>
          </PengajuanMobileView>
        </section>
      </div>
    </Transition>

    <v-dialog v-model="modalNoticeOpen" max-width="640">
      <v-card class="notice-dialog-card">
        <v-card-title class="notice-dialog-head">
          <div class="notice-dialog-title-wrap">
            <v-icon color="success" size="22">mdi-whatsapp</v-icon>
            <div>
              <div class="notice-dialog-title">Notice WhatsApp ke Manager</div>
              <div class="notice-dialog-sub">
                Pengingat antrean Izin &amp; Lembur (batas pukul 12.00 WIB sebelum di-bypass HRD)
              </div>
            </div>
          </div>
          <v-btn icon variant="text" size="small" aria-label="Tutup" @click="modalNoticeOpen = false">
            <v-icon>mdi-close</v-icon>
          </v-btn>
        </v-card-title>

        <v-divider />

        <v-card-text class="notice-dialog-body">
          <div v-if="memuatManager" class="notice-empty">Memuat daftar antrean Manager...</div>
          <div v-else-if="antreanManager.length === 0" class="notice-empty">
            Semua antrean Manager saat ini sudah bersih (0 pengajuan menunggu Manager).
          </div>
          <div v-else class="notice-list">
            <div v-for="m in antreanManager" :key="m.nik" class="notice-item">
              <div class="notice-item-left">
                <div class="notice-avatar" aria-hidden="true">{{ inisialManager(m.nama) }}</div>
                <div class="notice-item-info">
                  <div class="notice-item-nama">{{ formatNamaManager(m.nama) }}</div>
                  <div class="notice-item-meta">
                    <span>NIK {{ m.nik }}</span>
                    <span v-if="m.pabrik_nama || m.pabrik"> · {{ m.pabrik_nama || m.pabrik }}</span>
                    <span v-if="m.departemen_nama"> · {{ m.departemen_nama }}</span>
                  </div>
                  <div class="notice-item-counts">
                    <span v-if="m.ijin > 0" class="cnt-pill is-ijin">{{ m.ijin }} Izin</span>
                    <span v-if="m.lembur > 0" class="cnt-pill is-lembur">{{ m.lembur }} Lembur</span>
                  </div>
                </div>
              </div>

              <div class="notice-item-actions">
                <button
                  type="button"
                  class="wa-send-btn"
                  title="Buka WhatsApp dengan template pesan (pilih kontak tujuan)"
                  @click="bukaWaManager(m)"
                >
                  <v-icon size="16">mdi-whatsapp</v-icon>
                  <span>Kirim WA</span>
                </button>
              </div>
            </div>
          </div>
        </v-card-text>
      </v-card>
    </v-dialog>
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

.notice-mgr-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 13px;
  border-radius: 8px;
  border: none;
  background: #64748b;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.14);
  transition: background-color 150ms ease, transform 120ms ease, box-shadow 150ms ease;
}
.notice-mgr-btn:hover {
  background: #475569;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.18);
}
.notice-mgr-btn:active {
  transform: translateY(1px);
}
.notice-mgr-btn.has-pending {
  background: #16a34a;
  color: #ffffff;
}
.notice-mgr-btn.has-pending:hover {
  background: #15803d;
}
.notice-mgr-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 19px;
  height: 19px;
  padding: 0 5px;
  border-radius: 999px;
  background: #dc2626;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.85);
}

.notice-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
}
.notice-dialog-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}
.notice-dialog-title {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
}
.notice-dialog-sub {
  font-size: 12px;
  color: #64748b;
  font-weight: 400;
}
.notice-dialog-body {
  padding: 0 !important;
  max-height: 68vh;
  overflow-y: auto;
  background: #f8fafc;
}
.notice-empty {
  padding: 28px 18px;
  text-align: center;
  font-size: 13px;
  color: #64748b;
}
.notice-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px 20px;
}
.notice-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 16px;
  border-radius: 14px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
  transition: border-color 150ms ease, box-shadow 150ms ease;
}
.notice-item:hover {
  border-color: #cbd5e1;
  box-shadow: 0 4px 12px -4px rgba(15, 23, 42, 0.08);
}
.notice-item-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.notice-avatar {
  width: 40px;
  height: 40px;
  border-radius: 999px;
  background: #e0f2fe;
  color: #0369a1;
  font-size: 13.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.notice-item-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.notice-item-nama {
  font-size: 14px;
  font-weight: 700;
  color: #0f172a;
  line-height: 1.3;
}
.notice-item-meta {
  font-size: 12px;
  color: #64748b;
}
.notice-item-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 5px;
}
.cnt-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
}
.cnt-pill.is-ijin { background: #e0f2fe; color: #0369a1; }
.cnt-pill.is-lembur { background: #ede9fe; color: #5b21b6; }

.notice-item-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  flex-shrink: 0;
}
.wa-send-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border-radius: 999px;
  border: none;
  background: #16a34a;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 2px 6px rgba(22, 163, 74, 0.28);
  transition: background-color 150ms ease, transform 120ms ease, box-shadow 150ms ease;
}
.wa-send-btn:hover {
  background: #15803d;
  box-shadow: 0 4px 10px rgba(22, 163, 74, 0.34);
  transform: translateY(-1px);
}
.wa-send-btn:active {
  transform: translateY(0);
}
</style>
