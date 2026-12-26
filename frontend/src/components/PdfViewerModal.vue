<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from "vue";
import * as pdfjsLib from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker";
import { api, getErrorMessage } from "@/api/axios";

// Gunakan ?worker agar Vite membundel worker sebagai .js (bukan .mjs yang sering ditolak MIME type server produksi).
if (!pdfjsLib.GlobalWorkerOptions.workerPort) {
  pdfjsLib.GlobalWorkerOptions.workerPort = new PdfWorker();
}

const props = defineProps<{
  open: boolean;
  endpoint: string;
  judul?: string;
}>();

const emit = defineEmits<{ (e: "close"): void }>();

const loading = ref(false);
const errorMsg = ref("");
const totalHalaman = ref(0);
const zoom = ref(1);
const pagesWrap = ref<HTMLElement | null>(null);
const pdfBytes = ref<Uint8Array | null>(null);

let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
let renderSeq = 0;
let prevBodyOverflow = "";

function tutup() {
  emit("close");
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && props.open) tutup();
}

async function hancurkanPdf() {
  renderSeq += 1;
  if (pdfDoc) {
    try {
      await (pdfDoc as any).destroy?.();
    } catch {
      /* abaikan */
    }
    pdfDoc = null;
  }
  totalHalaman.value = 0;
  pdfBytes.value = null;
  if (pagesWrap.value) pagesWrap.value.innerHTML = "";
}

async function renderSemuaHalaman() {
  const seq = ++renderSeq;
  const doc = pdfDoc;
  const wrap = pagesWrap.value;
  if (!doc || !wrap) return;

  wrap.innerHTML = "";
  const containerW = Math.max(280, Math.min(860, wrap.clientWidth - 28));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  for (let i = 1; i <= doc.numPages; i += 1) {
    if (seq !== renderSeq) return;
    const page = await doc.getPage(i);
    if (seq !== renderSeq) return;

    const baseVp = page.getViewport({ scale: 1 });
    const fitScale = (containerW / baseVp.width) * zoom.value;
    const vp = page.getViewport({ scale: fitScale });

    const canvas = document.createElement("canvas");
    canvas.className = "pdf-page-canvas";
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = `${Math.floor(vp.width)}px`;
    canvas.style.height = `${Math.floor(vp.height)}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const card = document.createElement("div");
    card.className = "pdf-page-card";
    card.appendChild(canvas);
    wrap.appendChild(card);

    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
  }
}

async function muatPdf() {
  await hancurkanPdf();
  if (!props.endpoint) return;
  loading.value = true;
  errorMsg.value = "";
  try {
    const res = await api.get(props.endpoint, {
      params: { raw: 1 },
      responseType: "arraybuffer",
    });
    const data = new Uint8Array(res.data);
    pdfBytes.value = data.slice();
    const wasmUrl = `${import.meta.env.BASE_URL}pdfjs-wasm/`;
    const task = pdfjsLib.getDocument({ data, wasmUrl });
    pdfDoc = await task.promise;
    totalHalaman.value = pdfDoc.numPages;
    loading.value = false;
    await nextTick();
    await renderSemuaHalaman();
  } catch (err) {
    errorMsg.value = getErrorMessage(err, "Gagal membuka file PDF");
    loading.value = false;
  }
}

function ubahZoom(delta: number) {
  const next = Math.round(Math.min(2, Math.max(0.7, zoom.value + delta)) * 100) / 100;
  if (next === zoom.value) return;
  zoom.value = next;
  void renderSemuaHalaman();
}

function unduhPdf() {
  if (!pdfBytes.value) return;
  const namaDasar = (props.judul || "User-Manual-SIP")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "User-Manual-SIP";
  const namaFile = namaDasar.toLowerCase().endsWith(".pdf") ? namaDasar : `${namaDasar}.pdf`;
  const blob = new Blob([pdfBytes.value as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = namaFile;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

watch(
  () => props.open,
  async (buka) => {
    if (buka) {
      zoom.value = 1;
      prevBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      window.addEventListener("keydown", onKeydown);
      await nextTick();
      void muatPdf();
    } else {
      window.removeEventListener("keydown", onKeydown);
      document.body.style.overflow = prevBodyOverflow;
      void hancurkanPdf();
    }
  }
);

onUnmounted(() => {
  window.removeEventListener("keydown", onKeydown);
  if (props.open) document.body.style.overflow = prevBodyOverflow;
  void hancurkanPdf();
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="pdf-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="judul || 'User Manual PDF'"
      @click.self="tutup"
    >
      <div class="pdf-shell">
        <header class="pdf-head">
          <div class="pdf-title-wrap">
            <strong>{{ judul || "User Manual SIP" }}</strong>
            <span v-if="totalHalaman > 0" class="pdf-count">{{ totalHalaman }} halaman</span>
          </div>
          <div class="pdf-controls">
            <button type="button" class="pdf-btn" aria-label="Perkecil" :disabled="loading || zoom <= 0.7" @click="ubahZoom(-0.2)">
              &minus;
            </button>
            <span class="pdf-zoom">{{ Math.round(zoom * 100) }}%</span>
            <button type="button" class="pdf-btn" aria-label="Perbesar" :disabled="loading || zoom >= 2" @click="ubahZoom(0.2)">
              +
            </button>
            <button
              type="button"
              class="pdf-btn"
              aria-label="Unduh PDF"
              title="Unduh PDF"
              :disabled="loading || !pdfBytes"
              @click="unduhPdf"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
            </button>
            <button type="button" class="pdf-btn pdf-close" aria-label="Tutup" @click="tutup">
              ✕
            </button>
          </div>
        </header>

        <div class="pdf-body">
          <div v-if="loading" class="pdf-state">Memuat dokumen PDF...</div>
          <div v-else-if="errorMsg" class="pdf-state is-error">{{ errorMsg }}</div>
          <div ref="pagesWrap" class="pdf-pages" />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.pdf-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2600;
  background: rgba(15, 23, 42, 0.72);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  overscroll-behavior: contain;
}

.pdf-shell {
  width: 100%;
  max-width: 960px;
  height: min(90vh, 840px);
  background: #0f172a;
  color: #f8fafc;
  border-radius: 12px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
}

.pdf-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  background: #1e293b;
  border-bottom: 1px solid rgba(148, 163, 184, 0.2);
}

.pdf-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 13.5px;
}

.pdf-title-wrap strong {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pdf-count {
  font-size: 11.5px;
  color: #94a3b8;
  white-space: nowrap;
}

.pdf-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.pdf-zoom {
  font-size: 12px;
  font-weight: 700;
  min-width: 42px;
  text-align: center;
  color: #e2e8f0;
  font-variant-numeric: tabular-nums;
}

.pdf-btn {
  width: 30px;
  height: 30px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.3);
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.pdf-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
}

.pdf-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.pdf-close {
  margin-left: 4px;
  background: rgba(239, 68, 68, 0.22);
  border-color: rgba(248, 113, 113, 0.45);
}

.pdf-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 14px 12px 24px;
}

.pdf-state {
  padding: 36px 16px;
  text-align: center;
  color: #cbd5e1;
  font-size: 13.5px;
}

.pdf-state.is-error {
  color: #fca5a5;
}

.pdf-pages {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.pdf-pages :deep(.pdf-page-card) {
  background: #ffffff;
  border-radius: 6px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.32);
  overflow: hidden;
  line-height: 0;
}

.pdf-pages :deep(.pdf-page-canvas) {
  display: block;
}
</style>
