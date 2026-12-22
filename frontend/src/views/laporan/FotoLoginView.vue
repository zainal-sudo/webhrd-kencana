<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useToast } from "vue-toastification";
import BaseBrowse from "@/components/BaseBrowse.vue";
import MsIcon from "@/components/MsIcon.vue";
import PdfViewerModal from "@/components/PdfViewerModal.vue";
import { api, getErrorMessage } from "@/api/axios";
import { useAuthStore } from "@/stores/authStore";
import { firstDayOfMonth, formatTanggalWaktu } from "@/utils/format";
import type { BrowseColumn } from "@/types";

const auth = useAuthStore();
const toast = useToast();
const browseRef = ref<InstanceType<typeof BaseBrowse> | null>(null);

const bolehEdit = computed(() => auth.can("frmFotoLogin", "edit"));
const bolehHapus = computed(() => auth.can("frmFotoLogin", "delete"));

interface PengaturanFoto {
  retensi_hari: number;
  min_retensi_hari: number;
  max_retensi_hari: number;
  updated_by: string;
  updated_at: string | null;
  total_log: number;
  total_dengan_foto: number;
  total_ukuran_bytes: number;
  foto_lewat_retensi: number;
  log_lewat_365: number;
  log_hapus_terakhir?: { info: string; oleh: string; pada: string } | null;
}

const pengaturan = ref<PengaturanFoto>({
  retensi_hari: 7,
  min_retensi_hari: 1,
  max_retensi_hari: 365,
  updated_by: "sistem",
  updated_at: null,
  total_log: 0,
  total_dengan_foto: 0,
  total_ukuran_bytes: 0,
  foto_lewat_retensi: 0,
  log_lewat_365: 0,
  log_hapus_terakhir: null,
});
const inputRetensi = ref(7);
const menyimpanRetensi = ref(false);
const membersihkanMassal = ref(false);
const menghapusId = ref<number | null>(null);
const selectedIds = ref<number[]>([]);

// Panduan & Video Tutorial SIP (tampil di Login & Beranda SIP)
interface PanduanItem {
  kunci: string;
  judul: string;
  tersedia: boolean;
  tipe: "link" | "pdf";
  url: string | null;
  file_nama: string | null;
  file_ukuran: number | null;
  pdf_url?: string | null;
  updated_by: string | null;
  updated_at: string | null;
}
const panelRetensiTerbuka = ref(false);
const panelPanduanTerbuka = ref(false);
const panduanVideo = ref<PanduanItem>({ kunci: "video_tutorial", judul: "Video Tutorial SIP", tersedia: false, tipe: "link", url: null, file_nama: null, file_ukuran: null, updated_by: null, updated_at: null });
const panduanManual = ref<PanduanItem>({ kunci: "user_manual", judul: "User Manual SIP", tersedia: false, tipe: "link", url: null, file_nama: null, file_ukuran: null, updated_by: null, updated_at: null });
const inputVideoUrl = ref("");
const modeManual = ref<"link" | "pdf">("link");
const inputManualUrl = ref("");
const fileManual = ref<File | null>(null);
const fileManualInput = ref<HTMLInputElement | null>(null);
const menyimpanPanduan = ref<string | null>(null);
const konfirmasiHapusLogOpen = ref(false);
const menghapusLogLama = ref(false);
const infoRetensiOpen = ref(false);
const infoLogOpen = ref(false);
const pdfViewerOpen = ref(false);

const pratinjau = ref<{
  id: number;
  nik: string;
  nama: string;
  waktu_login: string;
  ukuran: number | null;
  perangkat: string;
  ip: string;
  url: string;
  loading: boolean;
  error: string;
} | null>(null);

const columns = computed<BrowseColumn[]>(() => {
  const cols: BrowseColumn[] = [];
  if (bolehHapus.value) {
    cols.push({ key: "_pilih", label: "Pilih", width: "52px", align: "center", sortable: false, filterable: false });
  }
  cols.push(
    { key: "Waktu_Login", label: "Waktu Login", type: "datetime", width: "145px" },
    { key: "Nik", label: "NIK", width: "110px" },
    { key: "Nama", label: "Nama", width: "200px" },
    { key: "Pabrik", label: "Pabrik", width: "75px", align: "center" },
    { key: "Departemen", label: "Departemen", width: "155px" },
    { key: "Status_Label", label: "Status Foto", width: "165px" },
    { key: "Jml_Pengajuan", label: "Pengajuan", width: "90px", align: "center" },
    { key: "Keterangan", label: "Keterangan / Audit Hapus", width: "220px" },
    { key: "Ip", label: "IP", width: "115px" }
  );
  return cols;
});

