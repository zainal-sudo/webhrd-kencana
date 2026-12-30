import pool from '../../config/database.js'
import { success, error, paginated } from '../../helpers/response.js'
import { buildOrderBy, applyAllColumnFilters } from '../../helpers/browse.js'
import { cekHak } from '../../middleware/permission.js'
import { labelStatusFotoLogin } from '../laporan/fotoLoginController.js'
import {
    telusuriRantaiTiket,
    susunTahapanDinamis,
    labelTahapDinamis,
    urutanTahap,
} from '../../helpers/rantaiAtasan.js'

/**
 * Monitor pengajuan ijin/lembur yang dibuat dari aplikasi karyawan
 * (`tpengajuan_ijin` / `tpengajuan_lembur` di database bersama `hrd2`).
 *
 * Sifat modul ini READ-ONLY:
 * - Tidak membuat/mengubah status atau dokumen. Approval tetap memakai
 *   alur aplikasi (Atasan → Manager → HRD) agar tidak ada dua sumber aturan.
 * - Lampiran hanya dibuka setelah Manager menyetujui, sama seperti endpoint
 *   HRIS di aplikasi (`/api/hrd/lampiran/:id`), supaya HRIS tidak melihat
 *   berkas yang belum lolos Manager.
 */

const STATUS = {
    menunggu_atasan: 'Menunggu Atasan',
    menunggu_manager: 'Menunggu Manager',
    menunggu_hrd: 'Menunggu HRD',
    diterima: 'Diterima',
    ditolak: 'Ditolak',
    dibatalkan: 'Dibatalkan',
    sebagian: 'Diterima Sebagian',
}

function tanggalTeks(v) {
    return v ? String(v).slice(0, 10) : null
}

function jamTeks(v) {
    return v ? String(v).slice(0, 8) : null
}

