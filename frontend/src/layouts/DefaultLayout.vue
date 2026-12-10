<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import { api } from "@/api/axios";
import MsIcon from "@/components/MsIcon.vue";
import AccountAvatar from "@/components/AccountAvatar.vue";
import AppSidebar from "@/components/layout/AppSidebar.vue";
import TabBar from "@/components/TabBar.vue";
import { useAuthStore } from "@/stores/authStore";
import { usePermissionStore } from "@/stores/permissionStore";
import { useTabsStore } from "@/stores/tabsStore";
import { useThemeToggle } from "@/composables/useTheme";
import { useTabPageCache } from "@/composables/useTabPageCache";
import { formatTanggal } from "@/utils/format";
import { confirmDraftDiscard, protectedTabIds } from "@/utils/unsavedChanges";

interface TiketRingkasHrd {
  jenis: "ijin" | "lembur";
  tiket: string;
  nik: string;
  nama: string;
  status: string;
  status_label: string;
  tanpa_atasan: boolean;
  tanggal_buat: string;
}
interface RingkasanNotifHrd {
  ijin: number;
  lembur: number;
  total: number;
  tanpa_atasan: number;
  aktif_total: number;
  terbaru: TiketRingkasHrd[];
}

const router = useRouter();
const toast = useToast();
const authStore = useAuthStore();
const permissionStore = usePermissionStore();
const tabsStore = useTabsStore();
const route = useRoute();
const currentTabId = computed(() => tabsStore.generateTabId(route.path, route.query));
const { currentPage, includedPages } = useTabPageCache(() => currentTabId.value);
const { dark, toggle } = useThemeToggle();

const now = ref(new Date());
let clockTimer: number | undefined;

/* ── Notifikasi toast tiket pengajuan ijin/lembur masuk (khusus hak frmApprovalHrd) ── */
const bolehApprovalHrd = computed(() =>
  permissionStore.allowedRoutes.includes("/transaksi/approval-hrd")
);
const knownTiket = new Map<string, { status: string; tanpa_atasan: boolean }>();
let latestTanggalBuat = "";
let notifInitialized = false;
let notifTimer: number | undefined;
let notifBusy = false;

function bukaApprovalHrd() {
  tabsStore.stageTab({
    title: "Approval Final HRD",
    path: "/transaksi/approval-hrd",
    icon: "fact_check",
    closable: true,
  });
  router.push("/transaksi/approval-hrd");
}

async function muatNotifHrd(bolehToast = true) {
  if (!authStore.isAuthenticated || !bolehApprovalHrd.value || notifBusy || document.hidden) return;
  notifBusy = true;
  try {
    const res = await api.get("/transaksi/approval-hrd/ringkasan");
    const d = (res.data?.data || null) as RingkasanNotifHrd | null;
    if (!d) return;
    const daftar = Array.isArray(d.terbaru) ? d.terbaru : [];

    if (notifInitialized && bolehToast) {
      const kejadian: { tipe: "warn" | "info"; pesan: string }[] = [];
      for (const item of daftar) {
        const key = `${item.jenis}:${item.tiket}`;
        const prev = knownTiket.get(key);
        const jenisLbl = item.jenis === "lembur" ? "Lembur" : "Ijin";
        if (!prev) {
          // Hanya anggap tiket baru bila dibuat setelah polling terakhir agar tiket lama yang naik dari posisi #11 tidak memicu toast palsu.
          const tgl = String(item.tanggal_buat || "");
          const benarBaru = !latestTanggalBuat || (tgl !== "" && tgl > latestTanggalBuat);
          if (benarBaru && item.tanpa_atasan) {
            kejadian.push({
              tipe: "warn",
              pesan: `Tiket baru (tanpa atasan): ${jenisLbl} ${item.tiket} — ${item.nama}. Perlu atur atasan / proses HRD.`,
            });
          } else if (benarBaru && item.status === "menunggu_hrd") {
            kejadian.push({
              tipe: "info",
              pesan: `Tiket baru siap ACC HRD: ${jenisLbl} ${item.tiket} — ${item.nama}.`,
            });
          }
        } else if (prev.status !== "menunggu_hrd" && item.status === "menunggu_hrd") {
          kejadian.push({
            tipe: "info",
            pesan: `Siap diproses HRD: ${jenisLbl} ${item.tiket} — ${item.nama}.`,
          });
        } else if (!prev.tanpa_atasan && item.tanpa_atasan) {
          kejadian.push({
            tipe: "warn",
            pesan: `Rantai atasan terputus: ${jenisLbl} ${item.tiket} — ${item.nama}. Perlu atur atasan / proses HRD.`,
          });
        }
      }
      if (kejadian.length > 2) {
        const adaWarn = kejadian.some((k) => k.tipe === "warn");
        const fn = adaWarn ? toast.warning : toast.info;
        fn(`${kejadian.length} pengajuan ijin/lembur baru masuk — klik untuk buka Approval HRD.`, {
          timeout: 8000,
          onClick: bukaApprovalHrd,
        });
      } else {
        for (const k of kejadian) {
          const fn = k.tipe === "warn" ? toast.warning : toast.info;
          fn(k.pesan, { timeout: k.tipe === "warn" ? 8000 : 7000, onClick: bukaApprovalHrd });
        }
      }
    }

    for (const item of daftar) {
      knownTiket.set(`${item.jenis}:${item.tiket}`, {
        status: item.status,
        tanpa_atasan: Boolean(item.tanpa_atasan),
      });
      const tgl = String(item.tanggal_buat || "");
      if (tgl && tgl > latestTanggalBuat) latestTanggalBuat = tgl;
    }
    notifInitialized = true;
    window.dispatchEvent(new CustomEvent("hrd:ringkasan", { detail: d }));
  } catch {
    // Jangan ganggu shell utama bila polling gagal sementara.
  } finally {
    notifBusy = false;
  }
}

