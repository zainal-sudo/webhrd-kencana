import pool from '../../config/database.js'
import { success, error, paginated } from '../../helpers/response.js'
import { buildOrderBy, applyAllColumnFilters } from '../../helpers/browse.js'

export const KUNCI_RETENSI_HARI = 'retensi_foto_login_hari'
export const KUNCI_AUDIT_HAPUS_LOG = 'log_login_terakhir_dibersihkan'
export const DEFAULT_RETENSI_HARI = 7
export const MIN_RETENSI_HARI = 1
export const MAX_RETENSI_HARI = 365

export const STATUS_FOTO_LOGIN_LABEL = {
    ada_foto: 'Ada Foto',
    dilewati_tanpa_kamera: 'Dilewati (Tanpa Kamera)',
    dilewati_izin_ditolak: 'Dilewati (Izin Ditolak)',
    dilewati_pengguna: 'Dilewati Pengguna',
    foto_dihapus: 'Foto Dihapus',
}

export function labelStatusFotoLogin(status) {
    return STATUS_FOTO_LOGIN_LABEL[String(status || '')] || String(status || '-')
}

export function validasiRetensiHari(raw) {
    const teks = String(raw ?? '').trim()
    if (!/^\d+$/.test(teks)) {
        return { ok: false, pesan: `Masa retensi harus berupa angka hari (${MIN_RETENSI_HARI}–${MAX_RETENSI_HARI} hari).` }
    }
    const hari = parseInt(teks, 10)
    if (hari < MIN_RETENSI_HARI || hari > MAX_RETENSI_HARI) {
        return { ok: false, pesan: `Masa retensi harus antara ${MIN_RETENSI_HARI} sampai ${MAX_RETENSI_HARI} hari.` }
    }
    return { ok: true, hari }
}

export async function bacaRetensiHari(conn = pool) {
    try {
        const [rows] = await conn.query(
            'SELECT sv_nilai, sv_updated_by, DATE_FORMAT(sv_updated_at, \'%Y-%m-%d %H:%i:%s\') AS sv_updated_at FROM tsetting_verifikasi WHERE sv_kunci = ? LIMIT 1',
            [KUNCI_RETENSI_HARI]
        )
        if (!rows.length) {
            return { hari: DEFAULT_RETENSI_HARI, updated_by: 'sistem', updated_at: null }
        }
        const cek = validasiRetensiHari(rows[0].sv_nilai)
        return {
            hari: cek.ok ? cek.hari : DEFAULT_RETENSI_HARI,
            updated_by: rows[0].sv_updated_by || 'sistem',
            updated_at: rows[0].sv_updated_at || null,
        }
    } catch {
        return { hari: DEFAULT_RETENSI_HARI, updated_by: 'sistem', updated_at: null }
    }
}

let terakhirBersihMs = 0

/** Bersihkan BLOB foto login yang melewati masa retensi (non-blocking, maks 1x/jam). */
export async function bersihkanFotoKedaluwarsa(paksa = false) {
    const sekarang = Date.now()
    if (!paksa && sekarang - terakhirBersihMs < 60 * 60 * 1000) return 0
    terakhirBersihMs = sekarang
    try {
        const { hari } = await bacaRetensiHari(pool)
        const [res] = await pool.query(
            `UPDATE tlogin_verifikasi
             SET lv_foto_blob = NULL,
                 lv_foto_mime = NULL,
                 lv_foto_ukuran = NULL,
                 lv_status = 'foto_dihapus',
                 lv_foto_dihapus_pada = NOW(),
                 lv_foto_dihapus_oleh = 'sistem_retensi'
             WHERE lv_foto_blob IS NOT NULL
               AND lv_waktu_login < DATE_SUB(NOW(), INTERVAL ? DAY)`,
            [hari]
        )
        return Number(res.affectedRows || 0)
    } catch (err) {
        console.warn('Gagal membersihkan foto login kedaluwarsa:', err.message)
        return 0
    }
}

