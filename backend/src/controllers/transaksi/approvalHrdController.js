import { success, error } from '../../helpers/response.js'
import pool from '../../config/database.js'
import { denganKunciNomor } from '../../helpers/nomor.js'
import { normalisasiAlasanTolak } from '../../helpers/approvalHrdConfig.js'
import { prosesHrd, ubahPengajuanHrd, hapusPengajuanHrd } from '../../services/transaksi/approvalHrdService.js'

const JENIS = new Set(['ijin', 'lembur'])
const AKSI = new Set(['setuju', 'tolak'])
const PESAN_500_AMAN = 'Gagal memproses approval HRD. Silakan coba lagi atau periksa data.'

/**
 * Controller lokal HRD Approval (langsung ke DB hrd2 via `prosesHrd`).
 *
 * Aturan penting:
 * - Identitas pelaku HANYA dari JWT terverifikasi (`req.user.user`).
 *   Nilai `by` dari body browser diabaikan.
 * - Satu koneksi + satu transaksi untuk seluruh proses service.
 * - Commit hanya setelah service sukses; rollback pada error; release selalu.
 * - Error 400/404/409 dikembalikan apa adanya (pesan bisnis aman).
 * - Error 500/internal dipetakan ke pesan generik aman.
 */
export const prosesApprovalHrdLokal = async (req, res) => {
    const jenis = String(req.params.jenis || '').toLowerCase()
    const tiket = String(req.params.tiket || '').trim()
    const aksi = String(req.body?.aksi || '').toLowerCase()
    const catatan = String(req.body?.catatan ?? '').slice(0, 200)
    const alasan = req.body?.alasan ?? null
    const keterangan = req.body?.keterangan
    const niks = Array.isArray(req.body?.niks) ? req.body.niks : undefined

    // Identitas HANYA dari JWT terverifikasi — jangan pernah dari body browser.
    const oleh = String(req.user?.user || '').trim()
    if (!oleh) return error(res, 'Sesi tidak valid', 401)

    if (!JENIS.has(jenis)) return error(res, 'Jenis harus ijin atau lembur', 400)
    if (!tiket) return error(res, 'Tiket wajib diisi', 400)
    if (!AKSI.has(aksi)) return error(res, "Aksi harus 'setuju' atau 'tolak'", 400)

    const conn = await pool.getConnection()
    try {
        const jalankanTransaksi = async () => {
            await conn.beginTransaction()
            try {
                const resProses = await prosesHrd(conn, {
                    jenis,
                    tiket,
                    aksi,
                    alasan: aksi === 'tolak' ? alasan : null,
                    catatan,
                    keterangan,
                    by: 'HRD',
                    ...(niks ? { niks } : {}),
                    ...(req.body && Object.prototype.hasOwnProperty.call(req.body, 'expected_diedit_pada')
                        ? { expected_diedit_pada: req.body.expected_diedit_pada }
                        : {}),
                    ...(req.body && Object.prototype.hasOwnProperty.call(req.body, 'expected_hrd_ubah_pada')
                        ? { expected_hrd_ubah_pada: req.body.expected_hrd_ubah_pada }
                        : {}),
                })
                await conn.commit()
                return resProses
            } catch (txErr) {
                await conn.rollback().catch(() => {})
                throw txErr
            }
        }

        // Aksi 'setuju' dan tolak izin 'Melewati Jam' (otomatis terbit Alpha IJN.) menerbitkan nomor baru -> kunci seri
        const perluKunciNomor =
            aksi === 'setuju' ||
            (aksi === 'tolak' && jenis === 'ijin' && normalisasiAlasanTolak(alasan)?.kode === '2')
        const hasil = perluKunciNomor
            ? await denganKunciNomor(conn, jenis === 'ijin' ? 'IJN.' : 'LEM.', jalankanTransaksi)
            : await jalankanTransaksi()

        console.log(
            `[approval-hrd-lokal] tiket=${tiket} jenis=${jenis} aksi=${aksi} oleh=${oleh} status=ok`
        )
        return success(res, hasil, 'Approval berhasil diproses')
    } catch (err) {
        const statusCode = Number(err?.statusCode) || 500
        if ([400, 404, 409, 503].includes(statusCode)) {
            console.warn(
                `[approval-hrd-lokal] tiket=${tiket} jenis=${jenis} aksi=${aksi} oleh=${oleh} status=${statusCode}: ${err.message}`
            )
            return error(res, err.message || 'Permintaan tidak valid', statusCode)
        }

        const mysqlCode = err?.code ? ` mysql=${err.code}` : ''
        const mysqlErrno = err?.errno ? ` errno=${err.errno}` : ''
        console.error(
            `[approval-hrd-lokal] tiket=${tiket} jenis=${jenis} aksi=${aksi} oleh=${oleh} status=500${mysqlCode}${mysqlErrno}`,
            err?.stack || err?.message || err
        )
        return error(res, PESAN_500_AMAN, 500)
    } finally {
        conn.release()
    }
}

