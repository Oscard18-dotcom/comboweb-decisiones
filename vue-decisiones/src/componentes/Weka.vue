<script setup>
import { onMounted, reactive, ref } from 'vue';
import { api, descargar, n2 } from '../api.js';

const bloques = [
  { id: 'combo_temporada', titulo: 'Combo de temporada', pregunta: '¿Qué combo se vende más en cada temporada, mes y día de la semana?' },
  { id: 'produccion_diaria', titulo: 'Producción diaria', pregunta: '¿Cuántas piezas de cada combo conviene preparar según el mes, el día y la temporada?' },
  { id: 'proveedor', titulo: 'Proveedor', pregunta: '¿Qué proveedor entrega a tiempo y en cuántos días, según el insumo, el mes y la cantidad?' },
];
const error = ref(''); const exito = ref(''); const ocupado = ref(false); const preparando = ref(false);
const java = ref(null);                 // estado del análisis con Java en el servidor
const analisis = reactive({});          // resultados por conjunto
const analizando = ref('');

onMounted(async () => { try { java.value = await api.wekaJavaEstado(); } catch { java.value = { disponible: false, motivo: 'No se pudo consultar el servidor.' }; } });

// Si todavía no hay datos, igual que «Almacén de datos», se preparan los de demostración (solo si no hay ventas o si las ventas ya son de demostración).
async function conDatos(accion) {
  try { return await accion(); }
  catch (e) {
    const c = await api.conjuntosWeka();
    const sinVentas = c.datasets.some((d) => d.id === 'produccion_diaria' && d.filas === 0);
    const faltanProv = c.datasets.some((d) => d.id === 'proveedor' && d.filas === 0) && c.demo && !c.demo_proveedores;
    if (!sinVentas && !faltanProv) throw e;
    preparando.value = true;
    try { await api.cargarWarehouse(true); } finally { preparando.value = false; }
    return accion();
  }
}
async function bajar(id) {
  ocupado.value = true; error.value = ''; exito.value = '';
  try { const x = await conDatos(() => api.descargarWeka(id)); descargar(x.archivos); exito.value = `Se descargó ${x.archivos[0].nombre}. Ábrelo en Weka con Explorer → Open file.`; }
  catch (e) { error.value = e.message; }
  ocupado.value = false;
}
async function analizar(id) {
  analizando.value = id; error.value = ''; exito.value = ''; delete analisis[id];
  try { analisis[id] = await conDatos(() => api.analizarWeka(id)); }
  catch (e) { error.value = e.message; }
  analizando.value = '';
}
const metrica = (r, t) => (t === 'nominal' ? (r.exactitud * 100).toFixed(1) + ' %' : n2(r.rmse));
</script>

<template>
  <div data-vista="weka">
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="exito" class="okmsg" role="status">{{ exito }}</p>
    <p v-if="preparando" class="mu" role="status">Preparando los datos de demostración…</p>

    <div v-for="d in bloques" :key="d.id" class="card" :data-weka="d.id">
      <p class="rotulo">{{ d.titulo }}</p>
      <p>{{ d.pregunta }}</p>
      <div class="row filtros">
        <button class="mini" type="button" :data-acc="'arff-' + d.id" :disabled="ocupado || !!analizando" @click="bajar(d.id)">Descargar ARFF</button>
        <button v-if="java && java.disponible" class="mini on" type="button" :data-acc="'java-' + d.id" :disabled="ocupado || !!analizando" @click="analizar(d.id)">
          {{ analizando === d.id ? 'Analizando con Weka…' : 'Analizar con Weka' }}
        </button>
      </div>

      <div v-if="analisis[d.id]" class="java" :data-resultado="d.id">
        <p class="rotulo">Resultado de Weka {{ analisis[d.id].weka }} (Java)</p>
        <p :class="analisis[d.id].supera_base ? 'okmsg' : 'aviso'" role="status">{{ analisis[d.id].texto }}</p>
        <p v-if="analisis[d.id].nota_exclusion" class="mu">{{ analisis[d.id].nota_exclusion }}</p>
        <table class="dec-tabla">
          <thead><tr><th>Algoritmo</th><th class="n">{{ analisis[d.id].tipo === 'nominal' ? 'Aciertos' : 'Error típico (RMSE)' }}</th><th class="n">{{ analisis[d.id].tipo === 'nominal' ? 'Kappa' : 'Correlación' }}</th></tr></thead>
          <tbody>
            <tr v-for="r in analisis[d.id].resultados" :key="r.algoritmo" :class="{ gana: r.algoritmo === analisis[d.id].mejor }">
              <td><b>{{ r.algoritmo }}</b></td>
              <td class="n">{{ metrica(r, analisis[d.id].tipo) }}</td>
              <td class="n">{{ analisis[d.id].tipo === 'nominal' ? n2(r.kappa) : n2(r.correlacion) }}</td>
            </tr>
          </tbody>
        </table>
        <p class="mu">{{ analisis[d.id].instancias }} filas · {{ analisis[d.id].atributos }} atributos · clase: {{ analisis[d.id].clase }} · {{ analisis[d.id].validacion }} · {{ analisis[d.id].segundos }} s.</p>
        <details>
          <summary>Modelo aprendido ({{ analisis[d.id].mejor }})</summary>
          <pre>{{ analisis[d.id].modelo }}</pre>
        </details>
      </div>
    </div>

    <p v-if="java && !java.disponible" class="mu" data-java="no">El análisis automático con Java no está activo en este servidor ({{ java.motivo }}). Puedes descargar los archivos ARFF y abrirlos en Weka.</p>
  </div>
</template>