function formatUkuran(bytes: number | null | undefined): string {
  const b = Number(bytes || 0);
  if (b <= 0) return "0 KB";
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function kelasStatus(status: string): string {
  if (status === "ada_foto") return "ok";
  if (status === "foto_dihapus") return "neutral";
  return "warn";
}

function isSelected(id: number): boolean {
  return selectedIds.value.includes(id);
}

function toggleSelect(id: number) {
  if (isSelected(id)) {
    selectedIds.value = selectedIds.value.filter((x) => x !== id);
  } else {
    selectedIds.value = [...selectedIds.value, id];
  }
}

async function muatPengaturan() {
  try {
    const { data } = await api.get("/laporan/foto-login/pengaturan");
    const d = data?.data;
    if (d) {
      pengaturan.value = d;
      inputRetensi.value = Number(d.retensi_hari || 7);
    }
  } catch {
    // abaikan jika sedang memuat ulang
  }
}

async function muatPanduan() {
  try {
    const { data } = await api.get("/laporan/foto-login/panduan");
    const d = data?.data;
    if (d?.video_tutorial) {
      panduanVideo.value = d.video_tutorial;
      inputVideoUrl.value = d.video_tutorial.url || "";
    }
    if (d?.user_manual) {
      panduanManual.value = d.user_manual;
      modeManual.value = d.user_manual.tipe === "pdf" ? "pdf" : "link";
      inputManualUrl.value = d.user_manual.url || "";
    }
  } catch {
    // abaikan
  }
}

async function simpanVideoTutorial() {
  if (!bolehEdit.value || menyimpanPanduan.value) return;
  menyimpanPanduan.value = "video_tutorial";
  try {
    const { data } = await api.put("/laporan/foto-login/panduan/video_tutorial", {
      tipe: "link",
      url: inputVideoUrl.value.trim(),
    });
    toast.success(data?.message || "Video Tutorial berhasil disimpan");
    await muatPanduan();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menyimpan Video Tutorial"));
  } finally {
    menyimpanPanduan.value = null;
  }
}

function onPilihFileManual(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0] || null;
  if (f && f.size > 10 * 1024 * 1024) {
    toast.warning("Ukuran file PDF maksimal 10 MB.");
    input.value = "";
    fileManual.value = null;
    return;
  }
  fileManual.value = f;
}

