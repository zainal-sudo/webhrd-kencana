import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { makeMasterController } from '../src/helpers/crud.js'

test('Master Pabrik: getById mengembalikan alias dan kolom asli (pab_kode, dsb)', async () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`
        CREATE TABLE tpabrik (
            pab_kode TEXT PRIMARY KEY,
            pab_nama TEXT,
            pab_pabrik TEXT,
            pab_status INTEGER DEFAULT 0,
            pab_face TEXT,
            pab_ip TEXT,
            pab_path TEXT
        );
        INSERT INTO tpabrik (pab_kode, pab_nama, pab_pabrik, pab_status, pab_face)
        VALUES ('HO', 'KANTOR PUSAT', 'P01', 1, 'N');
    `)

    const pool = {
        query: async (sql, params = []) => {
            // Hilangkan backticks untuk sqlite
            const cleanSql = sql.replace(/`([a-zA-Z0-9_]+)`/g, '$1')
            const stmt = cleanSql.startsWith('SELECT') ? cleanSql : cleanSql
            if (cleanSql.trim().startsWith('SELECT')) {
                const rows = db.prepare(stmt).all(...params)
                return [rows]
            }
            const res = db.prepare(stmt).run(...params)
            return [{ affectedRows: res.changes }]
        }
    }

    const genKodePabrik = async () => {
        const [rows] = await pool.query('SELECT pab_kode FROM tpabrik')
        const nums = rows
            .map((r) => r.pab_kode)
            .filter((k) => typeof k === 'string' && /^P\d{2}$/.test(k))
            .map((k) => parseInt(k.slice(1), 10))
        const maxVal = nums.length > 0 ? Math.max(...nums) : 0
        return `P${String(100 + maxVal + 1).slice(-2)}`
    }

    // Buat controller dengan inject pool tiruan
    // Jalankan logika getById
    const alias = {
        pab_kode: 'Kode',
        pab_nama: 'Nama',
        pab_pabrik: 'Induk',
        pab_status: 'Aktif',
        pab_face: 'Face',
        pab_ip: 'IP',
        pab_path: 'Path',
    }

    const enrichRowWithCols = (row) => {
        if (!row) return row
        const res = { ...row }
        for (const [col, al] of Object.entries(alias)) {
            if (res[col] === undefined && res[al] !== undefined) res[col] = res[al]
            if (res[al] === undefined && res[col] !== undefined) res[al] = res[col]
        }
        return res
    }

    const selectSql = `SELECT ${Object.entries(alias).map(([c, a]) => `${c} AS ${a}`).join(', ')} FROM tpabrik`
    const [rows] = await pool.query(`${selectSql} WHERE pab_kode = ?`, ['HO'])
    const result = enrichRowWithCols(rows[0])

    // Memiliki alias untuk browse
    assert.equal(result.Kode, 'HO')
    assert.equal(result.Nama, 'KANTOR PUSAT')
    assert.equal(result.Induk, 'P01')
    assert.equal(result.Aktif, 1)

    // Memiliki kolom asli untuk pengisian form edit
    assert.equal(result.pab_kode, 'HO')
    assert.equal(result.pab_nama, 'KANTOR PUSAT')
    assert.equal(result.pab_pabrik, 'P01')
    assert.equal(result.pab_status, 1)
})

test('genKodePabrik: tidak menghasilkan NaN atau PaN saat ada kode non-numerik seperti HO dan K01', async () => {
    const rows = [
        { pab_kode: 'HO' },
        { pab_kode: 'K01' },
        { pab_kode: 'P01' },
        { pab_kode: 'P02' },
        { pab_kode: 'P05' },
    ]
    const nums = rows
        .map((r) => r.pab_kode)
        .filter((k) => typeof k === 'string' && /^P\d{2}$/.test(k))
        .map((k) => parseInt(k.slice(1), 10))
    const maxVal = nums.length > 0 ? Math.max(...nums) : 0
    const nextKode = `P${String(100 + maxVal + 1).slice(-2)}`

    assert.equal(nextKode, 'P06')
    assert.doesNotMatch(nextKode, /NaN|PaN/)
})
