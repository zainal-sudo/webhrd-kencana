import test from 'node:test'
import assert from 'node:assert/strict'
import {
    isPdfBuffer,
    labelStatusFotoLogin,
    validasiRetensiHari,
    validasiUrlPanduan,
} from '../src/controllers/laporan/fotoLoginController.js'

test('validasiRetensiHari hanya menerima bilangan bulat 1..365', () => {
    assert.equal(validasiRetensiHari(0).ok, false)
    assert.equal(validasiRetensiHari(366).ok, false)
    assert.equal(validasiRetensiHari('7.5').ok, false)
    assert.equal(validasiRetensiHari('').ok, false)

    assert.deepEqual(validasiRetensiHari(1), { ok: true, hari: 1 })
    assert.deepEqual(validasiRetensiHari('7'), { ok: true, hari: 7 })
    assert.deepEqual(validasiRetensiHari(365), { ok: true, hari: 365 })
})

test('labelStatusFotoLogin memetakan semua status dengan benar', () => {
    assert.equal(labelStatusFotoLogin('ada_foto'), 'Ada Foto')
    assert.equal(labelStatusFotoLogin('dilewati_tanpa_kamera'), 'Dilewati (Tanpa Kamera)')
    assert.equal(labelStatusFotoLogin('dilewati_izin_ditolak'), 'Dilewati (Izin Ditolak)')
    assert.equal(labelStatusFotoLogin('dilewati_pengguna'), 'Dilewati Pengguna')
    assert.equal(labelStatusFotoLogin('foto_dihapus'), 'Foto Dihapus')
})

test('validasiUrlPanduan menolak skema berbahaya dan menerima http/https atau kosong', () => {
    assert.deepEqual(validasiUrlPanduan(''), { ok: true, url: '' })
    assert.equal(validasiUrlPanduan('javascript:alert(1)').ok, false)
    assert.equal(validasiUrlPanduan('bukan-url').ok, false)
    assert.equal(validasiUrlPanduan('https://drive.google.com/file/d/123/view').ok, true)
})

test('isPdfBuffer memverifikasi magic bytes %PDF-', () => {
    assert.equal(isPdfBuffer(Buffer.from('%PDF-1.7\n...')), true)
    assert.equal(isPdfBuffer(Buffer.from('<html>bukan pdf</html>')), false)
})
