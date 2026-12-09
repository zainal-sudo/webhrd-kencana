import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { prosesHrd, ubahPengajuanHrd } from '../src/services/transaksi/approvalHrdService.js'
import { denganKunciNomor, nomorDokumenBerikut } from '../src/helpers/nomor.js'

function buatDb() {
    const db = new DatabaseSync(':memory:')
    db.exec(`
        CREATE TABLE tjenisijin (ji_id INTEGER PRIMARY KEY, ji_keterangan TEXT);
        INSERT INTO tjenisijin VALUES (1, 'Terlambat'), (2, '1/2 Hari'), (3, 'Tidak Masuk');

        CREATE TABLE tijin (
            ij_nomor TEXT PRIMARY KEY,
            ij_ji_id INTEGER,
            ij_tanggal TEXT,
            ij_nik TEXT,
            ij_jam TEXT,
            ij_jam2 TEXT,
            ij_keterangan INTEGER,
            ij_alasan TEXT,
            no_tiket TEXT
        );

        CREATE TABLE tpengajuan_ijin (
            pj_tiket TEXT PRIMARY KEY,
            pj_tipe TEXT DEFAULT 'mandiri',
            pj_pengaju_nik TEXT DEFAULT '1001',
            pj_ji_id INTEGER,
            pj_ij_tanggal TEXT DEFAULT '2026-12-01',
            pj_ij_tanggal2 TEXT DEFAULT '2026-12-01',
            pj_jam TEXT DEFAULT '08:00:00',
            pj_jam2 TEXT DEFAULT '00:00:00',
            pj_alasan TEXT,
            pj_status TEXT,
            pj_approver_nik TEXT,
            pj_approver_level INTEGER DEFAULT 1,
            pj_hrd_ubah_by TEXT,
            pj_hrd_ubah_pada TEXT,
            pj_hrd_ubah_ringkasan TEXT
        );
        INSERT INTO tpengajuan_ijin (pj_tiket, pj_tipe, pj_ji_id, pj_ij_tanggal, pj_ij_tanggal2, pj_jam, pj_jam2, pj_alasan, pj_status, pj_approver_nik) VALUES
            ('IJ-001', 'mandiri', 1, '2026-12-01', '2026-12-01', '08:00:00', '00:00:00', 'Ban bocor', 'menunggu_hrd', NULL),
            ('IJ-002', 'mandiri', 1, '2026-12-02', '2026-12-02', '08:30:00', '00:00:00', 'Belum manager', 'menunggu_manager', 'MGR1'),
            ('IJ-003', 'kolektif', 2, '2026-12-03', '2026-12-03', '08:00:00', '12:00:00', 'Belum atasan', 'menunggu_atasan', 'ATS1'),
            ('IJ-FIN', 'mandiri', 1, '2026-12-01', '2026-12-01', '08:00:00', '00:00:00', 'Sudah selesai', 'diterima', NULL);

        CREATE TABLE tpengajuan_lembur (
            pl_tiket TEXT PRIMARY KEY,
            pl_tipe TEXT DEFAULT 'kolektif',
            pl_tanggal TEXT DEFAULT '2026-11-30',
            pl_jenis_kerja TEXT,
            pl_status TEXT,
            pl_approver_nik TEXT,
            pl_approver_level INTEGER DEFAULT 1,
            pl_hrd_ubah_by TEXT,
            pl_hrd_ubah_pada TEXT,
            pl_hrd_ubah_ringkasan TEXT
        );
        CREATE TABLE tpengajuan_lembur_dtl (
            pl_tiket TEXT,
            pl_nik TEXT,
            pl_tanggal TEXT,
            pl_jammulai TEXT DEFAULT '17:00:00',
            pl_jamakhir TEXT DEFAULT '20:00:00',
            pl_keterangan TEXT,
            pl_panggilan INTEGER DEFAULT 0,
            pl_lem_nomor TEXT
        );
        INSERT INTO tpengajuan_lembur (pl_tiket, pl_tanggal, pl_jenis_kerja, pl_status) VALUES
            ('LB-001', '2026-11-30', 'Packing', 'menunggu_hrd'),
            ('LB-002', '2026-11-30', 'Packing', 'diterima');
        INSERT INTO tpengajuan_lembur_dtl (pl_tiket, pl_nik, pl_tanggal, pl_jammulai, pl_jamakhir, pl_keterangan, pl_lem_nomor) VALUES
            ('LB-001', '1001', '2026-11-30', '17:00:00', '20:00:00', 'Keterangan awal', NULL),
            ('LB-001', '1002', '2026-11-30', '17:00:00', '20:00:00', 'Sudah terbit SPL', 'LEM.202611.0001');
    `)
    const conn = {
        async query(sql, params = []) {
            const clean = sql
                .replace(/`([a-zA-Z0-9_]+)`/g, '$1')
                .replace(/\s+FOR UPDATE\b/gi, '')
                .replace(/RIGHT\(([^,]+),\s*(\d+)\)/gi, 'SUBSTR($1, -$2)')
            if (clean.trim().toUpperCase().startsWith('SELECT')) {
                return [db.prepare(clean).all(...params)]
            }
            const res = db.prepare(clean).run(...params)
            return [{ affectedRows: Number(res.changes) }]
        },
    }
    return { db, conn }
}

