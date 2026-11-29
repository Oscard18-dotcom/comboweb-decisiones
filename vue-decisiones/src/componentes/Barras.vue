<script setup>
import { computed } from 'vue';
import { n0, nd } from '../api.js';
const props = defineProps({ datos: { type: Array, required: true }, titulo: { type: String, default: 'Gráfica' }, columnas: Boolean, prefijo: { type: String, default: '' }, sufijo: { type: String, default: '' }, decimales: { type: Number, default: 0 } });
const fmt = (v) => (props.decimales ? nd(v, props.decimales) : n0(v));
const filas = computed(() => { const max = Math.max(1, ...props.datos.map((d) => d.valor)); return props.datos.map((d) => ({ ...d, pct: Math.max(2, Math.round((d.valor / max) * 100)) })); });
const abreviar = (v) => (v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : String(Math.round(v)));
</script>

<template>
  <p v-if="datos.length === 0" class="mu">Sin datos para mostrar.</p>
  <div v-else-if="columnas" class="cols" role="img" :aria-label="titulo">
    <div v-for="d in filas" :key="d.etiqueta" class="col" :title="d.etiqueta + ': ' + prefijo + fmt(d.valor) + sufijo">
      <span class="col-v">{{ abreviar(d.valor) }}</span>
      <i :style="{ height: d.pct + '%' }"></i>
      <span class="col-e">{{ d.etiqueta }}</span>
    </div>
  </div>
  <ul v-else class="hbar" :aria-label="titulo">
    <li v-for="d in filas" :key="d.etiqueta">
      <span class="hb-e">{{ d.etiqueta }}</span>
      <span class="hb-b" aria-hidden="true"><i :style="{ width: d.pct + '%' }"></i></span>
      <b class="hb-v">{{ prefijo }}{{ fmt(d.valor) }}{{ sufijo }}</b>
    </li>
  </ul>
</template>
