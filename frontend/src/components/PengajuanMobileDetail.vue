<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import { api, getErrorMessage } from "@/api/axios";
import DateInput from "@/components/fields/DateInput.vue";
import { formatTanggal, formatTanggalWaktu } from "@/utils/format";

/**
 * Detail satu pengajuan dari aplikasi karyawan.
 *
 * `mode="monitor"` (default) hanya-baca. `mode="approval"` menampilkan panel
 * keputusan HRD; tombol hanya muncul bila `bolehApprove` (hak edit
 * `frmApprovalHrd`) dan masih ada NIK berstatus menunggu HRD.
 *
 * HRD dapat memilih NIK tertentu (checkbox / klik baris), keputusan berlaku per
 * NIK terpilih, nomor IJN/LEM terbit per NIK, tiket bisa diproses bertahap.
 */
const props = withDefaults(
  defineProps<{
    jenis: "ijin" | "lembur";
    tiket: string;
    mode?: "monitor" | "approval";
    bolehApprove?: boolean;
  }>(),
  { mode: "monitor", bolehApprove: false }
);

const emit = defineEmits<{ (e: "approved", payload?: { tiketSelesai?: boolean }): void }>();
const toast = useToast();

const data = ref<any>(null);
const loading = ref(true);
const pesan = ref("");
const pesanAksi = ref("");
const pesanDataBerubah = ref("");
const detailCardEl = ref<HTMLElement | null>(null);
const staleBannerEl = ref<HTMLElement | null>(null);
const memproses = ref(false);
const formTolak = ref(false);
const alasan = ref<string | null>(null);
const catatan = ref("");
const selectedNiks = ref<string[]>([]);

// Verifikasi ulang / ubah data pengajuan oleh HRD (setelah lolos Manager)
const KETERANGAN_IJIN = [
  { value: 0, label: "Sakit" },
  { value: 1, label: "Ijin" },
  { value: 3, label: "Lain Lain" },
];
const OPSI_PANGGILAN = [
  { value: false, label: "Biasa" },
  { value: true, label: "Panggilan" },
];
const OPSI_ALASAN_TOLAK = [
  { value: "1", label: "Tidak Sesuai" },
  { value: "2", label: "Melewati Jam" },
];
const DASAR_ATURAN_IZIN_TOLAK: Record<number, { pasal: string; judul: string; ringkasan: string }> = {
  1: {
    pasal: "Buku Saku Karyawan No. 016/EKS/HRD-KP/V/2024 — Bagian A.2.b.1 & D.2",
    judul: "Ketentuan Izin Terlambat",
    ringkasan: "Karyawan wajib memberitahu atasan; datang >15 menit tanpa pemberitahuan/izin atasan terhitung ALPHA.",
  },
  2: {
    pasal: "Ketentuan Pengajuan Izin",
    judul: "Ketentuan Izin 1/2 Hari",
    ringkasan: "Pengajuan maksimal pada hari H sebelum jam selesai izin (tidak bisa H+1) dan memerlukan persetujuan atasan.",
  },
  3: {
    pasal: "Buku Saku Karyawan No. 016/EKS/HRD-KP/V/2024 — Bagian A.2.b.4 & A.2.a.2",
    judul: "Ketentuan Izin Tidak Masuk",
    ringkasan: "Terjadwal wajib mengajukan izin minimal H-3; batas pengajuan maksimal H+1 hari kerja 10.00 WIB; sakit wajib surat keterangan dokter, lelayu wajib bukti; tanpa pengajuan ALPHA.",
  },
  4: {
    pasal: "Buku Saku Karyawan No. 016/EKS/HRD-KP/V/2024 — Bagian A.2.b.2",
    judul: "Ketentuan Izin Meninggalkan Pekerjaan",
    ringkasan: "Durasi maksimal 2 jam (lebih dari 2 jam gunakan jenis Izin 1/2 Hari) dan memerlukan persetujuan atasan.",
  },
  5: {
    pasal: "Buku Saku Karyawan No. 016/EKS/HRD-KP/V/2024 — Bagian A.2.a.2",
    judul: "Ketentuan Perijinan Dinas Luar",
    ringkasan: "Pengajuan maksimal H+1 hari kerja pukul 10.00 WIB dari tanggal akhir izin.",
  },
};
const dasarAturanIzinAktif = computed(() => {
  if (props.jenis !== "ijin") return null;
  const id = Number(data.value?.pj_ji_id || 0);
  return DASAR_ATURAN_IZIN_TOLAK[id] || null;
});
const PAKAI_JAM2 = [2, 4, 5];
const TANPA_JAM = [3];
interface DraftRincianLembur {
  tanggal: string;
  jam_mulai: string;
  jam_akhir: string;
  keterangan: string;
  panggilan: boolean;
  hari_libur: boolean;
}
const modeUbah = ref(false);
const menyimpanUbah = ref(false);
const opsiJenisIjin = ref<{ Kode: number; Keterangan: string }[]>([]);
const keteranganHrd = ref<number | null>(null);
const formIjin = ref({
  jenis_ijin_id: 0,
  alasan: "",
  tanggal: "",
  tanggal2: "",
  jam: "",
  jam2: "",
  catatan_ubah: "",
});
const wajibCatatanUbah = computed(() => {
  if (props.jenis !== "ijin" || !data.value) return false;
  const jenisBerubah = Number(formIjin.value.jenis_ijin_id || 0) !== Number(data.value.jenis_ijin_id || 0);
  const alasanBerubah = String(formIjin.value.alasan || "").trim() !== String(data.value.alasan || "").trim();
  return jenisBerubah || alasanBerubah;
});
const formLembur = ref({
  jenis_kerja: "",
  rincian: {} as Record<string, DraftRincianLembur>,
});
const ijinPakaiJam = computed(() => !TANPA_JAM.includes(Number(formIjin.value.jenis_ijin_id)));
const ijinPakaiJam2 = computed(() => PAKAI_JAM2.includes(Number(formIjin.value.jenis_ijin_id)));
const ijinKolektif = computed(() => String(data.value?.tipe || "") === "kolektif");

const isApproval = computed(() => props.mode === "approval");
const basePath = computed(() =>
  isApproval.value ? "/transaksi/approval-hrd" : "/transaksi/pengajuan-mobile"
);

const karyawanList = computed<any[]>(() => data.value?.karyawan || []);
const izinLain = computed<any[]>(() => (Array.isArray(data.value?.izin_lain) ? data.value.izin_lain : []));
function izinLainNik(nik: string): any[] {
  return izinLain.value.filter((x) => String(x.nik) === String(nik));
}
const pendingNiks = computed(() =>
  karyawanList.value
    .filter((k: any) => String(k.status_hrd || "menunggu") === "menunggu")
    .map((k: any) => String(k.nik))
);
const bisaProses = computed(
  () =>
    isApproval.value &&
    props.bolehApprove &&
    ["menunggu_atasan", "menunggu_manager", "menunggu_hrd"].includes(
      String(data.value?.status || "")
    ) &&
    pendingNiks.value.length > 0
);
const sudahAdaDokumenTerbit = computed(() =>
  karyawanList.value.some((k: any) => Boolean(String(k.nomor_dokumen || "").trim()))
);
const bisaHapus = computed(
  () =>
    isApproval.value &&
    props.bolehApprove &&
    Boolean(data.value) &&
    String(data.value?.status || "") !== "dibatalkan" &&
    !sudahAdaDokumenTerbit.value
);
const showCheckbox = computed(() => isApproval.value && bisaProses.value);
const adalahBypassHrd = computed(
  () => bisaProses.value && String(data.value?.status || "") !== "menunggu_hrd"
);
const selectedPending = computed(() =>
  selectedNiks.value.filter((n) => pendingNiks.value.includes(String(n)))
);
const allPendingSelected = computed(
  () => pendingNiks.value.length > 0 && selectedPending.value.length === pendingNiks.value.length
);
const somePendingSelected = computed(
  () => selectedPending.value.length > 0 && !allPendingSelected.value
);

const ringkasan = computed(() => {
  const r = data.value?.ringkasan_hrd;
  const setuju = r ? Number(r.setuju || 0) : karyawanList.value.filter((k: any) => String(k.status_hrd || "menunggu") === "disetujui").length;
  const tolak = r ? Number(r.tolak || 0) : karyawanList.value.filter((k: any) => String(k.status_hrd || "menunggu") === "ditolak").length;
  const menunggu = r ? Number(r.menunggu || 0) : karyawanList.value.filter((k: any) => !["disetujui", "ditolak"].includes(String(k.status_hrd || "menunggu"))).length;
  const bagian: string[] = [];
  if (setuju > 0) bagian.push(`${setuju} diterima`);
  if (tolak > 0) bagian.push(`${tolak} ditolak`);
  if (menunggu > 0) bagian.push(`${menunggu} menunggu`);
  return bagian.join(", ") || "0 karyawan";
});

const bolehLampiran = computed(() => {
  if (!data.value) return false;
  if (isApproval.value) return true;
  if (["menunggu_hrd", "diterima", "sebagian"].includes(data.value.status)) return true;
  return (data.value.tahapan || []).some(
    (t: any) => (t.tahap === "manager" || t.tahap === "direktur") && t.status === "disetujui"
  );
});

const rentang = computed(() => {
  if (!data.value) return "-";
  if (props.jenis === "lembur") {
    const unik = [
      ...new Set(
        karyawanList.value
          .flatMap((k: any) => (k.rincian || []).map((r: any) => String(r.tanggal || "").slice(0, 10)))
          .filter((s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s))
      ),
    ].sort();
    if (unik.length > 0) {
      const keHari = (iso: string) => {
        const [y, m, d] = iso.split("-").map(Number);
        return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
      };
      const grup: [string, string][] = [];
      let awal = unik[0];
      let akhir = unik[0];
      let hariAkhir = keHari(unik[0]);
      for (let i = 1; i < unik.length; i++) {
        const h = keHari(unik[i]);
        if (h === hariAkhir + 1) {
          akhir = unik[i];
          hariAkhir = h;
        } else {
          grup.push([awal, akhir]);
          awal = unik[i];
          akhir = unik[i];
          hariAkhir = h;
        }
      }
      grup.push([awal, akhir]);
      return grup
        .map(([a, b]) => (a === b ? formatTanggal(a) : `${formatTanggal(a)} s/d ${formatTanggal(b)}`))
        .join(", ");
    }
  }
  const a = formatTanggal(data.value.tanggal);
  const b = formatTanggal(data.value.tanggal2);
  if (a === "-" && b === "-") return "-";
  return !b || b === "-" || a === b ? a : `${a} s/d ${b}`;
});

const unitPengaju = computed(() => {
  if (!data.value) return "-";
  const pabrik = data.value.pabrik_nama || data.value.pabrik;
  const bagian = data.value.bagian || data.value.pengaju_bagian || data.value.pengaju_jabatan;
  return [pabrik, bagian].filter(Boolean).join(" · ") || "-";
});

const jadwalIjin = computed(() => {
  if (!data.value) return "-";
  const r1 = formatJamRingkas(data.value.jam);
  const r2 = formatJamRingkas(data.value.jam2);
  const j1 = r1 && r1 !== "00:00" ? r1 : "";
  const j2 = r2 && r2 !== "00:00" ? r2 : "";
  if (!j1 && !j2) return rentang.value;
  return j1 && j2 ? `${rentang.value} · ${j1}–${j2}` : `${rentang.value} · ${j1 || j2}`;
});

const route = useRoute();
const router = useRouter();
const HASH_PRATINJAU = "#pratinjau";
const lampiranBlobUrls = ref<Record<string, string>>({});
const lampiranGalat = ref<Record<string, string>>({});
const verifFotoBlobUrl = ref("");
const verifFotoGalat = ref("");
const pratinjauLampiran = ref<{ url: string; nama: string } | null>(null);

function bukaPratinjauLampiran(url: string, nama: string) {
  pratinjauLampiran.value = { url, nama };
  if (route.hash !== HASH_PRATINJAU) {
    router.push({ path: route.path, query: route.query, hash: HASH_PRATINJAU }).catch(() => {});
  }
}

function tutupPratinjauLampiran() {
  if (!pratinjauLampiran.value) return;
  pratinjauLampiran.value = null;
  if (route.hash === HASH_PRATINJAU) {
    router.back();
  }
}

function saatTombolPratinjau(e: KeyboardEvent) {
  if (e.key === "Escape" && pratinjauLampiran.value) tutupPratinjauLampiran();
}

watch(
  () => route.hash,
  (h) => {
    if (h !== HASH_PRATINJAU && pratinjauLampiran.value) {
      pratinjauLampiran.value = null;
    }
  }
);

function formatJamRingkas(v: unknown): string {
  const s = String(v || "").trim();
  if (!s) return "";
  return /^(\d{2}:\d{2}):00$/.test(s) ? s.slice(0, 5) : s;
}