/**
 * Hapus / batalkan pengajuan oleh HRD dengan alasan wajib.
 */
export const hapusApprovalHrdLokal = async (req, res) => {
    const jenis = String(req.params.jenis || '').toLowerCase()
    const tiket = String(req.params.tiket || '').trim()
    const alasan = String(req.body?.alasan ?? '').trim()
    const oleh = String(req.user?.user || '').trim()
    if (!oleh) return error(res, 'Sesi tidak valid', 401)
    if (!JENIS.has(jenis)) return error(res, 'Jenis harus ijin atau lembur', 400)
    if (!tiket) return error(res, 'Tiket wajib diisi', 400)
    if (!alasan) return error(res, 'Alasan pembatalan wajib diisi', 400)

    const conn = await pool.getConnection()
    try {
        await conn.beginTransaction()
        const hasil = await hapusPengajuanHrd(conn, { jenis, tiket, alasan, by: 'HRD' })
        await conn.commit()
        console.log(`[approval-hrd-hapus] tiket=${tiket} jenis=${jenis} oleh=${oleh} status=ok`)
        return success(res, hasil, 'Pengajuan berhasil dibatalkan oleh HRD')
    } catch (err) {
        await conn.rollback().catch(() => {})
        const statusCode = Number(err?.statusCode) || 500
        if ([400, 404, 409].includes(statusCode)) {
            return error(res, err.message || 'Permintaan tidak valid', statusCode)
        }
        console.error(`[approval-hrd-hapus] tiket=${tiket} jenis=${jenis} oleh=${oleh} status=500`, err?.message || err)
        return error(res, PESAN_500_AMAN, 500)
    } finally {
        conn.release()
    }
}

/**
 * Verifikasi ulang / ubah jenis & keterangan pengajuan oleh HRD (status menunggu_hrd).
 */
export const ubahApprovalHrdLokal = async (req, res) => {
    const jenis = String(req.params.jenis || '').toLowerCase()
    const tiket = String(req.params.tiket || '').trim()
    const oleh = String(req.user?.user || '').trim()
    if (!oleh) return error(res, 'Sesi tidak valid', 401)
    if (!JENIS.has(jenis)) return error(res, 'Jenis harus ijin atau lembur', 400)
    if (!tiket) return error(res, 'Tiket wajib diisi', 400)

    const conn = await pool.getConnection()
    try {
        await conn.beginTransaction()
        const hasil = await ubahPengajuanHrd(conn, {
            jenis,
            tiket,
            data: req.body || {},
            by: 'HRD',
        })
        await conn.commit()
        console.log(`[approval-hrd-ubah] tiket=${tiket} jenis=${jenis} oleh=${oleh} status=ok`)
        return success(res, hasil, 'Data pengajuan berhasil diperbarui oleh HRD')
    } catch (err) {
        await conn.rollback().catch(() => {})
        const statusCode = Number(err?.statusCode) || 500
        if ([400, 404, 409].includes(statusCode)) {
            return error(res, err.message || 'Permintaan tidak valid', statusCode)
        }
        console.error(`[approval-hrd-ubah] tiket=${tiket} jenis=${jenis} oleh=${oleh} status=500`, err?.stack || err)
        return error(res, 'Gagal memperbarui data pengajuan. Silakan coba lagi.', 500)
    } finally {
        conn.release()
    }
}
