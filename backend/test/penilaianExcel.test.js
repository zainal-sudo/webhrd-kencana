import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPenilaianWorkbook, makeSheetName } from '../src/helpers/penilaianExcel.js'

test('1 sheet per pabrik, 1 baris per karyawan (rapat kiri), periode 2 kolom', async () => {
    const wb = buildPenilaianWorkbook([
        {
            Pabrik: 'P01', PabrikNama: 'Kencana 1',
            Nomor: 'PB3.202603.0001', Tanggal: '2026-03-31', Tahun: 2026, Periode: 1, Periode2: 3,
            Nik: '001', Nama: 'Budi', Jabatan: 'Operator', Bagian: 'Produksi',
            Nilai: 48, Kriteria: 'A', Keterangan: 'Baik',
        },
        {
            Pabrik: 'P01', PabrikNama: 'Kencana 1',
            Nomor: 'PB3.202606.0001', Tanggal: '2026-06-30', Tahun: 2026, Periode: 4, Periode2: 6,
            Nik: '001', Nama: 'Budi', Jabatan: 'Senior Operator', Bagian: 'Produksi',
            Nilai: 40, Kriteria: 'B', Keterangan: 'Stabil',
        },
        {
            Pabrik: 'P01', PabrikNama: 'Kencana 1',
            Nomor: 'PB3.202606.0001', Tanggal: '2026-06-30', Tahun: 2026, Periode: 4, Periode2: 6,
            Nik: '002', Nama: 'Ani', Jabatan: 'Staff', Bagian: 'Admin',
            Nilai: 30, Kriteria: 'C', Keterangan: 'Baru masuk',
        },
        {
            Pabrik: 'P02', PabrikNama: 'Kencana 2',
            Nomor: 'PB3.202603.0002', Tanggal: '2026-03-31', Tahun: 2026, Periode: 1, Periode2: 3,
            Nik: '009', Nama: 'Candra', Jabatan: 'QC', Bagian: 'QC',
            Nilai: 50, Kriteria: 'A', Keterangan: '',
        },
    ])

    assert.deepEqual(wb.worksheets.map((s) => s.name), ['P01 - Kencana 1', 'P02 - Kencana 2'])

    const s1 = wb.getWorksheet('P01 - Kencana 1')
    assert.equal(s1.rowCount, 4) // 2 header rows + 2 karyawan
    assert.equal(s1.getRow(1).getCell(1).value, 'NIK')
    assert.equal(s1.getRow(1).getCell(5).value, 'Penilaian 1')
    assert.equal(s1.getRow(1).getCell(13).value, 'Penilaian 2')
    assert.equal(s1.getRow(2).getCell(8).value, 'Periode Bl')
    assert.equal(s1.getRow(2).getCell(9).value, 'Periode s/d')

    // Ani (Admin) urut sebelum Budi (Produksi); Ani rapat kiri di Penilaian 1
    const ani = s1.getRow(3)
    assert.deepEqual(ani.values.slice(1, 13), [
        '002', 'Ani', 'Staff', 'Admin',
        'PB3.202606.0001', '30/06/2026', 2026, 4, 6, 30, 'C', 'Baru masuk',
    ])
    assert.equal(ani.getCell(13).value, '')

    // Budi punya 2 penilaian dalam 1 baris + jabatan terbaru
    const budi = s1.getRow(4)
    assert.equal(budi.getCell(1).value, '001')
    assert.equal(budi.getCell(3).value, 'Senior Operator')
    assert.equal(budi.getCell(5).value, 'PB3.202603.0001')
    assert.equal(budi.getCell(10).value, 48)
    assert.equal(budi.getCell(13).value, 'PB3.202606.0001')
    assert.equal(budi.getCell(18).value, 40)

    const buf = await wb.xlsx.writeBuffer()
    assert.ok(buf.byteLength > 0)
})

test('Sanitasi & deduplikasi nama sheet + fallback data kosong', () => {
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
})