function mulaiPollingNotif() {
  if (notifTimer) window.clearInterval(notifTimer);
  notifTimer = undefined;
  if (!bolehApprovalHrd.value) {
    knownTiket.clear();
    latestTanggalBuat = "";
    notifInitialized = false;
    return;
  }
  void muatNotifHrd(false);
  notifTimer = window.setInterval(() => void muatNotifHrd(true), 20000);
}

function onFocusOrVisible() {
  if (!document.hidden && bolehApprovalHrd.value) void muatNotifHrd(true);
}

function tutupUserMenu() {
  userMenu.value = false;
}

watch(bolehApprovalHrd, mulaiPollingNotif);

onMounted(() => {
  if (authStore.isAuthenticated && !permissionStore.loaded) permissionStore.fetchAll().catch(() => undefined);
  tabsStore.initDefaultTabs();
  clockTimer = window.setInterval(() => {
    now.value = new Date();
  }, 1000);
  mulaiPollingNotif();
  document.addEventListener("visibilitychange", onFocusOrVisible);
  window.addEventListener("focus", onFocusOrVisible);
  document.addEventListener("click", tutupUserMenu);
});

onUnmounted(() => {
  if (clockTimer) window.clearInterval(clockTimer);
  if (notifTimer) window.clearInterval(notifTimer);
  document.removeEventListener("visibilitychange", onFocusOrVisible);
  window.removeEventListener("focus", onFocusOrVisible);
  document.removeEventListener("click", tutupUserMenu);
});

const clock = computed(() =>
  now.value.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
);
const dateStr = computed(() => formatTanggal(now.value));

const username = computed(() => authStore.user?.user_kode || "");
const userName = computed(() => authStore.user?.user_nama || "");
const cabang = computed(() => authStore.user?.user_akses || "Semua Pabrik");

const userMenu = ref(false);

async function logout() {
  if (!confirmDraftDiscard(protectedTabIds())) return;
  userMenu.value = false;
  authStore.logout();
  tabsStore.resetTabs();
  permissionStore.reset();
  await router.replace("/login");
}