setInterval(() => { void bersihkanFotoKedaluwarsa(true) }, 6 * 60 * 60 * 1000).unref()

const STATUS_LABEL_SQL = `CASE lv.lv_status
    WHEN 'ada_foto' THEN 'Ada Foto'
    WHEN 'dilewati_tanpa_kamera' THEN 'Dilewati (Tanpa Kamera)'
    WHEN 'dilewati_izin_ditolak' THEN 'Dilewati (Izin Ditolak)'
    WHEN 'dilewati_pengguna' THEN 'Dilewati Pengguna'
    WHEN 'foto_dihapus' THEN 'Foto Dihapus'
    ELSE lv.lv_status
END`

const DEPARTEMEN_SQL = "COALESCE(NULLIF(d.dep_nama, ''), k.kar_dep_kode, '')"
const JML_PENGAJUAN_SQL =
    '((SELECT COUNT(*) FROM tpengajuan_ijin pi WHERE pi.pj_login_verifikasi_id = lv.lv_id) + (SELECT COUNT(*) FROM tpengajuan_lembur pl WHERE pl.pl_login_verifikasi_id = lv.lv_id))'

const COLUMNS = {
    Id: 'lv.lv_id',
    Waktu_Login: 'lv.lv_waktu_login',
    Nik: 'lv.lv_nik',
    Nama: "COALESCE(k.kar_nama, '')",
    Pabrik: "COALESCE(k.kar_pab_kode, '')",
    Departemen: DEPARTEMEN_SQL,
    Status: 'lv.lv_status',
    Status_Label: STATUS_LABEL_SQL,
    Jml_Pengajuan: JML_PENGAJUAN_SQL,
    Keterangan: "COALESCE(lv.lv_alasan_lewati, '')",
    Ip: "COALESCE(lv.lv_ip, '')",
    Dihapus_Oleh: "COALESCE(lv.lv_foto_dihapus_oleh, '')",
}

const FILTER_OPTS = {
    stringColumns: new Set(['Nik', 'Nama', 'Pabrik', 'Departemen', 'Status', 'Status_Label', 'Keterangan', 'Ip', 'Dihapus_Oleh']),
    numberColumns: new Set(['Id', 'Jml_Pengajuan']),
}

