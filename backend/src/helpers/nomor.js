import pool from '../config/database.js'

/**
 * Pembuat nomor dokumen — meniru algoritma Delphi HRD agar nomor yang dibuat
 * oleh aplikasi web tidak bentrok dengan nomor yang sudah dibuat aplikasi Delphi.
 *
 * Dua pola yang dipakai program Delphi:
 *
 *  1. Pola "prefix.yyyymm.urut4"  (contoh: IJN.202301.0001, KEL.202609.0015)
 *     Delphi: select max(right(kolom,4)) from tabel where kolom like 'PRE.YYYYMM.%'
 *
 *  2. Pola "urut3/HRD/.../MM/YY"  (contoh: 131/HRD/PKAR/09/2026)
 *     Delphi: select max(left(kolom,3)) from tabel where year(tanggal)=YYYY
 */

const pad = (n, len) => String(n).padStart(len, '0')

/** yyyymm dari tanggal (default hari ini) */
export function yyyymm(dateStr) {
    const d = dateStr ? new Date(dateStr) : new Date()
    return `${d.getFullYear()}${pad(d.getMonth() + 1, 2)}`
}

/** mm / yy / yyyy dari tanggal */
export function mm(dateStr) {
    const d = dateStr ? new Date(dateStr) : new Date()
    return pad(d.getMonth() + 1, 2)
}
export function yy(dateStr) {
    const d = dateStr ? new Date(dateStr) : new Date()
    return pad(d.getFullYear() % 100, 2)
}
export function yyyy(dateStr) {
    const d = dateStr ? new Date(dateStr) : new Date()
    return String(d.getFullYear())
}

/**
 * Nomor berpola "PREFIX.yyyymm.urut" — increment per bulan.
 * @param {{ table: string, column: string, prefix: string }} opt
 * @param {string} [tanggal] tanggal acuan (default hari ini)
 * @returns {Promise<string>} mis. "IJN.202301.0002"
 */
export async function nomorBulanan({ table, column, prefix }, tanggal) {
    const per = yyyymm(tanggal)
    const like = `${prefix}.${per}.%`
    const [rows] = await pool.query(
        `SELECT MAX(RIGHT(\`${column}\`, 4)) AS m FROM \`${table}\` WHERE \`${column}\` LIKE ?`,
        [like]
    )
    const maxVal = rows[0]?.m ? parseInt(rows[0].m, 10) : 0
    return `${prefix}.${per}.${pad(maxVal + 1, 4)}`
}

/**
 * Nomor berpola "urut/HRD/.../MM/YY" — increment per tahun.
 * @param {{ table: string, column: string, dateColumn: string, template: string }} opt
 *   template memakai token {seq} {mm} {yy} {yyyy} contoh: '{seq}/HRD/PKAR/{mm}/{yyyy}'
 * @param {string} [tanggal]
 */
export async function nomorTahunan({ table, column, dateColumn, template }, tanggal) {
    const th = yyyy(tanggal)
    const [rows] = await pool.query(
        `SELECT MAX(LEFT(\`${column}\`, 3)) AS m FROM \`${table}\` WHERE YEAR(\`${dateColumn}\`) = ?`,
        [th]
    )
    const maxVal = rows[0]?.m ? parseInt(rows[0].m, 10) : 0
    return template
        .replace('{seq}', pad(maxVal + 1, 3))
        .replace('{mm}', mm(tanggal))
        .replace('{yy}', yy(tanggal))
        .replace('{yyyy}', th)
}

/**
 * 2 digit numerik awalan NIK dari kode pabrik: hanya ambil angka (0-9) lalu pad 0.
 * Contoh: "P01" -> "01", "SL1" -> "01", "P042" -> "04", "K13" -> "13", "HO"/"KBD" -> "00".
 */
export function prefixPabrikNik(pabKode) {
    return String(pabKode || '').replace(/\D/g, '').slice(0, 2).padStart(2, '0')
}

/**
 * NIK karyawan: 2 digit kode pabrik + mmyy + 4 digit urut (meniru Delphi).
 * @param {string} pabKode kode pabrik, mis. "P01", "HO", "SL1"
 */