test('ubahPengajuanHrd ijin: berhasil ubah jenis_ijin dan alasan pada status menunggu_hrd', async () => {
    const { db, conn } = buatDb()
    const hasil = await ubahPengajuanHrd(conn, {
        jenis: 'ijin',
        tiket: 'IJ-001',
        data: { jenis_ijin_id: 3, alasan: 'Demam tinggi (surat dokter)' },
        by: 'HRD',
    })
    assert.equal(hasil.jenis_ijin_id, 3)
    assert.equal(hasil.jenis_ijin, 'Tidak Masuk')
    const row = db.prepare('SELECT pj_ji_id, pj_alasan, pj_hrd_ubah_by, pj_hrd_ubah_pada, pj_hrd_ubah_ringkasan FROM tpengajuan_ijin WHERE pj_tiket = ?').get('IJ-001')
    assert.deepEqual(
        { pj_ji_id: row.pj_ji_id, pj_alasan: row.pj_alasan },
        { pj_ji_id: 3, pj_alasan: 'Demam tinggi (surat dokter)' }
    )
    assert.equal(row.pj_hrd_ubah_by, 'HRD')
    assert.ok(row.pj_hrd_ubah_pada)
    assert.match(row.pj_hrd_ubah_ringkasan, /Jenis izin: Terlambat -> Tidak Masuk/)
})

test('ubahPengajuanHrd ijin: simpan tanpa perubahan nyata tidak memicu jejak notifikasi', async () => {
    const { db, conn } = buatDb()
    const hasil = await ubahPengajuanHrd(conn, {
        jenis: 'ijin',
        tiket: 'IJ-001',
        data: { jenis_ijin_id: 1, alasan: 'Ban bocor' },
        by: 'HRD',
    })
    assert.equal(hasil.ringkasan_perubahan, undefined)
    const row = db.prepare('SELECT pj_hrd_ubah_pada, pj_hrd_ubah_ringkasan FROM tpengajuan_ijin WHERE pj_tiket = ?').get('IJ-001')
    assert.equal(row.pj_hrd_ubah_pada, null)
    assert.equal(row.pj_hrd_ubah_ringkasan, null)
})

test('ubahPengajuanHrd ijin: boleh ubah tanggal/jam pada status menunggu_atasan & menunggu_manager, ditolak 409 jika sudah final', async () => {
    const { db, conn } = buatDb()
    const rMgr = await ubahPengajuanHrd(conn, {
        jenis: 'ijin',
        tiket: 'IJ-002',
        data: { jenis_ijin_id: 2, tanggal: '2026-12-04', tanggal2: '2026-12-05', jam: '09:00', jam2: '13:00' },
        by: 'HRD',
    })
    assert.equal(rMgr.tanggal, '2026-12-04')
    assert.equal(rMgr.tanggal2, '2026-12-05')
    assert.equal(rMgr.jam, '09:00:00')
    assert.equal(rMgr.jam2, '13:00:00')
    const rowMgr = db.prepare('SELECT pj_ij_tanggal, pj_ij_tanggal2, pj_jam, pj_jam2, pj_hrd_ubah_ringkasan FROM tpengajuan_ijin WHERE pj_tiket = ?').get('IJ-002')
    assert.equal(rowMgr.pj_ij_tanggal, '2026-12-04')
    assert.equal(rowMgr.pj_ij_tanggal2, '2026-12-05')
    assert.match(rowMgr.pj_hrd_ubah_ringkasan, /Tanggal: 02\/12\/2026 -> 04\/12\/2026 s\/d 05\/12\/2026/)
    assert.match(rowMgr.pj_hrd_ubah_ringkasan, /Jam: 08:30 -> 09:00-13:00/)

    const rAts = await ubahPengajuanHrd(conn, {
        jenis: 'ijin',
        tiket: 'IJ-003',
        data: { tanggal: '2026-12-06', tanggal2: '2026-12-08', jam: '10:00', jam2: '14:00' },
        by: 'HRD',
    })
    assert.equal(rAts.tanggal, '2026-12-06')
    assert.equal(rAts.tanggal2, '2026-12-06')

    await assert.rejects(
        () => ubahPengajuanHrd(conn, { jenis: 'ijin', tiket: 'IJ-FIN', data: { alasan: 'Coba ubah' }, by: 'HRD' }),
        (err) => err.statusCode === 409
    )
})

