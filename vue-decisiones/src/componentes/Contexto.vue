<script setup>
import { onMounted, ref } from 'vue';
import { api, irA, n0 } from '../api.js';

const periodo = ref('30d');
const periodos = ref([{ clave: '30d', nombre: 'Últimos 30 días' }, { clave: 'trimestral', nombre: 'Trimestral (90 días)' }, { clave: 'semestral', nombre: 'Semestral (180 días)' }, { clave: 'anual', nombre: 'Anual (365 días)' }]);
const d = ref(null);
const falla = ref('');
const leyendo = ref(false);
let secuencia = 0;

async function cargar() {
  const mi = ++secuencia; leyendo.value = true;
  try { const x = await api.situacion(periodo.value); if (mi !== secuencia) return; d.value = x; if (x.periodos) periodos.value = x.periodos; falla.value = ''; }
  catch (e) { if (mi !== secuencia) return; falla.value = e.message; }
  if (mi === secuencia) leyendo.value = false;
}
onMounted(cargar);
const cambiar = (v) => { periodo.value = v; cargar(); };
</script>

<template>
  <section class="contexto" aria-label="Datos actuales del sistema">
    <div class="contexto-cab">
      <h2 class="rotulo">Situación actual del negocio</h2>
      <p class="atajos">
        <label class="periodo">Periodo
          <select data-periodo="1" :value="periodo" aria-label="Periodo de las cifras de ventas" @change="cambiar($event.target.value)">
            <option v-for="p in periodos" :key="p.clave" :value="p.clave">{{ p.nombre }}</option>
          </select>
        </label>
        <button type="button" class="vinculo" data-ir="dash" @click="irA('dash')">Abrir Dashboard</button>
        <button type="button" class="vinculo" data-ir="rep" @click="irA('rep')">Abrir Reportes</button>
      </p>
    </div>
    <template v-if="d">
      <dl class="cifras" data-contexto="1" :aria-busy="leyendo">
        <div><dt>Ventas de hoy</dt><dd>${{ n0(d.ventas_hoy) }}</dd></div>
        <div><dt>Ventas, {{ d.nombre.toLowerCase() }}</dt><dd data-cifra="ventas">${{ n0(d.ventas) }}</dd></div>
        <div><dt>Margen bruto, {{ d.dias }} días</dt><dd data-cifra="margen">{{ d.margen_pct }} %</dd></div>
        <div><dt>Insumos en reorden</dt><dd>{{ d.insumos_en_reorden }}</dd></div>
        <div><dt>Decisiones registradas</dt><dd>{{ d.decisiones }}</dd></div>
      </dl>
      <p v-if="d.top_producto" class="pie" data-cifra="top">Producto más vendido del periodo: {{ d.top_producto.nombre }} ({{ d.top_producto.piezas }} piezas). Periodo del {{ d.desde }} al {{ d.hasta }}.</p>
      <p v-if="falla" class="err" role="alert">{{ falla }}</p>
    </template>
    <p v-else-if="falla" class="mu">No se pudieron leer los datos del Dashboard en este momento.</p>
    <p v-else class="mu" role="status">Leyendo datos del sistema…</p>
  </section>
</template>