function menitJam(v: unknown): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(String(v || "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function isLintasHari(mulai: unknown, akhir: unknown): boolean {
  const m1 = menitJam(mulai);
  const m2 = menitJam(akhir);
  return m1 !== null && m2 !== null && m2 < m1;
}

function tooltipLintasHari(tanggal: unknown, mulai: unknown, akhir: unknown): string {
  const m1 = menitJam(mulai);
  const m2 = menitJam(akhir);
  if (m1 === null || m2 === null || m2 >= m1) return "";
  const tot = 24 * 60 - m1 + m2;
  const jam = Math.floor(tot / 60);
  const sisa = tot % 60;
  const dur = sisa > 0 ? `${jam} jam ${sisa} menit` : `${jam} jam`;
  const ja = formatJamRingkas(akhir);
  const iso = String(tanggal || "").slice(0, 10);
  const mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!mt) return `Lintas hari: selesai pukul ${ja} keesokan harinya (${dur})`;
  const d = new Date(Number(mt[1]), Number(mt[2]) - 1, Number(mt[3]) + 1);
  const besok = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
  return `Lintas hari: selesai ${besok} pukul ${ja} (${dur})`;
}

function bersihkanLampiranBlobs() {
  for (const url of Object.values(lampiranBlobUrls.value)) {
    if (url) URL.revokeObjectURL(url);
  }
  lampiranBlobUrls.value = {};
  lampiranGalat.value = {};
  if (verifFotoBlobUrl.value) {
    URL.revokeObjectURL(verifFotoBlobUrl.value);
    verifFotoBlobUrl.value = "";
  }
  verifFotoGalat.value = "";
  pratinjauLampiran.value = null;
}

async function muatFotoVerifikasiLogin() {
  if (verifFotoBlobUrl.value) {
    URL.revokeObjectURL(verifFotoBlobUrl.value);
    verifFotoBlobUrl.value = "";
  }
  verifFotoGalat.value = "";
  const v = data.value?.verifikasi_login;
  if (!v?.boleh_lihat_foto || !v?.ada_foto || !v?.foto_url) return;
  try {
    const res = await api.get(v.foto_url, { responseType: "blob" });
    verifFotoBlobUrl.value = URL.createObjectURL(res.data);
  } catch (e) {
    verifFotoGalat.value = getErrorMessage(e, "Gagal memuat foto login");
  }
}

async function muatSemuaLampiran() {
  bersihkanLampiranBlobs();
  if (props.jenis !== "ijin" || !bolehLampiran.value) return;
  const list = data.value?.lampiran || [];
  if (!list.length) return;
  await Promise.all(
    list.map(async (l: any) => {
      const key = String(l.id);
      try {
        const res = await api.get(`${basePath.value}/${props.jenis}/lampiran/${l.id}`, {
          responseType: "blob",
        });
        lampiranBlobUrls.value = {
          ...lampiranBlobUrls.value,
          [key]: URL.createObjectURL(res.data),
        };
      } catch (e) {
        lampiranGalat.value = {
          ...lampiranGalat.value,
          [key]: getErrorMessage(e, "Gagal memuat lampiran"),
        };
      }
    })
  );
}

function kelasStatus(status: string, tanpaAtasan?: boolean): string {
  if (tanpaAtasan) return "tanpa-atasan";
  if (status === "diterima" || status === "disetujui") return "ok";
  if (status === "ditolak") return "no";
  if (status === "dibatalkan") return "neutral";
  if (status === "sebagian") return "part";
  if (status === "menunggu_hrd") return "hrd";
  if (status === "menunggu_manager") return "manager";
  if (status === "menunggu_atasan") return "atasan";
  return "wait";
}

function bersihAlasan(v: unknown): string {
  return String(v || "").replace(/^[12]\.\s*/, "");
}

interface TahapSubBlok {
  kunci: string;
  kelas: "ok" | "no" | "wait" | "neutral";
  judul: string;
  waktu: string;
  oleh: string;
  alasan: string;
  catatan: string;
}

interface TahapCard {
  kunci: string;
  label: string;
  kelas: "ok" | "no" | "wait" | "neutral";
  badgeKelas: "ok" | "no" | "wait" | "neutral" | "mix" | "tanpa-atasan";
  badgeText: string;
  subTeks: string;
  alasan: string;
  catatan: string;
  subBlok: TahapSubBlok[];
  lineFill: "none" | "half" | "full";
}

const tahapanTampil = computed<TahapCard[]>(() => {
  const list: any[] = data.value?.tahapan || [];
  const keputusan: any[] = data.value?.keputusan || [];
  const kolektif = karyawanList.value.length > 1;
  const idxTolak = list.findIndex((x) => x.status === "ditolak");
  const hrdSudahProses =
    list.some((x) => x.tahap === "hrd" && x.status !== "menunggu") ||
    keputusan.some((k) => k.tahap === "hrd");
  const dibatalkan = String(data.value?.status || "") === "dibatalkan";
  const items: TahapCard[] = [];
  let sudahAdaAktif = false;

  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const aksiTahap = keputusan.filter((k) => k.tahap === t.tahap);

    if (aksiTahap.length > 0) {
      let sisaJumlah = 0;
      if ((idxTolak < 0 || idxTolak > i) && (t.status === "sebagian" || t.status === "menunggu")) {
        const sudahNik = new Set(aksiTahap.flatMap((k) => (k.niks || []).map(String)));
        sisaJumlah = karyawanList.value.filter((d) => !sudahNik.has(String(d.nik))).length;
      }

      const urutAksi = [...aksiTahap].sort((a, b) => {
        if (a.status !== b.status) return a.status === "setuju" ? -1 : 1;
        return String(a.pada || "").localeCompare(String(b.pada || ""));
      });

      const subBlok: TahapSubBlok[] = urutAksi.map((k, kIdx) => {
        const jml = k.niks?.length || k.jumlah_nik || 0;
        const tampilJumlah = jml > 0 && (jml > 1 || kolektif);
        const setuju = k.status === "setuju";
        const autoAcc = setuju && String(k.catatan || "").startsWith("Disetujui otomatis (");
        const statusLbl = setuju ? (autoAcc ? "Disetujui otomatis" : "Disetujui") : "Ditolak";
        const akhiran = setuju ? (t.tahap === "hrd" ? "" : " · Lanjut") : " · Berhenti";
        return {
          kunci: `${t.tahap}-${kIdx}`,
          kelas: setuju ? "ok" : "no",
          judul: `${setuju ? "✓" : "✕"} ${statusLbl}${tampilJumlah ? ` · ${jml} NIK` : ""}${akhiran}`,
          waktu: k.pada ? formatTanggalWaktu(k.pada) : "",
          oleh: k.oleh_nama || k.oleh_nik || "-",
          alasan: k.alasan ? bersihAlasan(k.alasan) : "",
          catatan: k.catatan ? bersihAlasan(k.catatan) : "",
        };
      });

      const sisaLangsungHrd = sisaJumlah > 0 && t.tahap !== "hrd" && hrdSudahProses;
      if (sisaJumlah > 0) {
        if (sisaLangsungHrd) {
          subBlok.push({
            kunci: `${t.tahap}-sisa`,
            kelas: "neutral",
            judul: "Langsung HRD",
            waktu: "",
            oleh: "Sisa tahap ini diproses langsung oleh HRD",
            alasan: "",
            catatan: "",
          });
        } else {
          subBlok.push({
            kunci: `${t.tahap}-sisa`,
            kelas: "wait",
            judul: `Menunggu · ${sisaJumlah} NIK`,
            waktu: "",
            oleh: `${sisaJumlah} NIK lainnya belum diproses`,
            alasan: "",
            catatan: "",
          });
        }
      }

      if (subBlok.length === 1 && aksiTahap.length === 1) {
        const k = aksiTahap[0];
        const jml = k.niks?.length || k.jumlah_nik || 0;
        const tampilJumlah = jml > 0 && (jml > 1 || kolektif);
        const setuju = k.status === "setuju";
        const autoAcc = setuju && String(k.catatan || "").startsWith("Disetujui otomatis (");
        const oleh = k.oleh_nama || k.oleh_nik || "-";
        const waktu = k.pada ? formatTanggalWaktu(k.pada) : "";
        items.push({
          kunci: `${t.tahap}-0`,
          label: k.tahap_label || t.label,
          kelas: setuju ? "ok" : "no",
          badgeKelas: setuju ? "ok" : "no",
          badgeText: `${setuju ? (autoAcc ? "Disetujui otomatis" : "Disetujui") : "Ditolak"}${tampilJumlah ? ` · ${jml} NIK` : ""}`,
          subTeks: waktu ? `${oleh} · ${waktu}` : oleh,
          alasan: k.alasan ? bersihAlasan(k.alasan) : "",
          catatan: k.catatan ? bersihAlasan(k.catatan) : "",
          subBlok: [],
          lineFill: "none",
        });
      } else {
        const setujuNiks = new Set<string>();
        const tolakNiks = new Set<string>();
        for (const k of aksiTahap) {
          const listNik = k.niks?.length ? k.niks : [];
          if (k.status === "setuju") {
            if (listNik.length) listNik.forEach((n: any) => setujuNiks.add(String(n)));
            else setujuNiks.add(`#${setujuNiks.size + 1}`);
          } else {
            if (listNik.length) listNik.forEach((n: any) => tolakNiks.add(String(n)));
            else tolakNiks.add(`#${tolakNiks.size + 1}`);
          }
        }
        const nSetuju = setujuNiks.size;
        const nTolak = tolakNiks.size;
        const masihMenunggu = sisaJumlah > 0 && !sisaLangsungHrd;
        let badgeText = "";
        let badgeKelas: TahapCard["badgeKelas"] = "mix";
        if (nSetuju > 0 && nTolak > 0) {
          badgeText = `${nSetuju} Setuju · ${nTolak} Tolak`;
          badgeKelas = "mix";
        } else if (masihMenunggu) {
          badgeText = nSetuju > 0 ? `${nSetuju} Setuju · ${sisaJumlah} Menunggu` : `${nTolak} Tolak · ${sisaJumlah} Menunggu`;
          badgeKelas = "wait";
        } else if (nSetuju > 0) {
          badgeText = `Disetujui · ${nSetuju} NIK`;
          badgeKelas = "ok";
        } else {
          badgeText = `Ditolak · ${nTolak} NIK`;
          badgeKelas = "no";
        }
        if (masihMenunggu) sudahAdaAktif = true;
        items.push({
          kunci: `${t.tahap}-gabung`,
          label: aksiTahap[0]?.tahap_label || t.label,
          kelas: masihMenunggu ? "wait" : nSetuju > 0 ? "ok" : "no",
          badgeKelas,
          badgeText,
          subTeks: "",
          alasan: "",
          catatan: "",
          subBlok,
          lineFill: "none",
        });
      }
      continue;
    }

    if (t.status === "disetujui" || t.status === "ditolak") {
      const oleh = t.oleh_nama || t.oleh_nik || "";
      const waktu = t.pada ? formatTanggalWaktu(t.pada) : "";
      const adaMeta = Boolean(oleh || waktu);
      items.push({
        kunci: t.tahap,
        label: t.label,
        kelas: t.status === "disetujui" ? "ok" : "no",
        badgeKelas: t.status === "disetujui" ? "ok" : "no",
        badgeText: t.status_label,
        subTeks: adaMeta
          ? [oleh, waktu].filter(Boolean).join(" · ")
          : bersihAlasan(t.catatan) || "Diproses otomatis",
        alasan: "",
        catatan: adaMeta && t.catatan ? bersihAlasan(t.catatan) : "",
        subBlok: [],
        lineFill: "none",
      });
    } else if (t.status === "dilewati") {
      const target = t.target_nama || t.target_nik || "";
      const ket = t.catatan || "Dilewati karena diajukan oleh atasan di atasnya";
      items.push({
        kunci: t.tahap,
        label: t.label,
        kelas: "neutral",
        badgeKelas: "neutral",
        badgeText: t.status_label || "Dilewati",
        subTeks: target ? `${target} · ${ket}` : ket,
        alasan: "",
        catatan: "",
        subBlok: [],
        lineFill: "none",
      });
    } else if (t.tahap !== "hrd" && hrdSudahProses) {
      const target = t.target_nama || t.target_nik || "";
      const ket = "Diproses langsung oleh HRD tanpa melalui tahap ini";
      items.push({
        kunci: t.tahap,
        label: t.label,
        kelas: "neutral",
        badgeKelas: "neutral",
        badgeText: "Langsung HRD",
        subTeks: target ? `${target} · ${ket}` : ket,
        alasan: "",
        catatan: "",
        subBlok: [],
        lineFill: "none",
      });
    } else if (t.status === "terputus") {
      items.push({
        kunci: t.tahap,
        label: t.label,
        kelas: "neutral",
        badgeKelas: "tanpa-atasan",
        badgeText: "Belum Diatur",
        subTeks: t.catatan || "Atasan langsung belum diatur atau tidak aktif",
        alasan: "",
        catatan: "",
        subBlok: [],
        lineFill: "none",
      });
    } else if (idxTolak >= 0 && i > idxTolak) {
      const target = t.target_nama || t.target_nik || "";
      const ket = "Tidak diproses karena ditolak di tahap sebelumnya";
      items.push({
        kunci: t.tahap,
        label: t.label,
        kelas: "neutral",
        badgeKelas: "neutral",
        badgeText: "Dihentikan",
        subTeks: target ? `${target} · ${ket}` : ket,
        alasan: "",
        catatan: "",
        subBlok: [],
        lineFill: "none",
      });
    } else if (dibatalkan) {
      const target = t.target_nama || t.target_nik || "";
      const ket = "Tidak diproses karena pengajuan dibatalkan";
      items.push({
        kunci: t.tahap,
        label: t.label,
        kelas: "neutral",
        badgeKelas: "neutral",
        badgeText: "Dihentikan",
        subTeks: target ? `${target} · ${ket}` : ket,
        alasan: "",
        catatan: "",
        subBlok: [],
        lineFill: "none",
      });
    } else {
      const giliranAktif = !sudahAdaAktif;
      if (giliranAktif) sudahAdaAktif = true;
      items.push({
        kunci: t.tahap,
        label: t.label,
        kelas: giliranAktif ? "wait" : "neutral",
        badgeKelas: giliranAktif ? "wait" : "neutral",
        badgeText: t.status_label || "Menunggu",
        subTeks: giliranAktif
          ? t.target_nama
            ? `Menunggu persetujuan ${t.target_nama}`
            : t.tahap === "hrd"
              ? "Menunggu verifikasi HRD"
              : "Belum diproses"
          : t.target_nama
            ? `Menunggu giliran ${t.target_nama}`
            : "Belum diproses",
        alasan: "",
        catatan: "",
        subBlok: [],
        lineFill: "none",
      });
    }
  }

  for (let idx = 0; idx < items.length; idx++) {
    const cur = items[idx];
    const next = items[idx + 1];
    if (cur.kelas === "ok" && next && next.kelas !== "neutral") {
      cur.lineFill = next.kelas === "ok" || next.kelas === "no" ? "full" : "half";
    }
  }

  return items;
});

