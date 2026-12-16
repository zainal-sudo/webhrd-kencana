import ExcelJS from 'exceljs'
import { formatTanggal } from './tanggal.js'

const ID_HEADERS = ['NIK', 'Nama', 'Pabrik', 'Departemen', 'Jabatan', 'Bagian']
const QUARTERS = ['Penilaian Q1', 'Penilaian Q2', 'Penilaian Q3', 'Penilaian Q4']
const EVAL_HEADERS = ['Nomor', 'Tanggal', 'Tahun', 'Periode Bl', 'Periode s/d', 'Nilai', 'Kriteria', 'Keterangan']

const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' } }
const GROUP_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF243656' } }
const SUB_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334B73' } }

/** Sanitasi dan deduplikasi nama sheet Excel (maks 31 karakter, tanpa karakter ilegal). */
export function makeSheetName(kode, nama, usedNames) {
    const clean = (s) => String(s || '').replace(/[\\/*?:[\]]/g, ' ').replace(/\s+/g, ' ').trim()
    const k = clean(kode)
    const n = clean(nama)
    const base = (k && n ? `${k} - ${n}` : k || n || 'Tanpa Pabrik').slice(0, 31).trim() || 'Sheet'

    let candidate = base
    let seq = 2
    while (usedNames.has(candidate.toLowerCase())) {
        const suffix = ` (${seq++})`
        candidate = `${base.slice(0, 31 - suffix.length).trim()}${suffix}`
    }
    usedNames.add(candidate.toLowerCase())
    return candidate
}

function toNum(v) {
    if (v === null || v === undefined || v === '') return ''
    const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'))
    return Number.isFinite(n) ? n : ''
}

function quarterIndex(periode) {
    const p = toNum(periode)
    if (typeof p !== 'number' || p < 1 || p > 12) return -1
    return Math.floor((p - 1) / 3)
}

function populateSheet(ws, employees) {
    const totalCols = ID_HEADERS.length + QUARTERS.length * EVAL_HEADERS.length

    const row1 = [...ID_HEADERS]
    const row2 = ID_HEADERS.map(() => '')
    for (const label of QUARTERS) {
        row1.push(label, ...Array(EVAL_HEADERS.length - 1).fill(''))
        row2.push(...EVAL_HEADERS)
    }

    ws.addRow(row1)
    ws.addRow(row2)

    for (let c = 1; c <= ID_HEADERS.length; c++) {
        ws.mergeCells(1, c, 2, c)
    }
    for (let i = 0; i < QUARTERS.length; i++) {
        const startCol = ID_HEADERS.length + 1 + i * EVAL_HEADERS.length
        ws.mergeCells(1, startCol, 1, startCol + EVAL_HEADERS.length - 1)
    }

    const r1 = ws.getRow(1)
    const r2 = ws.getRow(2)
    r1.font = HEADER_FONT
    r2.font = HEADER_FONT
    r1.height = 22
    r2.height = 20
    for (let c = 1; c <= totalCols; c++) {
        const c1 = r1.getCell(c)
        c1.fill = GROUP_FILL
        c1.alignment = { vertical: 'middle', horizontal: c <= ID_HEADERS.length ? 'left' : 'center' }
        const c2 = r2.getCell(c)
        if (c > ID_HEADERS.length) {
            c2.fill = SUB_FILL
            c2.alignment = { vertical: 'middle', horizontal: 'center' }
        }
    }

    const widths = Array(totalCols).fill(8)
    for (let c = 0; c < ID_HEADERS.length; c++) widths[c] = ID_HEADERS[c].length
    for (let i = 0; i < QUARTERS.length; i++) {
        for (let j = 0; j < EVAL_HEADERS.length; j++) {
            widths[ID_HEADERS.length + i * EVAL_HEADERS.length + j] = EVAL_HEADERS[j].length
        }
    }

    for (const emp of employees) {
        const values = [emp.nik, emp.nama, emp.pabrik, emp.departemen, emp.jabatan, emp.bagian]
        for (let i = 0; i < QUARTERS.length; i++) {
            const it = emp.quarters[i]
            if (!it) {
                values.push('', '', '', '', '', '', '', '')
            } else {
                values.push(
                    it.nomor,
                    it.tanggal,
                    it.tahun,
                    it.periode,
                    it.periode2,
                    it.nilai,
                    it.kriteria,
                    it.keterangan
                )
            }
        }
        ws.addRow(values)
        for (let c = 0; c < values.length; c++) {
            const len = values[c] === null || values[c] === undefined ? 0 : String(values[c]).length
            if (len > widths[c]) widths[c] = len
        }
    }

    for (let c = 0; c < totalCols; c++) {
        ws.getColumn(c + 1).width = Math.min(45, Math.max(8, widths[c] + 2))
    }
    ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 2 }]
}

/** Bangun workbook penilaian 3 bulanan: sheet SEMUA di depan + 1 sheet per pabrik, 1 baris per karyawan, 4 blok kuartal (Q1–Q4). */
export function buildPenilaianWorkbook(rows) {
    const wb = new ExcelJS.Workbook()
    wb.creator = 'Web HRD Kencana'
    wb.created = new Date()

    const byPabrik = new Map()
    for (const r of rows || []) {
        const pabKode = String(r.Pabrik || '').trim()
        let pab = byPabrik.get(pabKode)
        if (!pab) {
            pab = { kode: pabKode, nama: String(r.PabrikNama || '').trim(), employees: new Map() }
            byPabrik.set(pabKode, pab)
        }
        const nik = String(r.Nik || '').trim()
        let emp = pab.employees.get(nik)
        if (!emp) {
            emp = {
                nik,
                nama: String(r.Nama || '').trim(),
                pabrik: pabKode,
                departemen: String(r.Departemen || '').trim(),
                jabatan: String(r.Jabatan || '').trim(),
                bagian: String(r.Bagian || '').trim(),
                quarters: [null, null, null, null],
            }
            pab.employees.set(nik, emp)
        } else {
            if (r.Nama) emp.nama = String(r.Nama).trim()
            if (r.Departemen) emp.departemen = String(r.Departemen).trim()
            if (r.Jabatan) emp.jabatan = String(r.Jabatan).trim()
            if (r.Bagian) emp.bagian = String(r.Bagian).trim()
        }
        const qIdx = quarterIndex(r.Periode)
        if (qIdx >= 0) {
            emp.quarters[qIdx] = {
                nomor: String(r.Nomor || ''),
                tanggal: formatTanggal(r.Tanggal),
                tahun: toNum(r.Tahun),
                periode: toNum(r.Periode),
                periode2: toNum(r.Periode2),
                nilai: toNum(r.Nilai),
                kriteria: String(r.Kriteria || ''),
                keterangan: String(r.Keterangan || ''),
            }
        }
    }

    const usedNames = new Set()
    if (byPabrik.size === 0) {
        populateSheet(wb.addWorksheet('Penilaian 3 Bulanan'), [])
        return wb
    }

    const pabrikSheets = []
    const allEmployees = []
    for (const pab of byPabrik.values()) {
        const employees = [...pab.employees.values()].sort((a, b) =>
            a.bagian.localeCompare(b.bagian, 'id') ||
            a.nama.localeCompare(b.nama, 'id') ||
            a.nik.localeCompare(b.nik, 'id')
        )
        pabrikSheets.push({ pab, employees })
        allEmployees.push(...employees)
    }

    usedNames.add('semua')
    populateSheet(wb.addWorksheet('SEMUA'), allEmployees)

    for (const { pab, employees } of pabrikSheets) {
        const ws = wb.addWorksheet(makeSheetName(pab.kode, pab.nama, usedNames))
        populateSheet(ws, employees)
    }

    return wb
}

export async function sendPenilaianExcel(res, rows) {
    const wb = buildPenilaianWorkbook(rows)
    const file = `Penilaian-3-Bulan_${new Date().toISOString().slice(0, 10)}.xlsx`
    const buf = await wb.xlsx.writeBuffer()
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`)
    res.setHeader('Content-Length', buf.byteLength)
    return res.status(200).send(Buffer.from(buf))
}