async function simpanUserManual() {
  if (!bolehEdit.value || menyimpanPanduan.value) return;
  menyimpanPanduan.value = "user_manual";
  try {
    if (modeManual.value === "pdf") {
      if (!fileManual.value) {
        toast.warning("Pilih file PDF terlebih dahulu.");
        return;
      }
      const fd = new FormData();
      fd.append("tipe", "pdf");
      fd.append("file", fileManual.value);
      const { data } = await api.put("/laporan/foto-login/panduan/user_manual", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success(data?.message || "User Manual PDF berhasil diunggah");
      fileManual.value = null;
      if (fileManualInput.value) fileManualInput.value.value = "";
    } else {
      const { data } = await api.put("/laporan/foto-login/panduan/user_manual", {
        tipe: "link",
        url: inputManualUrl.value.trim(),
      });
      toast.success(data?.message || "Tautan User Manual berhasil disimpan");
    }
    await muatPanduan();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menyimpan User Manual"));
  } finally {
    menyimpanPanduan.value = null;
  }
}

async function hapusPanduan(kunci: "video_tutorial" | "user_manual") {
  if (!bolehEdit.value || menyimpanPanduan.value) return;
  const label = kunci === "video_tutorial" ? "Video Tutorial" : "User Manual";
  if (!window.confirm(`Hapus ${label} dari halaman Login & Beranda SIP?`)) return;
  menyimpanPanduan.value = kunci;
  try {
    await api.delete(`/laporan/foto-login/panduan/${kunci}`);
    toast.success(`${label} dihapus`);
    await muatPanduan();
  } catch (e) {
    toast.error(getErrorMessage(e, `Gagal menghapus ${label}`));
  } finally {
    menyimpanPanduan.value = null;
  }
}

function bukaPdfManual() {
  pdfViewerOpen.value = true;
}

async function konfirmasiBersihkanLog365() {
  if (!bolehHapus.value || menghapusLogLama.value) return;
  menghapusLogLama.value = true;
  try {
    const { data } = await api.post("/laporan/foto-login/hapus-log-lama", {
      lebih_lama_dari_hari: 365,
    });
    toast.success(data?.message || "Log lama berhasil dibersihkan");
    konfirmasiHapusLogOpen.value = false;
    browseRef.value?.refresh();
    void muatPengaturan();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal membersihkan log lama"));
  } finally {
    menghapusLogLama.value = false;
  }
}

async function simpanRetensi() {
  if (!bolehEdit.value || menyimpanRetensi.value) return;
  const hari = Math.round(Number(inputRetensi.value));
  if (!Number.isFinite(hari) || hari < pengaturan.value.min_retensi_hari || hari > pengaturan.value.max_retensi_hari) {
    toast.warning(`Masa retensi harus antara ${pengaturan.value.min_retensi_hari} sampai ${pengaturan.value.max_retensi_hari} hari.`);
    return;
  }
  menyimpanRetensi.value = true;
  try {
    const { data } = await api.put("/laporan/foto-login/pengaturan", { retensi_hari: hari });
    toast.success(data?.message || "Masa simpan foto diperbarui");
    await muatPengaturan();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menyimpan pengaturan retensi"));
  } finally {
    menyimpanRetensi.value = false;
  }
}

function tutupPratinjau() {
  if (pratinjau.value?.url) URL.revokeObjectURL(pratinjau.value.url);
  pratinjau.value = null;
}

async function bukaFoto(row: Record<string, any>) {
  tutupPratinjau();
  const id = Number(row.Id);
  pratinjau.value = {
    id,
    nik: String(row.Nik || ""),
    nama: String(row.Nama || "-"),
    waktu_login: String(row.Waktu_Login || ""),
    ukuran: row.Ukuran_Foto ? Number(row.Ukuran_Foto) : null,
    perangkat: String(row.Perangkat || ""),
    ip: String(row.Ip || ""),
    url: "",
    loading: true,
    error: "",
  };
  try {
    const res = await api.get(`/laporan/foto-login/${id}/foto`, { responseType: "blob" });
    if (pratinjau.value && pratinjau.value.id === id) {
      pratinjau.value.url = URL.createObjectURL(res.data);
      pratinjau.value.loading = false;
    }
  } catch (e) {
    if (pratinjau.value && pratinjau.value.id === id) {
      pratinjau.value.error = getErrorMessage(e, "Gagal memuat foto login");
      pratinjau.value.loading = false;
    }
  }
}

async function hapusSatuFoto(row: Record<string, any>) {
  if (!bolehHapus.value || menghapusId.value) return;
  const id = Number(row.Id);
  const label = row.Nama ? `${row.Nama} (${row.Nik})` : `#${id}`;
  if (!window.confirm(`Hapus file foto login milik ${label}?\n\nRiwayat login tetap disimpan sebagai audit, hanya foto wajahnya yang dihapus dari database.`)) {
    return;
  }
  menghapusId.value = id;
  try {
    await api.delete(`/laporan/foto-login/${id}/foto`);
    toast.success("Foto login berhasil dihapus");
    selectedIds.value = selectedIds.value.filter((x) => x !== id);
    if (pratinjau.value?.id === id) tutupPratinjau();
    browseRef.value?.refresh();
    void muatPengaturan();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menghapus foto login"));
  } finally {
    menghapusId.value = null;
  }
}

async function hapusFotoTerpilih() {
  if (!bolehHapus.value || !selectedIds.value.length || membersihkanMassal.value) return;
  const jumlah = selectedIds.value.length;
  if (!window.confirm(`Hapus ${jumlah} foto login terpilih dari database?\n\nRiwayat log tetap utuh.`)) return;
  membersihkanMassal.value = true;
  try {
    const { data } = await api.post("/laporan/foto-login/hapus-foto-massal", { ids: selectedIds.value });
    toast.success(data?.message || "Foto terpilih berhasil dihapus");
    selectedIds.value = [];
    browseRef.value?.refresh();
    void muatPengaturan();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal menghapus foto terpilih"));
  } finally {
    membersihkanMassal.value = false;
  }
}

async function bersihkanFotoLama() {
  if (!bolehHapus.value || membersihkanMassal.value) return;
  const hari = pengaturan.value.retensi_hari;
  if (!window.confirm(`Bersihkan semua foto wajah lebih lama dari ${hari} hari dari database?\n\nJejak log login tetap tersimpan untuk audit.`)) return;
  membersihkanMassal.value = true;
  try {
    const { data } = await api.post("/laporan/foto-login/hapus-foto-massal", {
      lebih_lama_dari_hari: hari,
    });
    toast.success(data?.message || "Pembersihan foto selesai");
    selectedIds.value = [];
    browseRef.value?.refresh();
    void muatPengaturan();
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal membersihkan foto lama"));
  } finally {
    membersihkanMassal.value = false;
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    if (konfirmasiHapusLogOpen.value) konfirmasiHapusLogOpen.value = false;
    else if (pratinjau.value) tutupPratinjau();
  }
}

onMounted(() => {
  void muatPengaturan();
  void muatPanduan();
  window.addEventListener("keydown", onKeydown);
});

onUnmounted(() => {
  window.removeEventListener("keydown", onKeydown);
  tutupPratinjau();
});
</script>

<template>
  <div class="foto-login-page">
    <!-- Panel lipat: Masa Simpan Foto & Pembersihan -->
    <section class="panduan-card">
      <button
        type="button"
        class="panduan-toggle"
        :aria-expanded="panelRetensiTerbuka"
        @click="panelRetensiTerbuka = !panelRetensiTerbuka"
      >
        <div class="panduan-toggle-left">
          <MsIcon name="photo_library" :size="17" />
          <strong>Masa Simpan Foto &amp; Pembersihan</strong>
          <span class="status-pill neutral">
            {{ pengaturan.total_dengan_foto }} foto ({{ formatUkuran(pengaturan.total_ukuran_bytes) }})
          </span>
          <span class="status-pill ok">Retensi {{ pengaturan.retensi_hari }} hr</span>
          <span v-if="pengaturan.foto_lewat_retensi > 0" class="status-pill warn">
            {{ pengaturan.foto_lewat_retensi }} lewat masa simpan
          </span>
          <span v-if="pengaturan.log_lewat_365 > 0" class="status-pill warn">
            {{ pengaturan.log_lewat_365 }} log &gt; 365 hr
          </span>
        </div>
        <MsIcon :name="panelRetensiTerbuka ? 'expand_less' : 'expand_more'" :size="18" />
      </button>

      <div v-if="panelRetensiTerbuka" class="control-strip">
        <div class="strip-col">
          <div class="policy-head">
            <label class="policy-label" for="retensi-hari-input">Masa Simpan Foto</label>
            <button
              type="button"
              class="info-trigger"
              title="Informasi masa simpan & pembersihan"
              aria-label="Informasi masa simpan foto"
              @click="infoRetensiOpen = true"
            >
              <MsIcon name="info" :size="14" />
            </button>
          </div>
          <div class="policy-row">
            <input
              id="retensi-hari-input"
              v-model.number="inputRetensi"
              type="number"
              class="num-input"
              :min="pengaturan.min_retensi_hari"
              :max="pengaturan.max_retensi_hari"
              :disabled="!bolehEdit || menyimpanRetensi"
            />
            <span class="unit-text">hari</span>
            <button
              v-if="bolehEdit"
              type="button"
              class="btn primary"
              :disabled="menyimpanRetensi || Number(inputRetensi) === pengaturan.retensi_hari"
              @click="simpanRetensi"
            >
              {{ menyimpanRetensi ? "Menyimpan..." : "Simpan" }}
            </button>
            <button
              v-if="bolehHapus"
              type="button"
              class="btn danger-outline"
              :disabled="membersihkanMassal || pengaturan.foto_lewat_retensi === 0"
              :title="
                pengaturan.foto_lewat_retensi > 0
                  ? `Hapus sekarang ${pengaturan.foto_lewat_retensi} foto yang lebih lama dari ${pengaturan.retensi_hari} hari`
                  : `Belum ada foto yang melewati ${pengaturan.retensi_hari} hari`
              "
              @click="bersihkanFotoLama"
            >
              <MsIcon name="delete_sweep" :size="15" />
              <span>{{ membersihkanMassal ? "Membersihkan..." : `Bersihkan Foto > ${pengaturan.retensi_hari} Hr` }}</span>
              <span v-if="pengaturan.foto_lewat_retensi > 0" class="mini-badge danger">{{ pengaturan.foto_lewat_retensi }}</span>
            </button>
          </div>
          <span v-if="pengaturan.updated_at" class="policy-hint">
            Diatur oleh {{ pengaturan.updated_by }} · {{ formatTanggalWaktu(pengaturan.updated_at) }}
          </span>
        </div>

        <div v-if="bolehHapus" class="strip-col is-divider">
          <div class="policy-head">
            <span class="policy-label">Log Login (&gt; 1 Tahun)</span>
            <button
              type="button"
              class="info-trigger"
              title="Informasi pembersihan log login"
              aria-label="Informasi pembersihan log login"
              @click="infoLogOpen = true"
            >
              <MsIcon name="info" :size="14" />
            </button>
          </div>
          <div class="policy-row">
            <button
              type="button"
              class="btn warn-outline"
              :disabled="menghapusLogLama || pengaturan.log_lewat_365 === 0"
              :title="
                pengaturan.log_lewat_365 > 0
                  ? `${pengaturan.log_lewat_365} baris log lebih lama dari 365 hari`
                  : 'Belum ada log yang lebih lama dari 365 hari'
              "
              @click="konfirmasiHapusLogOpen = true"
            >
              <MsIcon name="auto_delete" :size="15" />
              <span>Bersihkan Log &gt; 365 Hari</span>
              <span v-if="pengaturan.log_lewat_365 > 0" class="mini-badge">{{ pengaturan.log_lewat_365 }}</span>
            </button>
          </div>
          <span class="policy-hint">
            <template v-if="pengaturan.log_hapus_terakhir">
              Terakhir: {{ pengaturan.log_hapus_terakhir.oleh }} · {{ pengaturan.log_hapus_terakhir.info }}
              ({{ formatTanggalWaktu(pengaturan.log_hapus_terakhir.pada) }})
            </template>
            <template v-else>
              {{
                pengaturan.log_lewat_365 > 0
                  ? `${pengaturan.log_lewat_365} baris log siap dibersihkan.`
                  : "Belum ada log > 365 hari."
              }}
            </template>
          </span>
        </div>
      </div>
    </section>

    <!-- Panel lipat: Panduan & Video Tutorial SIP (tampil di Login & Beranda SIP) -->
    <section class="panduan-card">
      <button
        type="button"
        class="panduan-toggle"
        :aria-expanded="panelPanduanTerbuka"
        @click="panelPanduanTerbuka = !panelPanduanTerbuka"
      >
        <div class="panduan-toggle-left">
          <MsIcon name="menu_book" :size="17" />
          <strong>Panduan &amp; Video Tutorial SIP</strong>
          <span class="status-pill" :class="panduanVideo.tersedia ? 'ok' : 'neutral'">
            Video: {{ panduanVideo.tersedia ? "Aktif" : "Belum diatur" }}
          </span>
          <span class="status-pill" :class="panduanManual.tersedia ? 'ok' : 'neutral'">
            Panduan: {{ panduanManual.tersedia ? (panduanManual.tipe === "pdf" ? "PDF" : "Link") : "Belum diatur" }}
          </span>
        </div>
        <MsIcon :name="panelPanduanTerbuka ? 'expand_less' : 'expand_more'" :size="18" />
      </button>

      <div v-if="panelPanduanTerbuka" class="panduan-body">
        <div class="panduan-col">
          <div class="panduan-col-head">
            <label class="policy-label" for="video-tutorial-url">
              <MsIcon name="play_circle" :size="15" />
              <span>Video Tutorial</span>
            </label>
            <span class="panduan-sub">Link YouTube / Google Drive</span>
          </div>
          <div class="policy-row">
            <input
              id="video-tutorial-url"
              v-model="inputVideoUrl"
              type="url"
              class="url-input"
              placeholder="https://drive.google.com/... atau https://youtu.be/..."
              :disabled="!bolehEdit || menyimpanPanduan === 'video_tutorial'"
            />
            <button
              v-if="bolehEdit"
              type="button"
              class="btn primary"
              :disabled="menyimpanPanduan === 'video_tutorial' || !inputVideoUrl.trim()"
              @click="simpanVideoTutorial"
            >
              {{ menyimpanPanduan === "video_tutorial" ? "Menyimpan..." : "Simpan" }}
            </button>
            <a
              v-if="panduanVideo.tersedia && panduanVideo.url"
              :href="panduanVideo.url"
              target="_blank"
              rel="noopener"
              class="btn secondary link-btn"
            >
              Buka
            </a>
            <button
              v-if="bolehEdit && panduanVideo.tersedia"
              type="button"
              class="btn danger-outline"
              :disabled="menyimpanPanduan === 'video_tutorial'"
              @click="hapusPanduan('video_tutorial')"
            >
              Hapus
            </button>
          </div>
          <span v-if="panduanVideo.updated_at" class="policy-hint">
            Diperbarui oleh {{ panduanVideo.updated_by }} · {{ formatTanggalWaktu(panduanVideo.updated_at) }}
          </span>
        </div>

        <div class="panduan-col">
          <div class="panduan-col-head">
            <span class="policy-label">
              <MsIcon name="description" :size="15" />
              <span>Buku Panduan SIP</span>
            </span>
            <div class="mode-switch">
              <button
                type="button"
                class="mode-btn"
                :class="{ active: modeManual === 'link' }"
                :disabled="!bolehEdit"
                @click="modeManual = 'link'"
              >
                Link (Google Drive)
              </button>
              <button
                type="button"
                class="mode-btn"
                :class="{ active: modeManual === 'pdf' }"
                :disabled="!bolehEdit"
                @click="modeManual = 'pdf'"
              >
                Upload PDF
              </button>
            </div>
          </div>

          <div v-if="modeManual === 'link'" class="policy-row">
            <input
              v-model="inputManualUrl"
              type="url"
              class="url-input"
              placeholder="https://drive.google.com/file/d/..."
              :disabled="!bolehEdit || menyimpanPanduan === 'user_manual'"
            />
            <button
              v-if="bolehEdit"
              type="button"
              class="btn primary"
              :disabled="menyimpanPanduan === 'user_manual' || !inputManualUrl.trim()"
              @click="simpanUserManual"
            >
              {{ menyimpanPanduan === "user_manual" ? "Menyimpan..." : "Simpan" }}
            </button>
            <a
              v-if="panduanManual.tersedia && panduanManual.tipe === 'link' && panduanManual.url"
              :href="panduanManual.url"
              target="_blank"
              rel="noopener"
              class="btn secondary link-btn"
            >
              Buka
            </a>
            <button
              v-if="bolehEdit && panduanManual.tersedia"
              type="button"
              class="btn danger-outline"
              :disabled="menyimpanPanduan === 'user_manual'"
              @click="hapusPanduan('user_manual')"
            >
              Hapus
            </button>
          </div>

          <div v-else class="policy-row">
            <label
              class="file-picker"
              :class="{ 'is-disabled': !bolehEdit || menyimpanPanduan === 'user_manual', 'has-file': !!fileManual }"
            >
              <input
                ref="fileManualInput"
                type="file"
                accept="application/pdf,.pdf"
                class="sr-only"
                :disabled="!bolehEdit || menyimpanPanduan === 'user_manual'"
                @change="onPilihFileManual"
              />
              <MsIcon name="upload_file" :size="15" class="file-picker-icon" />
              <span class="file-picker-text">
                {{ fileManual ? fileManual.name : "Pilih file PDF..." }}
              </span>
            </label>
            <button
              v-if="bolehEdit"
              type="button"
              class="btn primary"
              :disabled="!fileManual || menyimpanPanduan === 'user_manual'"
              @click="simpanUserManual"
            >
              {{ menyimpanPanduan === "user_manual" ? "Mengunggah..." : "Unggah PDF" }}
            </button>
            <button
              v-if="panduanManual.tersedia && panduanManual.tipe === 'pdf'"
              type="button"
              class="btn secondary"
              @click="bukaPdfManual"
            >
              Lihat PDF
            </button>
            <button
              v-if="bolehEdit && panduanManual.tersedia"
              type="button"
              class="btn danger-outline"
              :disabled="menyimpanPanduan === 'user_manual'"
              @click="hapusPanduan('user_manual')"
            >
              Hapus
            </button>
          </div>

          <span class="policy-hint">
            <template v-if="panduanManual.tersedia && panduanManual.tipe === 'pdf'">
              File aktif: <b>{{ panduanManual.file_nama }}</b> ({{ formatUkuran(panduanManual.file_ukuran) }})
              <template v-if="panduanManual.updated_at"> · {{ formatTanggalWaktu(panduanManual.updated_at) }}</template>
            </template>
            <template v-else-if="panduanManual.updated_at">
              Diperbarui oleh {{ panduanManual.updated_by }} · {{ formatTanggalWaktu(panduanManual.updated_at) }}
            </template>
            <template v-else>
              Tautan atau PDF yang disimpan di sini otomatis muncul di halaman Login &amp; Beranda SIP.
            </template>
          </span>
        </div>
      </div>
    </section>

    <div class="browse-wrap">
      <BaseBrowse
        ref="browseRef"
        module-title="SIP Login"
        module-subtitle="Log verifikasi foto wajah saat login aplikasi SIP (Sistem Izin Pegawai) dan kontrol masa simpan"
        endpoint="/laporan/foto-login"
        :columns="columns"
        primary-key="Id"
        has-period
        :default-start="firstDayOfMonth()"
        :can-delete="false"
        :exportable="false"
        search-placeholder="Cari NIK / nama / pabrik / departemen / IP..."
        :per-page="25"
        @loaded="selectedIds = []"
      >
        <template #module-icon>
          <img src="/img/sip.png" alt="Logo SIP" width="28" height="28" class="sip-title-logo" />
        </template>

        <template #toolbar-extra>
          <button
            v-if="bolehHapus && selectedIds.length > 0"
            type="button"
            class="tool-btn danger-bulk"
            :disabled="membersihkanMassal"
            @click="hapusFotoTerpilih"
          >
            <MsIcon name="delete" :size="15" />
            <span>Hapus {{ selectedIds.length }} Foto Terpilih</span>
          </button>
        </template>

        <template #cell="{ row, column, text }">
          <template v-if="column.key === '_pilih'">
            <input
              v-if="row.Ada_Foto"
              type="checkbox"
              :checked="isSelected(Number(row.Id))"
              aria-label="Pilih foto"
              @change="toggleSelect(Number(row.Id))"
            />
            <span v-else class="muted">–</span>
          </template>
          <span
            v-else-if="column.key === 'Status_Label'"
            class="status-pill"
            :class="kelasStatus(row.Status)"
          >
            {{ row.Status_Label }}
          </span>
          <span v-else-if="column.key === 'Jml_Pengajuan'" class="mono">
            {{ row.Jml_Pengajuan > 0 ? `${row.Jml_Pengajuan} tiket` : "–" }}
          </span>
          <template v-else-if="column.key === 'Keterangan'">
            <span v-if="row.Status === 'foto_dihapus'" class="muted">
              Dihapus {{ row.Dihapus_Oleh === "sistem_retensi" ? "otomatis (retensi)" : `oleh ${row.Dihapus_Oleh || "admin"}` }}
              <template v-if="row.Dihapus_Pada"> · {{ formatTanggalWaktu(row.Dihapus_Pada) }}</template>
            </span>
            <span v-else>{{ row.Keterangan || "–" }}</span>
          </template>
          <template v-else>{{ text || "–" }}</template>
        </template>

        <template #row-actions="{ row }">
          <div class="row-actions">
            <button
              v-if="row.Ada_Foto"
              type="button"
              class="act-btn view"
              title="Lihat foto verifikasi login"
              @click="bukaFoto(row)"
            >
              <MsIcon name="photo_camera" :size="14" />
              <span>Foto</span>
            </button>
            <button
              v-if="row.Ada_Foto && bolehHapus"
              type="button"
              class="act-btn del"
              title="Hapus file foto (log tetap disimpan)"
              :disabled="menghapusId === Number(row.Id)"
              @click="hapusSatuFoto(row)"
            >
              <MsIcon name="delete" :size="14" />
            </button>
            <span v-if="!row.Ada_Foto" class="muted">–</span>
          </div>
        </template>
      </BaseBrowse>
    </div>

    <!-- Modal pratinjau foto wajah -->
    <Teleport to="body">
      <div v-if="pratinjau" class="modal-backdrop" role="dialog" aria-modal="true" @click.self="tutupPratinjau">
        <div class="modal-card">
          <div class="modal-head">
            <div>
              <strong>{{ pratinjau.nama }}</strong>
              <span class="mono muted"> ({{ pratinjau.nik }})</span>
              <div class="modal-sub">Login: {{ formatTanggalWaktu(pratinjau.waktu_login) }}</div>
            </div>
            <button type="button" class="modal-close" aria-label="Tutup" @click="tutupPratinjau">
              <MsIcon name="close" :size="18" />
            </button>
          </div>

          <div class="modal-body">
            <div v-if="pratinjau.loading" class="modal-state">Memuat foto...</div>
            <div v-else-if="pratinjau.error" class="modal-state error">{{ pratinjau.error }}</div>
            <img v-else-if="pratinjau.url" :src="pratinjau.url" :alt="`Foto login ${pratinjau.nama}`" class="preview-img" />
          </div>

          <div class="modal-meta">
            <span v-if="pratinjau.ukuran">Ukuran: {{ formatUkuran(pratinjau.ukuran) }}</span>
            <span v-if="pratinjau.ip">IP: {{ pratinjau.ip }}</span>
          </div>
          <div v-if="pratinjau.perangkat" class="modal-ua">{{ pratinjau.perangkat }}</div>

          <div class="modal-foot">
            <button
              v-if="bolehHapus && pratinjau.url"
              type="button"
              class="btn danger-outline"
              :disabled="menghapusId === pratinjau.id"
              @click="hapusSatuFoto({ Id: pratinjau.id, Nik: pratinjau.nik, Nama: pratinjau.nama })"
            >
              <MsIcon name="delete" :size="15" />
              <span>Hapus Foto Ini</span>
            </button>
            <button type="button" class="btn secondary" @click="tutupPratinjau">Tutup</button>
          </div>
        </div>
      </div>

      <!-- Modal info masa simpan foto -->
      <div
        v-if="infoRetensiOpen"
        class="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Informasi Masa Simpan Foto"
        @click.self="infoRetensiOpen = false"
      >
        <div class="modal-card confirm-card">
          <div class="modal-head">
            <div class="confirm-head-left">
              <span class="info-modal-icon"><MsIcon name="info" :size="18" /></span>
              <strong>Informasi Masa Simpan Foto</strong>
            </div>
            <button type="button" class="modal-close" aria-label="Tutup" @click="infoRetensiOpen = false">
              <MsIcon name="close" :size="18" />
            </button>
          </div>
          <div class="confirm-body">
            <p>
              Masa simpan foto dapat diatur antara <b>{{ pengaturan.min_retensi_hari }} sampai {{ pengaturan.max_retensi_hari }} hari</b>.
              Foto yang melewati masa simpan dibersihkan otomatis tiap <b>1–6 jam</b> (riwayat log tetap aman).
            </p>
            <p class="confirm-note">
              Jika baru memperpendek masa simpan, Anda dapat langsung menekan <b>Bersihkan Foto</b> tanpa menunggu jadwal otomatis.
            </p>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn primary" @click="infoRetensiOpen = false">Mengerti</button>
          </div>
        </div>
      </div>

      <!-- Modal info pembersihan log > 365 hari -->
      <div
        v-if="infoLogOpen"
        class="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Informasi Pembersihan Log Login"
        @click.self="infoLogOpen = false"
      >
        <div class="modal-card confirm-card">
          <div class="modal-head">
            <div class="confirm-head-left">
              <span class="info-modal-icon"><MsIcon name="info" :size="18" /></span>
              <strong>Informasi Pembersihan Log Login</strong>
            </div>
            <button type="button" class="modal-close" aria-label="Tutup" @click="infoLogOpen = false">
              <MsIcon name="close" :size="18" />
            </button>
          </div>
          <div class="confirm-body">
            <p>
              Pembersihan <b>Log &gt; 365 Hari</b> terpisah dari foto dan hanya menghapus baris riwayat login di atas 1 tahun secara permanen.
            </p>
            <p class="confirm-note">
              Catatan waktu &amp; pelaku pembersihan terakhir tetap tersimpan sebagai jejak audit.
            </p>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn primary" @click="infoLogOpen = false">Mengerti</button>
          </div>
        </div>
      </div>

      <!-- Modal konfirmasi hapus log > 365 hari -->
      <div
        v-if="konfirmasiHapusLogOpen"
        class="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Konfirmasi bersihkan log lama"
        @click.self="konfirmasiHapusLogOpen = false"
      >
        <div class="modal-card confirm-card">
          <div class="modal-head">
            <div class="confirm-head-left">
              <span class="confirm-icon"><MsIcon name="warning" :size="18" /></span>
              <strong>Bersihkan Log &gt; 365 Hari?</strong>
            </div>
            <button type="button" class="modal-close" aria-label="Tutup" @click="konfirmasiHapusLogOpen = false">
              <MsIcon name="close" :size="18" />
            </button>
          </div>
          <div class="confirm-body">
            <p>
              Sebanyak <strong>{{ pengaturan.log_lewat_365 }} baris log login</strong> yang usianya lebih dari
              <strong>365 hari (1 tahun)</strong> akan dihapus permanen dari database.
            </p>
            <p class="muted">
              Log login dalam 1 tahun terakhir tetap aman dan tidak tersentuh. Tindakan ini tidak dapat dibatalkan.
            </p>
          </div>
          <div class="modal-foot">
            <button
              type="button"
              class="btn secondary"
              :disabled="menghapusLogLama"
              @click="konfirmasiHapusLogOpen = false"
            >
              Batal
            </button>
            <button
              type="button"
              class="btn danger-solid"
              :disabled="menghapusLogLama"
              @click="konfirmasiBersihkanLog365"
            >
              {{ menghapusLogLama ? "Membersihkan..." : "Ya, Bersihkan Log Lama" }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <PdfViewerModal
      :open="pdfViewerOpen"
      endpoint="/laporan/foto-login/panduan/user_manual/file"
      :judul="panduanManual.file_nama || 'User Manual SIP'"
      @close="pdfViewerOpen = false"
    />
  </div>
</template>

<style scoped>
.foto-login-page {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 8px 10px 14px;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  background: var(--ds-bg, #e8ecf1);
}

.control-strip {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: start;
  gap: 20px;
  padding: 12px 16px;
  border-top: 1px solid #e2e8f0;
  background: #ffffff;
}

.stat-group {
  display: flex;
  gap: 8px;
  align-items: stretch;
}

.stat-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  padding: 6px 11px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  white-space: nowrap;
}

.stat-card.is-warn {
  background: #fffbeb;
  border-color: #fde68a;
}

.stat-label {
  font-size: 11px;
  font-weight: 600;
  color: #64748b;
}

.stat-value {
  font-size: 14.5px;
  font-weight: 800;
  color: #0f172a;
}

.stat-value.text-warn {
  color: #b45309;
}

.stat-sub {
  font-size: 11.5px;
  font-weight: 600;
  color: #64748b;
}

.strip-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.strip-col.is-divider {
  padding-left: 14px;
  border-left: 1px solid #e2e8f0;
}

.policy-head {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.info-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
}

.info-trigger:hover {
  background: #e2e8f0;
  color: #1e293b;
}

.info-modal-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: #e0f2fe;
  color: #0369a1;
}

@media (max-width: 900px) {
  .control-strip {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .strip-col.is-divider {
    padding-left: 0;
    padding-top: 12px;
    border-left: none;
    border-top: 1px solid #e2e8f0;
  }
}

.policy-label {
  font-size: 11.5px;
  font-weight: 700;
  color: #334155;
}

.policy-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.policy-hint {
  font-size: 11px;
  color: #64748b;
}

.num-input {
  width: 72px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 600;
  color: #0f172a;
  background: #ffffff;
}

.unit-text {
  font-size: 12px;
  color: #475569;
}

.btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  border: 1px solid transparent;
}

.btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn.primary {
  background: #1b5e9e;
  color: #ffffff;
}

.btn.primary:hover:not(:disabled) {
  background: #154d82;
}

.btn.secondary {
  background: #f1f5f9;
  color: #334155;
  border-color: #cbd5e1;
}

.btn.danger-outline {
  background: #fff5f5;
  color: #b91c1c;
  border-color: #fecaca;
}

.btn.danger-outline:hover:not(:disabled) {
  background: #fee2e2;
}

.btn.warn-outline {
  background: #fffbeb;
  color: #b45309;
  border-color: #fde68a;
}

.btn.warn-outline:hover:not(:disabled) {
  background: #fef3c7;
}

.btn.danger-solid {
  background: #dc2626;
  color: #ffffff;
}

.btn.danger-solid:hover:not(:disabled) {
  background: #b91c1c;
}

.mini-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: #f59e0b;
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 800;
}

