<script setup>
import { provide, ref } from 'vue';
import Analizar from './componentes/Analizar.vue';
import Historial from './componentes/Historial.vue';
import Warehouse from './componentes/Warehouse.vue';
import Weka from './componentes/Weka.vue';
import Contexto from './componentes/Contexto.vue';

// Un solo periodo para toda la pantalla: situación, matrices de decisión, almacén de datos y Weka.
const periodo = ref('30d');
provide('periodo', periodo);
const vista = ref('analizar');
const vistas = [
  { k: 'analizar', n: 'Analizar una decisión' },
  { k: 'hist', n: 'Decisiones registradas' },
  { k: 'dw', n: 'Almacén de datos' },
  { k: 'weka', n: 'Weka' },
];
</script>

<template>
  <div class="hoja" data-app="decisiones">
    <header class="cab">
      <p class="sobre">EN COMBO · Administración</p>
      <h1>Toma de decisiones</h1>
    </header>
    <Contexto />
    <nav class="indice" aria-label="Secciones de toma de decisiones">
      <button v-for="(v, i) in vistas" :key="v.k" type="button" :class="{ on: vista === v.k }" :data-s="v.k" @click="vista = v.k"><span class="num">{{ i + 1 }}</span>{{ v.n }}</button>
    </nav>
    <Analizar v-if="vista === 'analizar'" />
    <Historial v-else-if="vista === 'hist'" />
    <Warehouse v-else-if="vista === 'dw'" />
    <Weka v-else-if="vista === 'weka'" />
  </div>
</template>