/** GET /laporan/foto-login — Daftar log verifikasi login SIP (tanpa BLOB). */
export const getFotoLoginList = async (req, res, next) => {
    try {
        void bersihkanFotoKedaluwarsa()

        const page = Math.max(1, parseInt(req.query.page, 10) || 1)
        const perPage = Math.min(200, parseInt(req.query.per_page, 10) || 25)
        const offset = (page - 1) * perPage
        const awal = String(req.query.start_date || '').slice(0, 10)
        const akhir = String(req.query.end_date || '').slice(0, 10)
        const search = String(req.query.search || '').trim()

        let where = ' WHERE 1 = 1'
        const params = []
        if (awal && akhir) {
            where += ' AND DATE(lv.lv_waktu_login) BETWEEN ? AND ?'
            params.push(awal, akhir)
        } else if (awal) {
            where += ' AND DATE(lv.lv_waktu_login) >= ?'
            params.push(awal)
        } else if (akhir) {
            where += ' AND DATE(lv.lv_waktu_login) <= ?'
            params.push(akhir)
        }
        if (search) {
            where += ' AND (lv.lv_nik LIKE ? OR k.kar_nama LIKE ? OR k.kar_pab_kode LIKE ? OR d.dep_nama LIKE ? OR lv.lv_alasan_lewati LIKE ? OR lv.lv_ip LIKE ?)'
            params.push(...Array(6).fill(`%${search}%`))
        }

        const from = `FROM tlogin_verifikasi lv
            LEFT JOIN tkaryawan k ON k.kar_Nik = lv.lv_nik
            LEFT JOIN tdepartemen d ON d.dep_kode = k.kar_dep_kode`

        const distinctAlias = String(req.query.distinct || '')
        if (distinctAlias && COLUMNS[distinctAlias]) {
            const dcol = COLUMNS[distinctAlias]
            const scoped = applyAllColumnFilters(where, params, req.query, COLUMNS, distinctAlias, FILTER_OPTS)
            const [drows] = await pool.query(
                `SELECT DISTINCT ${dcol} AS value ${from}${scoped.clause} ORDER BY value`,
                scoped.params
            )
            return success(res, drows.map((r) => r.value))
        }

        const filtered = applyAllColumnFilters(where, params, req.query, COLUMNS, null, FILTER_OPTS)
        const orderBy = buildOrderBy(req.query, COLUMNS, 'ORDER BY lv.lv_waktu_login DESC, lv.lv_id DESC')

        const [[cnt], [rows]] = await Promise.all([
            pool.query(`SELECT COUNT(*) AS total ${from}${filtered.clause}`, filtered.params),
            pool.query(
                `SELECT lv.lv_id AS Id,
                        DATE_FORMAT(lv.lv_waktu_login, '%Y-%m-%d %H:%i:%s') AS Waktu_Login,
                        lv.lv_nik AS Nik,
                        COALESCE(k.kar_nama, '') AS Nama,
                        COALESCE(k.kar_pab_kode, '') AS Pabrik,
                        ${DEPARTEMEN_SQL} AS Departemen,
                        lv.lv_status AS Status,
                        ${STATUS_LABEL_SQL} AS Status_Label,
                        (lv.lv_foto_blob IS NOT NULL) AS Ada_Foto,
                        lv.lv_foto_ukuran AS Ukuran_Foto,
                        ${JML_PENGAJUAN_SQL} AS Jml_Pengajuan,
                        COALESCE(lv.lv_alasan_lewati, '') AS Keterangan,
                        DATE_FORMAT(lv.lv_consent_pada, '%Y-%m-%d %H:%i:%s') AS Consent_Pada,
                        DATE_FORMAT(lv.lv_foto_dihapus_pada, '%Y-%m-%d %H:%i:%s') AS Dihapus_Pada,
                        COALESCE(lv.lv_foto_dihapus_oleh, '') AS Dihapus_Oleh,
                        COALESCE(lv.lv_ip, '') AS Ip,
                        COALESCE(lv.lv_user_agent, '') AS Perangkat
                 ${from}${filtered.clause}
                 ${orderBy}
                 LIMIT ? OFFSET ?`,
                [...filtered.params, perPage, offset]
            ),
        ])

        const total = Number(cnt[0]?.total || 0)
        for (const r of rows) {
            r.Ada_Foto = Number(r.Ada_Foto) === 1
            r.Jml_Pengajuan = Number(r.Jml_Pengajuan || 0)
        }

        return paginated(res, rows, {
            page,
            per_page: perPage,
            total,
            last_page: Math.max(1, Math.ceil(total / perPage)),
        })
    } catch (err) {
        next(err)
    }
}