function isNikPending(nik: string): boolean {
  return pendingNiks.value.includes(String(nik));
}

function isNikSelected(nik: string): boolean {
  return selectedNiks.value.includes(String(nik));
}

function toggleNik(nik: string) {
  const n = String(nik);
  if (!isNikPending(n)) return;
  if (selectedNiks.value.includes(n)) selectedNiks.value = selectedNiks.value.filter((x) => x !== n);
  else selectedNiks.value = [...selectedNiks.value, n];
}

function onRowClick(nik: string, e: MouseEvent) {
  if (!bisaProses.value || modeUbah.value || !isNikPending(nik)) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest("input, select, textarea, button, a, .v-select, .v-field")) return;
  toggleNik(nik);
}

function toggleSelectAll() {
  if (allPendingSelected.value) selectedNiks.value = [];
  else selectedNiks.value = [...pendingNiks.value];
}

async function muat(opts?: { skipMedia?: boolean }) {
  loading.value = true;
  pesan.value = "";
  pesanDataBerubah.value = "";
  try {
    const { data: res } = await api.get(
      `${basePath.value}/${props.jenis}/${encodeURIComponent(props.tiket)}`
    );
    data.value = res.data;
    keteranganHrd.value = null;
    const pendingList = (res.data?.karyawan || [])
      .filter((k: any) => String(k.status_hrd || "menunggu") === "menunggu")
      .map((k: any) => String(k.nik));
    const pending = new Set(pendingList);
    const kept = selectedNiks.value.filter((n) => pending.has(String(n)));
    // Jika hanya ada 1 NIK menunggu di mode approval, otomatis pilih agar HRD langsung bisa aksi dalam 1 klik.
    selectedNiks.value =
      kept.length === 0 && isApproval.value && props.bolehApprove && pendingList.length === 1
        ? [pendingList[0]]
        : kept;
    if (!opts?.skipMedia) {
      await Promise.all([muatSemuaLampiran(), muatFotoVerifikasiLogin()]);
    }
  } catch (e) {
    pesan.value = getErrorMessage(e, "Gagal memuat detail pengajuan");
  } finally {
    loading.value = false;
  }
}

async function kirim(aksi: "setuju" | "tolak") {
  if (!bisaProses.value || memproses.value) return;
  const niks = selectedPending.value;
  if (!niks.length) {
    toast.warning("Pilih minimal satu karyawan yang masih menunggu keputusan HRD.");
    return;
  }
  if (aksi === "tolak" && !alasan.value) {
    toast.warning("Pilih alasan penolakan terlebih dahulu.");
    return;
  }
  memproses.value = true;
  pesanAksi.value = "";
  pesanDataBerubah.value = "";
  try {
    const body: Record<string, unknown> = {
      aksi,
      niks,
      expected_diedit_pada: data.value?.diedit_pada || null,
      expected_hrd_ubah_pada: data.value?.hrd_ubah_pada || null,
    };
    if (aksi === "tolak") {
      body.alasan = alasan.value;
      body.catatan = catatan.value;
    } else if (props.jenis === "ijin" && keteranganHrd.value !== null) {
      body.keterangan = keteranganHrd.value;
    }
    const { data: res } = await api.post(
      `/transaksi/approval-hrd/${props.jenis}/${encodeURIComponent(props.tiket)}`,
      body
    );
    const ringkasanRes = res?.data?.ringkasan_status;
    const infoAlpha = res?.data?.dicatat_alpha ? " — Alpha tercatat & nomor IJN diterbitkan." : "";
    toast.success(
      (res?.message || "Approval berhasil diproses.") +
        (ringkasanRes ? ` (${ringkasanRes})` : "") +
        infoAlpha
    );
    formTolak.value = false;
    alasan.value = null;
    catatan.value = "";
    selectedNiks.value = [];
    const statusBaru = String(res?.data?.status || "");
    const tiketSelesai = ["diterima", "ditolak", "sebagian", "dibatalkan"].includes(statusBaru);
    emit("approved", { tiketSelesai });
    if (!tiketSelesai) {
      await muat({ skipMedia: true });
    }
  } catch (e) {
    const status = (e as any)?.response?.status;
    const teks = getErrorMessage(e, "Gagal memproses approval");
    if (status === 409 && /diperbarui/i.test(teks)) {
      pesanDataBerubah.value = teks;
      await nextTick();
      staleBannerEl.value?.scrollIntoView({ behavior: "smooth", block: "center" });
    } else {
      pesanAksi.value = teks;
      toast.error(teks);
      if (status === 409) {
        await muat();
        emit("approved");
      }
    }
  } finally {
    memproses.value = false;
  }
}

