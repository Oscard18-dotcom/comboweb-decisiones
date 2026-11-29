<script setup>
import { onMounted, ref } from 'vue';
import { api, fechaHora, NOMBRE_PERIODO } from '../api.js';
const BASES = { consenso: 'Consenso de los criterios', maximin: 'Maximin (Wald)', maximax: 'Maximax', laplace: 'Laplace', hurwicz: 'Hurwicz', savage: 'Savage (arrepentimiento)', vme: 'VME (valor monetario esperado)' };
const lista = ref([]); const error = ref(''); const cargando = ref(true);
onMounted(async () => {
  try { lista.value = (await api.decisiones()).decisiones; } catch (e) { error.value = e.message; }
  cargando.value = false;
});
</script>

<template>
  <div data-vista="hist">
    <section class="card"><p class="rotulo">Libro de decisiones</p></section>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="cargando" class="mu" role="status">Cargando…</p>
    <p v-else-if="lista.length === 0 && !error" class="mu">Aún no se han registrado decisiones.</p>
    <article v-for="d in lista" :key="d.id" class="asiento" :data-decision="d.id">
      <time class="fecha">{{ fechaHora(d.creado_en) }}</time>
      <div class="cuerpo">
        <h3>{{ d.titulo }}: <em>{{ d.alternativa }}</em></h3>
        <p class="mu">Basada en {{ BASES[d.base] ?? d.base }} · Registró {{ d.usuario || '—' }}<template v-if="d.matriz && d.matriz.periodo"> · Periodo analizado: {{ NOMBRE_PERIODO[d.matriz.periodo] }}</template></p>
        <p v-if="d.notas">{{ d.notas }}</p>
        <details>
          <summary>Qué decía cada criterio</summary>
          <ul><li v-for="r in d.resultados.criterios" :key="r.clave"><b>{{ r.criterio }}: </b>{{ r.ganadora || 'sin resultado' }}</li></ul>
          <p class="mu">{{ d.resultados.consenso.mensaje }}</p>
        </details>
      </div>
    </article>
  </div>
</template>
