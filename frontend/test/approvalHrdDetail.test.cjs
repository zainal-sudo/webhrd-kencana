const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const srcRoot = path.join(__dirname, '../src');

test('Approval HRD expanded panel is width-capped and uses compact 2-column summary + integrated decision bar', () => {
  const view = fs.readFileSync(path.join(srcRoot, 'views/transaksi/PengajuanMobileView.vue'), 'utf8');
  assert.doesNotMatch(view, /:deep\(\.expanded-content\)\s*\{\s*max-width:\s*none/);
  assert.match(view, /:deep\(\.expanded-content\)[\s\S]*?max-width:\s*min\(980px/);

  const detail = fs.readFileSync(path.join(srcRoot, 'components/PengajuanMobileDetail.vue'), 'utf8');
  assert.match(detail, /class="summary-split"/);
  assert.match(detail, /class="decision-bar"/);
  assert.match(detail, /pendingList\.length === 1/);
  assert.match(detail, /target\?\.closest\("input, select, textarea, button, a, \.v-select, \.v-field"\)/);

  const page = fs.readFileSync(path.join(srcRoot, 'views/transaksi/ApprovalHrdView.vue'), 'utf8');
  assert.match(page, /\.section :deep\(\.browse-panel\)\s*\{\s*height:\s*auto;\s*\}/);
  assert.match(page, /\.section :deep\(\.table-wrap\)\s*\{[^}]*overscroll-behavior-y:\s*auto/);
});

test('formatJamRingkas trims trailing :00 seconds without breaking non-zero seconds or empty values', () => {
  const detail = fs.readFileSync(path.join(srcRoot, 'components/PengajuanMobileDetail.vue'), 'utf8');
  const match = detail.match(/function formatJamRingkas\(v: unknown\): string \{[\s\S]*?\n\}/);
  assert.ok(match, 'formatJamRingkas should exist');
  const fn = new Function('v', match[0].replace(/^function formatJamRingkas\(v: unknown\): string \{/, '').replace(/\}$/, ''));

  assert.equal(fn('08:00:00'), '08:00');
  assert.equal(fn('10:30:00'), '10:30');
  assert.equal(fn('08:15:45'), '08:15:45');
  assert.equal(fn('08:00'), '08:00');
  assert.equal(fn(''), '');
  assert.equal(fn(null), '');
});

test('PengajuanMobileDetail merges tahapan & keputusan into single card list with labeled Catatan/Alasan', () => {
  const detail = fs.readFileSync(path.join(srcRoot, 'components/PengajuanMobileDetail.vue'), 'utf8');
  assert.doesNotMatch(detail, /Riwayat Keputusan per NIK/);
  assert.match(detail, /<b>Catatan:<\/b>/);
  assert.match(detail, /<b>Alasan:<\/b>/);
  assert.match(detail, /class="meta-row meta-row-top"/);

  const ts = require('typescript');
  const start = detail.indexOf('interface TahapCard');
  const end = detail.indexOf('function isNikPending');
  assert.ok(start > 0 && end > start, 'tahapanTampil block found');
  const snippet = detail
    .slice(start, end)
    .replace(/const tahapanTampil = computed<TahapCard\[\]>\(\(\) => \{/, 'function susun(data, karyawanList, formatTanggalWaktu, bersihAlasan) {')
    .replace(/data\.value/g, 'data')
    .replace(/karyawanList\.value/g, 'karyawanList')
    .replace(/\}\);\s*$/, '}');
  const js = ts.transpileModule(snippet, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const susun = new Function(`${js}; return susun;`)();
  const fmt = (v) => String(v || '');
  const clean = (v) => String(v || '').replace(/^[12]\.\s*/, '');

  // Mixed HRD decision (2 approved + 1 rejected, 0 pending): no spurious Menunggu card
  const mixed = susun(
    {
      tahapan: [
        { tahap: 'atasan', label: 'Atasan', status: 'disetujui', status_label: 'Disetujui' },
        { tahap: 'manager', label: 'Manager', status: 'disetujui', status_label: 'Disetujui' },
        { tahap: 'hrd', label: 'HRD', status: 'sebagian', status_label: 'Diproses sebagian' },
      ],
      keputusan: [
        { tahap: 'atasan', tahap_label: 'Atasan', status: 'setuju', oleh_nama: 'A', pada: '2026-12-02 09:00', catatan: 'ok', niks: ['1', '2', '3'] },
        { tahap: 'manager', tahap_label: 'Manager', status: 'setuju', oleh_nama: 'M', pada: '2026-12-02 09:10', niks: ['1', '2', '3'] },
        { tahap: 'hrd', tahap_label: 'HRD', status: 'setuju', oleh_nama: 'HRD', pada: '2026-12-02 09:20', niks: ['1', '2'] },
        { tahap: 'hrd', tahap_label: 'HRD', status: 'tolak', oleh_nama: 'HRD', pada: '2026-12-02 09:25', alasan: '1. Tidak Sesuai', catatan: 'kuota', niks: ['3'] },
      ],
    },
    [{ nik: '1' }, { nik: '2' }, { nik: '3' }],
    fmt,
    clean
  );
  assert.deepEqual(
    mixed.map((x) => [x.label, x.kelas, x.badgeText]),
    [
      ['Atasan', 'ok', 'Disetujui · 3 NIK'],
      ['Manager', 'ok', 'Disetujui · 3 NIK'],
      ['HRD', 'ok', 'Disetujui · 2 NIK'],
      ['HRD', 'no', 'Ditolak · 1 NIK'],
    ]
  );
  assert.equal(mixed[3].alasan, 'Tidak Sesuai');
  assert.equal(mixed[3].catatan, 'kuota');

  // Partial HRD (2 approved, 1 still waiting): emits Menunggu · 1 NIK card
  const partial = susun(
    {
      tahapan: [{ tahap: 'hrd', label: 'HRD', status: 'sebagian', status_label: 'Diproses sebagian' }],
      keputusan: [{ tahap: 'hrd', tahap_label: 'HRD', status: 'setuju', oleh_nama: 'HRD', pada: '2026-12-02 09:20', niks: ['1', '2'] }],
    },
    [{ nik: '1' }, { nik: '2' }, { nik: '3' }],
    fmt,
    clean
  );
  assert.deepEqual(
    partial.map((x) => [x.label, x.kelas, x.badgeText]),
    [
      ['HRD', 'ok', 'Disetujui · 2 NIK'],
      ['HRD', 'wait', 'Menunggu · 1 NIK'],
    ]
  );

  // Direct HRD bypass: untouched Atasan & Manager render muted grey with 'Langsung HRD' badge
  const bypass = susun(
    {
      tahapan: [
        { tahap: 'atasan', label: 'Atasan', status: 'menunggu', status_label: 'Menunggu' },
        { tahap: 'manager', label: 'Manager', status: 'menunggu', status_label: 'Menunggu' },
        { tahap: 'hrd', label: 'HRD', status: 'disetujui', status_label: 'Disetujui' },
      ],
      keputusan: [
        { tahap: 'hrd', tahap_label: 'HRD', status: 'setuju', oleh_nama: 'HRD', pada: '2026-12-02 10:00', niks: ['1'] },
      ],
    },
    [{ nik: '1' }],
    fmt,
    clean
  );
  assert.deepEqual(
    bypass.map((x) => [x.label, x.kelas, x.badgeText]),
    [
      ['Atasan', 'neutral', 'Langsung HRD'],
      ['Manager', 'neutral', 'Langsung HRD'],
      ['HRD', 'ok', 'Disetujui'],
    ]
  );

  // DateInput (dd/mm/yyyy), ringkasan date formatter, and keepExpanded refresh are wired
  assert.match(detail, /import DateInput from "@\/components\/fields\/DateInput\.vue"/);
  assert.match(detail, /function formatTeksTanggal/);
  const view = fs.readFileSync(path.join(srcRoot, 'views/transaksi/PengajuanMobileView.vue'), 'utf8');
  assert.match(view, /refresh\(\{\s*keepExpanded:\s*true\s*\}\)/);
  assert.match(view, /key:\s*"Pada_HRD"[^}]*type:\s*"datetime"/);
});
