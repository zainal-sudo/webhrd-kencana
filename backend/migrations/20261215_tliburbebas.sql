-- 20261215 - Tabel tanggal yang dibebaskan dari kewajiban otorisasi atasan
-- pada input Ijin (V1) dan Lembur (V1). Dipakai untuk tanggal khusus saat
-- terjadi kendala sistem (server down, pemadaman, dsb.).
--
-- Dibuat otomatis oleh backend bila belum ada (ensureLiburBebasTable pada
-- ijinController.js dan simpleMasters.js), tetapi migrasi ini disediakan untuk
-- pembuatan manual oleh admin DB.

CREATE TABLE IF NOT EXISTS tliburbebas (
    lb_tanggal DATE NOT NULL,
    lb_keterangan VARCHAR(200) DEFAULT NULL,
    lb_created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (lb_tanggal)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