.mini-badge.danger {
  background: #dc2626;
}

.confirm-card {
  max-width: 430px;
}

.confirm-head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #0f172a;
}

.confirm-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: #fef3c7;
  color: #b45309;
}

.confirm-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  line-height: 1.5;
  color: #1e293b;
}

.confirm-body p {
  margin: 0;
}

.pdf-viewer-card {
  max-width: min(960px, 95vw);
  height: min(86vh, 780px);
}

.pdf-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pdf-viewer-body {
  flex: 1;
  min-height: 0;
  background: #1e293b;
  display: flex;
  align-items: center;
  justify-content: center;
}

.pdf-iframe {
  width: 100%;
  height: 100%;
  border: none;
  background: #ffffff;
}

.browse-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.sip-title-logo {
  width: 28px;
  height: 28px;
  object-fit: contain;
  display: block;
  flex-shrink: 0;
}

.panduan-card {
  background: #ffffff;
  border: 1px solid #d7e0ea;
  border-radius: 10px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  overflow: hidden;
}

.panduan-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 14px;
  border: none;
  background: transparent;
  color: #1e293b;
  font-size: 12.5px;
  cursor: pointer;
}

.panduan-toggle:hover {
  background: #f8fafc;
}

.panduan-toggle-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.panduan-body {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
  gap: 12px;
  padding: 12px 14px 14px;
  border-top: 1px solid #e2e8f0;
  background: #f8fafc;
}

