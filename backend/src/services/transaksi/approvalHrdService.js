import {
    JENIS,
    STATUS_LABEL,
    normalisasiAksi,
    normalisasiJenis,
    normalisasiAlasanTolak,
    catatanPenolakan,
    potong,
    gagal,
} from '../../helpers/approvalHrdConfig.js'
import { nomorDokumenBerikut } from '../../helpers/nomor.js'
import { cekBentrokLembur } from '../../helpers/lemburOverlap.js'

/**
 * Service approval FINAL HRD - HRIS (lokal DB hrd2).
 *
 * PORT PARITY (dasar) dari: ijin-lembur/backend/src/services/hrdApprovalService.js
 * Diubah dengan persetujuan user: HRD dapat memproses sebagian NIK per tiket
 * (incremental), nomor IJN/LEM terbit per NIK.
 *
 * Service ini TIDAK membuat koneksi/commit/rollback sendiri.
 * Controller pemilik transaksi wajib memberikan `conn` transaksi.
 *
 * Untuk IZIN:
 *   - satu baris `tijin` per NIK per tanggal (hari libur `tharilibur` dilewati,
 *     sama seperti ijinController HRIS);
 *   - nomor `IJN.YYYYMM.NNNN`;
 *   - `tijin.no_tiket` diisi tiket pengajuan;
 *   - `tpengajuan_ijin_dtl.pj_ij_nomor` diisi nomor pertama NIK tersebut.
 *
 * Untuk LEMBUR:
 *   - satu header `tlembur_hdr` per NIK per tanggal (per keputusan user: nomor
 *     per NIK), satu detail `tlembur_dtl` per NIK;
 *   - nomor `LEM.YYYYMM.NNNN`;
 *   - `tpengajuan_lembur_dtl.pl_lem_nomor` diisi nomor header NIK tsb.
 *
 * Semua penulisan dilakukan dalam transaksi yang disediakan controller.
 * Trigger `tijin_before_insert` TIDAK dinonaktifkan. Perubahannya diverifikasi.
 */

const PAKAI_JAM2 = [2, 4, 5]
const TANPA_JAM = [3]
const STATUS_BISA_HRD = new Set(['menunggu_atasan', 'menunggu_manager', 'menunggu_hrd'])
/**
 * Trigger HRIS memakai `addtime(masuk, 500)`. Argumen numerik 500 pada MySQL
 * dibaca sebagai jam `00:05:00` (HHMMSS), jadi toleransinya 5 MENIT.
 */
const TOLERANSI_TRIGGER_MENIT = 5

/* �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? helper umum �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? */

function inClause(values) {
    return values.map(() => '?').join(', ')
}

export async function nomorDokumen(conn, nomorDok, tanggal) {
    return nomorDokumenBerikut(conn, nomorDok, tanggal)
}

function jamKeMenit(jam) {
    const m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/.exec(String(jam || '').trim())
    if (!m) return null
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10)
}

function tambahMenit(jam, menit) {
    const dasar = jamKeMenit(jam)
    if (dasar === null) return null
    return dasar + menit
}

/* �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? verifikasi trigger tabsensi �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? */

async function snapshotTabsensi(conn, niks, tanggalAwal, tanggalAkhir) {
    const [kodeRows] = await conn.query(
        `SELECT kar_Nik AS nik, kar_kode_absensi AS kode FROM tkaryawan
         WHERE kar_Nik IN (${inClause(niks)}) AND kar_kode_absensi IS NOT NULL AND kar_kode_absensi <> ''`,
        niks
    )
    const petaKode = new Map(kodeRows.map((r) => [String(r.nik), String(r.kode)]))
    const kodes = [...new Set(kodeRows.map((r) => String(r.kode)))]
    if (kodes.length === 0) return { kodes, petaKode, tanggalAwal, tanggalAkhir, rows: [] }

    const [rows] = await conn.query(
        `SELECT nik, tanggal, masuk, scan1, keluar, scan2, status, verifikasi, date_create, date_modify
         FROM tabsensi
         WHERE nik IN (${inClause(kodes)}) AND tanggal BETWEEN ? AND ?
         ORDER BY nik, tanggal`,
        [...kodes, tanggalAwal, tanggalAkhir]
    )
    return { kodes, petaKode, tanggalAwal, tanggalAkhir, rows }
}

async function bacaTabsensi(conn, snap) {
    if (snap.kodes.length === 0) return []
    const [rows] = await conn.query(
        `SELECT nik, tanggal, masuk, scan1, keluar, scan2, status, verifikasi, date_create, date_modify
         FROM tabsensi
         WHERE nik IN (${inClause(snap.kodes)}) AND tanggal BETWEEN ? AND ?
         ORDER BY nik, tanggal`,
        [...snap.kodes, snap.tanggalAwal, snap.tanggalAkhir]
    )
    return rows
}

function kunciBaris(r) {
    return `${r.nik}|${String(r.tanggal).slice(0, 10)}`
}

function samaKecualiStatus(a, b) {
    const kolom = ['nik', 'tanggal', 'masuk', 'scan1', 'keluar', 'scan2', 'verifikasi', 'date_create', 'date_modify']
    return kolom.every((k) => String(a[k] ?? '') === String(b[k] ?? ''))
}

async function verifikasiTabsensi(conn, snap, dokumenMap) {
    const sesudah = await bacaTabsensi(conn, snap)
    const jumlahAwal = snap.rows.length
    const jumlahAkhir = sesudah.length
    if (jumlahAkhir !== jumlahAwal) {
        throw gagal(
            `Trigger tabsensi mengubah jumlah baris (${jumlahAwal} -> ${jumlahAkhir}); approval dibatalkan`,
            500
        )
    }

    const petaSesudah = new Map(sesudah.map((r) => [kunciBaris(r), r]))
    const petaSebelum = new Map(snap.rows.map((r) => [kunciBaris(r), r]))
    const berubahStatus = []

    for (const [kunci, awal] of petaSebelum) {
        const akhir = petaSesudah.get(kunci)
        if (!akhir) throw gagal(`Trigger tabsensi menghapus baris ${kunci}; approval dibatalkan`, 500)
        if (!samaKecualiStatus(awal, akhir)) {
            throw gagal(`Trigger tabsensi mengubah kolom selain status pada ${kunci}; approval dibatalkan`, 500)
        }
        if (Number(awal.status) !== Number(akhir.status)) {
            if (![1, 2].includes(Number(akhir.status))) {
                throw gagal(
                    `Trigger tabsensi mengubah status ${kunci} menjadi ${akhir.status} (bukan 1/2); approval dibatalkan`,
                    500
                )
            }
            const dok = dokumenMap.get(kunci) || []
            const boleh = dok.some((d) => {
                if (!PAKAI_JAM2.includes(Number(d.ji_id))) return false
                const batas = tambahMenit(awal.masuk, TOLERANSI_TRIGGER_MENIT)
                if (batas === null) return false
                const jam = jamKeMenit(d.jam)
                return jam !== null && jam <= batas
            })
            if (!boleh) {
                throw gagal(
                    `Trigger tabsensi mengubah status ${kunci} di luar kondisi yang diizinkan; approval dibatalkan`,
                    500
                )
            }
            berubahStatus.push({ baris: kunci, dari: Number(awal.status), ke: Number(akhir.status) })
        }
    }

    for (const kunci of petaSesudah.keys()) {
        if (!petaSebelum.has(kunci)) {
            throw gagal(`Trigger tabsensi menambah baris ${kunci}; approval dibatalkan`, 500)
        }
    }

    return { jumlah_awal: jumlahAwal, jumlah_akhir: jumlahAkhir, berubah_status: berubahStatus }
}

/* �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? IZIN �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? */

function daftarTanggalIjin(header, libur) {
    const awal = String(header.pj_ij_tanggal || '').slice(0, 10)
    const akhir = String(header.pj_ij_tanggal2 || header.pj_ij_tanggal || '').slice(0, 10)
    if (!awal || !akhir) throw gagal('Tanggal izin tidak lengkap', 400)
    if (awal > akhir) throw gagal('Tanggal awal lebih besar dari tanggal akhir', 400)
    const setLibur = new Set(libur.map((x) => String(x).slice(0, 10)))
    const hasil = []
    const cursor = new Date(`${awal}T00:00:00Z`)
    const batas = new Date(`${akhir}T00:00:00Z`)
    while (cursor <= batas) {
        const tgl = cursor.toISOString().slice(0, 10)
        if (!setLibur.has(tgl)) hasil.push(tgl)
        cursor.setUTCDate(cursor.getUTCDate() + 1)
    }
    if (hasil.length === 0) throw gagal('Semua tanggal pada rentang adalah hari libur', 400)
    return hasil
}

async function buatDokumenIjin(conn, header, dtl, tiket, niksTarget, keteranganIjin) {
    const niks = dtl.map((d) => String(d.pj_nik)).filter((n) => niksTarget.includes(n))
    const [liburRows] = await conn.query(
        `SELECT DATE_FORMAT(hl_tanggal, '%Y-%m-%d') AS tanggal
         FROM tharilibur WHERE hl_tanggal BETWEEN ? AND ?`,
        [header.pj_ij_tanggal, header.pj_ij_tanggal2 || header.pj_ij_tanggal]
    )
    const tanggalList = daftarTanggalIjin(header, liburRows.map((r) => r.tanggal))
    const snap = await snapshotTabsensi(conn, niks, tanggalList[0], tanggalList[tanggalList.length - 1])

    // Cek idempotensi tiket ini sendiri; izin ganda lintas tiket/manual diperbolehkan setelah konfirmasi.
    const [existing] = await conn.query(
        `SELECT ij_nik, ij_tanggal, ij_nomor FROM tijin
         WHERE no_tiket = ? AND ij_nik IN (${inClause(niks)}) AND ij_tanggal IN (${inClause(tanggalList)})`,
        [tiket, ...niks, ...tanggalList]
    )
    const petaExisting = new Map(
        existing.map((r) => [`${r.ij_nik}|${String(r.ij_tanggal).slice(0, 10)}`, r])
    )

    const dokumenMap = new Map()
    const hasil = []
    let jumlahDokumen = 0

    for (const nik of niks) {
        const nomorNik = []
        for (const tanggal of tanggalList) {
            const kunci = `${nik}|${tanggal}`
            const sudah = petaExisting.get(kunci)
            if (sudah) {
                nomorNik.push(sudah.ij_nomor)
                continue
            }

            const nomor = await nomorDokumen(conn, 'IJN.', tanggal)
            await conn.query(
                `INSERT INTO tijin
                    (ij_nomor, ij_ji_id, ij_tanggal, ij_nik, ij_jam, ij_jam2,
                     ij_keterangan, ij_alasan, no_tiket)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    nomor,
                    header.pj_ji_id,
                    tanggal,
                    nik,
                    header.pj_jam,
                    header.pj_jam2,
                    keteranganIjin,
                    potong(header.pj_alasan, 100),
                    tiket,
                ]
            )
            nomorNik.push(nomor)
            jumlahDokumen += 1
            const kodeAbsensi = snap.petaKode.get(String(nik)) || String(nik)
            const kunciDok = `${kodeAbsensi}|${tanggal}`
            if (!dokumenMap.has(kunciDok)) dokumenMap.set(kunciDok, [])
            dokumenMap.get(kunciDok).push({ ji_id: header.pj_ji_id, jam: header.pj_jam })
        }

        if (nomorNik.length === 0) throw gagal(`Tidak ada nomor izin yang dihasilkan untuk NIK ${nik}`, 500)
        await conn.query(
            'UPDATE tpengajuan_ijin_dtl SET pj_ij_nomor = ? WHERE pj_tiket = ? AND pj_nik = ?',
            [nomorNik[0], tiket, nik]
        )
        hasil.push({ nik, nomor: nomorNik, tanggal: tanggalList, nomor_dtl: nomorNik[0] })
    }

    const trigger = await verifikasiTabsensi(conn, snap, dokumenMap)

    return {
        dokumen: hasil,
        jumlah_dokumen: jumlahDokumen,
        jumlah_nik: niks.length,
        tanggal: tanggalList,
        trigger_tabsensi: trigger,
    }
}

/* �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? LEMBUR �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? */

async function infoKaryawan(conn, niks) {
    if (niks.length === 0) return new Map()
    const [rows] = await conn.query(
        `SELECT kar_Nik AS nik, kar_nama AS nama, kar_pab_kode AS pabrik, kar_bagian AS bagian
         FROM tkaryawan WHERE kar_Nik IN (${inClause(niks)})`,
        niks
    )
    return new Map(rows.map((r) => [String(r.nik), r]))
}

/** Kelompokkan baris lembur terpilih menjadi 1 SPL per (tanggal, pabrik, bagian, jenis_kerja). */
export function kelompokkanBarisLembur(dtlTarget, header, karyawan) {
    const baris = [...dtlTarget].sort(
        (a, b) => String(a.pl_tanggal).localeCompare(String(b.pl_tanggal)) || String(a.pl_nik).localeCompare(String(b.pl_nik))
    )
    const grupMap = new Map()
    for (const d of baris) {
        const nik = String(d.pl_nik)
        const tanggal = String(d.pl_tanggal).slice(0, 10)
        const info = karyawan.get(nik) || {}
        const pabrik = String(info.pabrik || header.pl_pab_kode || '').trim()
        if (!pabrik) throw gagal(`Pabrik untuk NIK ${nik} tanggal ${tanggal} tidak diketahui`, 400)
        const bagian = potong(info.bagian || header.pl_bagian || '', 40)
        const jenisKerja = potong(header.pl_jenis_kerja || d.pl_keterangan || 'Lembur', 100)
        const kunci = JSON.stringify([tanggal, pabrik.toUpperCase(), bagian.toUpperCase(), jenisKerja.toUpperCase()])
        if (!grupMap.has(kunci)) {
            grupMap.set(kunci, { tanggal, pabrik, bagian, jenisKerja, items: [] })
        }
        grupMap.get(kunci).items.push({ d, nik })
    }
    return [...grupMap.values()]
}

async function buatDokumenLembur(conn, header, dtl, tiket, niksTarget) {
    const dtlTarget = dtl.filter((d) => niksTarget.includes(String(d.pl_nik)))
    if (dtlTarget.length === 0) throw gagal('Tidak ada detail lembur untuk NIK terpilih', 400)
    const sudah = dtlTarget.filter((d) => String(d.pl_lem_nomor || '').trim() !== '')
    if (sudah.length > 0) {
        throw gagal(
            `Sebagian/semua detail terpilih sudah memiliki nomor SPL (${sudah.length}/${dtlTarget.length}); ` +
                'transaksi dibatalkan agar tidak terjadi record ganda',
            409
        )
    }

    const barisCek = dtlTarget.map((d) => ({
        nik: String(d.pl_nik),
        tanggal: String(d.pl_tanggal || header.pl_tanggal || '').slice(0, 10),
        jam_mulai: d.pl_jammulai,
        jam_akhir: d.pl_jamakhir,
    }))
    const bentrok = await cekBentrokLembur(conn, barisCek, { kecualiTiket: tiket, cekPending: false })
    if (bentrok) throw gagal(bentrok.pesan, 409)

    const karyawan = await infoKaryawan(conn, [...new Set(dtlTarget.map((d) => String(d.pl_nik)))])
    const grupList = kelompokkanBarisLembur(dtlTarget, header, karyawan)
    const hasil = []
    let jumlahDokumen = 0
    let jumlahDetail = 0

    // 1 nomor SPL per kelompok (pabrik, bagian, jenis kerja, tanggal) dalam aksi ACC yang sama.
    for (const grup of grupList) {
        const nomor = await nomorDokumen(conn, 'LEM.', grup.tanggal)
        await conn.query(
            `INSERT INTO tlembur_hdr
                (lem_nomor, lem_tanggal, lem_bagian, lem_pab_kode, lem_jeniskerja)
             VALUES (?, ?, ?, ?, ?)`,
            [nomor, grup.tanggal, grup.bagian, grup.pabrik, grup.jenisKerja]
        )
        const niksGrup = []
        for (const { d, nik } of grup.items) {
            await conn.query(
                `INSERT INTO tlembur_dtl
                    (lemd_lem_nomor, lemd_kar_nik, lemd_jammulai, lemd_jamakhir,
                     lemd_keterangan, lemd_panggilan, lemd_hari_libur)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    nomor,
                    nik,
                    d.pl_jammulai,
                    d.pl_jamakhir,
                    potong(d.pl_keterangan, 200),
                    Number(d.pl_panggilan) ? 1 : 0,
                    Number(d.pl_hari_libur) ? 1 : 0,
                ]
            )
            await conn.query(
                `UPDATE tpengajuan_lembur_dtl SET pl_lem_nomor = ?
                 WHERE pl_tiket = ? AND pl_nik = ? AND pl_tanggal = ?`,
                [nomor, tiket, nik, d.pl_tanggal]
            )
            jumlahDetail += 1
            niksGrup.push(nik)
        }
        jumlahDokumen += 1
        hasil.push({
            nomor,
            tanggal: grup.tanggal,
            pabrik: grup.pabrik,
            bagian: grup.bagian,
            jenis_kerja: grup.jenisKerja,
            niks: niksGrup,
        })
    }

    return {
        header: hasil,
        jumlah_dokumen: jumlahDokumen,
        jumlah_detail: jumlahDetail,
        jumlah_nik: new Set(dtlTarget.map((d) => String(d.pl_nik))).size,
    }
}

/* �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? proses HRD �"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"?�"? */

function hitungStatusHeader(semuaNik, keputusanHrd, ditolakSebelumnya = new Set()) {
    const peta = new Map(keputusanHrd.map((r) => [String(r.pa_nik), Number(r.pa_status)]))
    let setuju = 0, tolak = 0, menunggu = 0
    for (const nik of semuaNik) {
        if (ditolakSebelumnya.has(String(nik))) {
            tolak++
            continue
        }
        const st = peta.get(String(nik))
        if (st === 1) setuju++
        else if (st === 2) tolak++
        else menunggu++
    }
    let status = 'menunggu_hrd'
    if (menunggu === 0) {
        if (setuju > 0 && tolak === 0) status = 'diterima'
        else if (tolak > 0 && setuju === 0) status = 'ditolak'
        else status = 'sebagian'
    }
    const label = STATUS_LABEL[status] || status
    const bagian = []
    if (setuju > 0) bagian.push(`${setuju} diterima`)
    if (tolak > 0) bagian.push(`${tolak} ditolak`)
    if (menunggu > 0) bagian.push(`${menunggu} menunggu`)
    const ringkasan = bagian.join(', ') || '0 karyawan'
    return { status, label, ringkasan, setuju, tolak, menunggu }
}

function normCapWaktu(v) {
    if (!v) return ''
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 19)
    return String(v).trim().replace(' ', 'T').slice(0, 19)
}

