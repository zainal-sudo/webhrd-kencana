/**
 * Deteksi bentrok (overlap) jam lembur untuk NIK + tanggal yang sama.
 * Mendukung lembur lintas tengah malam (jam_akhir <= jam_mulai, mis. 22:00–02:00).
 */

export function keMenit(jam) {
    const s = String(jam || '00:00:00').trim()
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s)
    if (!m) return 0
    return Number(m[1]) * 60 + Number(m[2])
}

export function rentangMenit(jamMulai, jamAkhir) {
    const mulai = keMenit(jamMulai)
    let akhir = keMenit(jamAkhir)
    if (akhir <= mulai) akhir += 1440
    return [mulai, akhir]
}

export function jamBentrok(aMulai, aAkhir, bMulai, bAkhir) {
    const [s1, e1] = rentangMenit(aMulai, aAkhir)
    const [s2, e2] = rentangMenit(bMulai, bAkhir)
    return s1 < e2 && s2 < e1
}

function jamPendek(jam) {
    const s = String(jam || '00:00:00').trim()
    return s.length >= 5 ? s.slice(0, 5) : s
}

function tglDmy(tgl) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(tgl || '').trim())
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(tgl || '')
}

/**
 * Cek bentrok jam lembur untuk daftar baris `{ nik, tanggal, jam_mulai, jam_akhir }`:
 * 1. Antar-baris dalam pengajuan/input yang sama.
 * 2. SPL yang sudah terbit (`tlembur_hdr` + `tlembur_dtl`).
 * 3. Pengajuan lembur yang masih diproses (`tpengajuan_lembur` + `tpengajuan_lembur_dtl`).
 *
 * Mengembalikan `{ pesan }` bila bentrok, atau `null` bila aman.
 */
export async function cekBentrokLembur(conn, baris, opsi = {}) {
    const { kecualiTiket = null, kecualiNomor = null, cekPending = true } = opsi

    for (let i = 0; i < baris.length; i++) {
        const a = baris[i]
        for (let j = i + 1; j < baris.length; j++) {
            const b = baris[j]
            if (String(a.nik) === String(b.nik) && String(a.tanggal) === String(b.tanggal)) {
                if (jamBentrok(a.jam_mulai, a.jam_akhir, b.jam_mulai, b.jam_akhir)) {
                    return {
                        pesan: `NIK ${a.nik} memiliki jadwal lembur yang bentrok pada tanggal ${tglDmy(a.tanggal)} (${jamPendek(a.jam_mulai)}–${jamPendek(a.jam_akhir)} dan ${jamPendek(b.jam_mulai)}–${jamPendek(b.jam_akhir)}).`,
                    }
                }
            }
        }
    }

    for (const d of baris) {
        const params = [String(d.nik), String(d.tanggal)]
        let sqlKecuali = ''
        if (kecualiNomor) {
            sqlKecuali = ' AND h.lem_nomor <> ?'
            params.push(String(kecualiNomor))
        }
        const [splRows] = await conn.query(
            `SELECT h.lem_nomor AS nomor, d.lemd_jammulai AS mulai, d.lemd_jamakhir AS akhir
             FROM tlembur_hdr h
             INNER JOIN tlembur_dtl d ON d.lemd_lem_nomor = h.lem_nomor
             WHERE d.lemd_kar_nik = ? AND h.lem_tanggal = ?${sqlKecuali}`,
            params
        )
        for (const r of splRows) {
            if (jamBentrok(d.jam_mulai, d.jam_akhir, r.mulai, r.akhir)) {
                return {
                    pesan: `NIK ${d.nik} sudah memiliki SPL lembur yang bentrok pada tanggal ${tglDmy(d.tanggal)} pukul ${jamPendek(r.mulai)}–${jamPendek(r.akhir)} (nomor ${r.nomor}).`,
                }
            }
        }
    }

    if (cekPending) {
        for (const d of baris) {
            const params = [String(d.nik), String(d.tanggal)]
            let sqlKecuali = ''
            if (kecualiTiket) {
                sqlKecuali = ' AND h.pl_tiket <> ?'
                params.push(String(kecualiTiket))
            }
            const [aktifRows] = await conn.query(
                `SELECT h.pl_tiket AS tiket, d.pl_jammulai AS mulai, d.pl_jamakhir AS akhir
                 FROM tpengajuan_lembur h
                 INNER JOIN tpengajuan_lembur_dtl d ON d.pl_tiket = h.pl_tiket
                 WHERE d.pl_nik = ?
                   AND d.pl_tanggal = ?
                   AND h.pl_status IN ('menunggu_atasan', 'menunggu_manager', 'menunggu_hrd')${sqlKecuali}
                   AND NOT EXISTS (
                       SELECT 1 FROM tpengajuan_approval a
                       WHERE a.pa_jenis = 'lembur' AND a.pa_tiket = h.pl_tiket
                         AND a.pa_nik = d.pl_nik AND a.pa_status = 2
                   )`,
                params
            )
            for (const r of aktifRows) {
                if (jamBentrok(d.jam_mulai, d.jam_akhir, r.mulai, r.akhir)) {
                    return {
                        pesan: `NIK ${d.nik} sudah memiliki pengajuan lembur yang masih diproses dan bentrok pada tanggal ${tglDmy(d.tanggal)} pukul ${jamPendek(r.mulai)}–${jamPendek(r.akhir)} (tiket ${r.tiket}).`,
                    }
                }
            }
        }
    }

    return null
}