.panduan-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 13px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
}

.panduan-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
  flex-wrap: wrap;
}

.panduan-col-head .policy-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.panduan-sub {
  font-size: 11.5px;
  color: #64748b;
}

.mode-switch {
  display: inline-flex;
  padding: 2px;
  border: 1px solid #cbd5e1;
  border-radius: 7px;
  background: #f1f5f9;
  gap: 2px;
}

.mode-btn {
  border: none;
  border-radius: 5px;
  background: transparent;
  padding: 3px 9px;
  font-size: 11px;
  font-weight: 700;
  color: #475569;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.mode-btn.active {
  background: #1b5e9e;
  color: #ffffff;
}

.url-input {
  flex: 1;
  min-width: 180px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  font-size: 12.5px;
  color: #0f172a;
  background: #ffffff;
}

.url-input:focus {
  outline: none;
  border-color: #1b5e9e;
  box-shadow: 0 0 0 2px rgba(27, 94, 158, 0.14);
}

.file-picker {
  flex: 1 1 110px;
  min-width: 110px;
  height: 32px;
  padding: 0 9px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px dashed #94a3b8;
  border-radius: 6px;
  background: #f8fafc;
  color: #475569;
  font-size: 12.5px;
  cursor: pointer;
  overflow: hidden;
  transition: border-color 140ms ease, background-color 140ms ease;
}

