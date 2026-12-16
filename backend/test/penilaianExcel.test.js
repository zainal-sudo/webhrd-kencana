import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPenilaianWorkbook, makeSheetName } from '../src/helpers/penilaianExcel.js'

test('Sheet SEMUA di depan + 1 sheet per pabrik, Departemen di semua sheet, 4 blok kuartal Q1-Q4', async () => {
    const wb = buildPenilaianWorkbook([
        {
            Pabrik: 'P01', PabrikNama: 'Kencana 1',
            Nomor: 'PB3.202603.0001', Tanggal: '2026-03-31', Tahun: 2026, Periode: 1, Periode2: 3,
            Nik: '001', Nama: 'Budi', Departemen: 'Manufaktur', Jabatan: 'Operator', Bagian: 'Produksi',
            Nilai: 48, Kriteria: 'A', Keterangan: 'Baik',
        },
        {
            Pabrik: 'P01', PabrikNama: 'Kencana 1',
            Nomor: 'PB3.202612.0001', Tanggal: '2026-12-31', Tahun: 2026, Periode: 10, Periode2: 12,
            Nik: '001', Nama: 'Budi', Departemen: 'Manufaktur', Jabatan: 'Senior Operator', Bagian: 'Produksi',
            Nilai: 40, Kriteria: 'B', Keterangan: 'Stabil',
        },
        {
            Pabrik: 'P01', PabrikNama: 'Kencana 1',
            Nomor: 'PB3.202610.0001', Tanggal: '2026-10-06', Tahun: 2026, Periode: 7, Periode2: 9,
            Nik: '002', Nama: 'Ani', Departemen: 'Umum', Jabatan: 'Staff', Bagian: 'Admin',
            Nilai: 30, Kriteria: 'C', Keterangan: 'Baru masuk',
        },
        {
            Pabrik: 'P02', PabrikNama: 'Kencana 2',
            Nomor: 'PB3.202606.0002', Tanggal: '2026-06-30', Tahun: 2026, Periode: 4, Periode2: 6,
            Nik: '001', Nama: 'Budi', Departemen: 'Quality', Jabatan: 'QC', Bagian: 'QC',
            Nilai: 50, Kriteria: 'A', Keterangan: 'Mutasi',
        },
    ])

    assert.deepEqual(wb.worksheets.map((s) => s.name), ['SEMUA', 'P01 - Kencana 1', 'P02 - Kencana 2'])

    // Sheet SEMUA: NIK, Nama, Pabrik (kode saja), Departemen, Jabatan, Bagian, Q1..Q4
    const semua = wb.getWorksheet('SEMUA')
    assert.equal(semua.rowCount, 5) // 2 header rows + 3 baris (2 dari P01, 1 dari P02; NIK 001 mutasi = 2 baris)
    assert.deepEqual(semua.getRow(1).values.slice(1, 7), ['NIK', 'Nama', 'Pabrik', 'Departemen', 'Jabatan', 'Bagian'])
    assert.equal(semua.getRow(1).getCell(7).value, 'Penilaian Q1')
    assert.equal(semua.getRow(1).getCell(31).value, 'Penilaian Q4')
    assert.deepEqual(semua.getRow(3).values.slice(1, 7), ['002', 'Ani', 'P01', 'Umum', 'Staff', 'Admin'])
    assert.deepEqual(semua.getRow(4).values.slice(1, 7), ['001', 'Budi', 'P01', 'Manufaktur', 'Senior Operator', 'Produksi'])
    assert.deepEqual(semua.getRow(5).values.slice(1, 7), ['001', 'Budi', 'P02', 'Quality', 'QC', 'QC'])

    const s1 = wb.getWorksheet('P01 - Kencana 1')
    assert.equal(s1.rowCount, 4) // 2 header rows + 2 karyawan
    assert.deepEqual(s1.getRow(1).values.slice(1, 7), ['NIK', 'Nama', 'Pabrik', 'Departemen', 'Jabatan', 'Bagian'])
    assert.equal(s1.getRow(1).getCell(7).value, 'Penilaian Q1')
    assert.equal(s1.getRow(1).getCell(15).value, 'Penilaian Q2')
    assert.equal(s1.getRow(1).getCell(23).value, 'Penilaian Q3')
    assert.equal(s1.getRow(1).getCell(31).value, 'Penilaian Q4')
    assert.equal(s1.getRow(2).getCell(10).value, 'Periode Bl')
    assert.equal(s1.getRow(2).getCell(11).value, 'Periode s/d')

    // Ani (Admin) hanya dinilai di Q3 (periode 7-9): Q1, Q2, Q4 kosong
    const ani = s1.getRow(3)
    assert.deepEqual(ani.values.slice(1, 7), ['002', 'Ani', 'P01', 'Umum', 'Staff', 'Admin'])
    assert.equal(ani.getCell(7).value, '')  // Q1 kosong
    assert.equal(ani.getCell(15).value, '') // Q2 kosong
    assert.deepEqual(ani.values.slice(23, 31), [
        'PB3.202610.0001', '06/10/2026', 2026, 7, 9, 30, 'C', 'Baru masuk',
    ])
    assert.equal(ani.getCell(31).value, '') // Q4 kosong

    // Budi punya Q1 dan Q4; Q2 dan Q3 kosong
    const budi = s1.getRow(4)
    assert.equal(budi.getCell(1).value, '001')
    assert.equal(budi.getCell(3).value, 'P01')
    assert.equal(budi.getCell(4).value, 'Manufaktur')
    assert.equal(budi.getCell(5).value, 'Senior Operator')
    assert.equal(budi.getCell(7).value, 'PB3.202603.0001')  // Q1
    assert.equal(budi.getCell(12).value, 48)
    assert.equal(budi.getCell(15).value, '')                // Q2 kosong
    assert.equal(budi.getCell(23).value, '')                // Q3 kosong
    assert.equal(budi.getCell(31).value, 'PB3.202612.0001') // Q4
    assert.equal(budi.getCell(36).value, 40)

    // Budi di P02 masuk Q2 (periode 4-6)
    const s2 = wb.getWorksheet('P02 - Kencana 2')
    const budiP2 = s2.getRow(3)
    assert.equal(budiP2.getCell(3).value, 'P02')
    assert.equal(budiP2.getCell(7).value, '')
    assert.equal(budiP2.getCell(15).value, 'PB3.202606.0002')
    assert.equal(budiP2.getCell(20).value, 50)

    const buf = await wb.xlsx.writeBuffer()
    assert.ok(buf.byteLength > 0)
})