export async function prosesHrd(
    conn,
    { jenis, tiket, aksi, alasan, catatan, keterangan, by, niks, expected_diedit_pada, expected_hrd_ubah_pada }
) {
    const key = String(jenis || '').toLowerCase()
    const cfg = key === 'ijin' || key === 'izin' ? JENIS.ijin : key === 'lembur' ? JENIS.lembur : null
    if (!cfg) throw gagal('Jenis harus ijin atau lembur', 400)

    const aksiNorm = normalisasiAksi(aksi)
    if (!aksiNorm) throw gagal("Aksi harus 'setuju' atau 'tolak'", 400)

    const [hrows] = await conn.query(
        `SELECT * FROM \`${cfg.header}\` WHERE \`${cfg.tiket}\` = ? LIMIT 1 FOR UPDATE`,
        [tiket]
    )
    if (hrows.length === 0) throw gagal(`Pengajuan ${cfg.label} ${tiket} tidak ditemukan`, 404)
    const header = hrows[0]

    const statusAwal = String(header[cfg.status])
    if (!STATUS_BISA_HRD.has(statusAwal)) {
        throw gagal(
            `Pengajuan berstatus '${statusAwal}' — HRD hanya bisa memproses pengajuan yang belum selesai.`,
            409
        )
    }

    const dieditCol = cfg.key === 'ijin' ? 'pj_diedit_pada' : 'pl_diedit_pada'
    if (
        (expected_diedit_pada !== undefined &&
            normCapWaktu(expected_diedit_pada) !== normCapWaktu(header[dieditCol])) ||
        (expected_hrd_ubah_pada !== undefined &&
            normCapWaktu(expected_hrd_ubah_pada) !== normCapWaktu(header[cfg.hrdUbahPada]))
    ) {
        throw gagal(
            'Data pengajuan baru saja diperbarui. Salin perubahan Anda bila perlu, lalu muat ulang data sebelum memproses.',
            409
        )
    }
    const langsungHrd = statusAwal !== cfg.statusSetelahManager

    const [dtl] = await conn.query(
        `SELECT * FROM \`${cfg.dtl}\` WHERE \`${cfg.tiket}\` = ? ORDER BY \`${cfg.nik}\` FOR UPDATE`,
        [tiket]
    )
    if (dtl.length === 0) throw gagal('Pengajuan tidak memiliki daftar karyawan', 400)
    const semuaNik = [...new Set(dtl.map((d) => String(d[cfg.nik])))]

    const [tolakSebelumRows] = await conn.query(
        `SELECT pa_nik FROM tpengajuan_approval
         WHERE pa_jenis=? AND pa_tiket=? AND pa_tahap <> 'hrd' AND pa_status=2`,
        [cfg.key, tiket]
    )
    const ditolakSebelumnya = new Set(tolakSebelumRows.map((r) => String(r.pa_nik)))

    const [keputusanRows] = await conn.query(
        `SELECT pa_nik, pa_status FROM tpengajuan_approval WHERE pa_jenis=? AND pa_tiket=? AND pa_tahap='hrd' FOR UPDATE`,
        [cfg.key, tiket]
    )
    const sudahDiputus = new Set(keputusanRows.map((r) => String(r.pa_nik)))

    let dipilih = []
    if (Array.isArray(niks) && niks.length > 0) {
        dipilih = [...new Set(niks.map((n) => String(n || '').trim()).filter(Boolean))]
    } else {
        dipilih = semuaNik.filter((n) => !sudahDiputus.has(n) && !ditolakSebelumnya.has(n))
    }
    if (dipilih.length === 0) throw gagal('Tidak ada NIK yang dipilih/dapat diproses', 400)
    const setSemua = new Set(semuaNik)
    const invalid = dipilih.filter((n) => !setSemua.has(n))
    if (invalid.length) throw gagal(`NIK tidak ada di tiket: ${invalid.join(', ')}`, 400)
    const ditolakAwal = dipilih.filter((n) => ditolakSebelumnya.has(n))
    if (ditolakAwal.length) throw gagal(`NIK sudah ditolak di tahap sebelumnya: ${ditolakAwal.join(', ')}`, 409)
    const sudah = dipilih.filter((n) => sudahDiputus.has(n))
    if (sudah.length) throw gagal(`NIK sudah diputus HRD: ${sudah.join(', ')}`, 409)

    const byAproval = 'HRD'
    const catatanSimpan = potong(catatan, 200)

    let _dokumenTolak = null
    if (aksiNorm === 'tolak') {
        const alasanNorm = normalisasiAlasanTolak(alasan)
        if (!alasanNorm) {
            throw gagal("Alasan penolakan wajib diisi: Tidak Sesuai atau Melewati Jam", 400)
        }
        const alasanSimpan = alasanNorm.label
        // Penolakan izin karena "Melewati Jam" otomatis mencatat Alpha (ij_keterangan = 2) & menerbitkan nomor IJN.
        if (cfg.key === 'ijin' && alasanNorm.kode === '2') {
            _dokumenTolak = await buatDokumenIjin(conn, header, dtl, tiket, dipilih, 2)
        }
        for (const nik of dipilih) {
            await conn.query(
                `INSERT INTO tpengajuan_approval
                    (pa_jenis, pa_tiket, pa_nik, pa_tahap, pa_status, pa_alasan, pa_catatan, pa_by)
                 VALUES (?, ?, ?, 'hrd', 2, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    pa_status = 2, pa_alasan = VALUES(pa_alasan), pa_catatan = VALUES(pa_catatan),
                    pa_by = VALUES(pa_by), pa_pada = CURRENT_TIMESTAMP`,
                [cfg.key, tiket, nik, alasanSimpan, catatanSimpan || null, byAproval]
            )
        }
    } else {
        let ketFinal = null
        if (cfg.key === 'ijin') {
            if (keterangan !== undefined && keterangan !== null && keterangan !== '') {
                const n = Number(keterangan)
                if (!Number.isInteger(n) || !KETERANGAN_IJIN_SETUJU_SET.has(n)) {
                    throw gagal('Keterangan ijin tidak valid (harus 0=Sakit, 1=Ijin, 3=Lain Lain)', 400)
                }
                ketFinal = n
            } else {
                // Fallback hanya bila tiket kolektif sudah punya baris tijin dari batch ACC HRD sebelumnya
                const [prevKet] = await conn.query(
                    'SELECT ij_keterangan FROM tijin WHERE no_tiket = ? AND ij_keterangan IS NOT NULL LIMIT 1',
                    [tiket]
                )
                if (prevKet.length > 0 && KETERANGAN_IJIN_SETUJU_SET.has(Number(prevKet[0].ij_keterangan))) {
                    ketFinal = Number(prevKet[0].ij_keterangan)
                }
            }
            if (ketFinal === null || !KETERANGAN_IJIN_SETUJU_SET.has(ketFinal)) {
                throw gagal(
                    'Keterangan izin (Sakit/Ijin/Lain Lain) wajib ditentukan oleh HRD saat menyetujui',
                    400
                )
            }
        }

        const dokumen = cfg.key === 'ijin'
            ? await buatDokumenIjin(conn, header, dtl, tiket, dipilih, ketFinal)
            : await buatDokumenLembur(conn, header, dtl, tiket, dipilih)

        for (const nik of dipilih) {
            await conn.query(
                `INSERT INTO tpengajuan_approval
                    (pa_jenis, pa_tiket, pa_nik, pa_tahap, pa_status, pa_alasan, pa_catatan, pa_by)
                 VALUES (?, ?, ?, 'hrd', 1, NULL, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    pa_status = 1, pa_alasan = NULL, pa_catatan = VALUES(pa_catatan),
                    pa_by = VALUES(pa_by), pa_pada = CURRENT_TIMESTAMP`,
                [cfg.key, tiket, nik, catatanSimpan || null, byAproval]
            )
        }
        // simpan dokumen ke variabel luar scope by returning later; handled below
        var _dokumenSetuju = dokumen
    }

    const [keputusanAkhir] = await conn.query(
        `SELECT pa_nik, pa_status FROM tpengajuan_approval WHERE pa_jenis=? AND pa_tiket=? AND pa_tahap='hrd'`,
        [cfg.key, tiket]
    )
    const ringkasan = hitungStatusHeader(semuaNik, keputusanAkhir, ditolakSebelumnya)
    const statusHeader = ringkasan.status

    const setApproverSql = Object.prototype.hasOwnProperty.call(header, cfg.approverNik)
        ? `, \`${cfg.approverNik}\` = NULL`
        : ''
    await conn.query(
        `UPDATE \`${cfg.header}\`
         SET \`${cfg.status}\` = ?${setApproverSql}
         WHERE \`${cfg.tiket}\` = ?`,
        [statusHeader, tiket]
    )

    const base = {
        jenis: cfg.key,
        tiket,
        aksi: aksiNorm,
        langsung_hrd: langsungHrd,
        status: statusHeader,
        status_label: STATUS_LABEL[statusHeader] || statusHeader,
        ringkasan_status: ringkasan.ringkasan,
        jumlah_nik_diproses: dipilih.length,
        jumlah_nik_total: semuaNik.length,
        catatan: catatanSimpan || null,
    }
    if (aksiNorm === 'tolak') {
        const alasanNorm = normalisasiAlasanTolak(alasan)
        return {
            ...base,
            alasan: alasanNorm.label,
            ...(_dokumenTolak || {}),
            ...(_dokumenTolak ? { dicatat_alpha: true } : {}),
        }
    }
    return { ...base, ...(_dokumenSetuju || {}) }
}