export async function nomorNik(pabKode, tanggal) {
    const [rows] = await pool.query('SELECT MAX(RIGHT(kar_Nik, 4)) AS m FROM tkaryawan')
    const maxVal = rows[0]?.m ? parseInt(rows[0].m, 10) : 0
    const d = tanggal ? new Date(tanggal) : new Date()
    const pab = prefixPabrikNik(pabKode)
    const mmyy = `${pad(d.getMonth() + 1, 2)}${yy(tanggal)}`
    return `${pab}${mmyy}${pad(maxVal + 1, 4)}`
}

/** Kode absensi (numerik, unik, dipakai mesin absensi) */
export async function nomorKodeAbsensi() {
    const [rows] = await pool.query('SELECT MAX(FLOOR(kar_kode_absensi)) AS m FROM tkaryawan')
    const maxVal = rows[0]?.m ? parseInt(rows[0].m, 10) : 0
    return String(maxVal + 1)
}

/**
 * Kunci eksklusif tingkat seri (MariaDB/MySQL GET_LOCK) agar penerbitan nomor
 * dokumen (`IJN.` / `LEM.`) tidak bentrok antar Approval HRD, form manual HRIS,
 * maupun proses otomatis.
 *
 * Callback `fn` WAJIB menjalankan `beginTransaction()`, `commit()`, dan
 * `rollback()` di dalamnya supaya `RELEASE_LOCK` selalu dieksekusi SESUDAH
 * transaksi selesai (aman terhadap snapshot InnoDB REPEATABLE READ).
 */
export async function denganKunciNomor(conn, seri, fn, timeoutDetik = 15) {
    const kunci = `hrd2:nomor:${String(seri || '').replace(/\.$/, '').toUpperCase()}`
    let terkunci = false
    try {
        const [rows] = await conn.query('SELECT GET_LOCK(?, ?) AS ok', [kunci, timeoutDetik])
        if (Number(rows?.[0]?.ok) !== 1) {
            const err = new Error('Server sedang sibuk menerbitkan nomor dokumen, silakan coba lagi.')
            err.statusCode = 503
            throw err
        }
        terkunci = true
    } catch (err) {
        // Unit test SQLite in-memory tidak memiliki fungsi GET_LOCK.
        if (!String(err?.message || '').includes('no such function')) throw err
    }

    try {
        return await fn()
    } finally {
        if (terkunci) {
            await conn.query('SELECT RELEASE_LOCK(?)', [kunci]).catch(() => {})
        }
    }
}

/**
 * Nomor dokumen bulanan berikutnya (`IJN.YYYYMM.NNNN` / `LEM.YYYYMM.NNNN`)
 * langsung dari `tijin` / `tlembur_hdr`. Panggil di dalam `denganKunciNomor`
 * & transaksi aktif pada koneksi yang sama.
 */
export async function nomorDokumenBerikut(conn, nomorDok, tanggal) {
    const pfxBase = String(nomorDok || '').endsWith('.') ? String(nomorDok) : `${nomorDok}.`
    const per = String(tanggal || '').slice(0, 7).replace('-', '')
    const prefix = `${pfxBase}${per}.`
    const tabel = pfxBase === 'IJN.' ? 'tijin' : 'tlembur_hdr'
    const kolom = pfxBase === 'IJN.' ? 'ij_nomor' : 'lem_nomor'
    const [rows] = await conn.query(
        `SELECT MAX(RIGHT(\`${kolom}\`, 4)) AS m FROM \`${tabel}\` WHERE \`${kolom}\` LIKE ?`,
        [`${prefix}%`]
    )
    const m = rows[0]?.m ? parseInt(rows[0].m, 10) : 0
    const berikut = (Number.isFinite(m) ? m : 0) + 1
    if (berikut > 9999) {
        const err = new Error(`Nomor ${prefix} sudah habis (maks 9999)`)
        err.statusCode = 500
        throw err
    }
    return `${prefix}${pad(berikut, 4)}`
}