/** GET /laporan/foto-login/pengaturan — Baca retensi & ringkasan penyimpanan foto. */
export const getPengaturanFotoLogin = async (_req, res, next) => {
    try {
        const setting = await bacaRetensiHari(pool)
        const [statRows] = await pool.query(
            `SELECT COUNT(*) AS total_log,
                    SUM(CASE WHEN lv_foto_blob IS NOT NULL THEN 1 ELSE 0 END) AS total_dengan_foto,
                    COALESCE(SUM(CASE WHEN lv_foto_blob IS NOT NULL THEN lv_foto_ukuran ELSE 0 END), 0) AS total_ukuran_bytes,
                    SUM(CASE WHEN lv_foto_blob IS NOT NULL AND lv_waktu_login < DATE_SUB(NOW(), INTERVAL ? DAY) THEN 1 ELSE 0 END) AS foto_lewat_retensi,
                    SUM(CASE WHEN lv_waktu_login < DATE_SUB(NOW(), INTERVAL 365 DAY) THEN 1 ELSE 0 END) AS log_lewat_365
             FROM tlogin_verifikasi`,
            [setting.hari]
        )
        const [auditRows] = await pool.query(
            `SELECT sv_nilai, sv_updated_by, DATE_FORMAT(sv_updated_at, '%Y-%m-%d %H:%i:%s') AS sv_updated_at
             FROM tsetting_verifikasi WHERE sv_kunci = ? LIMIT 1`,
            [KUNCI_AUDIT_HAPUS_LOG]
        )
        const s = statRows[0] || {}
        const audit = auditRows[0] || null
        success(res, {
            retensi_hari: setting.hari,
            min_retensi_hari: MIN_RETENSI_HARI,
            max_retensi_hari: MAX_RETENSI_HARI,
            updated_by: setting.updated_by,
            updated_at: setting.updated_at,
            total_log: Number(s.total_log || 0),
            total_dengan_foto: Number(s.total_dengan_foto || 0),
            total_ukuran_bytes: Number(s.total_ukuran_bytes || 0),
            foto_lewat_retensi: Number(s.foto_lewat_retensi || 0),
            log_lewat_365: Number(s.log_lewat_365 || 0),
            log_hapus_terakhir: audit
                ? { info: audit.sv_nilai, oleh: audit.sv_updated_by, pada: audit.sv_updated_at }
                : null,
        })
    } catch (err) {
        next(err)
    }
}

/** PUT /laporan/foto-login/pengaturan — Ubah masa retensi foto (hari). */
export const updatePengaturanFotoLogin = async (req, res, next) => {
    try {
        const cek = validasiRetensiHari(req.body?.retensi_hari)
        if (!cek.ok) return error(res, cek.pesan, 400)

        const oleh = String(req.user?.user || 'HRD').trim().slice(0, 30)
        await pool.query(
            `INSERT INTO tsetting_verifikasi (sv_kunci, sv_nilai, sv_updated_by, sv_updated_at)
             VALUES (?, ?, ?, NOW())
             ON DUPLICATE KEY UPDATE
               sv_nilai = VALUES(sv_nilai),
               sv_updated_by = VALUES(sv_updated_by),
               sv_updated_at = NOW()`,
            [KUNCI_RETENSI_HARI, String(cek.hari), oleh]
        )

        success(
            res,
            { retensi_hari: cek.hari, updated_by: oleh },
            `Masa simpan foto login diperbarui menjadi ${cek.hari} hari`
        )
    } catch (err) {
        next(err)
    }
}

/** GET /laporan/foto-login/:id/foto — Stream BLOB foto wajah (private, no-store). */
export const getFotoLoginBlob = async (req, res, next) => {
    try {
        const id = parseInt(req.params.id, 10)
        if (!id || id <= 0) return error(res, 'ID verifikasi tidak valid', 400)

        const [rows] = await pool.query(
            'SELECT lv_id, lv_nik, lv_foto_blob, lv_foto_mime FROM tlogin_verifikasi WHERE lv_id = ? LIMIT 1',
            [id]
        )
        if (!rows.length) return error(res, 'Data verifikasi login tidak ditemukan', 404)
        const r = rows[0]
        if (!r.lv_foto_blob) return error(res, 'Foto tidak tersedia atau sudah dibersihkan', 404)

        res.setHeader('Content-Type', r.lv_foto_mime || 'image/jpeg')
        res.setHeader('Content-Disposition', `inline; filename="foto-login-${r.lv_id}.jpg"`)
        res.setHeader('Content-Length', String(r.lv_foto_blob.length))
        res.setHeader('Cache-Control', 'private, no-store')
        return res.end(r.lv_foto_blob)
    } catch (err) {
        next(err)
    }
}