const KETERANGAN_IJIN_SETUJU_SET = new Set([0, 1, 3])
const KETERANGAN_IJIN_LABEL = { 0: 'Sakit', 1: 'Ijin', 2: 'Alpha', 3: 'Lain Lain' }

function normTglLokal(v) {
    if (v instanceof Date) {
        const y = v.getFullYear()
        const m = String(v.getMonth() + 1).padStart(2, '0')
        const d = String(v.getDate()).padStart(2, '0')
        return `${y}-${m}-${d}`
    }
    return String(v || '').slice(0, 10)
}

function tglValid(v) {
    const s = String(v || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
    const d = new Date(`${s}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

function formatTglId(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''))
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v || '-')
}

function normJam(v) {
    if (v === null || v === undefined || v === '') return '00:00:00'
    const s = String(v).trim()
    if (/^\d{1,2}:\d{1,2}(:\d{1,2})?$/.test(s)) {
        const [h, m, d] = s.split(':')
        const p = (x) => String(x).padStart(2, '0')
        return `${p(h)}:${p(m)}:${p(d ?? 0)}`
    }
    return s
}

function jamValid(v) {
    const s = String(v || '')
    if (!/^\d{2}:\d{2}:\d{2}$/.test(s)) return false
    const [h, m, d] = s.split(':').map(Number)
    return h <= 23 && m <= 59 && d <= 59
}

function jamRingkas(v) {
    const s = normJam(v)
    if (s === '00:00:00') return ''
    return s.endsWith(':00') ? s.slice(0, 5) : s
}

function labelRentangJam(j1, j2) {
    const a = jamRingkas(j1)
    const b = jamRingkas(j2)
    if (!a && !b) return '-'
    return a && b ? `${a}-${b}` : a || b
}

async function catatUbahHrd(conn, cfg, tiket, _oleh, ringkasan) {
    try {
        await conn.query(
            `UPDATE \`${cfg.header}\`
             SET \`${cfg.hrdUbahPada}\` = CURRENT_TIMESTAMP, \`${cfg.hrdUbahRingkasan}\` = ?
             WHERE \`${cfg.tiket}\` = ?`,
            [potong(ringkasan, 255), tiket]
        )
    } catch (err) {
        const msg = String(err?.message || '')
        if (err?.code === 'ER_BAD_FIELD_ERROR' || msg.includes('no such column')) return
        throw err
    }
}

/**
 * Verifikasi ulang / ubah data pengajuan oleh HRD pada semua status belum final
 * (`menunggu_atasan`, `menunggu_manager`, `menunggu_hrd`), sebelum dokumen IJN/LEM diterbitkan.
 */