test('ubahPengajuanHrd ijin: validasi jenis_ijin_id tidak valid (400)', async () => {
    const { conn } = buatDb()
    await assert.rejects(
        () => ubahPengajuanHrd(conn, { jenis: 'ijin', tiket: 'IJ-001', data: { jenis_ijin_id: 999 }, by: 'HRD' }),
        (err) => err.statusCode === 400
    )
})

test('ubahPengajuanHrd lembur: ubah jenis_kerja, tanggal, jam, panggilan & uraian rincian pending saja (yang sudah terbit SPL tidak berubah)', async () => {
    const { db, conn } = buatDb()
    const hasil = await ubahPengajuanHrd(conn, {
        jenis: 'lembur',
        tiket: 'LB-001',
        data: {
            jenis_kerja: 'Finishing & QC',
            rincian: [
                {
                    nik: '1001',
                    tanggal: '2026-11-30',
                    tanggal_baru: '2026-12-01',
                    jam_mulai: '18:00',
                    jam_akhir: '21:30',
                    keterangan: 'Revisi HRD',
                    panggilan: 1,
                },
                { nik: '1002', tanggal: '2026-11-30', keterangan: 'Harusnya tidak berubah' },
            ],
        },
        by: 'HRD',
    })
    assert.equal(hasil.jenis_kerja, 'Finishing & QC')
    assert.equal(hasil.jumlah_rincian_diubah, 1)

    const hdr = db.prepare('SELECT pl_jenis_kerja, pl_hrd_ubah_by, pl_hrd_ubah_pada, pl_hrd_ubah_ringkasan FROM tpengajuan_lembur WHERE pl_tiket = ?').get('LB-001')
    assert.equal(hdr.pl_jenis_kerja, 'Finishing & QC')
    assert.equal(hdr.pl_hrd_ubah_by, 'HRD')
    assert.ok(hdr.pl_hrd_ubah_pada)
    assert.match(hdr.pl_hrd_ubah_ringkasan, /Jenis kerja: Finishing & QC/)
    assert.match(hdr.pl_hrd_ubah_ringkasan, /Rincian lembur diperbarui/)

    const d1 = db.prepare('SELECT pl_tanggal, pl_jammulai, pl_jamakhir, pl_keterangan, pl_panggilan FROM tpengajuan_lembur_dtl WHERE pl_tiket = ? AND pl_nik = ?').get('LB-001', '1001')
    const d2 = db.prepare('SELECT pl_keterangan FROM tpengajuan_lembur_dtl WHERE pl_tiket = ? AND pl_nik = ?').get('LB-001', '1002')
    assert.deepEqual({ ...d1 }, {
        pl_tanggal: '2026-12-01',
        pl_jammulai: '18:00:00',
        pl_jamakhir: '21:30:00',
        pl_keterangan: 'Revisi HRD',
        pl_panggilan: 1,
    })
    assert.equal(d2.pl_keterangan, 'Sudah terbit SPL')
})

test('ubahPengajuanHrd lembur: ditolak 409 jika status sudah diterima', async () => {
    const { conn } = buatDb()
    await assert.rejects(
        () => ubahPengajuanHrd(conn, { jenis: 'lembur', tiket: 'LB-002', data: { jenis_kerja: 'Ubah' }, by: 'HRD' }),
        (err) => err.statusCode === 409
    )
})

test('prosesHrd ijin: keterangan wajib ditentukan HRD saat menyetujui (tanpa kolom pj_keterangan)', async () => {
    const { db, conn } = buatDb()
    db.exec(`
        INSERT INTO tpengajuan_ijin (pj_tiket, pj_ji_id, pj_alasan, pj_status)
        VALUES ('IJ-NULL', 3, 'Demam', 'menunggu_hrd');
        CREATE TABLE tpengajuan_ijin_dtl (pj_tiket TEXT, pj_nik TEXT, pj_ij_nomor TEXT);
        CREATE TABLE tpengajuan_approval (pa_jenis TEXT, pa_tiket TEXT, pa_nik TEXT, pa_tahap TEXT, pa_status INTEGER, pa_alasan TEXT, pa_catatan TEXT, pa_by TEXT, pa_pada TEXT);
        INSERT INTO tpengajuan_ijin_dtl VALUES ('IJ-NULL', '1001', NULL);
    `)
    await assert.rejects(
        () => prosesHrd(conn, { jenis: 'ijin', tiket: 'IJ-NULL', aksi: 'setuju', by: 'HRD', niks: ['1001'] }),
        (err) => err.statusCode === 400 && /Keterangan izin/i.test(err.message)
    )
    await assert.rejects(
        () => prosesHrd(conn, { jenis: 'ijin', tiket: 'IJ-NULL', aksi: 'setuju', keterangan: 9, by: 'HRD', niks: ['1001'] }),
        (err) => err.statusCode === 400 && /tidak valid/i.test(err.message)
    )
})

