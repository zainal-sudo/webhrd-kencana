/**
 * Helper rantai persetujuan berjenjang (mirror read-only untuk HRIS).
 * Sumber aturan tunggal bersama `ijin-lembur/backend/src/helpers/rantaiAtasan.js`.
 */

const MAX_LEVEL = 10

export const AUTO_ACC_PREFIX = 'Disetujui otomatis ('

export function isCatatanAutoAcc(catatan) {
    return String(catatan || '').startsWith(AUTO_ACC_PREFIX)
}

export function isJabatanManager(row) {
    const kode = String(row?.jab_kode ?? row?.kar_jab_kode ?? row?.jabatan ?? '')
        .trim()
        .toUpperCase()
    const nama = String(row?.jab_nama ?? row?.jabatan_nama ?? '')
        .trim()
        .toUpperCase()
    return kode === 'MGR' || kode === 'DIR' || nama.includes('MANAGER') || nama.includes('DIREKTUR')
}

export function formatJabatan(nama, fallback = 'Atasan') {
    const bersih = String(nama || '').trim()
    if (!bersih) return fallback
    return bersih
        .toLowerCase()
        .split(/\s+/)
        .map((w) => (w === 'spv' ? 'SPV' : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ')
}

async function ambilKaryawanNode(conn, nik) {
    const [rows] = await conn.query(
        `SELECT k.kar_Nik AS nik, k.kar_nama AS nama, k.kar_pab_kode AS pabrik,
                k.kar_jab_kode AS jab_kode, j.jab_nama AS jab_nama,
                k.kar_nik_atasan AS atasan_nik, k.kar_status_aktif AS aktif
         FROM tkaryawan k
         LEFT JOIN tjabatan j ON j.jab_kode = k.kar_jab_kode
         WHERE k.kar_Nik = ?
         LIMIT 1`,
        [String(nik || '').trim()]
    )
    return rows[0] || null
}

export async function telusuriRantaiAtasan(conn, pengajuNik) {
    const pengaju = await ambilKaryawanNode(conn, pengajuNik)
    if (!pengaju) {
        return {
            pengaju: null,
            langsungHrd: false,
            rantai: [],
            terputus: true,
            terputusAlasan: 'Data karyawan tidak ditemukan.',
        }
    }
    if (isJabatanManager(pengaju)) {
        return { pengaju, langsungHrd: true, rantai: [], terputus: false, terputusAlasan: null }
    }

    const rantai = []
    const visited = new Set([String(pengaju.nik)])
    let curNik = String(pengaju.atasan_nik || '').trim()
    let pemilik = pengaju
    let terputus = false
    let terputusAlasan = null

    for (let step = 1; step <= MAX_LEVEL; step++) {
        if (!curNik) {
            terputus = true
            terputusAlasan =
                step === 1
                    ? 'Atasan langsung belum diatur oleh HRD.'
                    : `Atasan langsung dari ${pemilik.nama || pemilik.nik} belum diatur oleh HRD.`
            break
        }
        if (visited.has(curNik)) {
            terputus = true
            terputusAlasan = 'Rantai atasan melingkar; perbaiki data atasan di master karyawan.'
            break
        }
        visited.add(curNik)

        const node = await ambilKaryawanNode(conn, curNik)
        if (!node || Number(node.aktif) !== 1) {
            const ket = !node ? 'tidak ditemukan' : 'sudah tidak aktif'
            terputus = true
            terputusAlasan =
                step === 1
                    ? `Atasan langsung (${node?.nama || curNik}) ${ket}. Atur atasan langsung di master karyawan.`
                    : `Atasan langsung dari ${pemilik.nama || pemilik.nik} (${node?.nama || curNik}) ${ket}.`
            break
        }

        const isMgr = isJabatanManager(node)
        const tahap = isMgr ? 'manager' : `atasan_${step}`
        rantai.push({
            level: step,
            tahap,
            is_manager: isMgr,
            nik: String(node.nik),
            nama: node.nama || String(node.nik),
            jab_kode: node.jab_kode || null,
            jab_nama: node.jab_nama || (isMgr ? 'Manager' : 'Atasan'),
        })
        if (isMgr) break
        pemilik = node
        curNik = String(node.atasan_nik || '').trim()
    }

    return { pengaju, langsungHrd: false, rantai, terputus, terputusAlasan }
}

export async function telusuriRantaiTiket(conn, pengajuNik, pesertaNiks = []) {
    const unik = [...new Set((pesertaNiks || []).map((n) => String(n || '').trim()).filter(Boolean))]
    if (unik.length === 0) return telusuriRantaiAtasan(conn, pengajuNik)

    let terbaik = null
    for (const nik of unik) {
        const info = await telusuriRantaiAtasan(conn, nik)
        if (!terbaik) {
            terbaik = info
            continue
        }
        const skorBaru = (info.rantai?.length || 0) * 10 + (String(nik) !== String(pengajuNik) ? 1 : 0)
        const skorLama = (terbaik.rantai?.length || 0) * 10 + (String(terbaik.pengaju?.nik || '') !== String(pengajuNik) ? 1 : 0)
        if (skorBaru > skorLama) terbaik = info
    }
    return terbaik || telusuriRantaiAtasan(conn, pengajuNik)
}

export function labelTahapDinamis(tahap, rantai = []) {
    if (tahap === 'hrd') return 'HRD'
    if (tahap === 'direktur') return 'Direktur'
    if (tahap === 'terputus') return 'Atasan Berikutnya'
    const nonMgrCount = rantai.filter((x) => !x.is_manager).length
    const found = rantai.find(
        (x) => x.tahap === tahap || (tahap === 'atasan' && x.tahap === 'atasan_1')
    )
    if (found) {
        if (found.is_manager) {
            return String(found.jab_kode || '').toUpperCase() === 'DIR' ? 'Direktur' : 'Manager'
        }
        const jab = formatJabatan(found.jab_nama)
        return nonMgrCount <= 1 ? jab : `Atasan ${found.level} (${jab})`
    }
    if (tahap === 'manager') return 'Manager'
    const m = /^atasan_(\d+)$/.exec(String(tahap || ''))
    if (m) return `Atasan ${m[1]}`
    if (tahap === 'atasan') return 'Atasan'
    return String(tahap || 'Atasan')
}

export function urutanTahap(tahap) {
    if (tahap === 'atasan') return 1
    const m = /^atasan_(\d+)$/.exec(String(tahap || ''))
    if (m) return Number(m[1])
    if (tahap === 'manager') return 50
    if (tahap === 'direktur') return 60
    if (tahap === 'terputus') return 80
    if (tahap === 'hrd') return 99
    return 40
}

export function susunTahapanDinamis(header, prefix, rantaiInfo, keputusan, namaMap, totalNik) {
    const rantai = rantaiInfo?.rantai || []
    const statusHeader = String(header[`${prefix}_status`] || '')
    const approverNik = header[`${prefix}_approver_nik`] ? String(header[`${prefix}_approver_nik`]) : null
    const approverLevel = Number(header[`${prefix}_approver_level`] || 1)
    const nonMgrCount = rantai.filter((x) => !x.is_manager).length

    const punyaAtasan1 = rantai.some((x) => x.tahap === 'atasan_1')
    for (const k of keputusan) {
        if (k.tahap === 'atasan' && punyaAtasan1) k.tahap = 'atasan_1'
        k.tahap_label = labelTahapDinamis(k.tahap, rantai)
    }

    const stages = []
    const seenTahap = new Set()
    for (const node of rantai) {
        const label = node.is_manager
            ? (String(node.jab_kode || '').toUpperCase() === 'DIR' ? 'Direktur' : 'Manager')
            : nonMgrCount <= 1
                ? formatJabatan(node.jab_nama)
                : `Atasan ${node.level} (${formatJabatan(node.jab_nama)})`
        stages.push({
            tahap: node.tahap,
            label,
            level: node.level,
            is_manager: node.is_manager,
            target_nik: node.nik,
            target_nama: node.nama,
        })
        seenTahap.add(node.tahap)
    }
    for (const k of keputusan) {
        if (k.tahap === 'hrd' || seenTahap.has(k.tahap)) continue
        stages.push({
            tahap: k.tahap,
            label: labelTahapDinamis(k.tahap, rantai),
            level: urutanTahap(k.tahap),
            is_manager: k.tahap === 'manager',
            target_nik: k.oleh_nik || null,
            target_nama: k.oleh_nama || null,
        })
        seenTahap.add(k.tahap)
    }
    stages.sort((a, b) => urutanTahap(a.tahap) - urutanTahap(b.tahap))

    const terputusAktif = Boolean(rantaiInfo?.terputus) && !rantaiInfo?.langsungHrd
    const headerSudahSampaiHrd = ['menunggu_hrd', 'diterima', 'sebagian'].includes(statusHeader)
    const hrdAdaKeputusan = keputusan.some((k) => k.tahap === 'hrd')
    const managerSetuju = keputusan.some((k) => k.tahap === 'manager' && k.status === 'setuju')
    if (terputusAktif && !headerSudahSampaiHrd && !hrdAdaKeputusan) {
        stages.push({
            tahap: 'terputus',
            label: rantai.length === 0 ? 'Atasan Langsung' : 'Atasan Berikutnya',
            level: 80,
            terputus: true,
            catatanTerputus:
                rantaiInfo.terputusAlasan || 'Atasan langsung belum diatur atau tidak aktif.',
        })
    } else if (terputusAktif && hrdAdaKeputusan && !managerSetuju) {
        stages.push({
            tahap: 'terputus',
            label: rantai.length === 0 ? 'Atasan Langsung' : 'Atasan Berikutnya',
            level: 80,
            terputusBypass: true,
        })
    }

    stages.push({ tahap: 'hrd', label: 'HRD', level: 99 })

    const ditolakKumulatif = new Set()
    const hasil = []
    const maxAutoAccOrder = keputusan.reduce(
        (mx, k) => (k.status === 'setuju' && isCatatanAutoAcc(k.catatan) ? Math.max(mx, urutanTahap(k.tahap)) : mx),
        0
    )

    for (const st of stages) {
        if (st.terputus) {
            hasil.push({
                tahap: 'terputus',
                label: st.label,
                status: 'terputus',
                status_label: 'Belum Diatur',
                oleh_nik: null,
                oleh_nama: null,
                target_nik: null,
                target_nama: null,
                pada: null,
                catatan: st.catatanTerputus,
            })
            continue
        }
        if (st.terputusBypass) {
            hasil.push({
                tahap: 'terputus',
                label: st.label,
                status: 'menunggu',
                status_label: 'Menunggu',
                oleh_nik: null,
                oleh_nama: null,
                target_nik: null,
                target_nama: null,
                pada: null,
                catatan: null,
            })
            continue
        }

        const aksiTahap = keputusan.filter((k) => k.tahap === st.tahap)
        if (st.tahap === 'hrd') {
            const terakhirHrd = aksiTahap[aksiTahap.length - 1] || null
            let kode = 'menunggu'
            if (aksiTahap.length > 0) {
                if (statusHeader === 'diterima') kode = 'disetujui'
                else if (statusHeader === 'ditolak') kode = 'ditolak'
                else kode = 'sebagian'
            }
            const byHrd = terakhirHrd?.oleh_nik || null
            hasil.push({
                tahap: 'hrd',
                label: 'HRD',
                status: kode,
                status_label:
                    kode === 'disetujui'
                        ? 'Disetujui'
                        : kode === 'ditolak'
                            ? 'Ditolak'
                            : kode === 'sebagian'
                                ? 'Diproses sebagian'
                                : 'Menunggu',
                oleh_nik: byHrd,
                oleh_nama: byHrd ? namaMap.get(String(byHrd)) || terakhirHrd?.oleh_nama || byHrd : null,
                target_nik: null,
                target_nama: null,
                pada: terakhirHrd?.pada || null,
                catatan: terakhirHrd?.catatan || null,
            })
            continue
        }

        const nikSetuju = new Set()
        const nikTolak = new Set()
        let terakhir = null
        for (const k of aksiTahap) {
            terakhir = k
            for (const n of k.niks || []) {
                if (k.status === 'setuju') nikSetuju.add(String(n))
                else nikTolak.add(String(n))
            }
        }
        const sisaAktif = Math.max(0, totalNik - ditolakKumulatif.size)
        const sudahDiputus = nikSetuju.size + nikTolak.size

        const semuaAutoAcc =
            aksiTahap.length > 0 && aksiTahap.every((k) => k.status === 'setuju' && isCatatanAutoAcc(k.catatan))

        let kode = 'menunggu'
        if (aksiTahap.length > 0) {
            const sudahLewat =
                sudahDiputus >= sisaAktif ||
                (st.is_manager && headerSudahSampaiHrd) ||
                (!st.is_manager &&
                    (statusHeader === 'menunggu_manager' ||
                        headerSudahSampaiHrd ||
                        (statusHeader === 'menunggu_atasan' && approverLevel > st.level)))
            if (!sudahLewat) kode = 'sebagian'
            else if (nikSetuju.size > 0) kode = 'disetujui'
            else kode = 'ditolak'
        } else if (maxAutoAccOrder > 0 && urutanTahap(st.tahap) < maxAutoAccOrder) {
            kode = 'dilewati'
        }

        for (const n of nikTolak) ditolakKumulatif.add(n)

        hasil.push({
            tahap: st.tahap,
            label: st.label,
            status: kode,
            status_label:
                kode === 'disetujui'
                    ? (semuaAutoAcc ? 'Disetujui otomatis' : 'Disetujui')
                    : kode === 'dilewati'
                        ? 'Dilewati'
                        : kode === 'ditolak'
                            ? 'Ditolak'
                            : kode === 'sebagian'
                                ? 'Diproses sebagian'
                                : 'Menunggu',
            auto_acc: kode === 'disetujui' && semuaAutoAcc,
            oleh_nik: terakhir?.oleh_nik || null,
            oleh_nama: terakhir?.oleh_nama || null,
            target_nik: st.target_nik || null,
            target_nama: st.target_nama || null,
            aktif:
                kode === 'menunggu' &&
                ((st.is_manager && statusHeader === 'menunggu_manager' && (!approverNik || approverNik === st.target_nik)) ||
                    (!st.is_manager && statusHeader === 'menunggu_atasan' && approverNik === st.target_nik)),
            pada: terakhir?.pada || null,
            catatan:
                kode === 'dilewati'
                    ? 'Diajukan oleh atasan lebih tinggi'
                    : (terakhir?.catatan || null),
        })
    }

    return hasil
}