/** DELETE /laporan/foto-login/:id/foto — Hapus BLOB foto 1 baris (jejak audit tetap utuh). */
export const hapusSatuFotoLogin = async (req, res, next) => {
    try {
        const id = parseInt(req.params.id, 10)
        if (!id || id <= 0) return error(res, 'ID verifikasi tidak valid', 400)
        const oleh = String(req.user?.user || 'HRD').trim().slice(0, 30)

        const [upd] = await pool.query(
            `UPDATE tlogin_verifikasi
             SET lv_foto_blob = NULL,
                 lv_foto_mime = NULL,
                 lv_foto_ukuran = NULL,
                 lv_status = 'foto_dihapus',
                 lv_foto_dihapus_pada = NOW(),
                 lv_foto_dihapus_oleh = ?
             WHERE lv_id = ? AND lv_foto_blob IS NOT NULL`,
            [oleh, id]
        )
        if (upd.affectedRows === 0) {
            return error(res, 'Foto tidak ditemukan atau sudah dihapus sebelumnya', 404)
        }
        success(res, { id, terhapus: 1 }, 'Foto login berhasil dihapus')
    } catch (err) {
        next(err)
    }
}

/**
 * POST /laporan/foto-login/hapus-foto-massal
 * Body:
 *   - { ids: number[] }  -> hapus foto pada baris terpilih
 *   - { lebih_lama_dari_hari: number } -> hapus semua foto yang lebih lama dari N hari (0 = semua foto)
 */
export const hapusFotoLoginMassal = async (req, res, next) => {
    try {
        const oleh = String(req.user?.user || 'HRD').trim().slice(0, 30)
        const b = req.body || {}

        if (Array.isArray(b.ids) && b.ids.length > 0) {
            const ids = [...new Set(b.ids.map((x) => parseInt(x, 10)).filter((n) => n > 0))]
            if (!ids.length) return error(res, 'Pilih minimal satu data foto', 400)
            const ph = ids.map(() => '?').join(',')
            const [upd] = await pool.query(
                `UPDATE tlogin_verifikasi
                 SET lv_foto_blob = NULL,
                     lv_foto_mime = NULL,
                     lv_foto_ukuran = NULL,
                     lv_status = 'foto_dihapus',
                     lv_foto_dihapus_pada = NOW(),
                     lv_foto_dihapus_oleh = ?
                 WHERE lv_id IN (${ph}) AND lv_foto_blob IS NOT NULL`,
                [oleh, ...ids]
            )
            return success(
                res,
                { terhapus: Number(upd.affectedRows || 0) },
                `${upd.affectedRows || 0} foto login berhasil dihapus`
            )
        }

        if (b.lebih_lama_dari_hari !== undefined && b.lebih_lama_dari_hari !== null && b.lebih_lama_dari_hari !== '') {
            const hari = parseInt(String(b.lebih_lama_dari_hari), 10)
            if (!Number.isInteger(hari) || hari < 0 || hari > 3650) {
                return error(res, 'Jumlah hari tidak valid (0–3650)', 400)
            }
            const whereWaktu = hari === 0 ? '' : ' AND lv_waktu_login < DATE_SUB(NOW(), INTERVAL ? DAY)'
            const params = hari === 0 ? [oleh] : [oleh, hari]
            const [upd] = await pool.query(
                `UPDATE tlogin_verifikasi
                 SET lv_foto_blob = NULL,
                     lv_foto_mime = NULL,
                     lv_foto_ukuran = NULL,
                     lv_status = 'foto_dihapus',
                     lv_foto_dihapus_pada = NOW(),
                     lv_foto_dihapus_oleh = ?
                 WHERE lv_foto_blob IS NOT NULL${whereWaktu}`,
                params
            )
            const label = hari === 0 ? 'semua foto tersimpan' : `foto lebih lama dari ${hari} hari`
            return success(
                res,
                { terhapus: Number(upd.affectedRows || 0), hari },
                `${upd.affectedRows || 0} foto dibersihkan (${label})`
            )
        }

        return error(res, 'Tentukan daftar ID foto atau batas hari pembersihan', 400)
    } catch (err) {
        next(err)
    }
}