async function muatUlangStale() {
  await muat();
  await nextTick();
  detailCardEl.value?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function tampilkanBannerBerubah(teks: string) {
  pesanDataBerubah.value = teks;
  await nextTick();
  staleBannerEl.value?.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function cekDataBerubah(): Promise<boolean> {
  if (pesanDataBerubah.value) {
    await tampilkanBannerBerubah(pesanDataBerubah.value);
    return true;
  }
  try {
    const { data: res } = await api.get(
      `${basePath.value}/${props.jenis}/${encodeURIComponent(props.tiket)}`
    );
    const terbaru = res?.data;
    if (!terbaru) return false;
    const berubah =
      String(terbaru.diedit_pada || "") !== String(data.value?.diedit_pada || "") ||
      String(terbaru.hrd_ubah_pada || "") !== String(data.value?.hrd_ubah_pada || "") ||
      String(terbaru.status || "") !== String(data.value?.status || "");
    if (berubah) {
      await tampilkanBannerBerubah(
        "Data pengajuan baru saja diperbarui. Salin perubahan Anda bila perlu, lalu muat ulang data sebelum memproses."
      );
      return true;
    }
  } catch {
    // Jika pengecekan awal gagal sementara, biar tetap divalidasi oleh POST 409 di server.
  }
  return false;
}

async function setuju() {
  if (!bisaProses.value || memproses.value) return;
  const niks = selectedPending.value;
  if (!niks.length) {
    toast.warning("Pilih minimal satu karyawan yang masih menunggu keputusan HRD.");
    return;
  }
  if (props.jenis === "ijin" && keteranganHrd.value === null) {
    toast.warning("Tentukan keterangan izin (Sakit / Ijin / Lain Lain) terlebih dahulu sebelum menyetujui.");
    return;
  }
  memproses.value = true;
  const stale = await cekDataBerubah();
  memproses.value = false;
  if (stale) return;
  const ketInfo =
    props.jenis === "ijin" && keteranganHrd.value !== null
      ? ` dengan keterangan "${labelKeteranganIjin(keteranganHrd.value)}"`
      : "";
  const infoBypass = adalahBypassHrd.value
    ? ` Tiket masih berstatus "${data.value?.status_label}" dan akan disetujui LANGSUNG oleh HRD tanpa menunggu tahap sebelumnya.`
    : "";
  const infoTerbit =
    props.jenis === "lembur"
      ? "Nomor SPL akan diterbitkan per kelompok pabrik, bagian, jenis kerja, dan tanggal."
      : "Dokumen ijin akan diterbitkan per NIK.";
  const yakin = window.confirm(
    `Setujui ${niks.length} karyawan terpilih pada tiket ${props.tiket}${ketInfo}?${infoBypass} ${infoTerbit}`
  );
  if (yakin) kirim("setuju");
}

const formHapus = ref(false);
const alasanHapus = ref("");
const menghapus = ref(false);

async function toggleFormTolak() {
  if (formTolak.value) {
    formTolak.value = false;
    alasan.value = null;
    catatan.value = "";
    return;
  }
  if (!bisaProses.value || memproses.value) return;
  formHapus.value = false;
  alasanHapus.value = "";
  memproses.value = true;
  const stale = await cekDataBerubah();
  memproses.value = false;
  if (stale) return;
  formTolak.value = true;
}

function toggleFormHapus() {
  if (formHapus.value) {
    formHapus.value = false;
    alasanHapus.value = "";
    return;
  }
  if (!bisaHapus.value || memproses.value || menghapus.value) return;
  formTolak.value = false;
  alasan.value = null;
  catatan.value = "";
  formHapus.value = true;
}

async function kirimHapus() {
  const alasanTeks = alasanHapus.value.trim();
  if (!alasanTeks) {
    toast.warning("Alasan pembatalan wajib diisi.");
    return;
  }
  menghapus.value = true;
  pesanAksi.value = "";
  try {
    await api.post(`/transaksi/approval-hrd/${props.jenis}/${encodeURIComponent(props.tiket)}/hapus`, {
      alasan: alasanTeks,
    });
    toast.success(`Pengajuan ${props.tiket} berhasil dibatalkan.`);
    formHapus.value = false;
    alasanHapus.value = "";
    await muat();
    emit("approved", { tiketSelesai: true });
  } catch (e: any) {
    pesanAksi.value = e?.response?.data?.message || "Gagal membatalkan pengajuan.";
    toast.error(pesanAksi.value);
  } finally {
    menghapus.value = false;
  }
}

function kunciRincian(nik: string, tanggal: string): string {
  return `${nik}|${String(tanggal || "").slice(0, 10)}`;
}

function jamUntukInput(v: unknown): string {
  const s = String(v || "").trim().slice(0, 5);
  return /^\d{2}:\d{2}$/.test(s) && s !== "00:00" ? s : "";
}

function formatTeksTanggal(v: unknown): string {
  return String(v || "").replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, "$3/$2/$1");
}

function labelKeteranganIjin(val: unknown): string {
  if (val === null || val === undefined || val === "") return "";
  const found = KETERANGAN_IJIN.find((x) => x.value === Number(val));
  return found ? found.label : "";
}

async function muatOpsiJenisIjin() {
  if (opsiJenisIjin.value.length) return;
  try {
    const { data: res } = await api.get("/master/jenis-ijin/options");
    opsiJenisIjin.value = (res.data || []).map((r: any) => ({
      Kode: Number(r.Kode ?? r.ji_id),
      Keterangan: String(r.Keterangan ?? r.ji_keterangan ?? ""),
    }));
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat daftar jenis ijin"));
  }
}

const snapshotUbahAwal = ref("");
const snapshotUbahSaatIni = computed(() => {
  if (props.jenis === "ijin") {
    return JSON.stringify({
      jenis_ijin_id: Number(formIjin.value.jenis_ijin_id || 0),
      alasan: String(formIjin.value.alasan || "").trim(),
      tanggal: String(formIjin.value.tanggal || ""),
      tanggal2: String(formIjin.value.tanggal2 || ""),
      jam: ijinPakaiJam.value ? String(formIjin.value.jam || "") : "",
      jam2: ijinPakaiJam2.value ? String(formIjin.value.jam2 || "") : "",
    });
  }
  const rincianKeys = Object.keys(formLembur.value.rincian).sort();
  return JSON.stringify({
    jenis_kerja: String(formLembur.value.jenis_kerja || "").trim(),
    rincian: rincianKeys.map((k) => {
      const r = formLembur.value.rincian[k];
      return {
        k,
        tanggal: String(r?.tanggal || ""),
        jam_mulai: String(r?.jam_mulai || ""),
        jam_akhir: String(r?.jam_akhir || ""),
        keterangan: String(r?.keterangan || "").trim(),
        panggilan: Boolean(r?.panggilan),
        hari_libur: Boolean(r?.hari_libur),
      };
    }),
  });
});
const adaPerubahanUbah = computed(
  () => Boolean(snapshotUbahAwal.value) && snapshotUbahSaatIni.value !== snapshotUbahAwal.value
);

async function mulaiUbah() {
  if (!bisaProses.value || !data.value) return;
  pesanAksi.value = "";
  formTolak.value = false;
  if (props.jenis === "ijin") {
    await muatOpsiJenisIjin();
    const tgl1 = String(data.value.tanggal || "").slice(0, 10);
    const tgl2 = String(data.value.tanggal2 || tgl1).slice(0, 10);
    formIjin.value = {
      jenis_ijin_id: Number(data.value.jenis_ijin_id || 0),
      alasan: String(data.value.alasan || ""),
      tanggal: tgl1,
      tanggal2: tgl2,
      jam: jamUntukInput(data.value.jam),
      jam2: jamUntukInput(data.value.jam2),
      catatan_ubah: "",
    };
  } else {
    const mapRincian: Record<string, DraftRincianLembur> = {};
    for (const k of karyawanList.value) {
      for (const r of k.rincian || []) {
        const tgl = String(r.tanggal || "").slice(0, 10);
        const key = kunciRincian(k.nik, tgl);
        mapRincian[key] = {
          tanggal: tgl,
          jam_mulai: jamUntukInput(r.jam_mulai),
          jam_akhir: jamUntukInput(r.jam_akhir),
          keterangan: String(r.keterangan || ""),
          panggilan: Boolean(r.panggilan),
          hari_libur: Boolean(r.hari_libur),
        };
      }
    }
    formLembur.value = {
      jenis_kerja: String(data.value.jenis_kerja || ""),
      rincian: mapRincian,
    };
  }
  snapshotUbahAwal.value = snapshotUbahSaatIni.value;
  modeUbah.value = true;
}

async function simpanUbah() {
  if (!bisaProses.value || menyimpanUbah.value || !adaPerubahanUbah.value) return;
  menyimpanUbah.value = true;
  pesanAksi.value = "";
  try {
    let payload: Record<string, unknown>;
    if (props.jenis === "ijin") {
      if (!formIjin.value.jenis_ijin_id) {
        toast.warning("Pilih jenis ijin terlebih dahulu.");
        return;
      }
      if (!formIjin.value.tanggal) {
        toast.warning("Tanggal mulai izin wajib diisi.");
        return;
      }
      const tgl2 = ijinKolektif.value
        ? formIjin.value.tanggal
        : formIjin.value.tanggal2 || formIjin.value.tanggal;
      if (formIjin.value.tanggal > tgl2) {
        toast.warning("Tanggal mulai tidak boleh melebihi tanggal selesai.");
        return;
      }
      const catatanUbah = String(formIjin.value.catatan_ubah || "").trim();
      if (wajibCatatanUbah.value && !catatanUbah) {
        toast.warning("Catatan/alasan perubahan wajib diisi saat mengubah jenis izin atau keterangan pengajuan.");
        return;
      }
      payload = {
        jenis_ijin_id: formIjin.value.jenis_ijin_id,
        alasan: formIjin.value.alasan,
        tanggal: formIjin.value.tanggal,
        tanggal2: tgl2,
        jam: ijinPakaiJam.value ? formIjin.value.jam : "",
        jam2: ijinPakaiJam2.value ? formIjin.value.jam2 : "",
        ...(catatanUbah ? { catatan_ubah: catatanUbah } : {}),
      };
    } else {
      const jk = formLembur.value.jenis_kerja.trim();
      const tampilJenisKerja = ijinKolektif.value || Boolean(data.value?.jenis_kerja);
      if (tampilJenisKerja && !jk) {
        toast.warning("Jenis kerja / lembur wajib diisi.");
        return;
      }
      const rincian: {
        nik: string;
        tanggal: string;
        tanggal_baru: string;
        jam_mulai: string;
        jam_akhir: string;
        keterangan: string;
        panggilan: number;
        hari_libur: number;
      }[] = [];
      for (const k of karyawanList.value) {
        for (const r of k.rincian || []) {
          if (r.nomor_dokumen) continue;
          const tglAsli = String(r.tanggal || "").slice(0, 10);
          const key = kunciRincian(k.nik, tglAsli);
          const draft = formLembur.value.rincian[key];
          if (!draft) continue;
          if (!draft.tanggal) {
            toast.warning(`Tanggal lembur untuk NIK ${k.nik} wajib diisi.`);
            return;
          }
          rincian.push({
            nik: String(k.nik),
            tanggal: tglAsli,
            tanggal_baru: draft.tanggal,
            jam_mulai: draft.jam_mulai || "00:00",
            jam_akhir: draft.jam_akhir || "00:00",
            keterangan: draft.keterangan ?? "",
            panggilan: draft.panggilan ? 1 : 0,
            hari_libur: draft.hari_libur ? 1 : 0,
          });
        }
      }
      payload = tampilJenisKerja ? { jenis_kerja: jk, rincian } : { rincian };
    }
    const { data: res } = await api.put(
      `/transaksi/approval-hrd/${props.jenis}/${encodeURIComponent(props.tiket)}`,
      payload
    );
    toast.success(res?.message || "Data pengajuan berhasil diperbarui.");
    modeUbah.value = false;
    await muat();
    emit("approved", { tiketSelesai: false });
  } catch (e) {
    const teks = getErrorMessage(e, "Gagal menyimpan perubahan data pengajuan");
    pesanAksi.value = teks;
    toast.error(teks);
  } finally {
    menyimpanUbah.value = false;
  }
}

watch(() => [props.jenis, props.tiket], () => { selectedNiks.value = []; modeUbah.value = false; formTolak.value = false; alasan.value = null; catatan.value = ""; muat(); });
onMounted(() => {
  window.addEventListener("keydown", saatTombolPratinjau);
  if (route.hash === HASH_PRATINJAU) {
    router.replace({ path: route.path, query: route.query, hash: "" }).catch(() => {});
  }
  muat();
});
onUnmounted(() => {
  window.removeEventListener("keydown", saatTombolPratinjau);
  bersihkanLampiranBlobs();
});
</script>

<template>
  <div ref="detailCardEl" class="mobile-detail" :class="{ 'is-reloading': loading && !!data }">
    <div v-if="loading && !data" class="state">Memuat detail...</div>
    <div v-else-if="pesan && !data" class="state error">{{ pesan }}</div>
    <template v-else-if="data">
      <!-- Header ringkas: identitas tiket & aksi ubah data -->
      <div class="head">
        <div class="head-left">
          <strong class="tiket-code">{{ data.tiket }}</strong>
          <span
            class="pill"
            :class="kelasStatus(data.status, data.status === 'menunggu_atasan' && !data.approver_nik)"
          >
            {{ data.status === "menunggu_atasan" && !data.approver_nik ? "Tanpa Atasan" : data.status_label }}
          </span>
          <span class="muted head-time">· Dibuat {{ formatTanggalWaktu(data.tanggal_buat) }}</span>
        </div>
        <button
          v-if="bisaProses && !modeUbah"
          type="button"
          class="btn edit-btn"
          :disabled="memproses"
          @click="mulaiUbah"
        >
          <svg
            class="edit-btn-icon"
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.1"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
          </svg>
          <span>Verifikasi / Ubah Data</span>
        </button>
      </div>

      <!-- Panel edit inline HRD (saat modeUbah aktif) -->
      <div v-if="modeUbah && bisaProses" class="edit-box">
        <div class="edit-box-head">
          <span class="edit-box-title">Verifikasi &amp; Ubah Data Pengajuan</span>
          <div class="edit-box-btns">
            <button type="button" class="btn ghost sm" :disabled="menyimpanUbah" @click="modeUbah = false">
              Batal
            </button>
            <button
              type="button"
              class="btn ok sm"
              :disabled="menyimpanUbah || !adaPerubahanUbah || (wajibCatatanUbah && !formIjin.catatan_ubah.trim())"
              @click="simpanUbah"
            >
              {{ menyimpanUbah ? "Menyimpan..." : "Simpan" }}
            </button>
          </div>
        </div>
        <template v-if="jenis === 'ijin'">
          <div class="edit-grid">
            <div class="edit-field">
              <span>Jenis Ijin</span>
              <v-select
                v-model="formIjin.jenis_ijin_id"
                :items="opsiJenisIjin"
                item-title="Keterangan"
                item-value="Kode"
                density="compact"
                variant="outlined"
                menu-icon="mdi-chevron-down"
                hide-details
                :menu-props="{ contentClass: 'hrd-select-menu' }"
                class="hrd-select"
                :disabled="menyimpanUbah"
              />
            </div>
            <label class="edit-alasan">
              <span>Alasan</span>
              <input v-model="formIjin.alasan" type="text" maxlength="100" :disabled="menyimpanUbah" />
            </label>
          </div>
          <div class="edit-grid-schedule">
            <div class="edit-field">
              <span>Tanggal Mulai</span>
              <DateInput v-model="formIjin.tanggal" :disabled="menyimpanUbah" />
            </div>
            <div v-if="!ijinKolektif" class="edit-field">
              <span>Tanggal Selesai</span>
              <DateInput
                v-model="formIjin.tanggal2"
                :min="formIjin.tanggal || undefined"
                :disabled="menyimpanUbah"
              />
            </div>
            <label v-if="ijinPakaiJam">
              <span>{{ ijinPakaiJam2 ? "Jam Mulai" : "Jam" }}</span>
              <input v-model="formIjin.jam" type="time" :disabled="menyimpanUbah" />
            </label>
            <label v-if="ijinPakaiJam2">
              <span>Jam Selesai</span>
              <input v-model="formIjin.jam2" type="time" :disabled="menyimpanUbah" />
            </label>
          </div>
          <div v-if="wajibCatatanUbah" class="edit-grid" style="margin-top: 8px">
            <label class="wide">
              <span>Catatan / Alasan Perubahan HRD <strong style="color: #dc2626">*</strong></span>
              <input
                v-model="formIjin.catatan_ubah"
                type="text"
                maxlength="150"
                placeholder="Wajib diisi saat mengubah jenis izin atau keterangan pengajuan..."
                :disabled="menyimpanUbah"
              />
            </label>
          </div>
          <div class="muted edit-hint">
            Perubahan data akan diinformasikan ke pengaju, karyawan, atasan, dan manager terkait.
          </div>
        </template>
        <template v-else>
          <div v-if="ijinKolektif || data.jenis_kerja" class="edit-grid">
            <label class="wide">
              <span>Jenis Kerja / Lembur</span>
              <input v-model="formLembur.jenis_kerja" type="text" maxlength="100" :disabled="menyimpanUbah" />
            </label>
          </div>
        </template>
      </div>

      <!-- Ringkasan 2 kolom: kiri = detail pengajuan + lampiran, kanan = tahapan approval -->
      <div class="summary-split">
        <div class="meta-pane">
          <dl class="meta-list">
            <div class="meta-row">
              <dt>Pengaju</dt>
              <dd>
                <b>{{ data.pengaju_nama || "-" }}</b>
                <span v-if="data.pengaju_nik" class="muted mono"> ({{ data.pengaju_nik }})</span>
              </dd>
            </div>
            <div class="meta-row">
              <dt>Unit</dt>
              <dd>{{ unitPengaju }}</dd>
            </div>
            <template v-if="jenis === 'ijin'">
              <div class="meta-row">
                <dt>Jenis Ijin</dt>
                <dd>
                  <b>{{ data.jenis_ijin || "-" }}</b>
                  <span
                    v-if="data.keterangan_label || labelKeteranganIjin(data.keterangan)"
                    class="pill neutral ket-chip"
                  >
                    {{ data.keterangan_label || labelKeteranganIjin(data.keterangan) }}
                  </span>
                </dd>
              </div>
              <div class="meta-row">
                <dt>Jadwal</dt>
                <dd class="mono-val">{{ jadwalIjin }}</dd>
              </div>
              <div class="meta-row">
                <dt>Alasan</dt>
                <dd>{{ data.alasan || "-" }}</dd>
              </div>
              <div class="meta-row meta-row-top">
                <dt>Lampiran</dt>
                <dd>
                  <span v-if="!data.lampiran?.length" class="muted">Tidak ada lampiran</span>
                  <div v-else-if="!bolehLampiran" class="locked inline-lock">
                    Baru dapat dibuka setelah disetujui Manager.
                  </div>
                  <div v-else class="lampiran">
                    <div v-for="l in data.lampiran" :key="l.id" class="lampiran-item">
                      <div v-if="lampiranGalat[String(l.id)]" class="lampiran-error">
                        {{ lampiranGalat[String(l.id)] }}
                      </div>
                      <img
                        v-else-if="lampiranBlobUrls[String(l.id)] && String(l.mime || '').startsWith('image/')"
                        :src="lampiranBlobUrls[String(l.id)]"
                        :alt="l.nama || 'Lampiran'"
                        title="Klik untuk memperbesar"
                        @click="bukaPratinjauLampiran(lampiranBlobUrls[String(l.id)], l.nama || `Lampiran ${l.id}`)"
                      />
                      <span v-else class="file-icon">
                        {{ lampiranBlobUrls[String(l.id)] ? "FILE" : "..." }}
                      </span>
                      <div class="lampiran-meta">
                        <span class="lampiran-nama" :title="l.nama || `Lampiran ${l.id}`">
                          {{ l.nama || `Lampiran ${l.id}` }}
                        </span>
                        <div v-if="lampiranBlobUrls[String(l.id)]" class="lampiran-aksi">
                          <button
                            v-if="String(l.mime || '').startsWith('image/')"
                            type="button"
                            class="lampiran-link"
                            @click="bukaPratinjauLampiran(lampiranBlobUrls[String(l.id)], l.nama || `Lampiran ${l.id}`)"
                          >
                            Perbesar
                          </button>
                          <a
                            :href="lampiranBlobUrls[String(l.id)]"
                            :download="l.nama || `lampiran-${l.id}`"
                            class="lampiran-link"
                          >
                            Unduh
                          </a>
                        </div>
                      </div>
                    </div>
                  </div>
                </dd>
              </div>
            </template>
            <template v-else>
              <div class="meta-row">
                <dt>Tanggal</dt>
                <dd class="mono-val">{{ rentang }}</dd>
              </div>
              <div class="meta-row meta-row-top">
                <dt>{{ ijinKolektif ? "Jenis Kerja" : "Jenis Kerja / Keterangan" }}</dt>
                <dd><b>{{ data.jenis_kerja || data.jenis_kerja_ringkas || "-" }}</b></dd>
              </div>
            </template>
            <div class="meta-row meta-row-top">
              <dt>Verifikasi Login</dt>
              <dd>
                <span v-if="!data.verifikasi_login" class="muted">Tidak tersedia (sesi login lama)</span>
                <div v-else class="verif-login-wrap">
                  <div class="verif-login-head">
                    <span
                      class="pill"
                      :class="
                        data.verifikasi_login.status === 'ada_foto'
                          ? 'ok'
                          : data.verifikasi_login.status === 'foto_dihapus'
                            ? 'neutral'
                            : 'wait'
                      "
                    >
                      {{ data.verifikasi_login.status_label }}
                    </span>
                    <span v-if="data.verifikasi_login.waktu_login" class="muted">
                      · Login {{ formatTanggalWaktu(data.verifikasi_login.waktu_login) }}
                    </span>
                  </div>

                  <div
                    v-if="data.verifikasi_login.ada_foto && data.verifikasi_login.boleh_lihat_foto"
                    class="lampiran-item verif-foto-card"
                  >
                    <div v-if="verifFotoGalat" class="lampiran-error">{{ verifFotoGalat }}</div>
                    <img
                      v-else-if="verifFotoBlobUrl"
                      :src="verifFotoBlobUrl"
                      :alt="`Foto verifikasi login ${data.pengaju_nama || ''}`"
                      title="Klik untuk memperbesar"
                      @click="
                        bukaPratinjauLampiran(
                          verifFotoBlobUrl,
                          `Foto Verifikasi Pengaju (${data.pengaju_nama || data.pengaju_nik || '-'})`
                        )
                      "
                    />
                    <span v-else class="file-icon">...</span>
                    <div class="lampiran-meta">
                      <span class="lampiran-nama">Foto Verifikasi Pengaju saat Login</span>
                      <div v-if="verifFotoBlobUrl" class="lampiran-aksi">
                        <button
                          type="button"
                          class="lampiran-link"
                          @click="
                            bukaPratinjauLampiran(
                              verifFotoBlobUrl,
                              `Foto Verifikasi Pengaju (${data.pengaju_nama || data.pengaju_nik || '-'})`
                            )
                          "
                        >
                          Perbesar
                        </button>
                      </div>
                    </div>
                  </div>

                  <div
                    v-else-if="data.verifikasi_login.ada_foto && !data.verifikasi_login.boleh_lihat_foto"
                    class="muted"
                  >
                    Foto tersedia (hanya dapat dilihat admin dengan hak akses SIP Login).
                  </div>

                  <div v-else-if="data.verifikasi_login.status === 'foto_dihapus'" class="muted">
                    Foto sudah dibersihkan
                    <template v-if="data.verifikasi_login.foto_dihapus_oleh">
                      ({{
                        data.verifikasi_login.foto_dihapus_oleh === "sistem_retensi"
                          ? "otomatis retensi"
                          : `oleh ${data.verifikasi_login.foto_dihapus_oleh}`
                      }}<template v-if="data.verifikasi_login.foto_dihapus_pada">
                        · {{ formatTanggalWaktu(data.verifikasi_login.foto_dihapus_pada) }}</template
                      >)
                    </template>
                  </div>

                  <div v-else-if="data.verifikasi_login.alasan_lewati" class="muted">
                    {{ data.verifikasi_login.alasan_lewati }}
                  </div>
                </div>
              </dd>
            </div>
            <div v-if="data.status === 'dibatalkan' && data.batal_alasan" class="meta-row meta-row-top">
              <dt>Alasan Batal</dt>
              <dd class="hrd-edit-note">{{ data.batal_alasan }}</dd>
            </div>
            <div v-if="data.diedit_pada" class="meta-row meta-row-top">
              <dt>Diedit Pengaju</dt>
              <dd class="hrd-edit-note">
                <span>Pengaju sempat memperbarui data pada <b>{{ formatTanggalWaktu(data.diedit_pada) }}</b></span>
              </dd>
            </div>
            <div v-if="data.hrd_ubah_pada" class="meta-row meta-row-top">
              <dt>Diubah HRD</dt>
              <dd class="hrd-edit-note">
                <span><b>HRD</b> · {{ formatTanggalWaktu(data.hrd_ubah_pada) }}</span>
                <div v-if="data.hrd_ubah_ringkasan" class="muted">{{ formatTeksTanggal(data.hrd_ubah_ringkasan) }}</div>
              </dd>
            </div>
          </dl>
        </div>

        <div class="flow-pane">
          <div class="pane-label">Tahapan Approval</div>
          <div class="tahapan">
            <div v-for="(t, idx) in tahapanTampil" :key="t.kunci" class="tahap-row" :class="t.kelas">
              <div class="tahap-rail" aria-hidden="true">
                <span class="tahap-dot">
                  <svg v-if="t.kelas === 'ok'" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <svg v-else-if="t.kelas === 'no'" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </span>
                <span v-if="idx < tahapanTampil.length - 1" class="tahap-line" :class="`fill-${t.lineFill}`">
                  <span class="tahap-line-fill" />
                </span>
              </div>
              <div class="tahap-card" :class="t.kelas">
                <div class="tahap-head">
                  <b>{{ t.label }}</b>
                  <span class="pill" :class="t.badgeKelas">{{ t.badgeText }}</span>
                </div>
                <div v-if="t.subBlok.length" class="tahap-sub-list">
                  <div v-for="sub in t.subBlok" :key="sub.kunci" class="tahap-sub-box" :class="sub.kelas">
                    <div class="tahap-sub-head">
                      <span class="tahap-sub-title">{{ sub.judul }}</span>
                      <span v-if="sub.waktu" class="muted">{{ sub.waktu }}</span>
                    </div>
                    <div v-if="sub.oleh" class="tahap-sub muted">{{ sub.oleh }}</div>
                    <div v-if="sub.alasan || sub.catatan" class="catatan">
                      <div v-if="sub.alasan"><b>Alasan:</b> {{ sub.alasan }}</div>
                      <div v-if="sub.catatan"><b>Catatan:</b> {{ sub.catatan }}</div>
                    </div>
                  </div>
                </div>
                <template v-else>
                  <div v-if="t.subTeks" class="tahap-sub muted">{{ t.subTeks }}</div>
                  <div v-if="t.alasan || t.catatan" class="catatan">
                    <div v-if="t.alasan"><b>Alasan:</b> {{ t.alasan }}</div>
                    <div v-if="t.catatan"><b>Catatan:</b> {{ t.catatan }}</div>
                  </div>
                </template>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Tabel karyawan + bar keputusan terpadu -->
      <div class="emp-section">
        <div class="emp-head">
          <span class="pane-label">
            Karyawan yang Diajukan
            <span class="muted summary-inline">({{ ringkasan }})</span>
          </span>
        </div>

        <div v-if="jenis === 'ijin'" class="tabel-wrap">
          <table class="mini">
            <thead>
              <tr>
                <th v-if="showCheckbox" class="col-check">
                  <input
                    type="checkbox"
                    :checked="allPendingSelected"
                    :indeterminate="somePendingSelected"
                    :disabled="!bisaProses"
                    title="Pilih semua NIK yang masih menunggu"
                    @change="toggleSelectAll"
                  />
                </th>
                <th class="col-nik">NIK</th>
                <th>Nama</th>
                <th>Jabatan / Bagian</th>
                <th class="col-doc">Nomor Dokumen</th>
                <th class="col-status">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="k in data.karyawan"
                :key="k.nik"
                :class="{
                  'row-decided': showCheckbox && !isNikPending(k.nik),
                  'row-selectable': bisaProses && !modeUbah && isNikPending(k.nik),
                  'row-selected': showCheckbox && isNikSelected(k.nik),
                }"
                @click="onRowClick(k.nik, $event)"
              >
                <td v-if="showCheckbox" class="col-check">
                  <input
                    type="checkbox"
                    :checked="isNikSelected(k.nik)"
                    :disabled="!bisaProses || !isNikPending(k.nik)"
                    @change="toggleNik(k.nik)"
                  />
                </td>
                <td class="mono">{{ k.nik }}</td>
                <td class="emp-name">
                  {{ k.nama || "-" }}
                  <div
                    v-if="bisaProses && izinLainNik(k.nik).length > 0"
                    style="font-size: 11px; color: #92400e; font-weight: 600; margin-top: 2px"
                  >
                    Punya izin lain di tanggal sama ({{ izinLainNik(k.nik).map((x) => `${x.jenis_izin} · ${x.referensi}`).join("; ") }})
                  </div>
                  <div
                    v-for="(warn, wi) in k.peringatan_jam || []"
                    :key="`pj-${wi}`"
                    style="font-size: 11px; color: #b45309; font-weight: 600; margin-top: 2px"
                  >
                    ⚠ {{ warn }}
                  </div>
                </td>
                <td>{{ [k.jabatan, k.bagian].filter(Boolean).join(" / ") || "-" }}</td>
                <td class="mono">{{ k.nomor_dokumen || "-" }}</td>
                <td>
                  <span class="pill" :class="kelasStatus(k.status_hrd)">{{ k.status_hrd_label || "Menunggu HRD" }}</span>
                  <div v-if="k.alasan_hrd || k.catatan_hrd" class="muted hrd-note">
                    {{ [bersihAlasan(k.alasan_hrd), bersihAlasan(k.catatan_hrd)].filter(Boolean).join(" · ") }}
                  </div>
                </td>
              </tr>
              <tr v-if="!data.karyawan?.length"><td :colspan="showCheckbox ? 6 : 5" class="muted">Tidak ada baris karyawan.</td></tr>
            </tbody>
          </table>
        </div>

        <div v-else class="tabel-wrap">
          <table class="mini">
            <thead>
              <tr>
                <th v-if="showCheckbox" class="col-check">
                  <input
                    type="checkbox"
                    :checked="allPendingSelected"
                    :indeterminate="somePendingSelected"
                    :disabled="!bisaProses"
                    title="Pilih semua NIK yang masih menunggu"
                    @change="toggleSelectAll"
                  />
                </th>
                <th class="col-nik">NIK</th>
                <th>Nama</th>
                <th>Rincian Tanggal / Jam</th>
                <th class="col-doc">Nomor Dokumen</th>
                <th class="col-status">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="k in data.karyawan"
                :key="k.nik"
                :class="{
                  'row-decided': showCheckbox && !isNikPending(k.nik),
                  'row-selectable': bisaProses && !modeUbah && isNikPending(k.nik),
                  'row-selected': showCheckbox && isNikSelected(k.nik),
                }"
                @click="onRowClick(k.nik, $event)"
              >
                <td v-if="showCheckbox" class="col-check">
                  <input
                    type="checkbox"
                    :checked="isNikSelected(k.nik)"
                    :disabled="!bisaProses || !isNikPending(k.nik)"
                    @change="toggleNik(k.nik)"
                  />
                </td>
                <td class="mono">{{ k.nik }}</td>
                <td class="emp-name">
                  {{ k.nama || "-" }}
                  <div
                    v-if="bisaProses && izinLainNik(k.nik).length > 0"
                    style="font-size: 11px; color: #92400e; font-weight: 600; margin-top: 2px"
                  >
                    Punya izin lain di tanggal sama ({{ izinLainNik(k.nik).map((x) => `${x.jenis_izin} · ${x.referensi}`).join("; ") }})
                  </div>
                  <div
                    v-for="(warn, wi) in k.peringatan_jam || []"
                    :key="`pj-${wi}`"
                    style="font-size: 11px; color: #b45309; font-weight: 600; margin-top: 2px"
                  >
                    ⚠ {{ warn }}
                  </div>
                </td>
                <td>
                  <div
                    v-for="(r, i) in k.rincian"
                    :key="i"
                    :class="modeUbah && bisaProses && !r.nomor_dokumen ? 'rincian-edit-card' : 'rincian-row'"
                  >
                    <template
                      v-if="modeUbah && bisaProses && !r.nomor_dokumen && formLembur.rincian[kunciRincian(k.nik, r.tanggal)]"
                    >
                      <div class="rincian-edit-top">
                        <DateInput
                          v-model="formLembur.rincian[kunciRincian(k.nik, r.tanggal)].tanggal"
                          class="rincian-date"
                          aria-label="Tanggal lembur"
                          :disabled="menyimpanUbah"
                        />
                        <div class="rincian-time-group">
                          <input
                            v-model="formLembur.rincian[kunciRincian(k.nik, r.tanggal)].jam_mulai"
                            type="time"
                            class="rincian-time"
                            aria-label="Jam mulai lembur"
                            :disabled="menyimpanUbah"
                          />
                          <span class="muted">–</span>
                          <input
                            v-model="formLembur.rincian[kunciRincian(k.nik, r.tanggal)].jam_akhir"
                            type="time"
                            class="rincian-time"
                            aria-label="Jam selesai lembur"
                            :disabled="menyimpanUbah"
                          />
                        </div>
                        <v-select
                          v-model="formLembur.rincian[kunciRincian(k.nik, r.tanggal)].panggilan"
                          :items="OPSI_PANGGILAN"
                          item-title="label"
                          item-value="value"
                          density="compact"
                          variant="outlined"
                          menu-icon="mdi-chevron-down"
                          hide-details
                          :menu-props="{ contentClass: 'hrd-select-menu' }"
                          class="hrd-select rincian-vselect"
                          aria-label="Jenis lembur"
                          :disabled="menyimpanUbah"
                        />
                        <label
                          style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap"
                        >
                          <input
                            v-model="formLembur.rincian[kunciRincian(k.nik, r.tanggal)].hari_libur"
                            type="checkbox"
                            :disabled="menyimpanUbah"
                          />
                          Hari Libur
                        </label>
                      </div>
                      <label class="rincian-ket-field">
                        <span>{{ ijinKolektif ? "Keterangan" : "Keterangan (= Jenis Kerja)" }}</span>
                        <input
                          v-model="formLembur.rincian[kunciRincian(k.nik, r.tanggal)].keterangan"
                          type="text"
                          maxlength="200"
                          class="rincian-input"
                          placeholder="Uraian pekerjaan lembur..."
                          :disabled="menyimpanUbah"
                        />
                      </label>
                    </template>
                    <template v-else>
                      <span class="mono-val">{{ formatTanggal(r.tanggal) }} · {{ formatJamRingkas(r.jam_mulai) }}–{{ formatJamRingkas(r.jam_akhir) }}</span>
                      <span class="rincian-tags">
                        <span class="pill-meta" :class="r.panggilan ? 'is-panggilan' : 'is-biasa'">
                          {{ r.panggilan ? "Panggilan" : "Biasa" }}
                        </span>
                        <span v-if="r.hari_libur" class="pill-meta is-libur">
                          Hari Libur
                        </span>
                        <span
                          v-if="isLintasHari(r.jam_mulai, r.jam_akhir)"
                          class="pill-meta is-lintas"
                          :title="tooltipLintasHari(r.tanggal, r.jam_mulai, r.jam_akhir)"
                        >
                          Lintas Hari
                        </span>
                      </span>
                      <span v-if="r.keterangan" class="muted">· {{ r.keterangan }}</span>
                    </template>
                  </div>
                </td>
                <td class="mono">{{ k.nomor_dokumen || "-" }}</td>
                <td>
                  <span class="pill" :class="kelasStatus(k.status_hrd)">{{ k.status_hrd_label || "Menunggu HRD" }}</span>
                  <div v-if="k.alasan_hrd || k.catatan_hrd" class="muted hrd-note">
                    {{ [bersihAlasan(k.alasan_hrd), bersihAlasan(k.catatan_hrd)].filter(Boolean).join(" · ") }}
                  </div>
                </td>
              </tr>
              <tr v-if="!data.karyawan?.length"><td :colspan="showCheckbox ? 6 : 5" class="muted">Tidak ada baris lembur.</td></tr>
            </tbody>
          </table>
        </div>

        <!-- Bar keputusan HRD menyatu di bawah tabel -->
        <div v-if="isApproval" class="decision-bar">
          <div v-if="!bolehApprove" class="locked">
            Anda tidak memiliki hak edit untuk menyetujui atau menolak pengajuan ini.
          </div>
          <div v-else-if="!bisaProses" class="decision-row">
            <div class="muted">
              <template v-if="pendingNiks.length === 0">Semua karyawan sudah diproses ({{ data.status_label }}). Ringkasan: {{ ringkasan }}.</template>
              <template v-else>Pengajuan berstatus {{ data.status_label }}.</template>
            </div>
            <button
              v-if="bisaHapus"
              type="button"
              class="btn danger-outline sm"
              :disabled="menghapus || modeUbah"
              @click="toggleFormHapus"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
              </svg>
              Batalkan Pengajuan
            </button>
          </div>
          <template v-else>
            <div v-if="izinLain.length > 0 && !modeUbah" class="bypass-banner">
              <b>Perhatian — Karyawan Sudah Memiliki Izin pada Tanggal Tersebut:</b>
              <ul style="margin: 4px 0 0 18px; padding: 0">
                <li v-for="(item, idx) in izinLain" :key="`${item.nik}-${item.referensi}-${idx}`">
                  <b>{{ item.nama || item.nik }}</b> ({{ item.nik }}) — {{ item.jenis_izin }} tanggal {{ item.tanggal }}
                  (<span class="mono">{{ item.referensi }}</span> · {{ item.status_label }})
                </li>
              </ul>
            </div>
            <div
              v-if="data.rantai_terputus && data.peringatan_atasan && !modeUbah && !['menunggu_hrd', 'diterima', 'ditolak', 'sebagian'].includes(data.status)"
              class="bypass-banner"
            >
              <b>Atasan Belum Diatur / Tidak Aktif:</b> {{ data.peringatan_atasan }} HRD dapat langsung menyetujui/menolak tiket ini atau mengatur atasan langsung di Master Karyawan.
            </div>
            <div v-else-if="adalahBypassHrd && !modeUbah" class="bypass-banner">
              Tiket masih berstatus <b>{{ data.status_label }}</b> — HRD dapat menyetujui atau menolak langsung tanpa menunggu tahap sebelumnya. Notifikasi akan dikirim ke semua pihak terkait.
            </div>
            <div class="decision-row">
              <div class="decision-info">
                <button
                  v-if="bisaHapus && !modeUbah"
                  type="button"
                  class="btn danger-outline sm"
                  :disabled="memproses || menghapus"
                  @click="toggleFormHapus"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    <path d="M10 11v6" />
                    <path d="M14 11v6" />
                    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                  </svg>
                  Batalkan Pengajuan
                </button>
                <span v-if="bisaHapus && !modeUbah" class="decision-sep" aria-hidden="true" />
                <span v-if="modeUbah" class="warn-hint">
                  Simpan atau batalkan perubahan data di atas sebelum memproses approval.
                </span>
                <template v-else>
                  <span class="muted">
                    Terpilih <b>{{ selectedPending.length }}</b> / {{ pendingNiks.length }} NIK menunggu
                  </span>
                  <button
                    v-if="pendingNiks.length > 1"
                    type="button"
                    class="link-btn"
                    @click="toggleSelectAll"
                  >
                    {{ allPendingSelected ? "Kosongkan" : "Pilih semua" }}
                  </button>
                </template>
              </div>
              <div class="decision-btns">
                <div v-if="jenis === 'ijin' && !modeUbah" class="decision-ket">
                  <span class="decision-ket-lbl">Keterangan:</span>
                  <v-select
                    v-model="keteranganHrd"
                    :items="KETERANGAN_IJIN"
                    item-title="label"
                    item-value="value"
                    placeholder="Pilih keterangan..."
                    density="compact"
                    variant="outlined"
                    menu-icon="mdi-chevron-down"
                    hide-details
                    :menu-props="{ contentClass: 'hrd-select-menu' }"
                    class="hrd-select decision-ket-select"
                    :disabled="memproses"
                  />
                </div>
                <button
                  type="button"
                  class="btn ok"
                  :disabled="memproses || modeUbah || !selectedPending.length"
                  @click="setuju"
                >
                  Setujui{{ pendingNiks.length > 1 ? ` (${selectedPending.length})` : "" }}
                </button>
                <button
                  type="button"
                  class="btn no"
                  :disabled="memproses || modeUbah || !selectedPending.length"
                  @click="toggleFormTolak"
                >
                  Tolak{{ pendingNiks.length > 1 ? ` (${selectedPending.length})` : "" }}
                </button>
              </div>
            </div>

            <div v-if="formTolak" class="reject-form">
              <div
                v-if="dasarAturanIzinAktif"
                class="bypass-banner"
                style="margin-bottom: 8px; background: #eff6ff; border-color: #bfdbfe; color: #1e3a8a"
              >
                <b>{{ dasarAturanIzinAktif.judul }}</b> ({{ dasarAturanIzinAktif.pasal }}):
                {{ dasarAturanIzinAktif.ringkasan }}
              </div>
              <div class="reject-fields">
                <div class="edit-field reject-alasan">
                  <span>Alasan penolakan</span>
                  <v-select
                    v-model="alasan"
                    :items="OPSI_ALASAN_TOLAK"
                    item-title="label"
                    item-value="value"
                    placeholder="Pilih alasan..."
                    density="compact"
                    variant="outlined"
                    menu-icon="mdi-chevron-down"
                    hide-details
                    :menu-props="{ contentClass: 'hrd-select-menu' }"
                    class="hrd-select"
                    :disabled="memproses"
                  />
                </div>
                <label class="reject-note">
                  <span>Catatan (opsional)</span>
                  <input v-model="catatan" type="text" maxlength="200" placeholder="Tambahkan catatan singkat..." :disabled="memproses" />
                </label>
                <div class="reject-btns">
                  <button type="button" class="btn ghost sm" :disabled="memproses" @click="formTolak = false; alasan = null; catatan = ''">Batal</button>
                  <button type="button" class="btn no sm" :disabled="memproses || !selectedPending.length || !alasan" @click="kirim('tolak')">
                    Kirim Tolak ({{ selectedPending.length }})
                  </button>
                </div>
              </div>
              <div
                v-if="jenis === 'ijin' && alasan === '2'"
                class="bypass-banner"
                style="margin-top: 8px"
              >
                Penolakan izin dengan alasan <b>Melewati Jam</b> akan otomatis mencatat <b>Alpha</b> pada data izin dan menerbitkan nomor <b>IJN</b>.
              </div>
            </div>
          </template>

          <div v-if="formHapus && bisaHapus" class="reject-form delete-form">
            <div class="delete-fields">
              <label class="reject-note">
                <span>Alasan pembatalan pengajuan (wajib)</span>
                <input
                  :value="alasanHapus"
                  type="text"
                  maxlength="200"
                  placeholder="Contoh: Pengajuan duplikat / salah data jadwal..."
                  :disabled="menghapus"
                  @input="alasanHapus = ($event.target as HTMLInputElement).value"
                />
              </label>
              <div class="reject-btns">
                <button type="button" class="btn ghost sm" :disabled="menghapus" @click="toggleFormHapus">
                  Tutup
                </button>
                <button
                  type="button"
                  class="btn no sm"
                  :disabled="menghapus || !alasanHapus.trim()"
                  @click="kirimHapus"
                >
                  {{ menghapus ? "Membatalkan..." : "Ya, Batalkan Pengajuan" }}
                </button>
              </div>
            </div>
          </div>

          <Transition name="stale-fade">
            <div v-if="pesanDataBerubah" ref="staleBannerEl" class="bypass-banner stale-banner" role="alert">
              <span>{{ pesanDataBerubah }}</span>
              <button type="button" class="btn ghost sm" :disabled="loading" @click="muatUlangStale">
                {{ loading ? "Memuat..." : "Muat Ulang" }}
              </button>
            </div>
          </Transition>
          <div v-if="pesanAksi" class="state error">{{ pesanAksi }}</div>
        </div>
      </div>

      <!-- Lightbox lampiran (di-teleport ke body agar tidak ketimpa sticky header tabel) -->
      <Teleport to="body">
        <div
          v-if="pratinjauLampiran"
          class="lampiran-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau lampiran"
          @click.self="tutupPratinjauLampiran"
        >
          <img :src="pratinjauLampiran.url" :alt="pratinjauLampiran.nama" />
          <div class="lampiran-lightbox-bar">
            <span>{{ pratinjauLampiran.nama }}</span>
            <a
              :href="pratinjauLampiran.url"
              :download="pratinjauLampiran.nama"
              class="lampiran-lightbox-btn"
            >
              Unduh
            </a>
            <button type="button" class="lampiran-lightbox-btn" @click="tutupPratinjauLampiran">
              Tutup
            </button>
          </div>
        </div>
      </Teleport>

      <div v-if="!isApproval" class="note">
        Monitor hanya-baca. Approval tetap dilakukan lewat aplikasi karyawan (Atasan → Manager → HRD);
        halaman ini tidak mengubah status atau dokumen.
      </div>
    </template>
  </div>