export async function ubahPengajuanHrd(conn, { jenis, tiket, data = {}, by }) {
    const key = String(jenis || '').toLowerCase()
    const cfg = key === 'ijin' || key === 'izin' ? JENIS.ijin : key === 'lembur' ? JENIS.lembur : null
    if (!cfg) throw gagal('Jenis harus ijin atau lembur', 400)

    const [hrows] = await conn.query(
        `SELECT * FROM \`${cfg.header}\` WHERE \`${cfg.tiket}\` = ? LIMIT 1 FOR UPDATE`,
        [tiket]
    )
    if (hrows.length === 0) throw gagal(`Pengajuan ${cfg.label} ${tiket} tidak ditemukan`, 404)
    const header = hrows[0]

    if (!STATUS_BISA_HRD.has(String(header[cfg.status]))) {
        throw gagal(
            `Pengajuan berstatus '${header[cfg.status]}' — HRD hanya bisa mengubah data pengajuan yang belum selesai.`,
            409
        )
    }

    if (cfg.key === 'ijin') {
        const sets = []
        const params = []
        const diubah = {}
        const ringkasanList = []
        let jiIdAkhir = Number(header.pj_ji_id || 0)
        let jiIdBerubah = false
        let alasanBerubah = false

        if (data.jenis_ijin_id !== undefined && data.jenis_ijin_id !== null && data.jenis_ijin_id !== '') {
            const jiId = Number(data.jenis_ijin_id)
            if (!Number.isInteger(jiId) || jiId <= 0) throw gagal('Jenis ijin tidak valid', 400)
            const idCek = Number(header.pj_ji_id) && Number(header.pj_ji_id) !== jiId
                ? [jiId, Number(header.pj_ji_id)]
                : [jiId]
            const [jiRows] = await conn.query(
                `SELECT ji_id, ji_keterangan FROM tjenisijin WHERE ji_id IN (${inClause(idCek)})`,
                idCek
            )
            const baru = jiRows.find((r) => Number(r.ji_id) === jiId)
            if (!baru) throw gagal('Jenis ijin tidak ditemukan di master', 400)
            sets.push('pj_ji_id = ?')
            params.push(jiId)
            diubah.jenis_ijin_id = jiId
            diubah.jenis_ijin = baru.ji_keterangan
            jiIdAkhir = jiId
            if (jiId !== Number(header.pj_ji_id)) {
                jiIdBerubah = true
                const lama = jiRows.find((r) => Number(r.ji_id) === Number(header.pj_ji_id))
                ringkasanList.push(
                    lama?.ji_keterangan
                        ? `Jenis izin: ${lama.ji_keterangan} -> ${baru.ji_keterangan}`
                        : `Jenis izin: ${baru.ji_keterangan}`
                )
            }
        }

        if (data.alasan !== undefined) {
            const alasanBaru = potong(String(data.alasan ?? '').trim(), 100)
            sets.push('pj_alasan = ?')
            params.push(alasanBaru)
            diubah.alasan = alasanBaru
            if (alasanBaru !== String(header.pj_alasan || '').trim()) {
                alasanBerubah = true
                ringkasanList.push(alasanBaru ? `Alasan: ${alasanBaru}` : 'Alasan dikosongkan')
            }
        }

        if (jiIdBerubah || alasanBerubah) {
            const catatanUbah = potong(String(data.catatan_ubah ?? '').trim(), 150)
            if (!catatanUbah) {
                throw gagal(
                    'Catatan/alasan perubahan wajib diisi saat mengubah jenis izin atau keterangan pengajuan',
                    400
                )
            }
            ringkasanList.push(`Catatan HRD: ${catatanUbah}`)
            diubah.catatan_ubah = catatanUbah
        }

        if (data.tanggal !== undefined || data.tanggal2 !== undefined) {
            const tgl1Lama = normTglLokal(header.pj_ij_tanggal)
            const tgl2Lama = normTglLokal(header.pj_ij_tanggal2 || header.pj_ij_tanggal)
            const tgl1Baru = data.tanggal !== undefined ? String(data.tanggal || '').slice(0, 10) : tgl1Lama
            const isKolektif = String(header.pj_tipe || '') === 'kolektif'
            const tgl2Baru = isKolektif
                ? tgl1Baru
                : data.tanggal2 !== undefined
                    ? String(data.tanggal2 || '').slice(0, 10) || tgl1Baru
                    : tgl2Lama || tgl1Baru
            if (!tglValid(tgl1Baru) || !tglValid(tgl2Baru)) {
                throw gagal('Format tanggal izin tidak valid (YYYY-MM-DD)', 400)
            }
            if (tgl1Baru > tgl2Baru) {
                throw gagal('Tanggal mulai izin tidak boleh melebihi tanggal selesai', 400)
            }
            sets.push('pj_ij_tanggal = ?', 'pj_ij_tanggal2 = ?')
            params.push(tgl1Baru, tgl2Baru)
            diubah.tanggal = tgl1Baru
            diubah.tanggal2 = tgl2Baru
            if (tgl1Baru !== tgl1Lama || tgl2Baru !== tgl2Lama) {
                const lamaT =
                    tgl1Lama && tgl2Lama && tgl1Lama !== tgl2Lama
                        ? `${formatTglId(tgl1Lama)} s/d ${formatTglId(tgl2Lama)}`
                        : (tgl1Lama ? formatTglId(tgl1Lama) : '-')
                const baruT =
                    tgl1Baru !== tgl2Baru
                        ? `${formatTglId(tgl1Baru)} s/d ${formatTglId(tgl2Baru)}`
                        : formatTglId(tgl1Baru)
                ringkasanList.push(`Tanggal: ${lamaT} -> ${baruT}`)
            }
        }

        const kirimJam = data.jam !== undefined || data.jam2 !== undefined
        if (kirimJam || (jiIdBerubah && Object.prototype.hasOwnProperty.call(header, 'pj_jam'))) {
            const jam1Lama = normJam(header.pj_jam)
            const jam2Lama = normJam(header.pj_jam2)
            let jam1Baru = '00:00:00'
            let jam2Baru = '00:00:00'
            if (!TANPA_JAM.includes(jiIdAkhir)) {
                jam1Baru = normJam(data.jam !== undefined ? data.jam : header.pj_jam)
                jam2Baru = PAKAI_JAM2.includes(jiIdAkhir)
                    ? normJam(data.jam2 !== undefined ? data.jam2 : header.pj_jam2)
                    : '00:00:00'
                if (!jamValid(jam1Baru) || !jamValid(jam2Baru)) {
                    throw gagal('Format jam izin tidak valid (HH:MM)', 400)
                }
            }
            sets.push('pj_jam = ?', 'pj_jam2 = ?')
            params.push(jam1Baru, jam2Baru)
            diubah.jam = jam1Baru
            diubah.jam2 = jam2Baru
            if (jam1Baru !== jam1Lama || jam2Baru !== jam2Lama) {
                const lamaJ = labelRentangJam(jam1Lama, jam2Lama)
                const baruJ = labelRentangJam(jam1Baru, jam2Baru)
                ringkasanList.push(baruJ === '-' ? 'Jam dikosongkan' : `Jam: ${lamaJ} -> ${baruJ}`)
            }
        }

        if (sets.length === 0) throw gagal('Tidak ada perubahan data yang dikirim', 400)

        await conn.query(
            `UPDATE tpengajuan_ijin SET ${sets.join(', ')} WHERE pj_tiket = ?`,
            [...params, tiket]
        )

        if (ringkasanList.length > 0) {
            const ringkasan = potong(ringkasanList.join('; '), 255)
            await catatUbahHrd(conn, cfg, tiket, by, ringkasan)
            diubah.ringkasan_perubahan = ringkasan
        }

        return { jenis: 'ijin', tiket, diubah_oleh: potong(by || 'HRD', 20), ...diubah }
    }

    // Lembur
    let adaPerubahan = false
    const hasil = { jenis: 'lembur', tiket, diubah_oleh: potong(by || 'HRD', 20) }
    const ringkasanList = []

    if (data.jenis_kerja !== undefined) {
        const jenisKerja = potong(String(data.jenis_kerja ?? '').trim(), 100)
        if (!jenisKerja && String(header.pl_tipe || '') === 'kolektif') {
            throw gagal('Jenis kerja / lembur wajib diisi', 400)
        }
        await conn.query(
            'UPDATE tpengajuan_lembur SET pl_jenis_kerja = ? WHERE pl_tiket = ?',
            [jenisKerja, tiket]
        )
        hasil.jenis_kerja = jenisKerja
        adaPerubahan = true
        if (jenisKerja !== String(header.pl_jenis_kerja || '').trim()) {
            ringkasanList.push(`Jenis kerja: ${jenisKerja || '(mengikuti keterangan)'}`)
        }
    }

    if (Array.isArray(data.rincian) && data.rincian.length > 0) {
        const [dtlLama] = await conn.query(
            'SELECT * FROM tpengajuan_lembur_dtl WHERE pl_tiket = ?',
            [tiket]
        )
        const petaLama = new Map(
            dtlLama.map((d) => [`${String(d.pl_nik)}|${normTglLokal(d.pl_tanggal)}`, d])
        )
        const kunciAktif = new Set(petaLama.keys())
        let jmlRincian = 0
        let jmlRincianBerubah = 0
        let adaTanggalBerubah = false
        const bidangBerubah = new Set()

        for (const r of data.rincian) {
            const nik = String(r?.nik || '').trim()
            const tanggal = String(r?.tanggal || '').slice(0, 10)
            if (!nik || !tanggal) continue
            const lama = petaLama.get(`${nik}|${tanggal}`)
            if (!lama || String(lama.pl_lem_nomor || '').trim() !== '') continue

            const sets = []
            const params = []
            let tglBaru
            let jamMulaiBaru
            let jamAkhirBaru
            let ketBaru
            let panggilBaru

            if (r?.tanggal_baru !== undefined && String(r.tanggal_baru || '').trim() !== '') {
                tglBaru = String(r.tanggal_baru).slice(0, 10)
                if (!tglValid(tglBaru)) {
                    throw gagal(`Format tanggal lembur tidak valid untuk NIK ${nik} (YYYY-MM-DD)`, 400)
                }
                if (tglBaru !== tanggal) {
                    const kunciBaru = `${nik}|${tglBaru}`
                    if (kunciAktif.has(kunciBaru)) {
                        throw gagal(`NIK ${nik} sudah memiliki jadwal lembur pada ${tglBaru} di tiket ini`, 409)
                    }
                    kunciAktif.delete(`${nik}|${tanggal}`)
                    kunciAktif.add(kunciBaru)
                    sets.push('pl_tanggal = ?')
                    params.push(tglBaru)
                }
            }
            if (r?.jam_mulai !== undefined) {
                jamMulaiBaru = normJam(r.jam_mulai)
                if (!jamValid(jamMulaiBaru)) {
                    throw gagal(`Format jam mulai lembur tidak valid untuk NIK ${nik} (HH:MM)`, 400)
                }
                sets.push('pl_jammulai = ?')
                params.push(jamMulaiBaru)
            }
            if (r?.jam_akhir !== undefined) {
                jamAkhirBaru = normJam(r.jam_akhir)
                if (!jamValid(jamAkhirBaru)) {
                    throw gagal(`Format jam akhir lembur tidak valid untuk NIK ${nik} (HH:MM)`, 400)
                }
                sets.push('pl_jamakhir = ?')
                params.push(jamAkhirBaru)
            }
            if (r?.keterangan !== undefined) {
                ketBaru = potong(String(r.keterangan ?? '').trim(), 200)
                sets.push('pl_keterangan = ?')
                params.push(ketBaru)
            }
            if (r?.panggilan !== undefined) {
                panggilBaru = r.panggilan === true || Number(r.panggilan) === 1 ? 1 : 0
                sets.push('pl_panggilan = ?')
                params.push(panggilBaru)
            }
            let hariLiburBaru
            if (r?.hari_libur !== undefined) {
                hariLiburBaru = r.hari_libur === true || Number(r.hari_libur) === 1 ? 1 : 0
                sets.push('pl_hari_libur = ?')
                params.push(hariLiburBaru)
            }
            if (!sets.length) continue

            let barisBerubah = false
            if (tglBaru !== undefined && tglBaru !== tanggal) {
                barisBerubah = true
                adaTanggalBerubah = true
                bidangBerubah.add('tanggal')
            }
            if (jamMulaiBaru !== undefined && jamMulaiBaru !== normJam(lama.pl_jammulai)) {
                barisBerubah = true
                bidangBerubah.add('jam')
            }
            if (jamAkhirBaru !== undefined && jamAkhirBaru !== normJam(lama.pl_jamakhir)) {
                barisBerubah = true
                bidangBerubah.add('jam')
            }
            if (ketBaru !== undefined && ketBaru !== String(lama.pl_keterangan || '').trim()) {
                barisBerubah = true
                bidangBerubah.add('uraian')
            }
            if (panggilBaru !== undefined && panggilBaru !== Number(lama.pl_panggilan || 0)) {
                barisBerubah = true
                bidangBerubah.add('jenis lembur')
            }
            if (hariLiburBaru !== undefined && hariLiburBaru !== Number(lama.pl_hari_libur || 0)) {
                barisBerubah = true
                bidangBerubah.add('hari libur')
            }

            // Hanya ubah baris yang belum terbit nomor SPL agar konsisten dengan tlembur_dtl.
            const [upd] = await conn.query(
                `UPDATE tpengajuan_lembur_dtl
                 SET ${sets.join(', ')}
                 WHERE pl_tiket = ? AND pl_nik = ? AND pl_tanggal = ?
                   AND (pl_lem_nomor IS NULL OR pl_lem_nomor = '')`,
                [...params, tiket, nik, tanggal]
            )
            if (upd.affectedRows > 0) {
                jmlRincian += upd.affectedRows
                if (barisBerubah) jmlRincianBerubah++
            }
        }

        if (adaTanggalBerubah && Object.prototype.hasOwnProperty.call(header, 'pl_tanggal')) {
            const [minRows] = await conn.query(
                'SELECT MIN(pl_tanggal) AS tgl FROM tpengajuan_lembur_dtl WHERE pl_tiket = ?',
                [tiket]
            )
            const tglHeaderBaru = minRows[0]?.tgl ? normTglLokal(minRows[0].tgl) : null
            if (tglHeaderBaru) {
                await conn.query(
                    'UPDATE tpengajuan_lembur SET pl_tanggal = ? WHERE pl_tiket = ?',
                    [tglHeaderBaru, tiket]
                )
                hasil.tanggal = tglHeaderBaru
            }
        }

        hasil.jumlah_rincian_diubah = jmlRincian
        adaPerubahan = true
        if (jmlRincianBerubah > 0) {
            const detailBidang = bidangBerubah.size ? ` (${[...bidangBerubah].join(', ')})` : ''
            ringkasanList.push(
                jmlRincianBerubah === 1
                    ? `Rincian lembur diperbarui${detailBidang}`
                    : `${jmlRincianBerubah} rincian lembur diperbarui${detailBidang}`
            )
        }
    }

    if (!adaPerubahan) throw gagal('Tidak ada perubahan data yang dikirim', 400)
    if (ringkasanList.length > 0) {
        const ringkasan = potong(ringkasanList.join('; '), 255)
        await catatUbahHrd(conn, cfg, tiket, by, ringkasan)
        hasil.ringkasan_perubahan = ringkasan
    }
    return hasil
}