/**
 * POST /laporan/foto-login/hapus-log-lama
 * Hapus permanen baris log verifikasi login yang lebih lama dari minimal 365 hari (1 tahun).
 */
export const hapusLogLama = async (req, res, next) => {
    try {
        const hari = parseInt(String(req.body?.lebih_lama_dari_hari ?? 365), 10)
        if (!Number.isInteger(hari) || hari < 365 || hari > 3650) {
            return error(res, 'Pembersihan log hanya diizinkan untuk data lebih lama dari 365 hari (1 tahun).', 400)
        }
        const oleh = String(req.user?.user || 'HRD').trim().slice(0, 30)
        const [del] = await pool.query(
            'DELETE FROM tlogin_verifikasi WHERE lv_waktu_login < DATE_SUB(NOW(), INTERVAL ? DAY)',
            [hari]
        )
        const terhapus = Number(del.affectedRows || 0)
        if (terhapus > 0) {
            await pool.query(
                `INSERT INTO tsetting_verifikasi (sv_kunci, sv_nilai, sv_updated_by, sv_updated_at)
                 VALUES (?, ?, ?, NOW())
                 ON DUPLICATE KEY UPDATE
                   sv_nilai = VALUES(sv_nilai),
                   sv_updated_by = VALUES(sv_updated_by),
                   sv_updated_at = NOW()`,
                [KUNCI_AUDIT_HAPUS_LOG, `${terhapus} baris (> ${hari} hari)`, oleh]
            )
        }
        success(
            res,
            { terhapus, hari },
            terhapus > 0
                ? `${terhapus} baris log login lebih lama dari ${hari} hari berhasil dibersihkan`
                : `Tidak ada log login yang lebih lama dari ${hari} hari`
        )
    } catch (err) {
        next(err)
    }
}

/* ── Panduan & Video Tutorial SIP (`tpanduan_sip`) ────────────────────────── */

export const KUNCI_PANDUAN = new Set(['video_tutorial', 'user_manual'])
export const MAX_PDF_BYTES = 10 * 1024 * 1024

const JUDUL_DEFAULT_PANDUAN = {
    video_tutorial: 'Video Tutorial SIP',
    user_manual: 'User Manual SIP',
}

export function validasiUrlPanduan(raw) {
    const teks = String(raw ?? '').trim()
    if (!teks) return { ok: true, url: '' }
    if (teks.length > 500) return { ok: false, pesan: 'URL maksimal 500 karakter.' }
    try {
        const u = new URL(teks)
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            return { ok: false, pesan: 'URL harus diawali http:// atau https://' }
        }
        return { ok: true, url: u.toString() }
    } catch {
        return { ok: false, pesan: 'Format URL tidak valid (contoh: https://drive.google.com/...)' }
    }
}

export function isPdfBuffer(buf) {
    return (
        Buffer.isBuffer(buf) &&
        buf.length >= 5 &&
        buf[0] === 0x25 &&
        buf[1] === 0x50 &&
        buf[2] === 0x44 &&
        buf[3] === 0x46 &&
        buf[4] === 0x2d
    )
}

function formatPanduanRow(kunci, row) {
    if (!row) {
        return {
            kunci,
            judul: JUDUL_DEFAULT_PANDUAN[kunci] || kunci,
            tersedia: false,
            tipe: 'link',
            url: null,
            file_nama: null,
            file_ukuran: null,
            updated_by: null,
            updated_at: null,
        }
    }
    const tipe = row.pd_tipe === 'pdf' ? 'pdf' : 'link'
    const adaPdf = tipe === 'pdf' && Number(row.ada_blob) === 1
    const adaLink = tipe === 'link' && Boolean(String(row.pd_url || '').trim())
    return {
        kunci,
        judul: row.pd_judul || JUDUL_DEFAULT_PANDUAN[kunci] || kunci,
        tersedia: adaPdf || adaLink,
        tipe,
        url: adaLink ? row.pd_url : null,
        file_nama: adaPdf ? row.pd_file_nama || `${kunci}.pdf` : null,
        file_ukuran: adaPdf ? Number(row.pd_file_ukuran || 0) : null,
        pdf_url: adaPdf ? `/laporan/foto-login/panduan/${kunci}/file` : null,
        updated_by: row.pd_updated_by || null,
        updated_at: row.pd_updated_at || null,
    }
}