test('prosesHrd langsung dari menunggu_atasan mencatat di tpengajuan_approval & mengosongkan approver_nik', async () => {
    const { db } = buatDb()
    db.exec(`
        CREATE TABLE tpengajuan_ijin_dtl (pj_tiket TEXT, pj_nik TEXT, pj_ij_nomor TEXT);
        CREATE TABLE tpengajuan_approval (
            pa_jenis TEXT, pa_tiket TEXT, pa_nik TEXT, pa_tahap TEXT,
            pa_status INTEGER, pa_alasan TEXT, pa_catatan TEXT, pa_by TEXT, pa_pada TEXT,
            UNIQUE(pa_jenis, pa_tiket, pa_nik, pa_tahap)
        );
        INSERT INTO tpengajuan_ijin_dtl VALUES ('IJ-003', '2001', NULL);
    `)
    const connUpsert = {
        async query(sql, params = []) {
            const clean = sql
                .replace(/`([a-zA-Z0-9_]+)`/g, '$1')
                .replace(/\s+FOR UPDATE\b/gi, '')
                .replace(/ON DUPLICATE KEY UPDATE[\s\S]*$/i, '')
            if (clean.trim().toUpperCase().startsWith('SELECT')) {
                return [db.prepare(clean).all(...params)]
            }
            const res = db.prepare(clean).run(...params)
            return [{ affectedRows: Number(res.changes) }]
        },
    }
    const res = await prosesHrd(connUpsert, {
        jenis: 'ijin',
        tiket: 'IJ-003',
        aksi: 'tolak',
        alasan: '1',
        catatan: 'Langsung diproses HRD',
        by: 'HRD',
        niks: ['2001'],
    })
    assert.equal(res.langsung_hrd, true)
    assert.equal(res.status, 'ditolak')
    const hdr = db.prepare('SELECT pj_status, pj_approver_nik FROM tpengajuan_ijin WHERE pj_tiket = ?').get('IJ-003')
    assert.equal(hdr.pj_status, 'ditolak')
    assert.equal(hdr.pj_approver_nik, null)
    const pa = db.prepare("SELECT pa_tahap, pa_status, pa_by FROM tpengajuan_approval WHERE pa_tiket = 'IJ-003'").all()
    assert.equal(pa.length, 1)
    assert.deepEqual({ ...pa[0] }, { pa_tahap: 'hrd', pa_status: 2, pa_by: 'HRD' })
})

test('denganKunciNomor & nomorDokumenBerikut: lock dilepas walau error, timeout -> 503, nomor urut tanpa tnomor_dokumen', async () => {
    const events = []
    const mockConn = {
        async query(sql, params) {
            if (sql.includes('GET_LOCK')) {
                events.push(['GET', params[0]])
                return [[{ ok: 1 }]]
            }
            if (sql.includes('RELEASE_LOCK')) {
                events.push(['RELEASE', params[0]])
                return [[{ ok: 1 }]]
            }
            return [[]]
        },
    }
    await assert.rejects(
        () => denganKunciNomor(mockConn, 'IJN.', async () => { throw new Error('boom') }),
        /boom/
    )
    assert.deepEqual(events, [
        ['GET', 'hrd2:nomor:IJN'],
        ['RELEASE', 'hrd2:nomor:IJN'],
    ])

    const busyConn = {
        async query(sql) {
            if (sql.includes('GET_LOCK')) return [[{ ok: 0 }]]
            return [[]]
        },
    }
    await assert.rejects(
        () => denganKunciNomor(busyConn, 'LEM.', async () => 'ok'),
        (err) => err.statusCode === 503
    )

    const { db, conn } = buatDb()
    assert.equal(await nomorDokumenBerikut(conn, 'IJN.', '2026-12-03'), 'IJN.202612.0001')
    db.prepare("INSERT INTO tijin (ij_nomor, ij_tanggal, ij_nik) VALUES ('IJN.202612.0001', '2026-12-03', '1001')").run()
    assert.equal(await nomorDokumenBerikut(conn, 'IJN.', '2026-12-05'), 'IJN.202612.0002')
})