test('1 pabrik tetap membuat sheet SEMUA di depan', () => {
    const wb = buildPenilaianWorkbook([
        {
            Pabrik: 'P01', PabrikNama: 'Kencana 1',
            Nomor: 'PB3.202603.0001', Tanggal: '2026-03-31', Tahun: 2026, Periode: 1, Periode2: 3,
            Nik: '001', Nama: 'Budi', Departemen: 'Manufaktur', Jabatan: 'Operator', Bagian: 'Produksi',
            Nilai: 48, Kriteria: 'A', Keterangan: '',
        },
    ])
    assert.deepEqual(wb.worksheets.map((s) => s.name), ['SEMUA', 'P01 - Kencana 1'])
})

test('Sanitasi & deduplikasi nama sheet + fallback data kosong tetap punya 4 kuartal', () => {
    const used = new Set()
    const n1 = makeSheetName('P01/A', 'Pabrik Sangat Panjang Sekali Untuk Diuji: [Test]', used)
    const n2 = makeSheetName('P01/A', 'Pabrik Sangat Panjang Sekali Untuk Diuji: [Test]', used)
    assert.ok(n1.length <= 31)
    assert.ok(n2.length <= 31)
    assert.notEqual(n1.toLowerCase(), n2.toLowerCase())
    assert.doesNotMatch(n1, /[\\/*?:[\]]/)

    const emptyWb = buildPenilaianWorkbook([])
    assert.equal(emptyWb.worksheets.length, 1)
    assert.equal(emptyWb.worksheets[0].name, 'Penilaian 3 Bulanan')
    assert.equal(emptyWb.worksheets[0].rowCount, 2)
    assert.equal(emptyWb.worksheets[0].getRow(1).getCell(31).value, 'Penilaian Q4')
})