/** GET /laporan/foto-login/panduan — Ambil konfigurasi Video Tutorial & User Manual SIP. */
export const getPanduanSip = async (_req, res, next) => {
    try {
        const [rows] = await pool.query(
            `SELECT pd_kunci, pd_judul, pd_tipe, pd_url, pd_file_nama, pd_file_ukuran,
                    (pd_file_blob IS NOT NULL) AS ada_blob,
                    pd_updated_by,
                    DATE_FORMAT(pd_updated_at, '%Y-%m-%d %H:%i:%s') AS pd_updated_at
             FROM tpanduan_sip
             WHERE pd_kunci IN ('video_tutorial', 'user_manual')`
        )
        const peta = new Map(rows.map((r) => [String(r.pd_kunci), r]))
        success(res, {
            video_tutorial: formatPanduanRow('video_tutorial', peta.get('video_tutorial')),
            user_manual: formatPanduanRow('user_manual', peta.get('user_manual')),
        })
    } catch (err) {
        if (err?.code === 'ER_NO_SUCH_TABLE') {
            return success(res, {
                video_tutorial: formatPanduanRow('video_tutorial', null),
                user_manual: formatPanduanRow('user_manual', null),
            })
        }
        next(err)
    }
}

/** PUT /laporan/foto-login/panduan/:kunci — Simpan link atau unggah PDF panduan. */
export const savePanduanSip = async (req, res, next) => {
    try {
        const kunci = String(req.params.kunci || '').trim()
        if (!KUNCI_PANDUAN.has(kunci)) {
            return error(res, 'Kunci panduan harus video_tutorial atau user_manual', 400)
        }
        const oleh = String(req.user?.user || 'HRD').trim().slice(0, 30)
        const tipe = String(req.body?.tipe || (req.file ? 'pdf' : 'link')).toLowerCase().trim()
        const judul = String(req.body?.judul || JUDUL_DEFAULT_PANDUAN[kunci]).trim().slice(0, 100) || JUDUL_DEFAULT_PANDUAN[kunci]

        if (tipe === 'pdf') {
            if (kunci !== 'user_manual') {
                return error(res, 'Unggah PDF hanya untuk User Manual; Video Tutorial menggunakan tautan URL.', 400)
            }
            if (!req.file || !req.file.buffer?.length) {
                return error(res, 'File PDF wajib dipilih', 400)
            }
            if (req.file.size > MAX_PDF_BYTES) {
                return error(res, 'Ukuran file PDF maksimal 10 MB', 400)
            }
            if (!isPdfBuffer(req.file.buffer)) {
                return error(res, 'File harus berupa dokumen PDF yang valid (.pdf)', 400)
            }
            const namaFile = String(req.file.originalname || 'user-manual-sip.pdf').slice(0, 255)
            await pool.query(
                `INSERT INTO tpanduan_sip
                    (pd_kunci, pd_judul, pd_tipe, pd_url, pd_file_nama, pd_file_mime, pd_file_ukuran, pd_file_blob, pd_updated_by, pd_updated_at)
                 VALUES (?, ?, 'pdf', NULL, ?, 'application/pdf', ?, ?, ?, NOW())
                 ON DUPLICATE KEY UPDATE
                    pd_judul = VALUES(pd_judul),
                    pd_tipe = 'pdf',
                    pd_url = NULL,
                    pd_file_nama = VALUES(pd_file_nama),
                    pd_file_mime = 'application/pdf',
                    pd_file_ukuran = VALUES(pd_file_ukuran),
                    pd_file_blob = VALUES(pd_file_blob),
                    pd_updated_by = VALUES(pd_updated_by),
                    pd_updated_at = NOW()`,
                [kunci, judul, namaFile, req.file.size, req.file.buffer, oleh]
            )
            return success(res, { kunci, tipe: 'pdf', file_nama: namaFile }, 'User Manual PDF berhasil disimpan')
        }

        const cekUrl = validasiUrlPanduan(req.body?.url)
        if (!cekUrl.ok) return error(res, cekUrl.pesan, 400)
        if (!cekUrl.url) {
            const [hasil] = await pool.query('DELETE FROM tpanduan_sip WHERE pd_kunci = ?', [kunci])
            if (!hasil.affectedRows) {
                return error(res, 'Masukkan tautan terlebih dahulu', 400)
            }
            return success(res, { kunci, tersedia: false }, 'Tautan panduan dihapus')
        }

        await pool.query(
            `INSERT INTO tpanduan_sip
                (pd_kunci, pd_judul, pd_tipe, pd_url, pd_file_nama, pd_file_mime, pd_file_ukuran, pd_file_blob, pd_updated_by, pd_updated_at)
             VALUES (?, ?, 'link', ?, NULL, NULL, NULL, NULL, ?, NOW())
             ON DUPLICATE KEY UPDATE
                pd_judul = VALUES(pd_judul),
                pd_tipe = 'link',
                pd_url = VALUES(pd_url),
                pd_file_nama = NULL,
                pd_file_mime = NULL,
                pd_file_ukuran = NULL,
                pd_file_blob = NULL,
                pd_updated_by = VALUES(pd_updated_by),
                pd_updated_at = NOW()`,
            [kunci, judul, cekUrl.url, oleh]
        )
        return success(res, { kunci, tipe: 'link', url: cekUrl.url }, `${judul} berhasil disimpan`)
    } catch (err) {
        next(err)
    }
}

