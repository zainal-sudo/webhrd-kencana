/**
 * Konfigurasi approval FINAL HRD di HRIS.
 *
 * PORT PARITY dari: ijin-lembur/backend/src/helpers/approvalConfig.js
 * Jangan ubah makna/aturan bisnis tanpa persetujuan eksplisit.
 *
 * Status header:
 *   menunggu_atasan -> menunggu_manager -> menunggu_hrd -> diterima
 *                                     \-> ditolak
 *
 * Keputusan per NIK disimpan di tpengajuan_approval; status header hanya
 * agregat (dipakai dashboard/riwayat).
 */

export const JENIS = {
    ijin: {
        key: 'ijin',
        label: 'Izin',
        header: 'tpengajuan_ijin',
        dtl: 'tpengajuan_ijin_dtl',
        tiket: 'pj_tiket',
        nik: 'pj_nik',
        pengaju: 'pj_pengaju_nik',
        tanggalBuat: 'pj_tanggal_buat',
        status: 'pj_status',
        approverNik: 'pj_approver_nik',
        approverLevel: 'pj_approver_level',
        tanggal: 'pj_ij_tanggal',
        tanggal2: 'pj_ij_tanggal2',
        tipe: 'pj_tipe',
        jenisId: 'pj_ji_id',
        jam: 'pj_jam',
        jam2: 'pj_jam2',
        alasan: 'pj_alasan',
        nomorDtl: 'pj_ij_nomor',
        nomorDok: 'IJN.',
        dokTable: 'tijin',
        dokKolom: 'ij_nomor',
        hrdUbahBy: 'pj_hrd_ubah_by',
        hrdUbahPada: 'pj_hrd_ubah_pada',
        hrdUbahRingkasan: 'pj_hrd_ubah_ringkasan',
        statusAwal: 'menunggu_atasan',
        statusSetelahAtasan: 'menunggu_manager',
        statusSetelahManager: 'menunggu_hrd',
        statusFinal: 'diterima',
    },
    lembur: {
        key: 'lembur',
        label: 'Lembur',
        header: 'tpengajuan_lembur',
        dtl: 'tpengajuan_lembur_dtl',
        tiket: 'pl_tiket',
        nik: 'pl_nik',
        pengaju: 'pl_pengaju_nik',
        tanggalBuat: 'pl_tanggal_buat',
        status: 'pl_status',
        approverNik: 'pl_approver_nik',
        approverLevel: 'pl_approver_level',
        tanggal: 'pl_tanggal',
        tanggal2: null,
        tipe: 'pl_tipe',
        jenisId: null,
        jam: null,
        jam2: null,
        alasan: null,
        nomorDtl: 'pl_lem_nomor',
        nomorDok: 'LEM.',
        dokTable: 'tlembur_hdr',
        dokKolom: 'lem_nomor',
        hrdUbahBy: 'pl_hrd_ubah_by',
        hrdUbahPada: 'pl_hrd_ubah_pada',
        hrdUbahRingkasan: 'pl_hrd_ubah_ringkasan',
        statusAwal: 'menunggu_atasan',
        statusSetelahAtasan: 'menunggu_manager',
        statusSetelahManager: 'menunggu_hrd',
        statusFinal: 'diterima',
    },
}

export const STATUS_LABEL = {
    menunggu_atasan: 'Menunggu Atasan',
    menunggu_manager: 'Menunggu Manager',
    menunggu_hrd: 'Menunggu HRD',
    diterima: 'Diterima',
    ditolak: 'Ditolak',
    sebagian: 'Diterima Sebagian',
}

/** Normalisasi `jenis` dari URL/body. */
export function normalisasiJenis(value) {
    const v = String(value || '').trim().toLowerCase()
    if (v === 'ijin' || v === 'izin') return 'ijin'
    if (v === 'lembur') return 'lembur'
    return null
}

/** Normalisasi aksi setuju/tolak (menerima beberapa sinonim UI). */
export function normalisasiAksi(value) {
    const v = String(value || '').trim().toLowerCase()
    if (['setuju', 'approve', 'terima', 'approved', 'disetujui'].includes(v)) return 'setuju'
    if (['tolak', 'reject', 'ditolak'].includes(v)) return 'tolak'
    return null
}

/**
 * Dua alasan penolakan sesuai diagram:
 *   1. Tidak Sesuai
 *   2. Melewati Jam
 * Menerima kode angka, snake_case, atau label persis.
 */
const ALASAN = {
    '1': { kode: '1', label: 'Tidak Sesuai' },
    '2': { kode: '2', label: 'Melewati Jam' },
    'tidak_sesuai': { kode: '1', label: 'Tidak Sesuai' },
    'melewati_jam': { kode: '2', label: 'Melewati Jam' },
    'tidak sesuai': { kode: '1', label: 'Tidak Sesuai' },
    'melewati jam': { kode: '2', label: 'Melewati Jam' },
    '1. tidak sesuai': { kode: '1', label: 'Tidak Sesuai' },
    '2. melewati jam': { kode: '2', label: 'Melewati Jam' },
}

export function normalisasiAlasanTolak(value) {
    const v = String(value || '').trim().toLowerCase()
    return ALASAN[v] || null
}

/** Potong teks agar aman terhadap panjang kolom. */
export function potong(value, maks) {
    const s = String(value ?? '').trim()
    return s.length > maks ? s.slice(0, maks) : s
}

/** Catatan penolakan: "Tidak Sesuai - <catatan opsional>" (ASCII, aman latin1). */
export function catatanPenolakan(alasan, catatan) {
    const dasar = alasan.label
    const tambahan = potong(catatan, 160)
    return potong(tambahan ? `${dasar} - ${tambahan}` : dasar, 200)
}

/** Error HTTP sederhana (dibaca errorHandler lewat statusCode). */
export function gagal(message, statusCode = 400) {
    const err = new Error(message)
    err.statusCode = statusCode
    return err
}

/** Status yang boleh diproses pada tahap tertentu. */
export function statusTahap(cfg, tahap) {
    if (tahap === 'atasan') return cfg.statusAwal
    if (tahap === 'manager') return cfg.statusSetelahAtasan
    if (tahap === 'hrd') return cfg.statusSetelahManager
    return null
}
