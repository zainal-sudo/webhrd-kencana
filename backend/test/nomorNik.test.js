import test from 'node:test'
import assert from 'node:assert/strict'
import { prefixPabrikNik } from '../src/helpers/nomor.js'

test('prefixPabrikNik hanya mengambil digit dan tidak pernah menghasilkan huruf', () => {
    assert.equal(prefixPabrikNik('P01'), '01')
    assert.equal(prefixPabrikNik('P04'), '04')
    assert.equal(prefixPabrikNik('P012'), '01')
    assert.equal(prefixPabrikNik('P042'), '04')
    assert.equal(prefixPabrikNik('K13'), '13')
    assert.equal(prefixPabrikNik('SL1'), '01')
    assert.equal(prefixPabrikNik('HO'), '00')
    assert.equal(prefixPabrikNik('KBD'), '00')
    assert.equal(prefixPabrikNik(''), '00')
    assert.equal(prefixPabrikNik(null), '00')
})