/** DELETE /laporan/foto-login/panduan/:kunci — Hapus panduan/tutorial dari database. */
export const deletePanduanSip = async (req, res, next) => {
    try {
        const kunci = String(req.params.kunci || '').trim()
        if (!KUNCI_PANDUAN.has(kunci)) return error(res, 'Kunci panduan tidak valid', 400)
        await pool.query('DELETE FROM tpanduan_sip WHERE pd_kunci = ?', [kunci])
        success(res, { kunci, tersedia: false }, 'Panduan berhasil dihapus')
    } catch (err) {
        next(err)
    }
}

/** GET /laporan/foto-login/panduan/:kunci/file — Stream PDF User Manual (inline). */
export const getPanduanSipFile = async (req, res, next) => {
    try {
        const kunci = String(req.params.kunci || '').trim()
        if (!KUNCI_PANDUAN.has(kunci)) return error(res, 'Kunci panduan tidak valid', 400)
        const [rows] = await pool.query(
            'SELECT pd_file_nama, pd_file_mime, pd_file_blob FROM tpanduan_sip WHERE pd_kunci = ? AND pd_tipe = ? LIMIT 1',
            [kunci, 'pdf']
        )
        if (!rows.length || !rows[0].pd_file_blob) {
            return error(res, 'File PDF tidak ditemukan', 404)
        }
        const f = rows[0]
        const rawMode = String(req.query?.raw || '') === '1'
        if (rawMode) {
            // Mode viewer canvas (PDF.js): kirim octet-stream tanpa Content-Disposition agar tidak dibajak IDM/download manager desktop.
            res.setHeader('Content-Type', 'application/octet-stream')
        } else {
            const nama = String(f.pd_file_nama || 'user-manual-sip.pdf').replace(/["\\]/g, '')
            res.setHeader('Content-Type', f.pd_file_mime || 'application/pdf')
            res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(nama)}"`)
        }
        res.setHeader('Content-Length', String(f.pd_file_blob.length))
        res.setHeader('Cache-Control', 'private, no-cache')
        return res.end(f.pd_file_blob)
    } catch (err) {
        next(err)
    }
}
