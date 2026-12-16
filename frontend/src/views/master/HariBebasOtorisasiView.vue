<script setup lang="ts">
import MasterView from "@/components/MasterView.vue";
import { MASTER_DEFS } from "@/config/masterSimple";

const def = MASTER_DEFS["liburBebas"];
</script>

<template>
  <MasterView
    :title="def.title"
    subtitle="Tanggal pada daftar ini dibebaskan dari kewajiban otorisasi atasan pada input Ijin dan Lembur."
    :endpoint="def.endpoint"
    :columns="def.columns"
    :primary-key="def.primaryKey"
    :form-path="def.formPath"
    search-placeholder="Cari keterangan..."
  />
</template>