/**
 * Hapus / batalkan pengajuan oleh HRD (soft-delete status 'dibatalkan' + jejak alasan)
 * agar tetap memicu notifikasi ke karyawan & atasan terkait tanpa ubah schema DB.
 * Dilarang jika sudah ada nomor dokumen (IJN./LEM.) yang terbit.
 */
export async function hapusPengajuanHrd(conn, { jenis, tiket, alasan, by }) {
    const kunci = normalisasiJenis(jenis)
    if (!kunci) throw gagal('Jenis harus ijin atau lembur', 400)
    const cfg = JENIS[kunci]
    const alasanBersih = potong(alasan, 200)
    if (!alasanBersih) throw gagal('Alasan pembatalan wajib diisi', 400)

    const [hrows] = await conn.query(
        `SELECT * FROM \`${cfg.header}\` WHERE \`${cfg.tiket}\` = ? LIMIT 1 FOR UPDATE`,
        [tiket]
    )
    if (hrows.length === 0) throw gagal('Pengajuan tidak ditemukan', 404)
    const header = hrows[0]

    if (String(header[cfg.status] || '') === 'dibatalkan') {
        throw gagal('Pengajuan ini sudah dibatalkan sebelumnya', 409)
    }

    const [[dokRow]] = await conn.query(
        `SELECT COUNT(*) AS jml FROM \`${cfg.dtl}\`
         WHERE \`${cfg.tiket}\` = ? AND COALESCE(TRIM(\`${cfg.nomorDtl}\`), '') <> ''`,
        [tiket]
    )
    if (Number(dokRow?.jml || 0) > 0) {
        throw gagal(
            'Pengajuan yang sudah diterbitkan dokumennya (IJN/LEM) tidak dapat dibatalkan di sini',
            409
        )
    }

    // Pertahankan approver_nik agar sistem notifikasi tahu atasan yang sedang gilirannya saat dihapus.
    await conn.query(
        `UPDATE \`${cfg.header}\` SET \`${cfg.status}\` = 'dibatalkan' WHERE \`${cfg.tiket}\` = ?`,
        [tiket]
    )
    await conn.query(
        `INSERT INTO tpengajuan_approval
            (pa_jenis, pa_tiket, pa_nik, pa_tahap, pa_status, pa_alasan, pa_catatan, pa_by)
         VALUES (?, ?, ?, 'batal', 0, NULL, ?, ?)`,
        [cfg.key, tiket, header[cfg.pengaju], alasanBersih, 'HRD']
    )

    if (cfg.key === 'ijin') {
        const [links] = await conn.query(
            'SELECT lamp_id FROM tpengajuan_ijin_lampiran_link WHERE pj_tiket = ?',
            [tiket]
        )
        await conn.query('DELETE FROM tpengajuan_ijin_lampiran_link WHERE pj_tiket = ?', [tiket])
        for (const row of links) {
            await conn.query(
                `DELETE FROM tpengajuan_ijin_lampiran
                 WHERE lamp_id = ?
                   AND NOT EXISTS (SELECT 1 FROM tpengajuan_ijin_lampiran_link WHERE lamp_id = ?)`,
                [row.lamp_id, row.lamp_id]
            )
        }
    }

    return {
        jenis: cfg.key,
        tiket,
        status: 'dibatalkan',
        status_label: 'Dibatalkan oleh HRD',
        batal_alasan: alasanBersih,
        batal_oleh: by || 'HRD',
    }
}