function goHome() {
  tabsStore.stageTab({
    title: "Dashboard",
    path: "/dashboard",
    icon: "dashboard",
    closable: false,
  });
  router.push("/dashboard");
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => undefined);
  } else {
    document.exitFullscreen().catch(() => undefined);
  }
}
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="topbar-left">
        <button class="brand-btn" @click="goHome">
          <span class="brand-badge">
            <img class="brand-logo" src="/img/logo_hris.png" alt="Logo HRIS" />
          </span>
          <span class="brand-text">
            <strong>HRIS &mdash; Kencana</strong>
            <small>Human Resource Information System</small>
          </span>
        </button>
      </div>

      <div class="topbar-right">
        <span class="clock-block">
          <span class="clock-time">{{ clock }}</span>
          <span class="clock-date">{{ dateStr }}</span>
        </span>

        <button class="icon-btn" title="Fullscreen" @click="toggleFullscreen">
          <MsIcon name="fullscreen" :size="19" />
        </button>
        <button class="icon-btn" :title="dark ? 'Mode Terang' : 'Mode Gelap'"
          :aria-label="dark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'" :aria-pressed="dark" @click="toggle">
          <MsIcon :name="dark ? 'light_mode' : 'dark_mode'" :size="19" />
        </button>

        <div class="user-menu" @click.stop>
          <button class="user-btn" @click="userMenu = !userMenu">
            <AccountAvatar :username="username" />
            <span class="user-info">
              <strong>{{ username }}</strong>
              <small>{{ cabang }}</small>
            </span>
            <MsIcon name="expand_more" :size="16" />
          </button>
          <div v-show="userMenu" class="user-dropdown" @click.stop>
            <div class="dd-head">
              <strong>{{ userName || username }}</strong>
              <small>Kode: {{ username }} &middot; Cabang: {{ cabang }}</small>
            </div>
            <button class="dd-item" @click="logout">
              <MsIcon name="logout" :size="16" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </div>
    </header>

    <div class="page-body">
      <AppSidebar />

      <main class="main-panel">
        <TabBar />
        <div class="content-area">
          <router-view v-slot="{ Component }">
            <keep-alive :key="tabsStore.cacheVersion" :include="includedPages" :max="12">
              <component :is="currentPage" :key="currentTabId" :page="Component" />
            </keep-alive>
          </router-view>
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--ds-bg, #e8ecf1);
  overflow: hidden;
}
.topbar {
  height: 52px;
  min-height: 52px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 14px;
  background: linear-gradient(180deg, #12324f 0%, #1b3e60 100%);
  border-bottom: 1px solid #0b2136;
  gap: 12px;
}
.topbar-left {
  flex: 0 0 auto;
}
.brand-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  border: none;
  background: transparent;
  cursor: pointer;
  padding: 0;
}
.brand-badge {
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
}
.brand-logo {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  /* Follow the PNG alpha silhouette, not the rectangular image container. */
  filter:
    drop-shadow(0 0 2px rgba(255, 255, 255, 0.65))
    drop-shadow(0 0 7px rgba(120, 180, 255, 0.42));
}
.brand-text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.1;
  color: #fff;
}
.brand-text strong {
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.02em;
}
.brand-text small {
  font-size: 9px;
  letter-spacing: 0.18em;
  color: rgba(255, 255, 255, 0.55);
  font-weight: 600;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
}
.clock-block {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  line-height: 1.15;
  margin-right: 6px;
}
.clock-time {
  font-size: 14px;
  font-weight: 700;
  color: #fff;
  font-variant-numeric: tabular-nums;
}
.clock-date {
  font-size: 9.5px;
  color: rgba(255, 255, 255, 0.55);
  text-transform: capitalize;
}
.icon-btn {
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.85);
  cursor: pointer;
  border-radius: 8px;
}
.icon-btn:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}
.user-menu {
  position: relative;
}
.user-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
  color: #fff;
  cursor: pointer;
  padding: 4px 10px 4px 4px;
}
.user-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}
.user-info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.1;
}
.user-info strong {
  font-size: 12px;
  font-weight: 700;
}
.user-info small {
  font-size: 10px;
  color: rgba(255, 255, 255, 0.6);
}
.user-dropdown {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  min-width: 220px;
  background: var(--ds-surface, #f0f3f8);
  border: 1px solid var(--ds-border, #b0b8c4);
  box-shadow: 0 6px 18px rgba(15, 26, 46, 0.22);
  z-index: 1200;
}
.dd-head {
  display: flex;
  flex-direction: column;
  padding: 10px 14px;
  border-bottom: 1px solid var(--ds-border, #c3cad4);
}
.dd-head strong {
  font-size: 13px;
  color: var(--ds-on-surface, #12324f);
}
.dd-head small {
  font-size: 11px;
  color: #6b7a90;
}
.dd-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  border: none;
  background: transparent;
  cursor: pointer;
  color: var(--ds-on-surface, #12324f);
  font-size: 12px;
  font-family: "Plus Jakarta Sans", sans-serif;
}
.dd-item:hover {
  background: rgba(27, 94, 158, 0.1);
  color: var(--ds-primary, #1b5e9e);
}
.page-body {
  flex: 1;
  display: flex;
  min-height: 0;
}
.main-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.content-area {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px;
  background: var(--ds-bg, #e8ecf1);
}
</style>
