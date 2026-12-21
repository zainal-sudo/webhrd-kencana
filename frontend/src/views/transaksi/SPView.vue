<script setup lang="ts">
import BaseBrowse from "@/components/BaseBrowse.vue";
import KaryawanLookupTable from "@/components/KaryawanLookupTable.vue";
import { useKaryawanLookup } from "@/composables/useKaryawanLookup";
import { useDialogFocus } from "@/composables/useDialogFocus";
import { useLiveSearch } from "@/composables/useLiveSearch";
import type { BrowseColumn } from "@/types";
import { firstDayOfMonth, formatTanggal } from "@/utils/format";
import { computed, ref } from "vue";
import { useToast } from "vue-toastification";
import { api, getErrorMessage } from "@/api/axios";

/**
 * Browse SP — padanan `ufrmBrowseSP`.
 *
 * Tombol cetak memakai query report Delphi (cxButton3Click -> `SP.fr3`)
 * via GET /transaksi/sp/surat. Tampilan surat di dialog maupun cetakan
 * meniru `D:\program\hrd\report\SP.fr3` dan contoh hasil cetak Delphi:
 * kop logo, judul SURAT PEMBINAAN (bila tingkatan Pembinaan) atau
 * SURAT PERINGATAN + nomor, paragraf pembuka, tabel data karyawan,
 * kalimat pelanggaran + masa berlaku + Boyolali, dan tabel tanda tangan
 * 3 kolom (karyawan / pemberi peringatan = atasan / mengetahui = HRD).
 */
const toast = useToast();
const columns: BrowseColumn[] = [
  { key: "Nomor", label: "Nomor", width: "170px" },
  { key: "Tanggal", label: "Tanggal", type: "date", width: "95px" },
  { key: "Nik", label: "NIK", width: "110px" },
  { key: "Nama", label: "Nama Lengkap" },
  { key: "Pabrik", label: "Pabrik", width: "80px" },
  { key: "Jabatan", label: "Jabatan" },
  { key: "Bagian", label: "Bagian" },
  { key: "Periode1", label: "Periode Awal", type: "date", width: "95px" },
  { key: "Periode2", label: "Periode Akhir", type: "date", width: "95px" },
  { key: "Keterangan", label: "Keterangan" },
  { key: "Tingkatan", label: "Tingkatan", width: "90px", align: "center" },
];

const suratOpen = ref(false);
const surat = ref<Record<string, any> | null>(null);
const pemberiOverride = ref<{ nik: string; nama: string; jabatan: string } | null>(null);

const pemberiNama = computed(() =>
  pemberiOverride.value ? pemberiOverride.value.nama : (surat.value?.nama_atasan ?? "")
);
const pemberiJabatan = computed(() =>
  pemberiOverride.value ? pemberiOverride.value.jabatan : (surat.value?.jab_atasan ?? "")
);

const karyawanLookup = useKaryawanLookup("/transaksi/sp/karyawan");
const cariPemberiOpen = ref(false);
const cariPemberiLoading = ref(false);
const kataCariPemberi = ref("");

async function cariPemberi() {
  cariPemberiLoading.value = true;
  try {
    await karyawanLookup.search(kataCariPemberi.value);
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal mencari karyawan"));
  } finally {
    cariPemberiLoading.value = false;
  }
}

async function bukaCariPemberi() {
  kataCariPemberi.value = "";
  cariPemberiOpen.value = true;
  await cariPemberi();
}

function pilihPemberi(row: Record<string, any>) {
  pemberiOverride.value = {
    nik: String(row.Nik ?? ""),
    nama: String(row.Nama ?? ""),
    jabatan: String(row.Jabatan ?? ""),
  };
  cariPemberiOpen.value = false;
}

const liveSearchPemberi = useLiveSearch(cariPemberi, {
  enabled: () => cariPemberiOpen.value,
  invalidate: () => karyawanLookup.invalidate(),
});
const cariPemberiInput = useDialogFocus(() => cariPemberiOpen.value);

