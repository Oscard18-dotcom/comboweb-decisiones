<script setup>
import { computed, inject, onMounted, ref, watch } from 'vue';
import { api, descargar, n0, pct0 } from '../api.js';
import Barras from './Barras.vue';

const periodo = inject('periodo');
const r = ref(null); const error = ref(''); const exito = ref(''); const ocupado = ref(false); const cargando = ref(true);
const vacio = computed(() => !r.value || r.value.filas.pedidos === 0);
const sinPeriodo = computed(() => r.value && r.value.filas.pedidos > 0 && r.value.filas.en_periodo === 0);
const meses = computed(() => (r.value?.meses ?? []).map((m) => ({ etiqueta: m.etiqueta.replace(/^(\w{3})\w*/, (_, a) => a[0].toUpperCase() + a.slice(1)).replace(' 20', " '"), valor: m.ingreso })));
const dias = computed(() => (r.value?.dias ?? []).map((d) => ({ etiqueta: d.dia.slice(0, 3), valor: d.ingreso })));
const temporadas = computed(() => (r.value?.temporadas ?? []).map((t) => ({ etiqueta: t.temporada, valor: Math.round(t.ingreso_por_dia) })).sort((a, b) => b.valor - a.valor));
const combos = computed(() => (r.value?.combos ?? []).map((c) => ({ etiqueta: c.nombre, valor: c.ingreso })));

async function cargar() {
  cargando.value = true;
  try { r.value = await api.resumen(periodo.value); error.value = ''; } catch (e) { error.value = e.message; }
  cargando.value = false;
}
onMounted(async () => {
  await cargar();
  if (!error.value && r.value && r.value.filas.pedidos === 0) { try { await api.cargarWarehouse(true); await cargar(); } catch (e) { error.value = e.message; } }
});
watch(periodo, cargar);
async function exportar() {
  ocupado.value = true; error.value = ''; exito.value = '';
  try { const x = await api.exportarWarehouse(); descargar(x.archivos); await cargar(); exito.value = `Se descargaron ${x.archivos.length} archivos CSV (2 dimensiones y la tabla de hechos) para Power BI o Excel.`; }
  catch (e) { error.value = e.message; }
  ocupado.value = false;
}
</script>

<template>
  <div data-vista="dw">
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="exito" class="okmsg" role="status">{{ exito }}</p>
    <p v-if="cargando && !r" class="mu" role="status">Cargando…</p>
    <template v-if="r">
      <p v-if="vacio" class="mu" role="status">Preparando los datos de prueba…</p>
      <template v-else>
        <p class="mu" data-periodo-dw="1">Ventas del periodo: {{ r.periodo.nombre.toLowerCase() }} ({{ r.periodo.desde }} al {{ r.periodo.hasta }}).</p>
        <p v-if="sinPeriodo" class="aviso" role="status">No hay ventas en este periodo.</p>
        <div class="row filtros"><button class="mini" type="button" data-acc="exportar-dw" :disabled="ocupado" @click="exportar">Exportar para Power BI</button></div>
        <div class="kpis" data-kpis="1">
          <div class="kpi"><span>Ingresos</span><b>${{ n0(r.kpis.ingreso) }}</b></div>
          <div class="kpi"><span>Utilidad estimada</span><b>${{ n0(r.kpis.utilidad) }}</b></div>
          <div class="kpi"><span>Margen</span><b>{{ pct0(r.kpis.margen) }}</b></div>
          <div class="kpi"><span>Piezas vendidas</span><b>{{ n0(r.kpis.piezas) }}</b></div>
        </div>
        <div class="card"><p class="rotulo">Ingresos por mes</p><Barras :datos="meses" columnas prefijo="$" titulo="Ingresos por mes" /></div>
        <div class="grid2">
          <div class="card"><p class="rotulo">Ingresos por día de la semana</p><Barras :datos="dias" columnas prefijo="$" titulo="Ingresos por día de la semana" /></div>
          <div class="card"><p class="rotulo">Ingreso diario promedio por temporada</p><Barras :datos="temporadas" prefijo="$" sufijo=" al día" titulo="Ingreso diario promedio por temporada" /></div>
        </div>
        <div class="card"><p class="rotulo">Ventas por combo</p><Barras :datos="combos" prefijo="$" titulo="Ingresos por combo" />
          <p class="mu"><span v-for="c in r.combos" :key="c.nombre" class="combo-det"><b>{{ c.nombre }}</b>: {{ c.productos }} · {{ n0(c.pedidos) }} pedidos<br></span></p>
        </div>
      </template>
    </template>
  </div>
</template>
