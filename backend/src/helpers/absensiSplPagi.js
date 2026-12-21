/**
 * Kondisi SQL: karyawan memiliki >= 2 shift di `tkaryawanjadwal` DAN pada tanggal
 * absensi (`a.tanggal`) memiliki SPL (`tlembur_hdr` + `tlembur_dtl`) dengan jam mulai
 * sebelum pukul 12:00 (`lemd_jammulai < '12:00:00'`).
 *
 * Dipakai untuk mencegah status "Terlambat" (2) palsu saat karyawan multi-shift datang
 * lebih awal karena lembur pagi lalu trigger `tabsensi` mencocokkan ke shift sebelumnya.
 */
export const SQL_SPL_PAGI_MULTI_SHIFT = `(
    (SELECT COUNT(DISTINCT kj.karj_jd_id)
     FROM tkaryawanjadwal kj
     WHERE kj.karj_nik = k.kar_Nik) >= 2
    AND EXISTS (
        SELECT 1
        FROM tlembur_hdr lh
        INNER JOIN tlembur_dtl ld ON ld.lemd_lem_nomor = lh.lem_nomor
        WHERE lh.lem_tanggal = a.tanggal
          AND ld.lemd_kar_nik = k.kar_Nik
          AND ld.lemd_jammulai < '12:00:00'
    )
)`

export const SQL_STATUS_ABSENSI_EFEKTIF = `CASE WHEN a.status = 2 AND ${SQL_SPL_PAGI_MULTI_SHIFT} THEN 1 ELSE a.status END`