</template>

<style scoped>
.mobile-detail {
  border: 1px solid var(--ds-border-light, #cfd8e3);
  border-radius: 8px;
  background: var(--ds-surface-raised, #fff);
  color: var(--ds-text, #1b2d4a);
  font-size: 12px;
  white-space: normal;
  overflow-wrap: break-word;
  overflow: hidden;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
  transition: opacity 180ms ease;
}
.mobile-detail.is-reloading {
  opacity: 0.65;
  pointer-events: none;
}
.state { padding: 10px 12px; color: var(--ds-text-muted, #5b6b80); }
.state.error { color: var(--ds-error, #b3261e); padding: 6px 0 0; }
.muted { color: var(--ds-text-muted, #64748b); font-size: 11px; }
.mono { font-variant-numeric: tabular-nums; }
.mono-val { font-variant-numeric: tabular-nums; font-weight: 600; }

/* Header bar */
.head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 7px 12px;
  background: var(--ds-surface, #f6f8fb);
  border-bottom: 1px solid var(--ds-border-light, #e2e8f0);
}
.head-left { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tiket-code { font-size: 12.5px; color: var(--ds-text, #12324f); letter-spacing: 0.01em; font-variant-numeric: tabular-nums; }
.head-time { font-size: 11px; }

/* 2-column compact summary */
.summary-split {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(260px, 1fr);
  border-bottom: 1px solid var(--ds-border-light, #e2e8f0);
}
.meta-pane {
  padding: 9px 12px;
  border-right: 1px solid var(--ds-border-light, #e2e8f0);
  min-width: 0;
}
.flow-pane {
  padding: 9px 12px;
  background: var(--ds-surface, #fafbfd);
  min-width: 0;
}
@media (max-width: 780px) {
  .summary-split { grid-template-columns: 1fr; }
  .meta-pane { border-right: none; border-bottom: 1px solid var(--ds-border-light, #e2e8f0); }
}

.meta-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.meta-row {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 10px;
  align-items: baseline;
  font-size: 11.5px;
  line-height: 1.4;
}
.meta-row-top { align-items: start; }
.meta-row-top dt { padding-top: 2px; }
.meta-row dt {
  color: var(--ds-text-muted, #64748b);
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  line-height: 1.3;
  white-space: normal;
  overflow-wrap: break-word;
}
.meta-row dd {
  margin: 0;
  color: var(--ds-text, #1b2d4a);
  white-space: normal;
  word-break: break-word;
  min-width: 0;
}
.ket-chip { margin-left: 5px; vertical-align: middle; }

.pane-label {
  font-weight: 800;
  color: var(--ds-text, #12324f);
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin-bottom: 6px;
  display: block;
}
.summary-inline { font-weight: 600; text-transform: none; letter-spacing: normal; margin-left: 4px; }

/* Compact vertical approval rail (selaras Opsi 1 mobile tracking) */
.tahapan { display: flex; flex-direction: column; }
.tahap-row { display: flex; align-items: stretch; gap: 8px; }
.tahap-rail {
  width: 18px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.tahap-dot {
  position: relative;
  z-index: 2;
  margin-top: 8px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  background: var(--ds-surface-raised, #fff);
  border: 2px solid #d97706;
  flex-shrink: 0;
}
.tahap-row.wait .tahap-dot::after {
  content: "";
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #d97706;
}
.tahap-row.ok .tahap-dot { background: #16a34a; border-color: #16a34a; box-shadow: 0 0 0 2px rgba(22, 163, 74, 0.16); }
.tahap-row.no .tahap-dot { background: #dc2626; border-color: #dc2626; box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.16); }
.tahap-row.neutral .tahap-dot { background: #e2e8f0; border-color: #cbd5e1; }
.tahap-line {
  position: relative;
  width: 2px;
  flex: 1;
  min-height: 12px;
  margin-top: 2px;
  margin-bottom: -10px;
  background: var(--ds-border-light, #e2e8f0);
  border-radius: 999px;
  overflow: hidden;
}
.tahap-line-fill {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 0;
  background: #16a34a;
}
.tahap-line.fill-half .tahap-line-fill { height: 50%; }
.tahap-line.fill-full .tahap-line-fill { height: 100%; }
.tahap-card {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  margin-bottom: 6px;
  border: 1px solid var(--ds-border-light, #e2e8f0);
  border-radius: 7px;
  background: var(--ds-surface-raised, #fff);
}
.tahap-row:last-child .tahap-card { margin-bottom: 0; }
.tahap-card.no { border-color: #fca5a5; }
.tahap-card.wait { border-color: #fcd34d; }
.tahap-card.neutral { background: var(--ds-surface, #f8fafc); opacity: 0.78; }
.tahap-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.tahap-head b { font-size: 11px; color: var(--ds-text, #1b2d4a); }
.tahap-sub { font-size: 10.5px; line-height: 1.3; margin-top: 2px; }
.tahap-sub-list { display: flex; flex-direction: column; gap: 5px; margin-top: 5px; }
.tahap-sub-box {
  padding: 4px 7px;
  border-radius: 5px;
  border: 1px solid var(--ds-border-light, #e2e8f0);
  background: var(--ds-surface, #f8fafc);
}
.tahap-sub-box.ok { border-color: rgba(22, 163, 74, 0.3); background: rgba(22, 163, 74, 0.06); }
.tahap-sub-box.no { border-color: #fca5a5; background: rgba(220, 38, 38, 0.05); }
.tahap-sub-box.wait { border-color: #fcd34d; background: rgba(245, 158, 11, 0.08); }
.tahap-sub-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 10.5px; }
.tahap-sub-title { font-weight: 700; }
.tahap-sub-box.ok .tahap-sub-title { color: #17663a; }
.tahap-sub-box.no .tahap-sub-title { color: #a32424; }
.tahap-sub-box.wait .tahap-sub-title { color: #8a5c00; }
.pill.mix { background: rgba(14, 116, 144, 0.14); color: #0e7490; }
.catatan {
  margin-top: 3px;
  padding: 2px 6px;
  border-radius: 4px;
  background: #fff6e0;
  color: #7a5200;
  font-size: 10.5px;
}

/* Pills */
.pill {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 800;
  line-height: 1.45;
  white-space: nowrap;
}
.pill.ok { background: #e3f4e9; color: #17663a; }
.pill.no { background: #fde8e8; color: #a32424; }
.pill.wait { background: #fdf1d6; color: #8a5c00; }
.pill.part { background: #ccfbf1; color: #0f766e; }
.pill.hrd { background: #fef0c7; color: #92400e; border: 1px solid #f59e0b; }
.pill.tanpa-atasan { background: #f1f5f9; color: #334155; border: 1px dashed #64748b; }
.pill.manager { background: #ede9fe; color: #5b21b6; }
.pill.atasan { background: #e0f2fe; color: #0369a1; }
.pill.neutral { background: #eef1f5; color: #475569; }

.rincian-tags {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.pill-meta {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  box-sizing: border-box;
}
.pill-meta.is-biasa { background: #f1f5f9; border-color: #cbd5e1; color: #475569; }
.pill-meta.is-panggilan { background: #fef3c7; border-color: #fcd34d; color: #92400e; }
.pill-meta.is-libur { background: #ffedd5; border-color: #fdba74; color: #9a3412; }
.pill-meta.is-lintas { background: #e0f2fe; border-color: #7dd3fc; color: #0369a1; }

/* Compact lampiran */
.lampiran { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
.lampiran-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 7px 4px 4px;
  border: 1px solid var(--ds-border-light, #cbd5e1);
  border-radius: 6px;
  background: var(--ds-surface, #f8fafc);
  max-width: 240px;
}
.lampiran-item img {
  width: 48px;
  height: 36px;
  object-fit: cover;
  border-radius: 4px;
  background: #e2e8f0;
  cursor: zoom-in;
  flex-shrink: 0;
}
.file-icon {
  width: 48px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  background: #e2e8f0;
  font-weight: 700;
  color: #475569;
  font-size: 10px;
  flex-shrink: 0;
}
.lampiran-error { padding: 4px 6px; border: 1px solid #fca5a5; border-radius: 4px; background: #fef2f2; color: #b91c1c; font-size: 10px; }
.lampiran-meta { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.lampiran-nama { font-size: 10.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lampiran-aksi { display: flex; gap: 8px; }
.lampiran-link { background: none; border: none; padding: 0; color: var(--ds-primary, #1b5e9e); font-size: 10.5px; font-weight: 700; text-decoration: underline; cursor: pointer; font-family: inherit; }
.verif-login-wrap { display: flex; flex-direction: column; gap: 5px; }
.verif-login-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.verif-foto-card { width: fit-content; max-width: 100%; }
.lampiran-lightbox { position: fixed; inset: 0; z-index: 9999; background: rgba(10, 18, 30, 0.86); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 20px; }
.lampiran-lightbox img { max-width: min(92vw, 960px); max-height: 82vh; object-fit: contain; border-radius: 8px; background: #0f172a; box-shadow: 0 18px 40px rgba(0, 0, 0, 0.45); }
.lampiran-lightbox-bar { display: flex; align-items: center; gap: 10px; color: #e2e8f0; font-size: 12px; flex-wrap: wrap; justify-content: center; }
.lampiran-lightbox-btn { background: rgba(255, 255, 255, 0.14); color: #fff; border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 999px; padding: 5px 14px; font-size: 12px; font-weight: 700; text-decoration: none; cursor: pointer; }

/* Employee table + integrated decision bar */
.emp-section { padding: 8px 12px 10px; }
.emp-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
.emp-head .pane-label { margin-bottom: 0; }

.tabel-wrap {
  border: 1px solid var(--ds-border-light, #dfe6ef);
  border-radius: 6px;
  overflow: hidden;
}
.mini { width: 100%; border-collapse: collapse; font-size: 11.5px; }
.mini th, .mini td {
  border-bottom: 1px solid var(--ds-border-light, #e7ecf3);
  padding: 5px 8px;
  text-align: left;
  vertical-align: middle;
  white-space: normal;
  overflow-wrap: anywhere;
}
.mini th {
  background: var(--ds-surface, #f1f5f9);
  color: var(--ds-text-secondary, #334155);
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.mini tbody tr:last-child td { border-bottom: none; }
.col-check { width: 32px; text-align: center !important; }
.col-check input { cursor: pointer; vertical-align: middle; }
.col-nik { width: 88px; }
.col-doc { width: 118px; }
.col-status { width: 116px; }
.emp-name { font-weight: 600; color: var(--ds-text, #1b2d4a); }
.row-selectable { cursor: pointer; }
.row-selectable:hover td { background: var(--ds-row-hover, #f1f6fc); }
.row-selected td { background: var(--ds-primary-50, #edf5ff); }
.row-decided { background: var(--ds-surface, #fafbfd); color: var(--ds-text-muted, #64748b); }
.hrd-note { margin-top: 2px; font-size: 10px; line-height: 1.3; white-space: normal; }

/* Decision bar attached under table */
.decision-bar {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ds-border-light, #e2e8f0);
}
.decision-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.decision-info { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.decision-btns { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.decision-ket { display: flex; align-items: center; gap: 6px; }
.decision-ket-lbl { font-size: 11px; font-weight: 700; color: var(--ds-text-secondary, #334155); white-space: nowrap; }
.decision-ket-select { width: 172px; }
.warn-hint { color: #8a5c00; font-size: 11px; font-weight: 600; }
.link-btn {
  background: none;
  border: none;
  padding: 0;
  color: var(--ds-primary, #1b5e9e);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
  text-decoration: underline;
}
.link-btn:hover { opacity: 0.8; }

.locked { padding: 5px 8px; border: 1px dashed #d8b45a; background: #fffbea; color: #7a5200; border-radius: 6px; font-size: 11px; }
.inline-lock { display: inline-block; padding: 2px 7px; font-size: 10.5px; }

/* Buttons */
.btn {
  border: 1px solid transparent;
  border-radius: 6px;
  padding: 5px 12px;
  font-weight: 700;
  font-size: 11.5px;
  cursor: pointer;
  line-height: 1.3;
  white-space: nowrap;
  transition: filter 120ms ease, opacity 120ms ease;
}
.btn.sm { padding: 4px 10px; font-size: 11px; }
.btn:hover:not(:disabled) { filter: brightness(0.94); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn.ok { background: #17663a; color: #fff; }
.btn.no { background: #a32424; color: #fff; }
.btn.ghost { background: var(--ds-surface-raised, #fff); border-color: var(--ds-border, #cbd5e1); color: var(--ds-text, #334155); }
.btn.edit-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--ds-surface-raised, #fff);
  border-color: var(--ds-primary, #1b5e9e);
  color: var(--ds-primary, #1b5e9e);
  font-size: 11.5px;
  padding: 4px 10px;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  transition: background 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
}
.edit-btn-icon { flex-shrink: 0; }
.btn.edit-btn:hover:not(:disabled) {
  background: var(--ds-primary-50, #edf5ff);
  box-shadow: 0 1px 3px rgba(27, 94, 158, 0.14);
  filter: none;
}

/* Compact inline reject form */
.reject-form {
  margin-top: 8px;
  padding: 8px 10px;
  border: 1px solid #f5c2c7;
  border-radius: 6px;
  background: #fff5f5;
}
.reject-fields {
  display: grid;
  grid-template-columns: 185px minmax(180px, 1fr) auto;
  gap: 8px;
  align-items: end;
}
@media (max-width: 720px) {
  .reject-fields { grid-template-columns: 1fr; }
}
.reject-alasan { color: var(--ds-text, #1b2d4a); }
.reject-note { display: flex; flex-direction: column; gap: 3px; font-weight: 700; color: var(--ds-text, #1b2d4a); font-size: 10.5px; }
.reject-note input {
  border: 1px solid var(--ds-border, #cbd5e1);
  border-radius: 6px;
  padding: 4px 8px;
  height: 30px;
  font-size: 11.5px;
  font-weight: 500;
  font-family: inherit;
  background: var(--ds-surface-raised, #fff);
  color: var(--ds-text, #1b2d4a);
}
.reject-note input::placeholder {
  color: #64748b;
  opacity: 1;
}
.reject-btns { display: flex; gap: 6px; justify-content: flex-end; }
.decision-sep {
  display: inline-block;
  width: 1px;
  height: 16px;
  background: var(--ds-border, #cbd5e1);
  margin: 0 2px;
}
.btn.danger-outline {
  background: transparent;
  color: #b91c1c;
  border: 1px solid #fca5a5;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.btn.danger-outline:hover:not(:disabled) {
  background: #fef2f2;
  border-color: #ef4444;
}
.delete-fields {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) auto;
  gap: 8px;
  align-items: end;
}
@media (max-width: 720px) {
  .delete-fields { grid-template-columns: 1fr; }
}

/* Compact inline verification/edit box */
.edit-box {
  padding: 8px 12px;
  border-bottom: 1px solid #bfdbfe;
  background: #f0f7ff;
}
.edit-box-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.edit-box-head:last-child { margin-bottom: 0; }
.edit-box-title { font-weight: 800; font-size: 10.5px; color: #12324f; text-transform: uppercase; letter-spacing: 0.03em; }
.edit-box-btns { display: flex; gap: 6px; }
.edit-grid { display: grid; grid-template-columns: 195px minmax(200px, 1fr); gap: 8px; align-items: end; }
.edit-grid-schedule {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(135px, 165px));
  gap: 8px;
  align-items: end;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #bfdbfe;
}
@media (max-width: 720px) {
  .edit-grid, .edit-grid-schedule { grid-template-columns: 1fr; }
}
.edit-grid label,
.edit-grid-schedule label { display: flex; flex-direction: column; gap: 3px; font-weight: 700; color: var(--ds-text-secondary, #334155); font-size: 10.5px; }
.edit-grid label.wide { grid-column: 1 / -1; }
.edit-grid input,
.edit-grid-schedule input,
.edit-grid-schedule :deep(.date-input > input[type="text"]) {
  border: 1px solid var(--ds-border, #cbd5e1);
  border-radius: 6px;
  padding: 4px 8px;
  height: 30px;
  font-size: 11.5px;
  background: var(--ds-surface-raised, #fff);
  color: var(--ds-text, #1b2d4a);
  font-family: inherit;
}
.edit-grid-schedule :deep(.date-input > input[type="text"]) { padding-right: 28px; }
.edit-hint { margin-top: 6px; line-height: 1.35; }
.hrd-edit-note {
  padding: 3px 7px;
  border-radius: 5px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  font-size: 11px;
}
.bypass-banner {
  margin-bottom: 8px;
  padding: 6px 10px;
  border-radius: 6px;
  background: #fff7ed;
  border: 1px solid #fdba74;
  color: #9a3412;
  font-size: 10.5px;
  line-height: 1.45;
  white-space: normal;
  overflow-wrap: break-word;
}
.stale-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 8px;
  margin-bottom: 0;
}
.stale-banner > span { flex: 1 1 240px; }
.stale-fade-enter-active,
.stale-fade-leave-active { transition: opacity 180ms ease, transform 180ms ease; }
.stale-fade-enter-from,
.stale-fade-leave-to { opacity: 0; transform: translateY(-4px); }

.rincian-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 1px 0; }
.rincian-edit-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px 7px;
  border: 1px solid #bfdbfe;
  border-radius: 6px;
  background: #f8fbff;
}
.rincian-edit-card + .rincian-edit-card { margin-top: 5px; }
.rincian-edit-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.rincian-time-group { display: inline-flex; align-items: center; gap: 4px; }
.rincian-edit-top :deep(.date-input) { flex: 0 0 124px; width: 124px; }
.rincian-edit-top :deep(.date-input > input[type="text"]),
.rincian-time {
  border: 1px solid #93c5fd;
  border-radius: 6px;
  padding: 2px 6px;
  height: 28px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  background: var(--ds-surface-raised, #fff);
  color: var(--ds-text, #1b2d4a);
  font-family: inherit;
}
.rincian-edit-top :deep(.date-input > input[type="text"]) { padding-right: 26px; }
.rincian-time { width: 92px; }
.edit-field { display: flex; flex-direction: column; gap: 3px; font-size: 10.5px; font-weight: 700; color: var(--ds-text-secondary, #334155); }
.hrd-select {
  --v-input-control-height: 30px;
}
.hrd-select :deep(.v-field) {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ds-text, #1b2d4a);
  background: var(--ds-surface-raised, #fff);
  --v-field-padding-start: 10px;
  --v-field-padding-end: 6px;
}
.hrd-select :deep(.v-select__selection-text) {
  color: var(--ds-text, #1b2d4a);
  opacity: 1;
}
.hrd-select :deep(.v-field__input > input::placeholder) {
  color: #64748b;
  opacity: 1;
}
.hrd-select :deep(.v-field__input) {
  min-height: 30px;
  padding-top: 0;
  padding-bottom: 0;
  align-items: center;
}
.hrd-select :deep(.v-field .v-field__input > input) {
  top: 0;
  bottom: 0;
  height: 100%;
  align-self: center;
  margin: 0;
  padding-top: 0;
  padding-bottom: 0;
  --field-focus-color: transparent !important;
  border: 0 !important;
  outline: none !important;
  box-shadow: none !important;
  background: transparent !important;
}
.hrd-select :deep(.v-field__append-inner) {
  padding-top: 0;
  align-items: center;
}
.hrd-select :deep(.v-field__append-inner .v-icon) {
  font-size: 16px;
}
.rincian-vselect { width: 108px; flex: 0 0 108px; }
.rincian-ket-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 2px;
}
.rincian-ket-field > span {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  color: var(--ds-text-muted, #64748b);
}
.rincian-input {
  border: 1px solid #93c5fd;
  border-radius: 6px;
  padding: 3px 7px;
  height: 28px;
  font-size: 11.5px;
  width: 100%;
  min-width: 150px;
  background: var(--ds-surface-raised, #fff);
  color: var(--ds-text, #1b2d4a);
  box-sizing: border-box;
}

.note {
  padding: 6px 12px 8px;
  border-top: 1px solid var(--ds-border-light, #e3e9f1);
  color: var(--ds-text-muted, #64748b);
  font-size: 10.5px;
}

/* Dark mode adjustments for semantic tints */
:root[data-theme="dark"] .pill.ok { background: rgba(16, 185, 129, 0.18); color: #6ee7b7; }
:root[data-theme="dark"] .pill.no { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }
:root[data-theme="dark"] .pill.wait { background: rgba(245, 158, 11, 0.2); color: #fcd34d; }
:root[data-theme="dark"] .pill.part { background: rgba(20, 184, 166, 0.22); color: #5eead4; }
:root[data-theme="dark"] .pill.hrd { background: rgba(245, 158, 11, 0.24); color: #fcd34d; border-color: rgba(245, 158, 11, 0.55); }
:root[data-theme="dark"] .pill.tanpa-atasan { background: rgba(148, 163, 184, 0.2); color: #e2e8f0; border: 1px dashed rgba(148, 163, 184, 0.65); }
:root[data-theme="dark"] .pill.manager { background: rgba(139, 92, 246, 0.22); color: #c4b5fd; }
:root[data-theme="dark"] .pill.atasan { background: rgba(14, 165, 233, 0.22); color: #7dd3fc; }
:root[data-theme="dark"] .pill.neutral { background: rgba(148, 163, 184, 0.18); color: #cbd5e1; }
:root[data-theme="dark"] .pill-meta.is-biasa { background: rgba(148, 163, 184, 0.16); border-color: rgba(148, 163, 184, 0.35); color: #cbd5e1; }
:root[data-theme="dark"] .pill-meta.is-panggilan { background: rgba(245, 158, 11, 0.18); border-color: rgba(251, 191, 36, 0.45); color: #fcd34d; }
:root[data-theme="dark"] .pill-meta.is-libur { background: rgba(249, 115, 22, 0.2); border-color: rgba(251, 146, 60, 0.5); color: #fdba74; }
:root[data-theme="dark"] .pill-meta.is-lintas { background: rgba(14, 165, 233, 0.2); border-color: rgba(56, 189, 248, 0.45); color: #7dd3fc; }
:root[data-theme="dark"] .edit-box { background: rgba(59, 130, 246, 0.12); border-bottom-color: rgba(147, 197, 253, 0.3); }
:root[data-theme="dark"] .edit-box-title { color: #bfdbfe; }
:root[data-theme="dark"] .edit-grid-schedule { border-top-color: rgba(147, 197, 253, 0.25); }
:root[data-theme="dark"] .rincian-edit-card { background: rgba(59, 130, 246, 0.1); border-color: rgba(147, 197, 253, 0.3); }
:root[data-theme="dark"] .hrd-edit-note { background: rgba(59, 130, 246, 0.12); border-color: rgba(147, 197, 253, 0.3); }
:root[data-theme="dark"] .bypass-banner { background: rgba(249, 115, 22, 0.16); border-color: rgba(251, 146, 60, 0.45); color: #fdba74; }
:root[data-theme="dark"] .reject-form { background: rgba(239, 68, 68, 0.1); border-color: rgba(252, 165, 165, 0.35); }
:root[data-theme="dark"] .catatan,
:root[data-theme="dark"] .locked { background: rgba(245, 158, 11, 0.14); color: #fcd34d; border-color: rgba(252, 211, 77, 0.35); }
:root[data-theme="dark"] .warn-hint { color: #fcd34d; }
</style>

<style>
.hrd-select-menu .v-list {
  padding: 4px !important;
}
.hrd-select-menu .v-list-item {
  min-height: 28px !important;
  padding: 3px 10px !important;
  border-radius: 5px !important;
}
.hrd-select-menu .v-list-item-title {
  font-size: 12px !important;
  line-height: 1.35 !important;
}
</style>