.file-picker:hover:not(.is-disabled) {
  border-color: #1b5e9e;
  background: #f0f7ff;
  color: #0f172a;
}

.file-picker.has-file {
  border-style: solid;
  border-color: #93c5fd;
  background: #eff6ff;
  color: #1e3a8a;
}

.file-picker.is-disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.file-picker-icon {
  flex-shrink: 0;
  color: #1b5e9e;
}

.file-picker-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.link-btn {
  text-decoration: none;
}

.browse-wrap :deep(.browse-panel) {
  height: 100%;
}

.tool-btn.danger-bulk {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid #fecaca;
  background: #fee2e2;
  color: #b91c1c;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.status-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.status-pill.ok {
  background: #dcfce7;
  color: #166534;
}

.status-pill.warn {
  background: #fef3c7;
  color: #92400e;
}

.status-pill.neutral {
  background: #f1f5f9;
  color: #475569;
}

.row-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.act-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  font-size: 11.5px;
  font-weight: 700;
  cursor: pointer;
}

.act-btn.view {
  color: #1b5e9e;
  border-color: #bfdbfe;
  background: #eff6ff;
}

.act-btn.view:hover {
  background: #dbeafe;
}

.act-btn.del {
  color: #b91c1c;
  border-color: #fecaca;
  background: #fff5f5;
  padding: 0 6px;
}

