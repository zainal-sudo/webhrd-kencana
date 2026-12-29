import { createRouter, createWebHistory } from "vue-router";
import { useAuthStore } from "@/stores/authStore";
import { usePermissionStore } from "@/stores/permissionStore";
import { useTabsStore } from "@/stores/tabsStore";
import { confirmDraftNavigation } from "@/utils/unsavedChanges";

/**
 * Rute web HRD Kencana.
 *
 * `meta.form` berisi nilai `tmenu.men_nama` (mis. `frmKaryawan`) sehingga
 * penjaga rute bisa memeriksa hak akses pengguna sebelum membuka halaman —
 * meniru fungsi `cekview` pada program Delphi.
 */
const routes = [
  {
    path: "/penilaian/tanpa-bawahan",
    component: () => import("@/views/public/PenilaianPublicView.vue"),
    props: { formType: "tanpa-bawahan" },
    meta: { layout: "PublicPenilaianLayout", requiresAuth: false, publicPenilaian: true, title: "Penilaian Tanpa Bawahan" },
  },
  {
    path: "/penilaian/dengan-bawahan",
    component: () => import("@/views/public/PenilaianPublicView.vue"),
    props: { formType: "dengan-bawahan" },
    meta: { layout: "PublicPenilaianLayout", requiresAuth: false, publicPenilaian: true, title: "Penilaian Dengan Bawahan" },
  },
  {
    path: "/login",
    name: "login",
    component: () => import("@/views/auth/LoginView.vue"),
    meta: { layout: "BlankLayout", requiresAuth: false, title: "Login" },
  },
  { path: "/", redirect: "/dashboard" },
  {
    path: "/dashboard",
    name: "dashboard",
    component: () => import("@/views/dashboard/DashboardView.vue"),
    meta: { requiresAuth: true, title: "Dashboard" },
  },
  /* ── Modul Pocokan (Koperasi): aplikasi pocokan ditempel via iframe same-origin ── */
  /* /pocokan (SPA fallback di web root) hanya alias ke Dashboard HRIS,
     supaya link lama tidak mendarat di 404. */
  { path: "/pocokan", redirect: "/dashboard" },
  { path: "/pocokan/tools/users", component: () => import("@/views/pocokan/tools/MasterUserView.vue"), meta: { requiresAuth: true, title: "Pocokan User", pocokanModul: true, form: "pocokanM56" } },
  { path: "/pocokan/master/karyawan", component: () => import("@/views/pocokan/master/KaryawanView.vue"), meta: { requiresAuth: true, title: "Pocokan Karyawan", pocokanModul: true, form: "pocokanM59" } },
  { path: "/pocokan/master/bagian", component: () => import("@/views/pocokan/master/BagianView.vue"), meta: { requiresAuth: true, title: "Pocokan Bagian", pocokanModul: true, form: "pocokanM60" } },
  { path: "/pocokan/master/unit", component: () => import("@/views/pocokan/master/UnitView.vue"), meta: { requiresAuth: true, title: "Pocokan Unit", pocokanModul: true, form: "pocokanM61" } },
  { path: "/pocokan/master/hari-libur", component: () => import("@/views/pocokan/master/HariLiburView.vue"), meta: { requiresAuth: true, title: "Pocokan Hari Libur", pocokanModul: true, form: "pocokanM62" } },
  { path: "/pocokan/transaksi/absensi", component: () => import("@/views/pocokan/transaksi/AbsensiView.vue"), meta: { requiresAuth: true, title: "Pocokan Absensi", pocokanModul: true, form: "pocokanM64" } },
  { path: "/pocokan/transaksi/proses-gaji", component: () => import("@/views/pocokan/transaksi/ProsesGajiView.vue"), meta: { requiresAuth: true, title: "Pocokan Proses Gaji", pocokanModul: true, form: "pocokanM65" } },
  { path: "/pocokan/laporan/lap-gaji", component: () => import("@/views/pocokan/laporan/LapGajiView.vue"), meta: { requiresAuth: true, title: "Pocokan Lap. Gaji", pocokanModul: true, form: "pocokanM65" } },
  { path: "/pocokan/laporan/lap-absensi", component: () => import("@/views/pocokan/laporan/LapAbsensiView.vue"), meta: { requiresAuth: true, title: "Pocokan Lap. Absensi", pocokanModul: true, form: "pocokanM66" } },
  /* Path sengaja sama dengan rute FE Pocokan standalone (`/laporan/lap-gaji/slip`
   * di bawah base `/pocokan/`). Tombol cetak navigasi via router di tab yang
   * sama, tapi URL langsung/bookmark tetap harus membuka halaman yang sama,
   * baik `/pocokan/*` dilayani SPA HRIS maupun dist FE Pocokan. */
  { name: "SlipGajiPrint", path: "/pocokan/laporan/lap-gaji/slip", alias: "/pocokan/laporan/gaji/slip", component: () => import("@/views/pocokan/laporan/SlipGajiPrintView.vue"), meta: { layout: "BlankLayout", requiresAuth: true, title: "Cetak Slip Gaji", pocokanModul: true, form: "pocokanM65" } },
  { path: "/pocokan/tools/users/create", component: () => import("@/views/pocokan/tools/MasterUserFormView.vue"), meta: { requiresAuth: true, title: "Pocokan User Baru", pocokanModul: true, form: "pocokanM56" } },
  { path: "/pocokan/tools/users/edit/:kode", component: () => import("@/views/pocokan/tools/MasterUserFormView.vue"), meta: { requiresAuth: true, title: "Ubah Pocokan User", pocokanModul: true, form: "pocokanM56" } },
  /* Halaman Eksekusi PKWT (tombol Eksekusi di card "Masa PKWT Akan Habis"). */
  {
    path: "/dashboard/eksekusi-pkwt",
    name: "eksekusi-pkwt",
    component: () => import("@/views/dashboard/PkwtEksekusiView.vue"),
    meta: { requiresAuth: true, title: "Eksekusi PKWT" },
  },

  /* Halaman BACA-SAJA daftar lengkap "Masa PKWT Akan Habis" (tab baru dari
   * tombol "Lihat semua" pada card dashboard — tanpa aksi Eksekusi/WA). */
  {
    path: "/dashboard/pkwt-akan-habis",
    name: "pkwt-akan-habis",
    component: () => import("@/views/dashboard/PkwtAkanHabisView.vue"),
    meta: { requiresAuth: true, title: "PKWT Akan Habis" },
  },

  /* Halaman MoU Sewa Berakhir (dari card "MoU Sewa" — data MoU yang sudah
   * 2 bulan sejak tgl berakhir; tombol Eksekusi membuat periode baru). */
  {
    path: "/dashboard/mou-sewa-berakhir",
    name: "mou-sewa-berakhir",
    component: () => import("@/views/dashboard/MouSewaBerakhirView.vue"),
    meta: { requiresAuth: true, title: "MoU Sewa Berakhir" },
  },

  /* Halaman Eksekusi Tidak Masuk (dari card "Tidak Masuk 3–4 Hari Berturut-
   * turut") — daftar calon Surat Panggilan Karyawan + unduh PDF (jsPDF),
   * tanpa riwayat di database. */
  {
    path: "/dashboard/eksekusi-tidak-masuk",
    name: "eksekusi-tidak-masuk",
    component: () => import("@/views/dashboard/TidakMasukEksekusiView.vue"),
    meta: { requiresAuth: true, title: "Eksekusi Tidak Masuk" },
  },

  /* ── Master ── */
  { path: "/master/sandi-bpjs", component: () => import("@/views/master/SandiBpjsView.vue"), meta: { requiresAuth: true, title: "Sandi", form: "frmSandiBPJS" } },
  { path: "/master/sandi-bpjs/form", component: () => import("@/views/master/SandiBpjsForm.vue"), meta: { requiresAuth: true, title: "Form Sandi", form: "frmSandiBPJS" } },
  {
    path: "/master/mou-sewa",
    component: () => import("@/views/master/MouSewaView.vue"),
    meta: { requiresAuth: true, title: "MoU Sewa", form: "frmMouSewa" },
  },
  {
    path: "/master/mou-sewa/form",
    component: () => import("@/views/master/MouSewaForm.vue"),
    meta: { requiresAuth: true, title: "Form MoU Sewa", form: "frmMouSewa" },
  },
  {
    path: "/master/karyawan",
    component: () => import("@/views/master/KaryawanView.vue"),
    meta: { requiresAuth: true, title: "Master Karyawan", form: "frmKaryawan" },
  },
  {
    path: "/master/karyawan/form",
    component: () => import("@/views/master/KaryawanForm.vue"),
    meta: { requiresAuth: true, title: "Form Karyawan", form: "frmKaryawan" },
  },
  {
    path: "/master/history-karyawan",
    component: () => import("@/views/master/HistoryKaryawanView.vue"),
    meta: { requiresAuth: true, title: "History Karyawan", form: "frmHistoryKaryawan" },
  },
  { path: "/master/jabatan", component: () => import("@/views/master/JabatanView.vue"), meta: { requiresAuth: true, title: "Master Jabatan", form: "frmJabatan" } },
  { path: "/master/jabatan/form", component: () => import("@/views/master/JabatanForm.vue"), meta: { requiresAuth: true, title: "Form Jabatan", form: "frmJabatan" } },
  { path: "/master/departemen", component: () => import("@/views/master/DepartemenView.vue"), meta: { requiresAuth: true, title: "Master Departemen", form: "frmDepartemen" } },
  { path: "/master/departemen/form", component: () => import("@/views/master/DepartemenForm.vue"), meta: { requiresAuth: true, title: "Form Departemen", form: "frmDepartemen" } },
  { path: "/master/pabrik", component: () => import("@/views/master/PabrikView.vue"), meta: { requiresAuth: true, title: "Master Pabrik", form: "frmPabrik" } },
  { path: "/master/pabrik/form", component: () => import("@/views/master/PabrikForm.vue"), meta: { requiresAuth: true, title: "Form Pabrik", form: "frmPabrik" } },
  { path: "/master/hari-libur", component: () => import("@/views/master/HariLiburView.vue"), meta: { requiresAuth: true, title: "Master Hari Libur", form: "frmHariLibur" } },
  { path: "/master/hari-libur/form", component: () => import("@/views/master/HariLiburForm.vue"), meta: { requiresAuth: true, title: "Form Hari Libur", form: "frmHariLibur" } },
  { path: "/master/hari-bebas-otorisasi", component: () => import("@/views/master/HariBebasOtorisasiView.vue"), meta: { requiresAuth: true, title: "Hari Bebas Otorisasi", form: "frmHariLibur" } },
  { path: "/master/hari-bebas-otorisasi/form", component: () => import("@/views/master/HariBebasOtorisasiForm.vue"), meta: { requiresAuth: true, title: "Form Hari Bebas Otorisasi", form: "frmHariLibur" } },
  { path: "/master/jadwal", component: () => import("@/views/master/JadwalView.vue"), meta: { requiresAuth: true, title: "Jadwal", form: "frmJadwal" } },
  { path: "/master/jadwal/form", component: () => import("@/views/master/JadwalForm.vue"), meta: { requiresAuth: true, title: "Form Jadwal", form: "frmJadwal" } },
  { path: "/master/perusahaan", component: () => import("@/views/master/PerusahaanView.vue"), meta: { requiresAuth: true, title: "Identitas Perusahaan", form: "frmPerusahaan" } },

  /* ── Master tabel referensi ── */
  { path: "/master/status-karyawan", component: () => import("@/views/master/StatusKaryawanView.vue"), meta: { requiresAuth: true, title: "Status Karyawan", form: "frmKaryawan" } },
  { path: "/master/status-karyawan/form", component: () => import("@/views/master/StatusKaryawanForm.vue"), meta: { requiresAuth: true, title: "Form Status Karyawan", form: "frmKaryawan" } },
  { path: "/master/jenis-ijin", component: () => import("@/views/master/JenisIjinView.vue"), meta: { requiresAuth: true, title: "Jenis Ijin", form: "frmJenisIjin" } },
  { path: "/master/jenis-ijin/form", component: () => import("@/views/master/JenisIjinForm.vue"), meta: { requiresAuth: true, title: "Form Jenis Ijin", form: "frmJenisIjin" } },
  { path: "/master/pekerjaan", component: () => import("@/views/master/PekerjaanView.vue"), meta: { requiresAuth: true, title: "Pekerjaan", form: "frmPekerjaan" } },
  { path: "/master/pekerjaan/form", component: () => import("@/views/master/PekerjaanForm.vue"), meta: { requiresAuth: true, title: "Form Pekerjaan", form: "frmPekerjaan" } },
  { path: "/master/pendidikan", component: () => import("@/views/master/PendidikanView.vue"), meta: { requiresAuth: true, title: "Pendidikan", form: "frmPendidikan" } },
  { path: "/master/pendidikan/form", component: () => import("@/views/master/PendidikanForm.vue"), meta: { requiresAuth: true, title: "Form Pendidikan", form: "frmPendidikan" } },
  { path: "/master/keterangan-mutasi", component: () => import("@/views/master/KeteranganMutasiView.vue"), meta: { requiresAuth: true, title: "Keterangan Mutasi", form: "frmKeteranganMutasi" } },
  { path: "/master/keterangan-mutasi/form", component: () => import("@/views/master/KeteranganMutasiForm.vue"), meta: { requiresAuth: true, title: "Form Keterangan Mutasi", form: "frmKeteranganMutasi" } },

  /* ── Absensi ── */
  { path: "/absensi/browse", component: () => import("@/views/absensi/AbsensiView.vue"), meta: { requiresAuth: true, title: "Browse Absensi", form: "frmAbsensi" } },
  { path: "/absensi/form", component: () => import("@/views/absensi/AbsensiForm.vue"), meta: { requiresAuth: true, title: "Form Absensi", form: "frmAbsensi" } },
  { path: "/absensi/import", component: () => import("@/views/absensi/ImportAbsensiView.vue"), meta: { requiresAuth: true, title: "Import Absensi", form: "frmImportAbsensi" } },

  /* ── Transaksi: Ijin / Mutasi / Lembur (duplikat Delphi) ── */
  { path: "/transaksi/pinjaman", component: () => import("@/views/transaksi/PinjamanView.vue"), meta: { requiresAuth: true, title: "Pinjaman", form: "frmPinjam" } },
  { path: "/transaksi/pinjaman/pelunasan", component: () => import("@/views/transaksi/ProsesPelunasanPinjamanView.vue"), meta: { requiresAuth: true, title: "Proses Pelunasan Pinjaman", form: "frmBayar" } },
  { path: "/transaksi/pinjaman/rekap-hutang", component: () => import("@/views/transaksi/RekapHutangView.vue"), meta: { requiresAuth: true, title: "Rekap Hutang", form: "frmLapSaldo" } },
  { path: "/transaksi/pinjaman/form", component: () => import("@/views/transaksi/PinjamanForm.vue"), meta: { requiresAuth: true, title: "Tambah Pinjaman", form: "frmPinjam" } },
  { path: "/transaksi/ijin", component: () => import("@/views/transaksi/IjinView.vue"), meta: { requiresAuth: true, title: "Ijin", form: "frmIjin" } },
  { path: "/transaksi/ijin/form", component: () => import("@/views/transaksi/IjinForm.vue"), meta: { requiresAuth: true, title: "Form Ijin", form: "frmIjin" } },
  { path: "/transaksi/ijin-v2/form", component: () => import("@/views/transaksi/Ijin2Form.vue"), meta: { requiresAuth: true, title: "Form Ijin Kolektif", form: "frmIjin2" } },
  { path: "/transaksi/pengajuan-ijin", redirect: "/transaksi/approval-hrd" },
  { path: "/transaksi/mutasi", component: () => import("@/views/transaksi/MutasiView.vue"), meta: { requiresAuth: true, title: "Mutasi Karyawan", form: "frmMutasiKaryawan" } },
  { path: "/transaksi/mutasi/form", component: () => import("@/views/transaksi/MutasiForm.vue"), meta: { requiresAuth: true, title: "Form Mutasi", form: "frmMutasiKaryawan" } },
  { path: "/transaksi/keluar", component: () => import("@/views/transaksi/KeluarView.vue"), meta: { requiresAuth: true, title: "Karyawan Keluar", form: "frmKeluar" } },
  { path: "/transaksi/keluar/form", component: () => import("@/views/transaksi/KeluarForm.vue"), meta: { requiresAuth: true, title: "Form Karyawan Keluar", form: "frmKeluar" } },
  { path: "/transaksi/lembur", component: () => import("@/views/transaksi/LemburView.vue"), meta: { requiresAuth: true, title: "Lembur", form: "frmLembur" } },
  { path: "/transaksi/lembur/form", component: () => import("@/views/transaksi/LemburForm.vue"), meta: { requiresAuth: true, title: "Form Lembur", form: "frmLembur" } },
  { path: "/transaksi/lembur-v2/form", component: () => import("@/views/transaksi/Lembur2Form.vue"), meta: { requiresAuth: true, title: "Form Lembur Per NIK", form: "frmLembur2" } },
  { path: "/transaksi/pengajuan-lembur", redirect: "/transaksi/approval-hrd" },
  {
    path: "/transaksi/approval-hrd",
    component: () => import("@/views/transaksi/ApprovalHrdView.vue"),
    meta: { requiresAuth: true, title: "SIP Approval", form: "frmApprovalHrd" },
  },
  { path: "/transaksi/perubahan-status", component: () => import("@/views/transaksi/PerubahanStatusView.vue"), meta: { requiresAuth: true, title: "Perubahan Status", form: "frmPerubahanStatus" } },
  { path: "/transaksi/perubahan-status/form", component: () => import("@/views/transaksi/PerubahanStatusForm.vue"), meta: { requiresAuth: true, title: "Form Perubahan Status", form: "frmPerubahanStatus" } },
  { path: "/transaksi/permintaan-karyawan", component: () => import("@/views/transaksi/PermintaanView.vue"), meta: { requiresAuth: true, title: "Permintaan Karyawan", form: "frmPermintaanKaryawan" } },
  { path: "/transaksi/permintaan-karyawan/form", component: () => import("@/views/transaksi/PermintaanForm.vue"), meta: { requiresAuth: true, title: "Form Permintaan Karyawan", form: "frmPermintaanKaryawan" } },
  { path: "/transaksi/realisasi-permintaan", component: () => import("@/views/transaksi/RiilPermintaanView.vue"), meta: { requiresAuth: true, title: "Realisasi Permintaan", form: "frmRiilPermintaanKaryawan" } },
  { path: "/transaksi/realisasi-permintaan/form", component: () => import("@/views/transaksi/RiilPermintaanForm.vue"), meta: { requiresAuth: true, title: "Form Realisasi Permintaan", form: "frmRiilPermintaanKaryawan" } },
  { path: "/transaksi/bank-pelamar", component: () => import("@/views/transaksi/BankPelamarView.vue"), meta: { requiresAuth: true, title: "Bank Pelamar", form: "frmRekruitmen" } },
  { path: "/transaksi/bank-pelamar/form", component: () => import("@/views/transaksi/BankPelamarForm.vue"), meta: { requiresAuth: true, title: "Form Bank Pelamar", form: "frmRekruitmen" } },
  { path: "/transaksi/rekrutmen", component: () => import("@/views/transaksi/RekrutmenView.vue"), meta: { requiresAuth: true, title: "Rekruitmen", form: "frmCalonKaryawan" } },
  { path: "/transaksi/rekrutmen/form", component: () => import("@/views/transaksi/RekrutmenForm.vue"), meta: { requiresAuth: true, title: "Form Rekruitmen", form: "frmCalonKaryawan" } },
  { path: "/transaksi/penilaian-3-bulan", component: () => import("@/views/transaksi/PenilaianView.vue"), meta: { requiresAuth: true, title: "Penilaian 3 Bulan", form: "frmPenilaian3Bulan" } },
  { path: "/transaksi/penilaian-3-bulan/form", component: () => import("@/views/transaksi/PenilaianForm.vue"), meta: { requiresAuth: true, title: "Form Penilaian 3 Bulan", form: "frmPenilaian3Bulan" } },
  { path: "/transaksi/sp", component: () => import("@/views/transaksi/SPView.vue"), meta: { requiresAuth: true, title: "Surat Peringatan", form: "frmSP" } },
  { path: "/transaksi/sp/form", component: () => import("@/views/transaksi/SPForm.vue"), meta: { requiresAuth: true, title: "Form SP", form: "frmSP" } },
  { path: "/transaksi/setting-budget-mpp", component: () => import("@/views/transaksi/SettingBudgetMppView.vue"), meta: { requiresAuth: true, title: "Setting Budget MPP", form: "frmSettingBudgetMPP" } },
  { path: "/transaksi/proses-mpp-bulanan", component: () => import("@/views/transaksi/ProsesMppBulananView.vue"), meta: { requiresAuth: true, title: "Proses MPP Bulanan", form: "frmprosesMPPBulanan" } },
  { path: "/transaksi/staff-movement-bulanan", component: () => import("@/views/transaksi/ProsesSmBulananView.vue"), meta: { requiresAuth: true, title: "Staff Movement Bulanan", form: "frmProsesSMBulanan" } },

  /* ── Laporan kehadiran (duplikat Delphi) ── */
  { path: "/laporan/akhir-tahun", component: () => import("@/views/laporan/AkhirTahunView.vue"), meta: { requiresAuth: true, title: "Laporan Akhir Tahun", form: "frmLapAkhirTahun" } },
  { path: "/laporan/tidak-masuk", component: () => import("@/views/laporan/TidakMasukView.vue"), meta: { requiresAuth: true, title: "Laporan Tidak Masuk", form: "frmLapTidakMasuk" } },
  { path: "/laporan/keterlambatan", component: () => import("@/views/laporan/KeterlambatanView.vue"), meta: { requiresAuth: true, title: "Laporan Keterlambatan", form: "frmLapKeterlambatan" } },
  { path: "/laporan/pulang-dulu", component: () => import("@/views/laporan/PulangDuluView.vue"), meta: { requiresAuth: true, title: "Laporan Pulang Mendahului", form: "frmLapPulangdulu" } },
  { path: "/laporan/tidak-keluar", component: () => import("@/views/laporan/TidakKeluarView.vue"), meta: { requiresAuth: true, title: "Absen Tidak Lengkap", form: "frmLapTidakKeluar" } },
  { path: "/laporan/tanpa-ijin", component: () => import("@/views/laporan/TanpaIjinView.vue"), meta: { requiresAuth: true, title: "Laporan Tanpa Ijin", form: "frmLapTanpaIjin" } },
  { path: "/laporan/setengah-hari-tanpa-ijin", component: () => import("@/views/laporan/SetengahHariTanpaIjinView.vue"), meta: { requiresAuth: true, title: "Setengah Hari Tanpa Ijin", form: "frmLapStHariTanpaIjin" } },
  { path: "/laporan/absensi", component: () => import("@/views/laporan/AbsensiRekapView.vue"), meta: { requiresAuth: true, title: "Laporan Absensi", form: "frmLapAbsensi" } },
  { path: "/laporan/absensi-periode", component: () => import("@/views/laporan/AbsensiPeriodeView.vue"), meta: { requiresAuth: true, title: "Absensi Periode", form: "frmLapAbsensiPeriode" } },
  { path: "/laporan/lembur", component: () => import("@/views/laporan/LaporanLemburView.vue"), meta: { requiresAuth: true, title: "Laporan Lembur", form: "frmLapLembur" } },
  // Hari libur mengikuti tanggal pada Master Hari Libur (aturan pengguna).
  { path: "/laporan/lembur-hari-libur", component: () => import("@/views/laporan/LemburHariLiburView.vue"), meta: { requiresAuth: true, title: "Laporan Lembur Hari Libur", form: "frmLapLemburHariLibur" } },
  { path: "/laporan/lembur-tanpa-spl", component: () => import("@/views/laporan/LemburTanpaSplView.vue"), meta: { requiresAuth: true, title: "Lembur Tanpa SPL", form: "frmLapLemburTanpaSPL" } },
  { path: "/laporan/detail-lembur", component: () => import("@/views/laporan/DetailLemburView.vue"), meta: { requiresAuth: true, title: "Detail Lembur", form: "frmLapDetailLembur" } },
  /* Indikasi lembur double — hak akses mengikuti Detail Lembur. */
  { path: "/laporan/lembur-double", component: () => import("@/views/laporan/LemburDoubleView.vue"), meta: { requiresAuth: true, title: "Detail Lembur Double", form: "frmLapDetailLembur" } },
  { path: "/laporan/foto-login", component: () => import("@/views/laporan/FotoLoginView.vue"), meta: { requiresAuth: true, title: "SIP Login", form: "frmFotoLogin" } },
  { path: "/laporan/riwayat-pengajuan-sip", component: () => import("@/views/laporan/RiwayatPengajuanSipView.vue"), meta: { requiresAuth: true, title: "Riwayat Pengajuan SIP", form: "frmApprovalHrd" } },

  /* ── Penggajian (duplikat Delphi) ── */
  { path: "/gaji/setting", component: () => import("@/views/gaji/SettingGajiView.vue"), meta: { requiresAuth: true, title: "Setting Gaji", form: "frmSettingGaji" } },
  { path: "/gaji/proses", component: () => import("@/views/gaji/ProsesGajiView.vue"), meta: { requiresAuth: true, title: "Proses Gaji", form: "frmProsesGaji" } },

  /* ── Setting / Otorisasi ── */
  { path: "/setting/user", component: () => import("@/views/setting/UserView.vue"), meta: { requiresAuth: true, title: "Master User", form: "frmUser" } },
  { path: "/setting/generator-otorisasi", component: () => import("@/views/setting/GeneratorOtorisasiView.vue"), meta: { requiresAuth: true, title: "Generator Otorisasi" } },
  { path: "/setting/user/form", component: () => import("@/views/setting/UserForm.vue"), meta: { requiresAuth: true, title: "Tambah User", form: "frmUser" } },
  { path: "/setting/user/form/:kode", component: () => import("@/views/setting/UserForm.vue"), meta: { requiresAuth: true, title: "Edit User", form: "frmUser" } },
  { path: "/setting/hak-akses", component: () => import("@/views/setting/HakAksesView.vue"), meta: { requiresAuth: true, title: "Hak Akses", form: "frmUser" } },
  { path: "/setting/menu", component: () => import("@/views/setting/MenuView.vue"), meta: { requiresAuth: true, title: "Daftar Menu", form: "frmUser" } },

  /* ── Error ── */
  { path: "/403", component: () => import("@/views/errors/ForbiddenView.vue"), meta: { requiresAuth: false, layout: "BlankLayout" } },
  { path: "/404", component: () => import("@/views/errors/NotFoundView.vue"), meta: { requiresAuth: false, layout: "BlankLayout" } },
  { path: "/:catchAll(.*)*", component: () => import("@/views/errors/NotFoundView.vue"), meta: { requiresAuth: false, layout: "BlankLayout" } },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to, from) => {
  const auth = useAuthStore();

  if (to.meta.requiresAuth !== false && !auth.isAuthenticated) {
    return { path: "/login", query: to.query };
  }
  if (to.path === "/login" && auth.isAuthenticated) {
    return { path: "/dashboard" };
  }

  const form = to.meta.form as string | undefined;
  // Board kredensial harus fail-closed, termasuk jika cache menu kosong/usang.
  if (form === "frmSandiBPJS") {
    try {
      await auth.refreshProfile();
      usePermissionStore().build();
    } catch {
      return { path: "/403", query: { form } };
    }
    if (!auth.can(form)) return { path: "/403", query: { form } };
  }
  if (form && auth.menus.length > 0 && !auth.can(form)) {
    return { path: "/403", query: { form } };
  }
  // Modul Pocokan: butuh hak pada salah satu menu pocokan (pocokanM<N> seed SQL).
  if (to.meta.pocokanModul) {
    const adaHak = auth.menus.some((m) => String(m.men_nama || "").startsWith("pocokanM"));
    if (!adaHak) return { path: "/403", query: { form: "pocokan" } };
  }
  if (to.meta.requiresAuth !== false && to.meta.layout !== "BlankLayout" && !to.meta.publicPenilaian) {
    const tabs = useTabsStore();
    if (!tabs.canOpenTab(tabs.generateTabId(to.path, to.query))) {
      window.alert("Batas 12 tab tercapai. Simpan atau tutup salah satu tab sebelum membuka halaman baru.");
      return false;
    }
  }
  const sourceForm = from.meta.form as string | undefined;
  if (auth.isAuthenticated && (!sourceForm || auth.can(sourceForm)) && from.fullPath.split("#")[0] !== to.fullPath.split("#")[0] && !from.meta.publicPenilaian) {
    const tabs = useTabsStore();
    if (!confirmDraftNavigation(tabs.generateTabId(from.path, from.query))) return false;
  }
  return true;
});

router.afterEach((to, _from, failure) => {
  const pendingStore = useTabsStore();
  const pendingId = pendingStore.generateTabId(to.path, to.query);
  const staged = pendingStore.pendingTabs[pendingId];
  delete pendingStore.pendingTabs[pendingId];
  if (failure) return;
  const title = (to.meta.title as string) || "HRIS — Kencana";
  document.title = title === "HRIS — Kencana" ? title : `${title} | HRIS — Kencana`;
  if (to.meta.layout === "BlankLayout" || to.meta.requiresAuth === false || !useAuthStore().isAuthenticated) return;
  const tabs = useTabsStore();
  tabs.initDefaultTabs();
  const id = tabs.generateTabId(to.path, to.query);
  if (tabs.tabs.some((tab) => tab.id === id)) {
    tabs.setActiveTab(id);
  } else {
    tabs.openTab(staged || {
      title,
      path: to.path,
      query: { ...to.query },
      icon: "mdi mdi-circle-small",
      closable: to.path !== "/dashboard",
    });
  }
});

export default router;
