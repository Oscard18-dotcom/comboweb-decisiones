<script setup>
import { computed, inject, onMounted, reactive, ref, watch } from 'vue';
import { api, descargar, n2, NOMBRE_PERIODO } from '../api.js';
import Barras from './Barras.vue';

const periodo = inject('periodo');
const bloques = [
  { id: 'combo_temporada', titulo: 'Combo de temporada', pregunta: '¿Qué combo se vende más en cada temporada, mes y día de la semana?' },
  { id: 'produccion_diaria', titulo: 'Producción diaria', pregunta: '¿Cuántas piezas de cada combo conviene preparar según el mes, el día y la temporada?' },
  { id: 'proveedor', titulo: 'Proveedor', pregunta: '¿Qué proveedor entrega a tiempo y en cuántos días, según el insumo, el mes y la cantidad?' },
];
const error = ref(''); const exito = ref(''); const ocupado = ref(false); const preparando = ref(false);
const java = ref(null);                 // estado del análisis con Java en el servidor
const catalogo = ref({});               // textos y número de filas de cada conjunto, para el periodo elegido
const analisis = reactive({});          // resultados por conjunto
const analizando = ref('');
const nombrePeriodo = computed(() => NOMBRE_PERIODO[periodo.value]);

async function cargarCatalogo() {
  try { const c = await api.conjuntosWeka(periodo.value); catalogo.value = Object.fromEntries(c.datasets.map((d) => [d.id, d])); } catch { catalogo.value = {}; }
}
onMounted(async () => {
  try { java.value = await api.wekaJavaEstado(); } catch { java.value = { disponible: false, motivo: 'No se pudo consultar el servidor.' }; }
  await cargarCatalogo();
});
// Al cambiar el periodo los datos son otros: se borran los resultados anteriores y se vuelve a leer el catálogo.
watch(periodo, () => { for (const k of Object.keys(analisis)) delete analisis[k]; error.value = ''; exito.value = ''; cargarCatalogo(); });