function menitDariJam(v) {
    const m = /^(\d{2}):(\d{2})/.exec(String(v || '').trim())
    return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function formatDurasiMenit(total) {
    const m = Math.max(0, Math.round(total))
    const jam = Math.floor(m / 60)
    const sisa = m % 60
    if (jam > 0 && sisa > 0) return `${jam} jam ${sisa} menit`
    if (jam > 0) return `${jam} jam`
    return `${sisa} menit`
}

/**
 * Cek ketidaksesuaian jam lembur terhadap absensi/shift tiap NIK:
 * 1. Jam mulai lembur lebih awal dari jam pulang shift (tabsensi.keluar / tjadwal.jd_jamakhir).
 * 2. Jam selesai lembur lebih lambat >30 menit dari scan pulang aktual (tabsensi.scan2).
 * Mengembalikan Map<nik, string[]> pesan peringatan.
 */
async function hitungPeringatanJamShift(conn, detailRows) {
    const hasil = new Map()
    const niks = [...new Set(detailRows.map((d) => String(d.nik || '').trim()).filter(Boolean))]
    const tgls = [...new Set(detailRows.map((d) => tanggalTeks(d.tanggal)).filter(Boolean))]
    if (!niks.length || !tgls.length) return hasil

    const [absRows] = await conn.query(
        `SELECT k.kar_Nik AS nik, DATE_FORMAT(a.tanggal, '%Y-%m-%d') AS tanggal,
                TIME_FORMAT(a.keluar, '%H:%i') AS keluar,
                TIME_FORMAT(a.scan2, '%H:%i') AS scan2
         FROM tabsensi a
         INNER JOIN tkaryawan k ON k.kar_kode_absensi = a.nik
         WHERE k.kar_Nik IN (?) AND a.tanggal IN (?)`,
        [niks, tgls]
    )
    const absMap = new Map()
    const scan2Map = new Map()
    for (const r of absRows) {
        const key = `${r.nik}|${r.tanggal}`
        if (r.keluar && r.keluar !== '00:00') absMap.set(key, r.keluar)
        if (r.scan2 && r.scan2 !== '00:00') scan2Map.set(key, r.scan2)
    }

    const [jdRows] = await conn.query(
        `SELECT kj.karj_nik AS nik, TIME_FORMAT(j.jd_jamakhir, '%H:%i') AS jam_akhir
         FROM tkaryawanjadwal kj
         INNER JOIN tjadwal j ON j.jd_id = kj.karj_jd_id
         WHERE kj.karj_nik IN (?)`,
        [niks]
    )
    const jdMap = new Map()
    for (const r of jdRows) {
        if (!r.jam_akhir || r.jam_akhir === '00:00') continue
        const key = String(r.nik)
        if (!jdMap.has(key)) jdMap.set(key, [])
        jdMap.get(key).push(r.jam_akhir)
    }

    const tambahPeringatan = (nik, teks) => {
        if (!hasil.has(nik)) hasil.set(nik, [])
        hasil.get(nik).push(teks)
    }

    const multiTgl = tgls.length > 1
    for (const d of detailRows) {
        const nik = String(d.nik || '').trim()
        const tgl = tanggalTeks(d.tanggal)
        const jm = jamTeks(d.jam_mulai)?.slice(0, 5)
        const ja = jamTeks(d.jam_akhir)?.slice(0, 5)
        const mMulai = menitDariJam(jm)
        const mAkhir = menitDariJam(ja)
        const prefix = multiTgl && tgl ? `${tgl.slice(8, 10)}/${tgl.slice(5, 7)}: ` : ''

        // 1. Cek jam mulai lembur vs jam pulang shift (bukan hari libur & bukan lembur pagi < 12:00).
        if (Number(d.hari_libur) !== 1 && mMulai !== null && mMulai >= 12 * 60) {
            let jamPulang = absMap.get(`${nik}|${tgl}`) || null
            if (!jamPulang) {
                const shifts = jdMap.get(nik) || []
                if (shifts.length === 1) {
                    jamPulang = shifts[0]
                } else if (shifts.length > 1) {
                    let best = null
                    let bestDiff = Infinity
                    for (const s of shifts) {
                        const ms = menitDariJam(s)
                        if (ms === null) continue
                        const diff = Math.abs(ms - mMulai)
                        if (diff < bestDiff) {
                            bestDiff = diff
                            best = s
                        }
                    }
                    jamPulang = best
                }
            }
            const mPulang = menitDariJam(jamPulang)
            if (mPulang !== null && mMulai < mPulang) {
                const selisih = mPulang - mMulai
                tambahPeringatan(
                    nik,
                    `${prefix}Jam pulang shift ${jamPulang}, lembur mulai ${jm} (kurang ${formatDurasiMenit(selisih)})`
                )
            }
        }

        // 2. Cek jam selesai lembur vs scan pulang aktual (toleransi 30 menit; lewati lembur lintas hari).
        const lintasHari = mMulai !== null && mAkhir !== null && mAkhir < mMulai
        const scan2 = scan2Map.get(`${nik}|${tgl}`) || null
        const mScan2 = menitDariJam(scan2)
        if (!lintasHari && mAkhir !== null && mScan2 !== null && mAkhir - mScan2 > 30) {
            const selisihScan = mAkhir - mScan2
            tambahPeringatan(
                nik,
                `${prefix}Scan pulang ${scan2}, lembur selesai ${ja} (kurang ${formatDurasiMenit(selisihScan)})`
            )
        }
    }
    return hasil
}

function periode(req) {
    const awal = String(req.query.start_date || '').slice(0, 10)
    const akhir = String(req.query.end_date || '').slice(0, 10)
    return { awal, akhir }
}

function nomorHalaman(req) {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const perPage = Math.min(200, parseInt(req.query.per_page, 10) || 25)
    return { page, perPage, offset: (page - 1) * perPage }
}

function statusLabelSql(col, approverCol = null, jenis = null, tiketCol = null, pengajuCol = null) {
    const tanpaAtasan = approverCol
        ? `WHEN ${col} = 'menunggu_atasan' AND ${approverCol} IS NULL THEN 'Tanpa Atasan'`
        : ''
    const batalHrd =
        jenis && tiketCol && pengajuCol
            ? `WHEN ${col} = 'dibatalkan' AND EXISTS (
            SELECT 1 FROM tpengajuan_approval pb
            WHERE pb.pa_jenis = '${jenis}' AND pb.pa_tiket = ${tiketCol}
              AND pb.pa_tahap = 'batal' AND COALESCE(pb.pa_by, '') <> COALESCE(${pengajuCol}, '')
        ) THEN 'Dibatalkan oleh HRD'
        WHEN ${col} = 'dibatalkan' THEN 'Dibatalkan oleh Pengaju'`
            : `WHEN ${col} = 'dibatalkan' THEN 'Dibatalkan oleh Pengaju'`
    return `CASE
        ${tanpaAtasan}
        WHEN ${col} = 'menunggu_atasan' THEN 'Menunggu Atasan'
        WHEN ${col} = 'menunggu_manager' THEN 'Menunggu Manager'
        WHEN ${col} = 'menunggu_hrd' THEN 'Menunggu HRD'
        WHEN ${col} = 'diterima' THEN 'Diterima'
        WHEN ${col} = 'ditolak' THEN 'Ditolak'
        ${batalHrd}
        WHEN ${col} = 'sebagian' THEN 'Diterima Sebagian'
        ELSE ${col}
    END`
}

function statusRankSql(col, approverCol) {
    return `CASE
        WHEN ${col} = 'menunggu_hrd' THEN 0
        WHEN ${col} = 'menunggu_atasan' AND ${approverCol} IS NULL THEN 1
        WHEN ${col} = 'menunggu_manager' THEN 2
        WHEN ${col} = 'menunggu_atasan' THEN 3
        WHEN ${col} = 'sebagian' THEN 4
        WHEN ${col} = 'diterima' THEN 5
        WHEN ${col} = 'ditolak' THEN 6
        WHEN ${col} = 'dibatalkan' THEN 7
        ELSE 8
    END`
}

const TGL_LEMBUR_SQL =
    'COALESCE(h.pl_tanggal, (SELECT MIN(d.pl_tanggal) FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket))'

const IJIN_LAMPIRAN_SQL =
    "CASE WHEN EXISTS(SELECT 1 FROM tpengajuan_ijin_lampiran_link l WHERE l.pj_tiket = h.pj_tiket) THEN 'Ada' ELSE 'Tidak Ada' END"
const IJIN_STATUS_RANK_SQL = statusRankSql('h.pj_status', 'h.pj_approver_nik')

const DEPARTEMEN_SQL = "COALESCE(NULLIF(dep.dep_nama, ''), k.kar_dep_kode, '')"
const DEPARTEMEN_RIWAYAT_SQL = "COALESCE(NULLIF(dep.dep_nama, ''), kk.kar_dep_kode, '')"

const IJIN_COLUMNS = {
    Tiket: 'h.pj_tiket',
    Tanggal: 'h.pj_ij_tanggal',
    Jenis_Ijin: 'ji.ji_keterangan',
    Nik: 'h.pj_pengaju_nik',
    Nama: 'k.kar_nama',
    Pabrik: 'k.kar_pab_kode',
    Departemen: DEPARTEMEN_SQL,
    Alasan: 'h.pj_alasan',
    Jml_Nik: '(SELECT COUNT(*) FROM tpengajuan_ijin_dtl d WHERE d.pj_tiket = h.pj_tiket)',
    Jml_Lampiran: '(SELECT COUNT(*) FROM tpengajuan_ijin_lampiran_link l WHERE l.pj_tiket = h.pj_tiket)',
    Lampiran: IJIN_LAMPIRAN_SQL,
    Status: 'h.pj_status',
    Status_Label: statusLabelSql('h.pj_status', 'h.pj_approver_nik', 'ijin', 'h.pj_tiket', 'h.pj_pengaju_nik'),
}
const IJIN_SORT_COLUMNS = {
    ...IJIN_COLUMNS,
    Status: IJIN_STATUS_RANK_SQL,
    Status_Label: IJIN_STATUS_RANK_SQL,
}
const IJIN_FILTER_OPTS = {
    stringColumns: new Set(['Tiket', 'Jenis_Ijin', 'Nik', 'Nama', 'Pabrik', 'Departemen', 'Alasan', 'Lampiran', 'Status', 'Status_Label']),
    numberColumns: new Set(['Jml_Nik', 'Jml_Lampiran']),
}
const IJIN_RIWAYAT_COLUMNS = {
    Tiket: 'h.pj_tiket',
    Tanggal: 'h.pj_ij_tanggal',
    Jenis_Ijin: 'ji.ji_keterangan',
    Nik: 'pa.pa_nik',
    Nama: 'kk.kar_nama',
    Pabrik: 'kk.kar_pab_kode',
    Departemen: DEPARTEMEN_RIWAYAT_SQL,
    Status: "CASE WHEN pa.pa_status = 1 THEN 'diterima' WHEN pa.pa_status = 3 THEN 'dibatalkan' ELSE 'ditolak' END",
    Status_Label: "CASE WHEN pa.pa_status = 1 THEN 'Diterima' WHEN pa.pa_status = 3 THEN 'Dibatalkan' ELSE 'Ditolak' END",
    Alasan_HRD: 'pa.pa_alasan',
    Pada_HRD: "DATE_FORMAT(pa.pa_pada, '%Y-%m-%d %H:%i:%s')",
}
const IJIN_RIWAYAT_FILTER_OPTS = {
    stringColumns: new Set(['Tiket', 'Jenis_Ijin', 'Nik', 'Nama', 'Pabrik', 'Departemen', 'Status', 'Status_Label', 'Alasan_HRD']),
}

const LEMBUR_STATUS_RANK_SQL = statusRankSql('h.pl_status', 'h.pl_approver_nik')
const JENIS_KERJA_LEMBUR_SQL =
    "COALESCE(NULLIF(h.pl_jenis_kerja, ''), (SELECT GROUP_CONCAT(DISTINCT NULLIF(d.pl_keterangan, '') ORDER BY d.pl_tanggal SEPARATOR '; ') FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket), '')"
const PABRIK_LEMBUR_SQL = "COALESCE(NULLIF(h.pl_pab_kode, ''), k.kar_pab_kode)"
const PABRIK_LEMBUR_RIWAYAT_SQL = "COALESCE(NULLIF(h.pl_pab_kode, ''), kk.kar_pab_kode)"

function jenisLemburSql(extraCond = '') {
    const cond = extraCond ? ` AND ${extraCond}` : ''
    return `CASE WHEN EXISTS(SELECT 1 FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket${cond} AND d.pl_panggilan = 1) AND EXISTS(SELECT 1 FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket${cond} AND COALESCE(d.pl_panggilan, 0) = 0) THEN 'Biasa & Panggilan' WHEN EXISTS(SELECT 1 FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket${cond} AND d.pl_panggilan = 1) THEN 'Panggilan' ELSE 'Biasa' END`
}

const LEMBUR_COLUMNS = {
    Tiket: 'h.pl_tiket',
    Tanggal: TGL_LEMBUR_SQL,
    Nik: 'h.pl_pengaju_nik',
    Nama: 'k.kar_nama',
    Pabrik: PABRIK_LEMBUR_SQL,
    Departemen: DEPARTEMEN_SQL,
    Jenis_Kerja: JENIS_KERJA_LEMBUR_SQL,
    Panggilan: jenisLemburSql(),
    Jml_Nik: '(SELECT COUNT(DISTINCT d.pl_nik) FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket)',
    Jml_Baris: '(SELECT COUNT(*) FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket)',
    Status: 'h.pl_status',
    Status_Label: statusLabelSql('h.pl_status', 'h.pl_approver_nik', 'lembur', 'h.pl_tiket', 'h.pl_pengaju_nik'),
}
const LEMBUR_SORT_COLUMNS = {
    ...LEMBUR_COLUMNS,
    Status: LEMBUR_STATUS_RANK_SQL,
    Status_Label: LEMBUR_STATUS_RANK_SQL,
}
const LEMBUR_FILTER_OPTS = {
    stringColumns: new Set(['Tiket', 'Nik', 'Nama', 'Pabrik', 'Departemen', 'Jenis_Kerja', 'Panggilan', 'Status', 'Status_Label']),
    numberColumns: new Set(['Jml_Nik', 'Jml_Baris']),
}
const LEMBUR_RIWAYAT_COLUMNS = {
    Tiket: 'h.pl_tiket',
    Tanggal: TGL_LEMBUR_SQL,
    Nik: 'pa.pa_nik',
    Nama: 'kk.kar_nama',
    Pabrik: PABRIK_LEMBUR_RIWAYAT_SQL,
    Departemen: DEPARTEMEN_RIWAYAT_SQL,
    Bagian: 'h.pl_bagian',
    Jenis_Kerja: JENIS_KERJA_LEMBUR_SQL,
    Panggilan: jenisLemburSql('d.pl_nik = pa.pa_nik'),
    Status: "CASE WHEN pa.pa_status = 1 THEN 'diterima' WHEN pa.pa_status = 3 THEN 'dibatalkan' ELSE 'ditolak' END",
    Status_Label: "CASE WHEN pa.pa_status = 1 THEN 'Diterima' WHEN pa.pa_status = 3 THEN 'Dibatalkan' ELSE 'Ditolak' END",
    Alasan_HRD: 'pa.pa_alasan',
    Pada_HRD: "DATE_FORMAT(pa.pa_pada, '%Y-%m-%d %H:%i:%s')",
}
const LEMBUR_RIWAYAT_FILTER_OPTS = {
    stringColumns: new Set(['Tiket', 'Nik', 'Nama', 'Pabrik', 'Departemen', 'Bagian', 'Jenis_Kerja', 'Panggilan', 'Status', 'Status_Label', 'Alasan_HRD']),
}

async function jawabDistinct(res, from, where, params, query, columns, filterOpts) {
    const alias = String(query?.distinct || '')
    if (!alias || !columns[alias]) return false
    const dcol = columns[alias]
    const scoped = applyAllColumnFilters(where, params, query, columns, alias, filterOpts)
    const [drows] = await pool.query(
        `SELECT DISTINCT ${dcol} AS value, OCTET_LENGTH(${dcol}) AS value_length ${from}${scoped.clause} ORDER BY value`,
        scoped.params
    )
    success(res, drows.map((r) => r.value))
    return true
}

/* ── Daftar pengajuan ─────────────────────────────────────────────────── */

export const listIjin = async (req, res, next) => {
    try {
        const { page, perPage, offset } = nomorHalaman(req)
        const { awal, akhir } = periode(req)
        const st = String(req.query.status || '').trim()

        // Riwayat per-NIK: hanya baris/NIK yang sudah clear (diterima/ditolak) oleh HRD.
        if (st === 'riwayat_nik') {
            let where = ' WHERE 1 = 1'
            const params = []
            if (awal && akhir) {
                where += ' AND h.pj_ij_tanggal <= ? AND h.pj_ij_tanggal2 >= ?'
                params.push(akhir, awal)
            }
            if (req.query.pabrik) {
                where += ' AND kk.kar_pab_kode = ?'
                params.push(req.query.pabrik)
            }
            if (req.query.search) {
                where += ' AND (h.pj_tiket LIKE ? OR pa.pa_nik LIKE ? OR kk.kar_nama LIKE ? OR h.pj_alasan LIKE ?)'
                params.push(...Array(4).fill(`%${req.query.search}%`))
            }
            const from = `FROM (
                    SELECT CONCAT('hrd:', pa_id) AS row_id, pa_tiket, pa_nik, pa_status,
                           CASE WHEN pa_status = 1 THEN NULL
                                ELSE NULLIF(TRIM(CONCAT_WS(' · ', NULLIF(TRIM(pa_alasan), ''), NULLIF(TRIM(pa_catatan), ''))), '')
                           END AS pa_alasan,
                           pa_catatan, pa_by, pa_pada
                    FROM tpengajuan_approval
                    WHERE pa_jenis = 'ijin' AND pa_tahap = 'hrd' AND pa_status IN (1, 2)
                    UNION ALL
                    SELECT CONCAT('rej:', a2.pa_id) AS row_id, a2.pa_tiket, a2.pa_nik, 2 AS pa_status,
                           NULLIF(TRIM(CONCAT_WS(' · ', NULLIF(TRIM(a2.pa_alasan), ''), NULLIF(TRIM(a2.pa_catatan), ''))), '') AS pa_alasan,
                           a2.pa_catatan, a2.pa_by, a2.pa_pada
                    FROM tpengajuan_approval a2
                    INNER JOIN tpengajuan_ijin h2 ON h2.pj_tiket = a2.pa_tiket AND h2.pj_status = 'ditolak'
                    WHERE a2.pa_jenis = 'ijin' AND a2.pa_tahap NOT IN ('hrd', 'batal') AND a2.pa_status = 2
                      AND NOT EXISTS (
                          SELECT 1 FROM tpengajuan_approval ah
                          WHERE ah.pa_jenis = 'ijin' AND ah.pa_tiket = a2.pa_tiket AND ah.pa_nik = a2.pa_nik AND ah.pa_tahap = 'hrd'
                      )
                    UNION ALL
                    SELECT CONCAT('batal:', d.pj_tiket, ':', d.pj_nik) AS row_id, d.pj_tiket AS pa_tiket, d.pj_nik AS pa_nik, 3 AS pa_status,
                           NULLIF(TRIM(COALESCE(pb.pa_catatan, pb.pa_alasan)), '') AS pa_alasan,
                           COALESCE(pb.pa_catatan, 'Dibatalkan oleh pengaju') AS pa_catatan,
                           COALESCE(pb.pa_by, h2.pj_pengaju_nik) AS pa_by,
                           COALESCE(pb.pa_pada, h2.pj_tanggal_buat) AS pa_pada
                    FROM tpengajuan_ijin h2
                    INNER JOIN tpengajuan_ijin_dtl d ON d.pj_tiket = h2.pj_tiket
                    LEFT JOIN tpengajuan_approval pb
                      ON pb.pa_jenis = 'ijin' AND pb.pa_tiket = d.pj_tiket AND pb.pa_nik = d.pj_nik AND pb.pa_tahap = 'batal'
                    WHERE h2.pj_status = 'dibatalkan'
                ) pa
                INNER JOIN tpengajuan_ijin h ON h.pj_tiket = pa.pa_tiket
                LEFT JOIN tkaryawan kk ON kk.kar_Nik = pa.pa_nik
                LEFT JOIN tdepartemen dep ON dep.dep_kode = kk.kar_dep_kode
                LEFT JOIN tjenisijin ji ON ji.ji_id = h.pj_ji_id`
            if (await jawabDistinct(res, from, where, params, req.query, IJIN_RIWAYAT_COLUMNS, IJIN_RIWAYAT_FILTER_OPTS)) {
                return
            }
            const fRiw = applyAllColumnFilters(where, params, req.query, IJIN_RIWAYAT_COLUMNS, null, IJIN_RIWAYAT_FILTER_OPTS)
            const orderRiw = buildOrderBy(
                req.query,
                IJIN_RIWAYAT_COLUMNS,
                'ORDER BY pa.pa_pada DESC, h.pj_tiket DESC, pa.pa_nik ASC'
            )
            const [cnt] = await pool.query(`SELECT COUNT(*) AS total ${from}${fRiw.clause}`, fRiw.params)
            const total = Number(cnt[0].total)
            const [rows] = await pool.query(
                `SELECT pa.row_id AS Id,
                        h.pj_tiket AS Tiket,
                        h.pj_ij_tanggal AS Tanggal,
                        h.pj_ij_tanggal2 AS Tanggal2,
                        ji.ji_keterangan AS Jenis_Ijin,
                        pa.pa_nik AS Nik,
                        kk.kar_nama AS Nama,
                        kk.kar_pab_kode AS Pabrik,
                        ${DEPARTEMEN_RIWAYAT_SQL} AS Departemen,
                        h.pj_alasan AS Alasan,
                        CASE WHEN pa.pa_status = 1 THEN 'diterima' WHEN pa.pa_status = 3 THEN 'dibatalkan' ELSE 'ditolak' END AS Status,
                        pa.pa_alasan AS Alasan_HRD,
                        pa.pa_catatan AS Catatan_HRD,
                        pa.pa_by AS By_HRD,
                        DATE_FORMAT(pa.pa_pada, '%Y-%m-%d %H:%i:%s') AS Pada_HRD
                 ${from}${fRiw.clause}
                 ${orderRiw}
                 LIMIT ? OFFSET ?`,
                [...fRiw.params, perPage, offset]
            )
            for (const r of rows) {
                r.Status_Label = r.Status === 'diterima' ? 'Diterima' : r.Status === 'dibatalkan' ? 'Dibatalkan' : 'Ditolak'
            }
            return paginated(res, rows, { page, per_page: perPage, total, last_page: Math.ceil(total / perPage) })
        }

        let where = ' WHERE 1 = 1'
        const params = []

        if (awal && akhir) {
            // Sertakan rentang yang beririsan dengan periode, bukan hanya hari pertama.
            where += ' AND h.pj_ij_tanggal <= ? AND h.pj_ij_tanggal2 >= ?'
            params.push(akhir, awal)
        }
        if (st === 'riwayat') {
            where += " AND h.pj_status IN ('diterima','ditolak','sebagian','dibatalkan')"
        } else if (st === 'aktif') {
            where += " AND h.pj_status IN ('menunggu_hrd','menunggu_manager','menunggu_atasan')"
        } else if (st === 'tanpa_atasan') {
            where += " AND h.pj_status = 'menunggu_atasan' AND h.pj_approver_nik IS NULL"
        } else if (st === 'menunggu_atasan') {
            where += " AND h.pj_status = 'menunggu_atasan' AND h.pj_approver_nik IS NOT NULL"
        } else if (st && st !== 'semua' && STATUS[st]) {
            where += ' AND h.pj_status = ?'
            params.push(st)
        } else {
            where += " AND h.pj_status IN ('menunggu_hrd','menunggu_manager','menunggu_atasan')"
        }
        if (req.query.pabrik) {
            where += ' AND k.kar_pab_kode = ?'
            params.push(req.query.pabrik)
        }
        if (req.query.search) {
            where += ` AND (h.pj_tiket LIKE ? OR h.pj_pengaju_nik LIKE ? OR k.kar_nama LIKE ? OR h.pj_alasan LIKE ?
                OR EXISTS (SELECT 1 FROM tpengajuan_ijin_dtl ds LEFT JOIN tkaryawan dsk ON dsk.kar_Nik = ds.pj_nik
                           WHERE ds.pj_tiket = h.pj_tiket AND (ds.pj_nik LIKE ? OR dsk.kar_nama LIKE ?)))`
            params.push(...Array(6).fill(`%${req.query.search}%`))
        }

        const from = `FROM tpengajuan_ijin h
            INNER JOIN tkaryawan k ON k.kar_Nik = h.pj_pengaju_nik
            LEFT JOIN tdepartemen dep ON dep.dep_kode = k.kar_dep_kode
            LEFT JOIN tjenisijin ji ON ji.ji_id = h.pj_ji_id`

        if (await jawabDistinct(res, from, where, params, req.query, IJIN_COLUMNS, IJIN_FILTER_OPTS)) {
            return
        }
        const f = applyAllColumnFilters(where, params, req.query, IJIN_COLUMNS, null, IJIN_FILTER_OPTS)
        const defaultOrderIjin = st === 'riwayat'
            ? 'ORDER BY h.pj_tanggal_buat DESC, h.pj_tiket DESC'
            : `ORDER BY ${IJIN_STATUS_RANK_SQL} ASC,
                      h.pj_tanggal_buat DESC,
                      h.pj_tiket DESC`
        const orderBase = buildOrderBy(req.query, IJIN_SORT_COLUMNS, defaultOrderIjin)
        const orderBy = ['Status', 'Status_Label'].includes(String(req.query.sort_by || ''))
            ? `${orderBase}, h.pj_tanggal_buat DESC, h.pj_tiket DESC`
            : orderBase

        const [cnt] = await pool.query(`SELECT COUNT(*) AS total ${from}${f.clause}`, f.params)
        const total = Number(cnt[0].total)

        const [rows] = await pool.query(
            `SELECT h.pj_tiket AS Tiket,
                    h.pj_tanggal_buat AS Tanggal_Buat,
                    h.pj_ij_tanggal AS Tanggal,
                    h.pj_ij_tanggal2 AS Tanggal2,
                    ji.ji_keterangan AS Jenis_Ijin,
                    h.pj_pengaju_nik AS Nik,
                    k.kar_nama AS Nama,
                    k.kar_pab_kode AS Pabrik,
                    ${DEPARTEMEN_SQL} AS Departemen,
                    h.pj_alasan AS Alasan,
                    h.pj_status AS Status,
                    (h.pj_status = 'menunggu_atasan' AND h.pj_approver_nik IS NULL) AS Tanpa_Atasan,
                    (SELECT COUNT(*) FROM tpengajuan_ijin_dtl d WHERE d.pj_tiket = h.pj_tiket) AS Jml_Nik,
                    (SELECT COUNT(*) FROM tpengajuan_ijin_lampiran_link l WHERE l.pj_tiket = h.pj_tiket) AS Jml_Lampiran,
                    ${IJIN_LAMPIRAN_SQL} AS Lampiran
             ${from}${f.clause}
             ${orderBy}
             LIMIT ? OFFSET ?`,
            [...f.params, perPage, offset]
        )

        for (const r of rows) {
            r.Tanpa_Atasan = Number(r.Tanpa_Atasan) === 1
            r.Status_Label = r.Tanpa_Atasan ? 'Tanpa Atasan' : (STATUS[r.Status] || r.Status)
        }
        paginated(res, rows, { page, per_page: perPage, total, last_page: Math.ceil(total / perPage) })
    } catch (err) {
        next(err)
    }
}

export const listLembur = async (req, res, next) => {
    try {
        const { page, perPage, offset } = nomorHalaman(req)
        const { awal, akhir } = periode(req)
        const st = String(req.query.status || '').trim()

        // Riwayat per-NIK: hanya baris/NIK yang sudah clear (diterima/ditolak) oleh HRD.
        if (st === 'riwayat_nik') {
            let where = ' WHERE 1 = 1'
            const params = []
            if (awal && akhir) {
                where += ' AND h.pl_tanggal BETWEEN ? AND ?'
                params.push(awal, akhir)
            }
            if (req.query.pabrik) {
                where += ' AND h.pl_pab_kode = ?'
                params.push(req.query.pabrik)
            }
            if (req.query.search) {
                where += ' AND (h.pl_tiket LIKE ? OR pa.pa_nik LIKE ? OR kk.kar_nama LIKE ? OR h.pl_jenis_kerja LIKE ?)'
                params.push(...Array(4).fill(`%${req.query.search}%`))
            }
            const from = `FROM (
                    SELECT CONCAT('hrd:', pa_id) AS row_id, pa_tiket, pa_nik, pa_status,
                           CASE WHEN pa_status = 1 THEN NULL
                                ELSE NULLIF(TRIM(CONCAT_WS(' · ', NULLIF(TRIM(pa_alasan), ''), NULLIF(TRIM(pa_catatan), ''))), '')
                           END AS pa_alasan,
                           pa_catatan, pa_by, pa_pada
                    FROM tpengajuan_approval
                    WHERE pa_jenis = 'lembur' AND pa_tahap = 'hrd' AND pa_status IN (1, 2)
                    UNION ALL
                    SELECT CONCAT('rej:', a2.pa_id) AS row_id, a2.pa_tiket, a2.pa_nik, 2 AS pa_status,
                           NULLIF(TRIM(CONCAT_WS(' · ', NULLIF(TRIM(a2.pa_alasan), ''), NULLIF(TRIM(a2.pa_catatan), ''))), '') AS pa_alasan,
                           a2.pa_catatan, a2.pa_by, a2.pa_pada
                    FROM tpengajuan_approval a2
                    INNER JOIN tpengajuan_lembur h2 ON h2.pl_tiket = a2.pa_tiket AND h2.pl_status = 'ditolak'
                    WHERE a2.pa_jenis = 'lembur' AND a2.pa_tahap NOT IN ('hrd', 'batal') AND a2.pa_status = 2
                      AND NOT EXISTS (
                          SELECT 1 FROM tpengajuan_approval ah
                          WHERE ah.pa_jenis = 'lembur' AND ah.pa_tiket = a2.pa_tiket AND ah.pa_nik = a2.pa_nik AND ah.pa_tahap = 'hrd'
                      )
                    UNION ALL
                    SELECT CONCAT('batal:', d.pl_tiket, ':', d.pl_nik) AS row_id, d.pl_tiket AS pa_tiket, d.pl_nik AS pa_nik, 3 AS pa_status,
                           NULLIF(TRIM(COALESCE(pb.pa_catatan, pb.pa_alasan)), '') AS pa_alasan,
                           COALESCE(pb.pa_catatan, 'Dibatalkan oleh pengaju') AS pa_catatan,
                           COALESCE(pb.pa_by, h2.pl_pengaju_nik) AS pa_by,
                           COALESCE(pb.pa_pada, h2.pl_tanggal_buat) AS pa_pada
                    FROM tpengajuan_lembur h2
                    INNER JOIN (SELECT DISTINCT pl_tiket, pl_nik FROM tpengajuan_lembur_dtl) d ON d.pl_tiket = h2.pl_tiket
                    LEFT JOIN tpengajuan_approval pb
                      ON pb.pa_jenis = 'lembur' AND pb.pa_tiket = d.pl_tiket AND pb.pa_nik = d.pl_nik AND pb.pa_tahap = 'batal'
                    WHERE h2.pl_status = 'dibatalkan'
                ) pa
                INNER JOIN tpengajuan_lembur h ON h.pl_tiket = pa.pa_tiket
                LEFT JOIN tkaryawan kk ON kk.kar_Nik = pa.pa_nik
                LEFT JOIN tdepartemen dep ON dep.dep_kode = kk.kar_dep_kode`
            if (await jawabDistinct(res, from, where, params, req.query, LEMBUR_RIWAYAT_COLUMNS, LEMBUR_RIWAYAT_FILTER_OPTS)) {
                return
            }
            const fRiw = applyAllColumnFilters(where, params, req.query, LEMBUR_RIWAYAT_COLUMNS, null, LEMBUR_RIWAYAT_FILTER_OPTS)
            const orderRiw = buildOrderBy(
                req.query,
                LEMBUR_RIWAYAT_COLUMNS,
                'ORDER BY pa.pa_pada DESC, h.pl_tiket DESC, pa.pa_nik ASC'
            )
            const [cnt] = await pool.query(`SELECT COUNT(*) AS total ${from}${fRiw.clause}`, fRiw.params)
            const total = Number(cnt[0].total)
            const [rows] = await pool.query(
                `SELECT pa.row_id AS Id,
                        h.pl_tiket AS Tiket,
                        ${TGL_LEMBUR_SQL} AS Tanggal,
                        ${PABRIK_LEMBUR_RIWAYAT_SQL} AS Pabrik,
                        ${DEPARTEMEN_RIWAYAT_SQL} AS Departemen,
                        h.pl_bagian AS Bagian,
                        ${JENIS_KERJA_LEMBUR_SQL} AS Jenis_Kerja,
                        ${jenisLemburSql('d.pl_nik = pa.pa_nik')} AS Panggilan,
                        pa.pa_nik AS Nik,
                        kk.kar_nama AS Nama,
                        CASE WHEN pa.pa_status = 1 THEN 'diterima' WHEN pa.pa_status = 3 THEN 'dibatalkan' ELSE 'ditolak' END AS Status,
                        pa.pa_alasan AS Alasan_HRD,
                        pa.pa_catatan AS Catatan_HRD,
                        pa.pa_by AS By_HRD,
                        DATE_FORMAT(pa.pa_pada, '%Y-%m-%d %H:%i:%s') AS Pada_HRD
                 ${from}${fRiw.clause}
                 ${orderRiw}
                 LIMIT ? OFFSET ?`,
                [...fRiw.params, perPage, offset]
            )
            for (const r of rows) {
                r.Status_Label = r.Status === 'diterima' ? 'Diterima' : r.Status === 'dibatalkan' ? 'Dibatalkan' : 'Ditolak'
            }
            return paginated(res, rows, { page, per_page: perPage, total, last_page: Math.ceil(total / perPage) })
        }

        let where = ' WHERE 1 = 1'
        const params = []

        if (awal && akhir) {
            where += ' AND h.pl_tanggal BETWEEN ? AND ?'
            params.push(awal, akhir)
        }
        if (st === 'riwayat') {
            where += " AND h.pl_status IN ('diterima','ditolak','sebagian','dibatalkan')"
        } else if (st === 'aktif') {
            where += " AND h.pl_status IN ('menunggu_hrd','menunggu_manager','menunggu_atasan')"
        } else if (st === 'tanpa_atasan') {
            where += " AND h.pl_status = 'menunggu_atasan' AND h.pl_approver_nik IS NULL"
        } else if (st === 'menunggu_atasan') {
            where += " AND h.pl_status = 'menunggu_atasan' AND h.pl_approver_nik IS NOT NULL"
        } else if (st && st !== 'semua' && STATUS[st]) {
            where += ' AND h.pl_status = ?'
            params.push(st)
        } else {
            where += " AND h.pl_status IN ('menunggu_hrd','menunggu_manager','menunggu_atasan')"
        }
        if (req.query.pabrik) {
            where += ` AND ${PABRIK_LEMBUR_SQL} = ?`
            params.push(req.query.pabrik)
        }
        if (req.query.search) {
            where += ` AND (h.pl_tiket LIKE ? OR h.pl_pengaju_nik LIKE ? OR k.kar_nama LIKE ? OR ${JENIS_KERJA_LEMBUR_SQL} LIKE ?
                OR EXISTS (SELECT 1 FROM tpengajuan_lembur_dtl ds LEFT JOIN tkaryawan dsk ON dsk.kar_Nik = ds.pl_nik
                           WHERE ds.pl_tiket = h.pl_tiket AND (ds.pl_nik LIKE ? OR dsk.kar_nama LIKE ?)))`
            params.push(...Array(6).fill(`%${req.query.search}%`))
        }

        const from = `FROM tpengajuan_lembur h
            INNER JOIN tkaryawan k ON k.kar_Nik = h.pl_pengaju_nik
            LEFT JOIN tdepartemen dep ON dep.dep_kode = k.kar_dep_kode`

        if (await jawabDistinct(res, from, where, params, req.query, LEMBUR_COLUMNS, LEMBUR_FILTER_OPTS)) {
            return
        }
        const f = applyAllColumnFilters(where, params, req.query, LEMBUR_COLUMNS, null, LEMBUR_FILTER_OPTS)
        const defaultOrderLembur = st === 'riwayat'
            ? 'ORDER BY h.pl_tanggal_buat DESC, h.pl_tiket DESC'
            : `ORDER BY ${LEMBUR_STATUS_RANK_SQL} ASC,
                      h.pl_tanggal_buat DESC,
                      h.pl_tiket DESC`
        const orderBase = buildOrderBy(req.query, LEMBUR_SORT_COLUMNS, defaultOrderLembur)
        const orderBy = ['Status', 'Status_Label'].includes(String(req.query.sort_by || ''))
            ? `${orderBase}, h.pl_tanggal_buat DESC, h.pl_tiket DESC`
            : orderBase

        const [cnt] = await pool.query(`SELECT COUNT(*) AS total ${from}${f.clause}`, f.params)
        const total = Number(cnt[0].total)

        const [rows] = await pool.query(
            `SELECT h.pl_tiket AS Tiket,
                    h.pl_tanggal_buat AS Tanggal_Buat,
                    ${TGL_LEMBUR_SQL} AS Tanggal,
                    h.pl_pengaju_nik AS Nik,
                    k.kar_nama AS Nama,
                    ${PABRIK_LEMBUR_SQL} AS Pabrik,
                    ${DEPARTEMEN_SQL} AS Departemen,
                    h.pl_bagian AS Bagian,
                    ${JENIS_KERJA_LEMBUR_SQL} AS Jenis_Kerja,
                    ${jenisLemburSql()} AS Panggilan,
                    h.pl_status AS Status,
                    (h.pl_status = 'menunggu_atasan' AND h.pl_approver_nik IS NULL) AS Tanpa_Atasan,
                    (SELECT COUNT(DISTINCT d.pl_nik) FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket) AS Jml_Nik,
                    (SELECT COUNT(*) FROM tpengajuan_lembur_dtl d WHERE d.pl_tiket = h.pl_tiket) AS Jml_Baris
             ${from}${f.clause}
             ${orderBy}
             LIMIT ? OFFSET ?`,
            [...f.params, perPage, offset]
        )

        for (const r of rows) {
            r.Tanpa_Atasan = Number(r.Tanpa_Atasan) === 1
            r.Status_Label = r.Tanpa_Atasan ? 'Tanpa Atasan' : (STATUS[r.Status] || r.Status)
        }
        paginated(res, rows, { page, per_page: perPage, total, last_page: Math.ceil(total / perPage) })
    } catch (err) {
        next(err)
    }
}

/* ── Detail pengajuan ─────────────────────────────────────────────────── */

async function petaNama(conn, niks) {
    const bersih = [...new Set(niks.filter(Boolean).map(String))]
    if (bersih.length === 0) return new Map()
    const [rows] = await conn.query(
        `SELECT kar_Nik, kar_nama FROM tkaryawan WHERE kar_Nik IN (${bersih.map(() => '?').join(', ')})`,
        bersih
    )
    return new Map(rows.map((r) => [String(r.kar_Nik), r.kar_nama]))
}

async function keputusanPerNik(conn, jenis, tiket, namaMap, rantai = []) {
    const [rows] = await conn.query(
        `SELECT pa_tahap, pa_status, pa_alasan, pa_catatan, pa_by,
                DATE_FORMAT(pa_pada, '%Y-%m-%d %H:%i:%s') AS pada,
                COUNT(*) AS jumlah_nik,
                GROUP_CONCAT(pa_nik ORDER BY pa_nik SEPARATOR ',') AS niks
         FROM tpengajuan_approval
         WHERE pa_jenis = ? AND pa_tiket = ? AND pa_tahap <> 'batal'
         GROUP BY pa_tahap, pa_status, pa_alasan, pa_catatan, pa_by, pa_pada
         ORDER BY pa_pada ASC`,
        [jenis, tiket]
    )
    const missingBys = rows
        .map((r) => r.pa_by)
        .filter((nik) => nik && !namaMap.has(String(nik)))
    if (missingBys.length) {
        const extra = await petaNama(conn, missingBys)
        for (const [k, v] of extra) if (!namaMap.has(k)) namaMap.set(k, v)
    }
    rows.sort((a, b) => {
        const dt = String(a.pada || '').localeCompare(String(b.pada || ''))
        if (dt !== 0) return dt
        return urutanTahap(a.pa_tahap) - urutanTahap(b.pa_tahap)
    })
    return rows.map((r) => ({
        tahap: r.pa_tahap,
        tahap_label: labelTahapDinamis(r.pa_tahap, rantai),
        status: Number(r.pa_status) === 1 ? 'setuju' : 'tolak',
        status_label: Number(r.pa_status) === 1 ? 'Setuju' : 'Tolak',
        oleh_nik: r.pa_by || null,
        oleh_nama: r.pa_by ? namaMap.get(String(r.pa_by)) || r.pa_by : null,
        pada: r.pada,
        alasan: r.pa_alasan || null,
        catatan: r.pa_catatan || null,
        jumlah_nik: Number(r.jumlah_nik || 0),
        niks: String(r.niks || '').split(',').filter(Boolean),
    }))
}

async function keputusanHrdPerNik(conn, jenis, tiket, namaMap) {
    const [rows] = await conn.query(
        `SELECT pa_nik, pa_status, pa_alasan, pa_catatan, pa_by,
                DATE_FORMAT(pa_pada, '%Y-%m-%d %H:%i:%s') AS pada
         FROM tpengajuan_approval
         WHERE pa_jenis = ? AND pa_tiket = ? AND pa_tahap = 'hrd'`,
        [jenis, tiket]
    )
    const peta = new Map()
    for (const r of rows) {
        const nik = String(r.pa_nik)
        const st = Number(r.pa_status) === 1 ? 'disetujui' : 'ditolak'
        peta.set(nik, {
            status_hrd: st,
            status_hrd_label: st === 'disetujui' ? 'Disetujui HRD' : 'Ditolak HRD',
            alasan_hrd: r.pa_alasan || null,
            catatan_hrd: r.pa_catatan || null,
            by_hrd: r.pa_by || null,
            by_hrd_nama: r.pa_by ? namaMap.get(String(r.pa_by)) || r.pa_by : null,
            pada_hrd: r.pada || null,
        })
    }
    return peta
}

function petaTolakSebelum(keputusan) {
    const peta = new Map()
    for (const k of keputusan || []) {
        if (k.status !== 'tolak') continue
        if (k.tahap === 'hrd') continue
        for (const nik of k.niks || []) {
            const key = String(nik)
            if (!peta.has(key)) {
                peta.set(key, {
                    status_hrd: 'ditolak',
                    status_hrd_label: `Ditolak ${k.tahap_label}`,
                    alasan_hrd: k.alasan || null,
                    catatan_hrd: k.catatan || null,
                    by_hrd: k.oleh_nik || null,
                    by_hrd_nama: k.oleh_nama || null,
                    pada_hrd: k.pada || null,
                })
            }
        }
    }
    return peta
}

function ringkasanHrd(karyawan) {
    let setuju = 0, tolak = 0, menunggu = 0
    for (const k of karyawan) {
        if (k.status_hrd === 'disetujui') setuju++
        else if (k.status_hrd === 'ditolak') tolak++
        else menunggu++
    }
    const bagian = []
    if (setuju > 0) bagian.push(`${setuju} diterima`)
    if (tolak > 0) bagian.push(`${tolak} ditolak`)
    if (menunggu > 0) bagian.push(`${menunggu} menunggu`)
    return { setuju, tolak, menunggu, ringkasan: bagian.join(', ') || '0 karyawan' }
}

/**
 * Ambil daftar izin lain pada rentang tanggal yang sama (baik yang sudah terbit
 * di `tijin` maupun pengajuan aktif di `tpengajuan_ijin`), selain tiket ini sendiri.
 */
async function ambilIzinLainHris(tiket, niks, tanggal, tanggal2, namaMap) {
    if (!niks.length || !tanggal) return []
    const tglAwal = String(tanggal).slice(0, 10)
    const tglAkhir = String(tanggal2 || tanggal).slice(0, 10)
    const placeholders = niks.map(() => '?').join(',')

    const [terbit] = await pool.query(
        `SELECT i.ij_nik AS nik,
                DATE_FORMAT(i.ij_tanggal, '%d/%m/%Y') AS tanggal,
                i.ij_nomor AS referensi,
                COALESCE(j.ji_keterangan, '') AS jenis_izin
         FROM tijin i
         LEFT JOIN tjenisijin j ON j.ji_id = i.ij_ji_id
         WHERE i.ij_nik IN (${placeholders})
           AND i.ij_tanggal BETWEEN ? AND ?
           AND (i.no_tiket IS NULL OR i.no_tiket <> ?)
         ORDER BY i.ij_tanggal ASC, i.ij_nomor ASC`,
        [...niks, tglAwal, tglAkhir, tiket]
    )

    const [aktif] = await pool.query(
        `SELECT d.pj_nik AS nik,
                h.pj_tiket AS referensi,
                h.pj_status AS status,
                DATE_FORMAT(h.pj_ij_tanggal, '%d/%m/%Y') AS tanggal,
                DATE_FORMAT(COALESCE(h.pj_ij_tanggal2, h.pj_ij_tanggal), '%d/%m/%Y') AS tanggal2,
                COALESCE(j.ji_keterangan, '') AS jenis_izin
         FROM tpengajuan_ijin h
         INNER JOIN tpengajuan_ijin_dtl d ON d.pj_tiket = h.pj_tiket
         LEFT JOIN tjenisijin j ON j.ji_id = h.pj_ji_id
         WHERE d.pj_nik IN (${placeholders})
           AND h.pj_tiket <> ?
           AND h.pj_status IN ('menunggu_atasan', 'menunggu_manager', 'menunggu_hrd')
           AND h.pj_ij_tanggal <= ?
           AND COALESCE(h.pj_ij_tanggal2, h.pj_ij_tanggal) >= ?
           AND NOT EXISTS (
               SELECT 1 FROM tpengajuan_approval a
               WHERE a.pa_jenis = 'ijin' AND a.pa_tiket = h.pj_tiket
                 AND a.pa_nik = d.pj_nik AND a.pa_status = 2
           )
         ORDER BY h.pj_ij_tanggal ASC, h.pj_tiket ASC`,
        [...niks, tiket, tglAkhir, tglAwal]
    )

    const hasil = []
    for (const r of terbit) {
        const nik = String(r.nik)
        hasil.push({
            nik,
            nama: namaMap.get(nik) || nik,
            sumber: 'terbit',
            tanggal: r.tanggal,
            jenis_izin: r.jenis_izin || 'Izin',
            referensi: r.referensi,
            status_label: 'Sudah Terbit',
        })
    }
    for (const r of aktif) {
        const nik = String(r.nik)
        const rentang = r.tanggal2 && r.tanggal2 !== r.tanggal ? `${r.tanggal} s.d. ${r.tanggal2}` : r.tanggal
        hasil.push({
            nik,
            nama: namaMap.get(nik) || nik,
            sumber: 'pengajuan',
            tanggal: rentang,
            jenis_izin: r.jenis_izin || 'Izin',
            referensi: r.referensi,
            status_label: STATUS[r.status] || r.status,
        })
    }
    return hasil
}

/**
 * Ambil metadata verifikasi foto login dari sesi saat pengaju mengirim pengajuan.
 * Opsi B (Ketat): URL foto hanya diberikan jika user HRIS punya hak `View` ke `frmFotoLogin`.
 */
async function ambilVerifikasiLoginPengaju(lvId, userKode) {
    const id = Number(lvId || 0)
    if (!id) return null
    try {
        const [rows] = await pool.query(
            `SELECT lv_id,
                    DATE_FORMAT(lv_waktu_login, '%Y-%m-%d %H:%i:%s') AS waktu_login,
                    lv_status AS status,
                    lv_alasan_lewati AS alasan_lewati,
                    (lv_foto_blob IS NOT NULL) AS ada_foto,
                    DATE_FORMAT(lv_foto_dihapus_pada, '%Y-%m-%d %H:%i:%s') AS foto_dihapus_pada,
                    lv_foto_dihapus_oleh AS foto_dihapus_oleh
             FROM tlogin_verifikasi
             WHERE lv_id = ? LIMIT 1`,
            [id]
        )
        if (!rows.length) return null
        const r = rows[0]
        const adaFoto = Number(r.ada_foto) === 1
        const bolehLihatFoto = userKode ? await cekHak(userKode, 'frmFotoLogin', 'view') : false
        return {
            id: Number(r.lv_id),
            waktu_login: r.waktu_login,
            status: r.status,
            status_label: labelStatusFotoLogin(r.status),
            alasan_lewati: r.alasan_lewati || null,
            ada_foto: adaFoto,
            foto_dihapus_pada: r.foto_dihapus_pada || null,
            foto_dihapus_oleh: r.foto_dihapus_oleh || null,
            boleh_lihat_foto: bolehLihatFoto,
            foto_url: bolehLihatFoto && adaFoto ? `/laporan/foto-login/${r.lv_id}/foto` : null,
        }
    } catch {
        return null
    }
}

export const detailIjin = async (req, res, next) => {
    try {
        const tiket = String(req.params.tiket || '').trim()
        if (!tiket) return error(res, 'Tiket wajib diisi', 400)

        const [rows] = await pool.query(
            `SELECT h.*, k.kar_nama, k.kar_bagian, k.kar_pab_kode, p.pab_nama,
                    j.jab_nama, ji.ji_keterangan
             FROM tpengajuan_ijin h
             INNER JOIN tkaryawan k ON k.kar_Nik = h.pj_pengaju_nik
             LEFT JOIN tpabrik p ON p.pab_kode = k.kar_pab_kode
             LEFT JOIN tjabatan j ON j.jab_kode = k.kar_jab_kode
             LEFT JOIN tjenisijin ji ON ji.ji_id = h.pj_ji_id
             WHERE h.pj_tiket = ?`,
            [tiket]
        )
        if (rows.length === 0) return error(res, 'Pengajuan ijin tidak ditemukan', 404)
        const h = rows[0]

        const [detailRows, lampiranRows] = await Promise.all([
            pool.query(
                `SELECT d.pj_nik AS nik, d.pj_ij_nomor AS nomor_dokumen,
                        k.kar_nama AS nama, k.kar_bagian AS bagian, j.jab_nama AS jabatan
                 FROM tpengajuan_ijin_dtl d
                 LEFT JOIN tkaryawan k ON k.kar_Nik = d.pj_nik
                 LEFT JOIN tjabatan j ON j.jab_kode = k.kar_jab_kode
                 WHERE d.pj_tiket = ?
                 ORDER BY d.pj_nik`,
                [tiket]
            ),
            pool.query(
                `SELECT l.lamp_id AS id, l.lamp_nama AS nama, l.lamp_mime AS mime,
                        l.lamp_ukuran AS ukuran, l.lamp_upload_nik AS diunggah_oleh
                 FROM tpengajuan_ijin_lampiran_link lk
                 INNER JOIN tpengajuan_ijin_lampiran l ON l.lamp_id = lk.lamp_id
                 WHERE lk.pj_tiket = ?
                 ORDER BY l.lamp_id`,
                [tiket]
            ),
        ])

        const [namaMap, rantaiInfo, [tijinKetRows]] = await Promise.all([
            petaNama(pool, [h.pj_pengaju_nik, h.pj_approver_nik]),
            telusuriRantaiTiket(pool, h.pj_pengaju_nik, detailRows[0].map((r) => r.nik)),
            pool.query(
                'SELECT ij_keterangan FROM tijin WHERE no_tiket = ? AND ij_keterangan IS NOT NULL LIMIT 1',
                [tiket]
            ),
        ])
        const ketFinal =
            tijinKetRows.length > 0 && tijinKetRows[0].ij_keterangan !== null
                ? Number(tijinKetRows[0].ij_keterangan)
                : null
        for (const n of rantaiInfo.rantai) {
            if (n.nik && !namaMap.has(n.nik)) namaMap.set(n.nik, n.nama)
        }
        const [keputusan, petaHrd, [batalRows]] = await Promise.all([
            keputusanPerNik(pool, 'ijin', tiket, namaMap, rantaiInfo.rantai),
            keputusanHrdPerNik(pool, 'ijin', tiket, namaMap),
            pool.query(
                `SELECT pa_catatan AS alasan, pa_by AS oleh, DATE_FORMAT(pa_pada, '%Y-%m-%d %H:%i:%s') AS pada
                 FROM tpengajuan_approval
                 WHERE pa_jenis = 'ijin' AND pa_tiket = ? AND pa_tahap = 'batal'
                 ORDER BY pa_pada DESC LIMIT 1`,
                [tiket]
            ),
        ])
        // Lengkapi nama approver HRD per-NIK yang mungkin belum ada di namaMap header
        const byHrdNiks = [...petaHrd.values()].map((d) => d.by_hrd).filter(Boolean)
        if (byHrdNiks.length) {
            const extra = await petaNama(pool, byHrdNiks)
            for (const [k, v] of extra) if (!namaMap.has(k)) namaMap.set(k, v)
            for (const d of petaHrd.values()) if (d.by_hrd && !d.by_hrd_nama) d.by_hrd_nama = namaMap.get(String(d.by_hrd)) || d.by_hrd
        }
        const tahapan = susunTahapanDinamis(h, 'pj', rantaiInfo, keputusan, namaMap, detailRows[0].length)
        const tolakSebelum = petaTolakSebelum(keputusan)
        const dibatalkanIjin = h.pj_status === 'dibatalkan'
        const dibatalkanIjinOlehHrd = Boolean(
            dibatalkanIjin && batalRows[0]?.oleh && String(batalRows[0].oleh) !== String(h.pj_pengaju_nik || '')
        )
        const labelBatalIjin = dibatalkanIjinOlehHrd ? 'Dibatalkan oleh HRD' : 'Dibatalkan oleh Pengaju'
        const karyawan = detailRows[0].map((r) => {
            const hrd = petaHrd.get(String(r.nik)) || tolakSebelum.get(String(r.nik))
            return {
                ...r,
                nomor_dokumen: r.nomor_dokumen || null,
                status_hrd: dibatalkanIjin ? 'dibatalkan' : (hrd?.status_hrd || 'menunggu'),
                status_hrd_label: dibatalkanIjin ? labelBatalIjin : (hrd?.status_hrd_label || 'Menunggu HRD'),
                alasan_hrd: hrd?.alasan_hrd || null,
                catatan_hrd: hrd?.catatan_hrd || null,
                by_hrd: hrd?.by_hrd || null,
                by_hrd_nama: hrd?.by_hrd_nama || null,
                pada_hrd: hrd?.pada_hrd || null,
            }
        })
        const ringkasan = ringkasanHrd(karyawan)
        const niksIjin = karyawan.map((k) => String(k.nik))
        const namaIjinMap = new Map(karyawan.map((k) => [String(k.nik), k.nama || String(k.nik)]))
        const [izinLain, verifikasiLogin] = await Promise.all([
            ambilIzinLainHris(
                tiket,
                niksIjin,
                tanggalTeks(h.pj_ij_tanggal),
                tanggalTeks(h.pj_ij_tanggal2),
                namaIjinMap
            ),
            ambilVerifikasiLoginPengaju(h.pj_login_verifikasi_id, req.user?.user),
        ])

        success(res, {
            jenis: 'ijin',
            tiket,
            status: h.pj_status,
            status_label: dibatalkanIjin ? labelBatalIjin : (STATUS[h.pj_status] || h.pj_status),
            tipe: h.pj_tipe,
            pengaju_nik: h.pj_pengaju_nik,
            pengaju_nama: h.kar_nama,
            pengaju_bagian: h.kar_bagian,
            pengaju_jabatan: h.jab_nama,
            pabrik: h.kar_pab_kode,
            pabrik_nama: h.pab_nama,
            tanggal_buat: h.pj_tanggal_buat,
            jenis_ijin_id: h.pj_ji_id,
            jenis_ijin: h.ji_keterangan,
            tanggal: tanggalTeks(h.pj_ij_tanggal),
            tanggal2: tanggalTeks(h.pj_ij_tanggal2),
            jam: jamTeks(h.pj_jam),
            jam2: jamTeks(h.pj_jam2),
            keterangan: ketFinal,
            keterangan_label:
                ketFinal === null ? null : (['Sakit', 'Ijin', 'Alpha', 'Lain Lain'][ketFinal] ?? null),
            alasan: h.pj_alasan,
            batal_alasan: batalRows[0]?.alasan || null,
            batal_pada: batalRows[0]?.pada || null,
            diedit_pada: h.pj_diedit_pada || null,
            hrd_ubah_by: h.pj_hrd_ubah_pada ? 'HRD' : null,
            hrd_ubah_pada: h.pj_hrd_ubah_pada || null,
            hrd_ubah_ringkasan: h.pj_hrd_ubah_ringkasan || null,
            approver_nik: h.pj_approver_nik || null,
            approver_level: Number(h.pj_approver_level || 1),
            rantai_terputus: Boolean(rantaiInfo.terputus && !rantaiInfo.langsungHrd),
            peringatan_atasan: rantaiInfo.terputusAlasan || null,
            ringkasan_hrd: ringkasan,
            tahapan,
            keputusan,
            karyawan,
            izin_lain: izinLain,
            verifikasi_login: verifikasiLogin,
            lampiran: lampiranRows[0].map((r) => ({
                ...r,
                url: `/transaksi/pengajuan-mobile/ijin/lampiran/${r.id}`,
            })),
        })
    } catch (err) {
        next(err)
    }
}

export const detailLembur = async (req, res, next) => {
    try {
        const tiket = String(req.params.tiket || '').trim()
        if (!tiket) return error(res, 'Tiket wajib diisi', 400)

        const [rows] = await pool.query(
            `SELECT h.*, k.kar_nama, k.kar_pab_kode AS pengaju_pabrik, k.kar_bagian AS pengaju_bagian,
                    p.pab_nama, j.jab_nama
             FROM tpengajuan_lembur h
             INNER JOIN tkaryawan k ON k.kar_Nik = h.pl_pengaju_nik
             LEFT JOIN tpabrik p ON p.pab_kode = COALESCE(NULLIF(h.pl_pab_kode, ''), k.kar_pab_kode)
             LEFT JOIN tjabatan j ON j.jab_kode = k.kar_jab_kode
             WHERE h.pl_tiket = ?`,
            [tiket]
        )
        if (rows.length === 0) return error(res, 'Pengajuan lembur tidak ditemukan', 404)
        const h = rows[0]

        const [detailRows] = await pool.query(
            `SELECT d.pl_nik AS nik, d.pl_tanggal AS tanggal,
                    d.pl_jammulai AS jam_mulai, d.pl_jamakhir AS jam_akhir,
                    d.pl_keterangan AS keterangan, d.pl_panggilan AS panggilan,
                    d.pl_hari_libur AS hari_libur,
                    d.pl_lem_nomor AS nomor_dokumen,
                    k.kar_nama AS nama, k.kar_bagian AS bagian, j.jab_nama AS jabatan
             FROM tpengajuan_lembur_dtl d
             LEFT JOIN tkaryawan k ON k.kar_Nik = d.pl_nik
             LEFT JOIN tjabatan j ON j.jab_kode = k.kar_jab_kode
             WHERE d.pl_tiket = ?
             ORDER BY d.pl_nik, d.pl_tanggal`,
            [tiket]
        )

        const peta = new Map()
        for (const d of detailRows) {
            const nik = String(d.nik)
            if (!peta.has(nik)) {
                peta.set(nik, {
                    nik,
                    nama: d.nama || null,
                    bagian: d.bagian || null,
                    jabatan: d.jabatan || null,
                    nomor_dokumen: null,
                    rincian: [],
                })
            }
            const item = peta.get(nik)
            if (d.nomor_dokumen) item.nomor_dokumen = d.nomor_dokumen
            item.rincian.push({
                tanggal: tanggalTeks(d.tanggal),
                jam_mulai: jamTeks(d.jam_mulai),
                jam_akhir: jamTeks(d.jam_akhir),
                keterangan: d.keterangan || '',
                panggilan: Number(d.panggilan) === 1,
                hari_libur: Number(d.hari_libur) === 1,
                nomor_dokumen: d.nomor_dokumen || null,
            })
        }

        const [namaMap, rantaiInfo, peringatanShiftMap] = await Promise.all([
            petaNama(pool, [h.pl_pengaju_nik, h.pl_approver_nik]),
            telusuriRantaiTiket(pool, h.pl_pengaju_nik, [...peta.keys()]),
            hitungPeringatanJamShift(pool, detailRows),
        ])
        for (const [nikKey, item] of peta) {
            item.peringatan_jam = peringatanShiftMap.get(nikKey) || []
        }
        for (const n of rantaiInfo.rantai) {
            if (n.nik && !namaMap.has(n.nik)) namaMap.set(n.nik, n.nama)
        }
        const [keputusan, petaHrd, [batalRows]] = await Promise.all([
            keputusanPerNik(pool, 'lembur', tiket, namaMap, rantaiInfo.rantai),
            keputusanHrdPerNik(pool, 'lembur', tiket, namaMap),
            pool.query(
                `SELECT pa_catatan AS alasan, pa_by AS oleh, DATE_FORMAT(pa_pada, '%Y-%m-%d %H:%i:%s') AS pada
                 FROM tpengajuan_approval
                 WHERE pa_jenis = 'lembur' AND pa_tiket = ? AND pa_tahap = 'batal'
                 ORDER BY pa_pada DESC LIMIT 1`,
                [tiket]
            ),
        ])
        const byHrdNiks = [...petaHrd.values()].map((d) => d.by_hrd).filter(Boolean)
        if (byHrdNiks.length) {
            const extra = await petaNama(pool, byHrdNiks)
            for (const [k, v] of extra) if (!namaMap.has(k)) namaMap.set(k, v)
            for (const d of petaHrd.values()) if (d.by_hrd && !d.by_hrd_nama) d.by_hrd_nama = namaMap.get(String(d.by_hrd)) || d.by_hrd
        }
        const tahapan = susunTahapanDinamis(h, 'pl', rantaiInfo, keputusan, namaMap, peta.size)
        const tolakSebelum = petaTolakSebelum(keputusan)
        const dibatalkanLembur = h.pl_status === 'dibatalkan'
        const dibatalkanLemburOlehHrd = Boolean(
            dibatalkanLembur && batalRows[0]?.oleh && String(batalRows[0].oleh) !== String(h.pl_pengaju_nik || '')
        )
        const labelBatalLembur = dibatalkanLemburOlehHrd ? 'Dibatalkan oleh HRD' : 'Dibatalkan oleh Pengaju'
        const karyawan = [...peta.values()].map((k) => {
            const hrd = petaHrd.get(String(k.nik)) || tolakSebelum.get(String(k.nik))
            return {
                ...k,
                status_hrd: dibatalkanLembur ? 'dibatalkan' : (hrd?.status_hrd || 'menunggu'),
                status_hrd_label: dibatalkanLembur ? labelBatalLembur : (hrd?.status_hrd_label || 'Menunggu HRD'),
                alasan_hrd: hrd?.alasan_hrd || null,
                catatan_hrd: hrd?.catatan_hrd || null,
                by_hrd: hrd?.by_hrd || null,
                by_hrd_nama: hrd?.by_hrd_nama || null,
                pada_hrd: hrd?.pada_hrd || null,
            }
        })
        const ringkasan = ringkasanHrd(karyawan)

        const semuaTgl = detailRows.map((d) => tanggalTeks(d.tanggal)).filter(Boolean).sort()
        const tanggalAwal = tanggalTeks(h.pl_tanggal) || semuaTgl[0] || null
        const tanggalAkhir = semuaTgl.length ? semuaTgl[semuaTgl.length - 1] : tanggalAwal
        const ketRingkas = [
            ...new Set(detailRows.map((d) => String(d.keterangan || '').trim()).filter(Boolean)),
        ].join('; ')

        const verifikasiLogin = await ambilVerifikasiLoginPengaju(
            h.pl_login_verifikasi_id,
            req.user?.user
        )

        success(res, {
            jenis: 'lembur',
            tiket,
            status: h.pl_status,
            status_label: dibatalkanLembur ? labelBatalLembur : (STATUS[h.pl_status] || h.pl_status),
            tipe: h.pl_tipe,
            pengaju_nik: h.pl_pengaju_nik,
            pengaju_nama: h.kar_nama,
            pengaju_jabatan: h.jab_nama,
            pengaju_bagian: h.pengaju_bagian || null,
            pabrik: h.pl_pab_kode || h.pengaju_pabrik || null,
            pabrik_nama: h.pab_nama || null,
            bagian: h.pl_bagian,
            jenis_kerja: h.pl_jenis_kerja || '',
            jenis_kerja_ringkas: String(h.pl_jenis_kerja || '').trim() || ketRingkas || '',
            tanggal: tanggalAwal,
            tanggal2: tanggalAkhir,
            tanggal_buat: h.pl_tanggal_buat,
            batal_alasan: batalRows[0]?.alasan || null,
            batal_pada: batalRows[0]?.pada || null,
            diedit_pada: h.pl_diedit_pada || null,
            hrd_ubah_by: h.pl_hrd_ubah_pada ? 'HRD' : null,
            hrd_ubah_pada: h.pl_hrd_ubah_pada || null,
            hrd_ubah_ringkasan: h.pl_hrd_ubah_ringkasan || null,
            approver_nik: h.pl_approver_nik || null,
            approver_level: Number(h.pl_approver_level || 1),
            rantai_terputus: Boolean(rantaiInfo.terputus && !rantaiInfo.langsungHrd),
            peringatan_atasan: rantaiInfo.terputusAlasan || null,
            ringkasan_hrd: ringkasan,
            tahapan,
            keputusan,
            karyawan,
            verifikasi_login: verifikasiLogin,
            lampiran: [],
        })
    } catch (err) {
        next(err)
    }
}

/* ── Lampiran (BLOB) ──────────────────────────────────────────────────── */

/**
 * Lampiran hanya boleh dibuka HRIS setelah Manager menyetujui atau tiket
 * sudah di tahap HRD/final. Aturan ini sama dengan endpoint HRIS aplikasi.
 */
export const lampiranIjin = async (req, res, next) => {
    try {
        const id = parseInt(req.params.id, 10)
        if (!id) return error(res, 'Id lampiran tidak valid', 400)

        const [rows] = await pool.query(
            `SELECT lamp_id, lamp_nama, lamp_mime, lamp_data
             FROM tpengajuan_ijin_lampiran
             WHERE lamp_id = ?`,
            [id]
        )
        if (rows.length === 0) return error(res, 'Lampiran tidak ditemukan', 404)
        const l = rows[0]

        const [tiketRows] = await pool.query(
            `SELECT h.pj_tiket, h.pj_status
             FROM tpengajuan_ijin_lampiran_link lk
             INNER JOIN tpengajuan_ijin h ON h.pj_tiket = lk.pj_tiket
             WHERE lk.lamp_id = ?`,
            [id]
        )
        if (tiketRows.length === 0) return error(res, 'Lampiran belum terhubung ke pengajuan', 409)

        // Di halaman Approval HRD, HRD memantau & dapat memproses seluruh status pengajuan.
        const viaApprovalHrd = String(req.originalUrl || req.path || '').includes('/approval-hrd/')
        const boleh =
            viaApprovalHrd ||
            tiketRows.some((t) => ['menunggu_hrd', 'diterima', 'sebagian'].includes(String(t.pj_status)))
        if (!boleh) {
            return error(res, 'Lampiran belum tersedia — menunggu persetujuan Manager', 403)
        }

        const nama = String(l.lamp_nama || 'lampiran').replace(/["\\]/g, '')
        res.setHeader('Content-Type', l.lamp_mime || 'application/octet-stream')
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(nama)}"`)
        res.setHeader('Content-Length', String(l.lamp_data.length))
        res.setHeader('Cache-Control', 'private, no-store')
        return res.end(l.lamp_data)
    } catch (err) {
        next(err)
    }
}


/* ── Ringkasan antrian HRD (dashboard card & notifikasi topbar HRIS) ────── */
export const ringkasanAntrianHrd = async (_req, res, next) => {
    try {
        const [[ijin], [lembur], [recentIjin], [recentLembur]] = await Promise.all([
            pool.query(
                `SELECT
                    SUM(CASE WHEN pj_status = 'menunggu_hrd' THEN 1 ELSE 0 END) AS menunggu_hrd,
                    SUM(CASE WHEN pj_status = 'menunggu_atasan' AND pj_approver_nik IS NULL THEN 1 ELSE 0 END) AS tanpa_atasan,
                    SUM(CASE WHEN pj_status IN ('menunggu_atasan','menunggu_manager','menunggu_hrd') THEN 1 ELSE 0 END) AS aktif
                 FROM tpengajuan_ijin`
            ),
            pool.query(
                `SELECT
                    SUM(CASE WHEN pl_status = 'menunggu_hrd' THEN 1 ELSE 0 END) AS menunggu_hrd,
                    SUM(CASE WHEN pl_status = 'menunggu_atasan' AND pl_approver_nik IS NULL THEN 1 ELSE 0 END) AS tanpa_atasan,
                    SUM(CASE WHEN pl_status IN ('menunggu_atasan','menunggu_manager','menunggu_hrd') THEN 1 ELSE 0 END) AS aktif
                 FROM tpengajuan_lembur`
            ),
            pool.query(
                `SELECT 'ijin' AS jenis, h.pj_tiket AS tiket, h.pj_pengaju_nik AS nik,
                        k.kar_nama AS nama, h.pj_status AS status,
                        (h.pj_status = 'menunggu_atasan' AND h.pj_approver_nik IS NULL) AS tanpa_atasan,
                        DATE_FORMAT(h.pj_tanggal_buat, '%Y-%m-%d %H:%i:%s') AS tanggal_buat
                 FROM tpengajuan_ijin h
                 LEFT JOIN tkaryawan k ON k.kar_Nik = h.pj_pengaju_nik
                 WHERE h.pj_status IN ('menunggu_atasan','menunggu_manager','menunggu_hrd')
                 ORDER BY h.pj_tanggal_buat DESC
                 LIMIT 10`
            ),
            pool.query(
                `SELECT 'lembur' AS jenis, h.pl_tiket AS tiket, h.pl_pengaju_nik AS nik,
                        k.kar_nama AS nama, h.pl_status AS status,
                        (h.pl_status = 'menunggu_atasan' AND h.pl_approver_nik IS NULL) AS tanpa_atasan,
                        DATE_FORMAT(h.pl_tanggal_buat, '%Y-%m-%d %H:%i:%s') AS tanggal_buat
                 FROM tpengajuan_lembur h
                 LEFT JOIN tkaryawan k ON k.kar_Nik = h.pl_pengaju_nik
                 WHERE h.pl_status IN ('menunggu_atasan','menunggu_manager','menunggu_hrd')
                 ORDER BY h.pl_tanggal_buat DESC
                 LIMIT 10`
            ),
        ])

        const ijinTotal = Number(ijin[0]?.menunggu_hrd || 0)
        const lemburTotal = Number(lembur[0]?.menunggu_hrd || 0)
        const tanpaAtasanIjin = Number(ijin[0]?.tanpa_atasan || 0)
        const tanpaAtasanLembur = Number(lembur[0]?.tanpa_atasan || 0)
        const aktifIjin = Number(ijin[0]?.aktif || 0)
        const aktifLembur = Number(lembur[0]?.aktif || 0)

        const terbaru = [...recentIjin, ...recentLembur]
            .map((r) => ({
                jenis: r.jenis,
                tiket: r.tiket,
                nik: r.nik,
                nama: r.nama || r.nik,
                status: r.status,
                status_label: STATUS[r.status] || r.status,
                tanpa_atasan: Number(r.tanpa_atasan) === 1,
                tanggal_buat: r.tanggal_buat,
            }))
            .sort((a, b) => String(b.tanggal_buat || '').localeCompare(String(a.tanggal_buat || '')))
            .slice(0, 10)

        success(res, {
            ijin: ijinTotal,
            lembur: lemburTotal,
            total: ijinTotal + lemburTotal,
            tanpa_atasan_ijin: tanpaAtasanIjin,
            tanpa_atasan_lembur: tanpaAtasanLembur,
            tanpa_atasan: tanpaAtasanIjin + tanpaAtasanLembur,
            aktif_ijin: aktifIjin,
            aktif_lembur: aktifLembur,
            aktif_total: aktifIjin + aktifLembur,
            terbaru,
        })
    } catch (err) {
        next(err)
    }
}

/**
 * GET /transaksi/approval-hrd/antrean-manager
 * Daftar Manager yang memiliki tiket izin/lembur berstatus `menunggu_manager`
 * untuk kebutuhan tombol Notice WA di SIP Approval.
 */
export const antreanManagerHrd = async (_req, res, next) => {
    try {
        const [[ijinRows], [lemburRows]] = await Promise.all([
            pool.query(
                `SELECT pj_approver_nik AS nik, COUNT(*) AS jml
                 FROM tpengajuan_ijin
                 WHERE pj_status = 'menunggu_manager' AND pj_approver_nik IS NOT NULL AND pj_approver_nik <> ''
                 GROUP BY pj_approver_nik`
            ),
            pool.query(
                `SELECT pl_approver_nik AS nik, COUNT(*) AS jml
                 FROM tpengajuan_lembur
                 WHERE pl_status = 'menunggu_manager' AND pl_approver_nik IS NOT NULL AND pl_approver_nik <> ''
                 GROUP BY pl_approver_nik`
            ),
        ])

        const peta = new Map()
        for (const r of ijinRows) {
            const nik = String(r.nik || '').trim()
            if (!nik) continue
            const cur = peta.get(nik) || { ijin: 0, lembur: 0 }
            cur.ijin += Number(r.jml || 0)
            peta.set(nik, cur)
        }
        for (const r of lemburRows) {
            const nik = String(r.nik || '').trim()
            if (!nik) continue
            const cur = peta.get(nik) || { ijin: 0, lembur: 0 }
            cur.lembur += Number(r.jml || 0)
            peta.set(nik, cur)
        }

        const niks = [...peta.keys()]
        if (niks.length === 0) {
            return success(res, { managers: [], sip_url: String(process.env.SIP_PUBLIC_URL || '').trim() })
        }

        const [karRows] = await pool.query(
            `SELECT k.kar_Nik AS nik, k.kar_nama AS nama, k.kar_notelp AS telp,
                    k.kar_jenkel AS jenkel, k.kar_pab_kode AS pabrik,
                    p.pab_nama AS pabrik_nama, d.dep_nama AS departemen_nama,
                    j.jab_nama AS jabatan_nama
             FROM tkaryawan k
             LEFT JOIN tpabrik p ON p.pab_kode = k.kar_pab_kode
             LEFT JOIN tdepartemen d ON d.dep_kode = k.kar_dep_kode
             LEFT JOIN tjabatan j ON j.jab_kode = k.kar_jab_kode
             WHERE k.kar_Nik IN (?)`,
            [niks]
        )
        const karMap = new Map(karRows.map((k) => [String(k.nik).trim(), k]))

        const managers = niks
            .map((nik) => {
                const counts = peta.get(nik) || { ijin: 0, lembur: 0 }
                const k = karMap.get(nik) || {}
                return {
                    nik,
                    nama: String(k.nama || nik).trim(),
                    telp: String(k.telp || '').trim() || null,
                    jenkel: k.jenkel != null ? Number(k.jenkel) : null,
                    pabrik: k.pabrik || null,
                    pabrik_nama: k.pabrik_nama || null,
                    departemen_nama: k.departemen_nama || null,
                    jabatan_nama: k.jabatan_nama || null,
                    ijin: counts.ijin,
                    lembur: counts.lembur,
                    total: counts.ijin + counts.lembur,
                }
            })
            .filter((m) => m.total > 0)
            .sort((a, b) => b.total - a.total || a.nama.localeCompare(b.nama))

        success(res, {
            managers,
            sip_url: String(process.env.SIP_PUBLIC_URL || '').trim(),
        })
    } catch (err) {
        next(err)
    }
}