.act-btn.del:hover:not(:disabled) {
  background: #fee2e2;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.muted {
  color: #64748b;
  font-size: 12px;
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2500;
  background: rgba(15, 23, 42, 0.52);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.modal-card {
  width: 100%;
  max-width: 460px;
  background: #ffffff;
  border-radius: 12px;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.35);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid #e2e8f0;
}

.modal-sub {
  font-size: 12px;
  color: #64748b;
  margin-top: 2px;
}

.modal-close {
  border: none;
  background: transparent;
  color: #64748b;
  cursor: pointer;
  padding: 4px;
  border-radius: 6px;
}

.modal-close:hover {
  background: #f1f5f9;
  color: #0f172a;
}

.modal-body {
  background: #0f172a;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 240px;
  max-height: 380px;
}

.preview-img {
  max-width: 100%;
  max-height: 380px;
  object-fit: contain;
  display: block;
}

.modal-state {
  color: #e2e8f0;
  font-size: 13px;
  padding: 24px;
  text-align: center;
}

.modal-state.error {
  color: #fecaca;
}

.modal-meta {
  display: flex;
  gap: 14px;
  padding: 10px 16px 0;
  font-size: 12px;
  color: #475569;
  font-weight: 600;
}

.modal-ua {
  padding: 4px 16px 10px;
  font-size: 11px;
  color: #64748b;
  word-break: break-word;
}

.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 16px 14px;
  border-top: 1px solid #e2e8f0;
}
</style>