// Si todavía no hay datos, igual que «Almacén de datos», se preparan los de demostración (solo si no hay ventas o si las ventas ya son de demostración).
async function conDatos(accion) {
  try { return await accion(); }
  catch (e) {
    const c = await api.conjuntosWeka(periodo.value);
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
  try { const x = await conDatos(() => api.descargarWeka(id, periodo.value)); descargar(x.archivos); exito.value = `Se descargó ${x.archivos[0].nombre}. Ábrelo en Weka con Explorer → Open file.`; }
  catch (e) { error.value = e.message; }
  ocupado.value = false;
}
async function analizar(id) {
  analizando.value = id; error.value = ''; exito.value = ''; delete analisis[id];
  const para = periodo.value;
  try { const r = await conDatos(() => api.analizarWeka(id, para)); if (para === periodo.value) analisis[id] = r; }
  catch (e) { error.value = e.message; }
  analizando.value = '';
}
const comparacion = (a) => a.resultados.map((r) => ({ etiqueta: r.algoritmo.split(' (')[0], valor: a.tipo === 'nominal' ? Math.round(r.exactitud * 1000) / 10 : r.rmse }));
const metrica = (r, t) => (t === 'nominal' ? (r.exactitud * 100).toFixed(1) + ' %' : n2(r.rmse));
</script>

<template>
  <div data-vista="weka">
    <section class="card" data-weka-guia="1">
      <p class="rotulo">¿Qué es Weka y cómo ayuda a decidir?</p>
      <p><b>Weka</b> es un programa de minería de datos de la Universidad de Waikato. Recibe una tabla (aquí, tus ventas o tus compras) y <b>aprende patrones</b>: qué combo se pide en cada época, cuánto se vende cada día o qué proveedor llega a tiempo.</p>
      <p>La matriz de decisión te dice <i>qué alternativa conviene</i> según criterios; Weka te dice <i>qué tan creíbles son los números</i> que pusiste en ella. Así la decisión se apoya en lo que realmente pasó y no solo en intuición.</p>
      <p class="mu">Todo se calcula con las ventas del periodo elegido arriba: <b data-weka-periodo="1">{{ nombrePeriodo }}</b>. Si cambias el periodo, los resultados se recalculan con esos datos.</p>
      <details>
        <summary>Qué hace cada algoritmo y cómo leer los números</summary>
        <ul>
          <li><b>ZeroR (línea base):</b> siempre responde lo más común. Sirve de regla: si otro algoritmo no la supera, los datos no alcanzan para predecir nada útil.</li>
          <li><b>J48 (árbol de decisión):</b> hace preguntas sucesivas («¿es Navidad?») hasta llegar a una respuesta. Es fácil de leer y explicar.</li>
          <li><b>Naive Bayes:</b> calcula la probabilidad de cada respuesta sumando la evidencia de cada dato; funciona bien con pocos datos.</li>
          <li><b>Regresión lineal:</b> arma una fórmula que estima una cantidad (piezas por día) a partir del mes, el día y la temporada.</li>
          <li><b>REPTree (árbol de regresión):</b> como J48, pero la respuesta es un número.</li>
          <li><b>Aciertos:</b> porcentaje de casos que el algoritmo adivina al probarlo con datos que no vio (validación cruzada de 10 partes). Debe ser claramente mayor que el de la línea base.</li>
          <li><b>Kappa:</b> aciertos descontando el azar; 0 = igual que adivinar, 1 = perfecto. Arriba de 0.4 ya hay un patrón real.</li>
          <li><b>Error típico (RMSE):</b> cuántas piezas se equivoca en promedio; menor es mejor. <b>Correlación:</b> qué tan parecida es la estimación a lo real (1 = idéntica).</li>
        </ul>
      </details>
    </section>

    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="exito" class="okmsg" role="status">{{ exito }}</p>
    <p v-if="preparando" class="mu" role="status">Preparando los datos de demostración…</p>

    <div v-for="d in bloques" :key="d.id" class="card" :data-weka="d.id">
      <p class="rotulo">{{ d.titulo }}</p>
      <p>{{ d.pregunta }}</p>
      <template v-if="catalogo[d.id]">
        <p class="mu"><b>Qué hace Weka aquí:</b> {{ catalogo[d.id].que_hace }}</p>
        <p class="mu"><b>Cómo ayuda a decidir:</b> {{ catalogo[d.id].como_ayuda }}</p>
        <p class="mu" data-filas="1">{{ catalogo[d.id].filas }} filas en este periodo.</p>
      </template>
      <div class="row filtros">
        <button class="mini" type="button" :data-acc="'arff-' + d.id" :disabled="ocupado || !!analizando" @click="bajar(d.id)">Descargar ARFF</button>
        <button v-if="java && java.disponible" class="mini on" type="button" :data-acc="'java-' + d.id" :disabled="ocupado || !!analizando" @click="analizar(d.id)">
          {{ analizando === d.id ? 'Analizando con Weka…' : 'Analizar con Weka' }}
        </button>
      </div>

      <div v-if="analisis[d.id]" class="java" :data-resultado="d.id">
        <p class="rotulo">Resultado de Weka {{ analisis[d.id].weka }} · {{ analisis[d.id].periodo.nombre }}</p>
        <p :class="analisis[d.id].supera_base ? 'okmsg' : 'aviso'" role="status">{{ analisis[d.id].texto }}</p>

        <template v-if="analisis[d.id].hallazgos.length">
          <p class="rotulo">Lo que se encontró en los datos</p>
          <ul data-hallazgos="1"><li v-for="h in analisis[d.id].hallazgos" :key="h">{{ h }}</li></ul>
        </template>

        <div class="grid2">
          <div v-for="g in analisis[d.id].graficas" :key="g.titulo" class="card" data-grafica="1">
            <p class="rotulo">{{ g.titulo }}</p>
            <Barras :datos="g.datos" :columnas="g.tipo === 'columnas'" :sufijo="g.sufijo || ''" :decimales="1" :titulo="g.titulo" />
          </div>
          <div class="card" data-grafica="comparacion">
            <p class="rotulo">{{ analisis[d.id].tipo === 'nominal' ? 'Aciertos de cada algoritmo (%) — más alto es mejor' : 'Error típico de cada algoritmo (piezas) — más bajo es mejor' }}</p>
            <Barras :datos="comparacion(analisis[d.id])" :sufijo="analisis[d.id].tipo === 'nominal' ? ' %' : ' piezas'" :decimales="2" titulo="Comparación de algoritmos" />
          </div>
        </div>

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
        <p v-if="analisis[d.id].nota_exclusion" class="mu">{{ analisis[d.id].nota_exclusion }}</p>
        <p class="mu" data-decision="1"><b>Qué hacer con esto:</b> {{ catalogo[d.id] ? catalogo[d.id].decision : '' }} Si el resultado supera a la línea base, usa estos patrones para ajustar las cifras de la matriz; si no, decide con precio, experiencia y los criterios de la matriz.</p>
        <details>
          <summary>Modelo aprendido ({{ analisis[d.id].mejor }})</summary>
          <pre>{{ analisis[d.id].modelo }}</pre>
        </details>
      </div>
    </div>

    <p v-if="java && !java.disponible" class="mu" data-java="no">El análisis automático con Java no está activo en este servidor ({{ java.motivo }}). Puedes descargar los archivos ARFF y abrirlos en Weka.</p>
  </div>
</template>