/** Daftar pengajuan yang menunggu HRD (untuk integrasi HRIS). */
export async function daftarMenungguHrd(conn, { jenis, page = 1, perPage = 20 }) {
    const kunci = jenis ? normalisasiJenis(jenis) : null
    if (jenis && !kunci) throw gagal('Jenis harus ijin atau lembur', 400)
    const cfg = kunci ? JENIS[kunci] : null
    const daftar = cfg ? [cfg] : [JENIS.ijin, JENIS.lembur]
    const hasil = []

    for (const c of daftar) {
        const [rows] = await conn.query(
            `SELECT h.*, k.kar_nama AS pengaju_nama, k.kar_pab_kode AS pengaju_pabrik,
                    (SELECT COUNT(*) FROM \`${c.dtl}\` d WHERE d.\`${c.tiket}\` = h.\`${c.tiket}\`) AS jumlah_karyawan
             FROM \`${c.header}\` h
             LEFT JOIN tkaryawan k ON k.kar_Nik = h.\`${c.pengaju}\`
             WHERE h.\`${c.status}\` = ?
             ORDER BY h.\`${c.tanggalBuat}\` ASC`,
            [c.statusSetelahManager]
        )
        for (const r of rows) {
            hasil.push({
                jenis: c.key,
                jenis_label: c.label,
                tiket: r[c.tiket],
                pengaju_nik: r[c.pengaju],
                pengaju_nama: r.pengaju_nama,
                pengaju_pabrik: r.pengaju_pabrik,
                tanggal_buat: r[c.tanggalBuat],
                status: r[c.status],
                status_label: STATUS_LABEL[r[c.status]] || r[c.status],
                jumlah_karyawan: Number(r.jumlah_karyawan),
            })
        }
    }

    const hal = Math.max(1, parseInt(page, 10) || 1)
    const per = Math.min(100, Math.max(1, parseInt(perPage, 10) || 20))
    return {
        rows: hasil.slice((hal - 1) * per, hal * per),
        pagination: { page: hal, per_page: per, total: hasil.length, last_page: Math.ceil(hasil.length / per) },
    }
}