async function cetak(row: Record<string, any>) {
  try {
    const { data } = await api.get("/transaksi/sp/surat", { params: { nomor: row.Nomor } });
    surat.value = data.data;
    pemberiOverride.value = null;
    suratOpen.value = true;
  } catch (e) {
    toast.error(getErrorMessage(e, "Gagal memuat surat SP"));
  }
}

/** Judul surat ala template: Pembinaan -> SURAT PEMBINAAN. */
function judulSurat(s: Record<string, any> | null): string {
  return s && String(s.sp_ke || "") === "Pembinaan" ? "SURAT PEMBINAAN" : "SURAT PERINGATAN";
}

function fmtSurat(value: string | Date | null | undefined): string {
  const tanggal = formatTanggal(value);
  if (!tanggal) return "";
  const [hari, bulan, tahun] = tanggal.split("/").map(Number);
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric" })
    .format(new Date(tahun, bulan - 1, hari));
}

function up(v: unknown): string {
  return String(v ?? "").toUpperCase();
}

function logoAbsolut(): string {
  try {
    return new URL(`${import.meta.env.BASE_URL || "/"}img/kp.jpg`, window.location.href).href;
  } catch {
    return `${window.location.origin}/img/kp.jpg`;
  }
}

/** Cetak surat ke printer — dokumen mandiri agar rapi di kertas A4. */
function printSurat() {
  if (!surat.value) return;
  const s = surat.value;
  const logo = logoAbsolut();
  const w = window.open("", "_blank", "width=900,height=700");
  if (!w) {
    toast.error("Popup diblokir browser — izinkan popup untuk mencetak");
    return;
  }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${judulSurat(s)} ${s.sp_nomor}</title>
<style>
  @page { size: A4 portrait; margin: 1cm 1cm 1cm 1in; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 12.5px; line-height: 1.45; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .kop { text-align: right; margin-bottom: 4px; }
  .kop img { width: 250px; height: auto; }
  h1 { text-align: center; font-size: 15px; text-decoration: underline; margin: 8px 0 2px; }
  .nomor { text-align: center; font-weight: bold; }
  p { margin: 6px 0; }
  p.just { text-align: justify; }
  .b { font-weight: bold; }
  table.data { margin: 20px 0 2px 32px; border: 0; border-collapse: collapse; table-layout: fixed; width: calc(100% - 32px); }
  .section-gap { margin-top: 20px; }
  table.data col.lbl { width: 3.4cm; }
  table.data col.sep { width: 0.5cm; }
  table.data td { padding: 1px 4px; vertical-align: top; white-space: nowrap; overflow: hidden; }
  .ttd-kota { margin: 20px 0 0 0; font-weight: bold; font-style: italic; }
  table.ttd { width: 100%; border-collapse: collapse; margin-top: 10px; }
  table.ttd td { border: 1px solid #000; padding: 4px 8px; vertical-align: top; width: 33.33%; }
  table.ttd .peran { font-weight: bold; font-style: italic; text-decoration: underline; }
  table.ttd .spasi { height: 64px; }
  table.ttd .nama { font-weight: bold; text-decoration: underline; text-align: center; }
  table.ttd .jab { font-weight: bold; text-align: center; }
</style></head><body>
  <div class="kop"><img id="logo" src="${logo}" alt="Kencana Print" /></div>
  <h1>${judulSurat(s)}</h1>
  <div class="nomor">${s.sp_nomor}</div>
  <p class="just section-gap">Berdasarkan verifikasi terhadap fakta-fakta yang ada, maka Manajemen memberikan peringatan ${s.sp_ke || ""} kepada :</p>
  <table class="data">
    <colgroup><col class="lbl" /><col class="sep" /><col /></colgroup>
    <tr><td>Nama</td><td>:</td><td>${up(s.kar_nama)}</td></tr>
    <tr><td>NIK</td><td>:</td><td>${up(s.sp_nik)}</td></tr>
    <tr><td>Jabatan</td><td>:</td><td>${up(s.jab_nama)}</td></tr>
    <tr><td>Departemen</td><td>:</td><td>${up(s.kar_bagian)}</td></tr>
  </table>
  <p class="b section-gap">Pelanggaran yang dilakukan adalah sebagai berikut :</p>
  <p class="b">${s.sp_keterangan || ""}</p>
  <p class="just section-gap">Hal tersebut di atas melanggar peraturan perusahaan tentang sanksi dan peringatan.</p>
  <p class="b">Masa Berlaku Surat Peringatan ini adalah sejak&nbsp;&nbsp;${fmtSurat(s.sp_periode1)} s/d ${fmtSurat(s.sp_periode2)}</p>
  <div class="ttd-kota">Boyolali, ${fmtSurat(s.sp_tanggal)}</div>
  <table class="ttd">
    <tr><td class="peran">Karyawan yang Bersangkutan,</td><td class="peran">Yang Memberi Peringatan,</td><td class="peran">Mengetahui,</td></tr>
    <tr><td class="spasi"></td><td class="spasi"></td><td class="spasi"></td></tr>
    <tr><td><div class="nama">${up(s.kar_nama)}</div><div class="jab">${up(s.jab_nama)}</div></td><td><div class="nama">${up(pemberiNama.value)}</div><div class="jab">${up(pemberiJabatan.value)}</div></td><td><div class="nama">ANDI WAHYU NUGROHO</div><div class="jab">HRD</div></td></tr>
  </table>
  <script>
    var percobaan = 0;
    var sudah = false;
    function doPrint() { if (!sudah) { sudah = true; window.print(); } }
    function cobaCetak() {
      var g = document.getElementById('logo');
      percobaan += 1;
      if ((g && g.complete && g.naturalWidth > 0) || percobaan > 26) { doPrint(); }
      else { setTimeout(cobaCetak, 150); }
    }
    window.onload = function () { setTimeout(cobaCetak, 100); };
    setTimeout(doPrint, 4500);
  <\/script>
</body></html>`);
  w.document.close();
}
</script>

<template>
  <BaseBrowse
    module-title="Surat Peringatan"
    module-subtitle="SP karyawan per periode + cetak surat"
    endpoint="/transaksi/sp"
    :columns="columns"
    primary-key="Nomor"
    has-period
    :default-start="firstDayOfMonth()"
    add-form-path="/transaksi/sp/form"
    edit-form-path="/transaksi/sp/form"
    search-placeholder="Cari nomor / NIK / nama / keterangan..."
    :per-page="50"
    printable
    @print="cetak"
  />

  <v-dialog v-model="suratOpen" max-width="800" scrollable>
    <v-card rounded="false">
      <v-card-title class="dlg-head">
        <span>{{ judulSurat(surat) }} — {{ surat?.sp_nomor }}</span>
        <div class="dlg-aksi">
          <v-btn variant="flat" color="primary" size="small" prepend-icon="print" @click="printSurat">Cetak</v-btn>
          <v-btn icon="close" size="small" variant="text" @click="suratOpen = false" />
        </div>
      </v-card-title>
      <div v-if="surat" class="pemberi-bar">
        <div class="pemberi-info">
          <span class="pemberi-lbl">Yang Memberi Peringatan:</span>
          <b>{{ up(pemberiNama) || "—" }}</b>
          <span v-if="pemberiJabatan" class="pemberi-jab">({{ up(pemberiJabatan) }})</span>
          <span v-if="!pemberiOverride" class="pemberi-tag">Atasan langsung</span>
        </div>
        <div class="pemberi-aksi">
          <button class="btn-pemberi btn-pemberi-primary" type="button" @click="bukaCariPemberi">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M16 3l4 4-4 4" /><path d="M20 7H4" />
              <path d="M8 21l-4-4 4-4" /><path d="M4 17h16" />
            </svg>
            <span>Ganti</span>
          </button>
          <button v-if="pemberiOverride" class="btn-pemberi" type="button" @click="pemberiOverride = null">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" />
            </svg>
            <span>Reset ke Atasan</span>
          </button>
        </div>
      </div>
      <v-card-text v-if="surat" class="kertas">
        <div class="print-hint">
          Saat dialog Print muncul pilih: <b>Destination</b> printer kertas A4, <b>Margins = Default</b>,
          <b>Scale = 100%</b>, dan matikan <b>Headers and footers</b> — bila margin None, sisi kiri-kanan akan terpotong.
        </div>
        <div class="kop">
          <img class="logo" src="/img/kp.jpg" alt="Kencana Print" />
        </div>
        <h1>{{ judulSurat(surat) }}</h1>
        <div class="nomor">{{ surat.sp_nomor }}</div>
        <p class="just section-gap">Berdasarkan verifikasi terhadap fakta-fakta yang ada, maka Manajemen memberikan peringatan {{ surat.sp_ke }} kepada :</p>
        <table class="data">
          <colgroup><col class="lbl" /><col class="sep" /><col /></colgroup>
          <tr><td>Nama</td><td>:</td><td>{{ up(surat.kar_nama) }}</td></tr>
          <tr><td>NIK</td><td>:</td><td>{{ up(surat.sp_nik) }}</td></tr>
          <tr><td>Jabatan</td><td>:</td><td>{{ up(surat.jab_nama) }}</td></tr>
          <tr><td>Departemen</td><td>:</td><td>{{ up(surat.kar_bagian) }}</td></tr>
        </table>
        <p class="b section-gap">Pelanggaran yang dilakukan adalah sebagai berikut :</p>
        <p class="b">{{ surat.sp_keterangan }}</p>
        <p class="just section-gap">Hal tersebut di atas melanggar peraturan perusahaan tentang sanksi dan peringatan.</p>
        <p class="b">Masa Berlaku Surat Peringatan ini adalah sejak&nbsp;&nbsp;{{ fmtSurat(surat.sp_periode1) }} s/d {{ fmtSurat(surat.sp_periode2) }}</p>
        <div class="ttd-kota">Boyolali, {{ fmtSurat(surat.sp_tanggal) }}</div>
        <table class="ttd">
          <tr><td class="peran">Karyawan yang Bersangkutan,</td><td class="peran">Yang Memberi Peringatan,</td><td class="peran">Mengetahui,</td></tr>
          <tr><td class="spasi"></td><td class="spasi"></td><td class="spasi"></td></tr>
          <tr>
            <td><div class="nama">{{ up(surat.kar_nama) }}</div><div class="jab">{{ up(surat.jab_nama) }}</div></td>
            <td><div class="nama">{{ up(pemberiNama) }}</div><div class="jab">{{ up(pemberiJabatan) }}</div></td>
            <td><div class="nama">ANDI WAHYU NUGROHO</div><div class="jab">HRD</div></td>
          </tr>
        </table>
      </v-card-text>
    </v-card>
  </v-dialog>
  <v-dialog v-model="cariPemberiOpen" max-width="760" scrollable>
    <v-card rounded="false">
      <v-card-title class="dlg-head">
        <span>Pilih Yang Memberi Peringatan</span>
        <v-btn icon="close" size="small" variant="text" @click="cariPemberiOpen = false" />
      </v-card-title>
      <v-card-text class="dlg-body">
        <div class="cari-bar">
          <input
            ref="cariPemberiInput"
            v-model="kataCariPemberi"
            placeholder="Cari NIK / nama / jabatan / bagian / pabrik..."
            @input="liveSearchPemberi.schedule"
            @keyup.enter="liveSearchPemberi.run"
          />
          <button class="btn-pemberi btn-pemberi-primary" type="button" :disabled="cariPemberiLoading" @click="liveSearchPemberi.run">
            {{ cariPemberiLoading ? "Mencari..." : "Cari" }}
          </button>
        </div>
        <KaryawanLookupTable :lookup="karyawanLookup" :columns="['Nik', 'Nama', 'Jabatan', 'Bagian', 'Pabrik', 'Status']" @select="pilihPemberi" />
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.dlg-head { display: flex; justify-content: space-between; align-items: center; font-size: 13px; font-weight: 800; padding: 8px 12px; background: var(--ds-surface-variant, #e0e4ea); }
.dlg-aksi { display: flex; align-items: center; gap: 6px; }
.pemberi-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding: 7px 12px; background: #f4f7fb; border-bottom: 1px solid var(--ds-border, #b0b8c4); font-size: 12px; }
.pemberi-info { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: #1b2d4a; }
.pemberi-lbl { color: #5a6a7e; font-weight: 600; }
.pemberi-jab { color: #5a6a7e; font-size: 11px; }
.pemberi-tag { font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; background: #e3ebf7; color: #2c4472; }
.pemberi-aksi { display: flex; align-items: center; gap: 8px; }
.btn-pemberi { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 13px; border: 1px solid var(--ds-border, #c4cad3); border-radius: 8px; background: #fff; font-family: "Plus Jakarta Sans", sans-serif; font-size: 12px; font-weight: 600; cursor: pointer; color: #1b2d4a; transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease, transform 0.1s ease; }
.btn-pemberi:hover:not(:disabled) { background: #f2f5fb; border-color: var(--ds-primary-200, #9aaad0); color: var(--ds-primary, #3b5998); box-shadow: 0 1px 4px rgb(59 89 152 / 12%); }
.btn-pemberi:active:not(:disabled) { transform: translateY(1px); box-shadow: none; }
.btn-pemberi-primary { background: var(--ds-primary, #3b5998); border-color: var(--ds-primary, #3b5998); color: #fff; }
.btn-pemberi-primary:hover:not(:disabled) { background: var(--ds-primary-dark, #2c4472); border-color: var(--ds-primary-dark, #2c4472); color: #fff; box-shadow: 0 2px 8px rgb(44 68 114 / 24%); }
.btn-pemberi:disabled { opacity: 0.6; cursor: not-allowed; }
.dlg-body { background: #fff; padding: 12px 14px; }
.cari-bar { display: flex; gap: 8px; margin-bottom: 10px; }
.cari-bar input { flex: 1; height: 32px; border: 1px solid var(--ds-border, #b0b8c4); border-radius: 8px; padding: 0 10px; font-size: 12px; font-family: "Plus Jakarta Sans", sans-serif; outline: none; transition: border-color 0.15s ease, box-shadow 0.15s ease; }
.cari-bar input:focus { border-color: var(--ds-primary, #3b5998); box-shadow: 0 0 0 3px rgb(59 89 152 / 12%); }
/* Kertas surat — meniru SP.fr3 (Arial) */
.kertas { background: #fff; padding: 1cm; font-family: Arial, sans-serif; font-size: 13px; color: #000; max-width: 210mm; margin: 0 auto; }
.print-hint { background: #fff8e6; border: 1px solid #d9a441; color: #7a5b16; font-size: 11px; padding: 6px 10px; margin-bottom: 12px; }
.kop { text-align: right; margin-bottom: 6px; }
.kop .logo { width: 250px; height: auto; }
.kertas h1 { text-align: center; font-size: 16px; text-decoration: underline; margin: 10px 0 2px; }
.nomor { text-align: center; font-weight: bold; }
.just { text-align: justify; }
.b { font-weight: bold; }
table.data { margin: 20px 0 4px 32px; table-layout: fixed; width: calc(100% - 32px); border-collapse: collapse; }
.section-gap { margin-top: 20px; }
table.data col.lbl { width: 3.4cm; }
table.data col.sep { width: 0.5cm; }
table.data td { padding: 2px 4px; vertical-align: top; white-space: nowrap; overflow: hidden; }
.ttd-kota { margin: 20px 0 0; font-weight: bold; font-style: italic; }
table.ttd { width: 100%; border-collapse: collapse; margin-top: 10px; }
table.ttd td { border: 1px solid #000; padding: 4px 8px; vertical-align: top; width: 33.33%; }
table.ttd .peran { font-weight: bold; font-style: italic; text-decoration: underline; }
table.ttd .spasi { height: 64px; }
table.ttd .nama { font-weight: bold; text-decoration: underline; text-align: center; }
table.ttd .jab { font-weight: bold; text-align: center; }
</style>
