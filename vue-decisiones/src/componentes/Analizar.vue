<script setup>
import { computed, inject, onMounted, ref, watch } from 'vue';
import { api, n2 } from '../api.js';

const periodo = inject('periodo');
const casos = ref([]); const criterios = ref([]); const casoId = ref('');
const caso = computed(() => casos.value.find((c) => c.id === casoId.value) ?? null);
const pagos = ref([]); const prob = ref([]); const alfa = ref(0.6);
const ev = ref(null); const error = ref(''); const cargando = ref(true); const ocupado = ref(false);
const elegida = ref(''); const base = ref('consenso'); const notas = ref('');
const errorRegistro = ref(''); const registrada = ref('');
let tocada = false; let temporizador; let secuencia = 0;

async function cargarCasos() {
  const mi = ++cargaSeq; cargando.value = true;
  try {
    const r = await api.casos(periodo.value);
    if (mi !== cargaSeq) return;
    casos.value = r.casos; criterios.value = r.criterios; datosPeriodo.value = r.periodo;
    abrir(r.casos.some((c) => c.id === casoId.value) ? casoId.value : r.casos[0].id);
  } catch (e) { if (mi === cargaSeq) error.value = e.message; }
  if (mi === cargaSeq) cargando.value = false;
}
let cargaSeq = 0;
const datosPeriodo = ref(null);
onMounted(cargarCasos);
watch(periodo, cargarCasos);   // al cambiar el periodo, las matrices se recalculan con las ventas de ese periodo

function abrir(id) { casoId.value = id; registrada.value = ''; tocada = false; error.value = ''; restablecer(); }
function restablecer() {
  const c = caso.value; if (!c) return;
  pagos.value = c.alternativas.map((a) => a.pagos.map(String));
  prob.value = c.probabilidades.map(String);
  alfa.value = c.alfa ?? 0.6;
  calcular();
}
function setPago(i, j, v) { pagos.value[i][j] = v; programar(); }
function setProb(j, v) { prob.value[j] = v; programar(); }
function setAlfa(v) { alfa.value = Number(v) / 100; programar(); }
function programar() { clearTimeout(temporizador); temporizador = setTimeout(calcular, 250); }
const matriz = () => ({ alternativas: caso.value.alternativas.map((a) => a.nombre), escenarios: caso.value.escenarios, pagos: pagos.value, probabilidades: prob.value, alfa: alfa.value });

async function calcular() {
  if (!caso.value) return;
  const mi = ++secuencia;
  try {
    const { evaluacion } = await api.evaluar(matriz());
    if (mi !== secuencia) return;
    ev.value = evaluacion; error.value = '';
    if (!tocada || !evaluacion.alternativas.includes(elegida.value)) elegida.value = evaluacion.consenso.ganadora ?? evaluacion.alternativas[0];
  } catch (e) { if (mi !== secuencia) return; ev.value = null; error.value = e.message; }
}
async function registrar() {
  ocupado.value = true; errorRegistro.value = ''; registrada.value = '';
  try {
    const r = await api.registrar({ caso_id: casoId.value, periodo: periodo.value, alternativa: elegida.value, base: base.value, notas: notas.value, matriz: matriz() });
    registrada.value = `Decisión registrada: ${r.decision.titulo} → ${r.decision.alternativa}. La encuentras en “Decisiones registradas”, en el Dashboard y en Reportes.`;
    notas.value = '';
  } catch (e) { errorRegistro.value = e.message; }
  ocupado.value = false;
}
const pct = (v, total) => (total ? Math.round((v / total) * 100) : 0);
const txtEmpate = (e, r) => r.empates.map((k) => e.alternativas[k]).join(', ');
</script>

<template>
  <p v-if="cargando" class="mu" role="status">Cargando…</p>
  <p v-if="error && !caso" class="err" role="alert">{{ error }}</p>

  <template v-if="caso">
    <div class="casos" role="tablist" aria-label="Tipo de decisión">
      <button v-for="k in casos" :key="k.id" type="button" role="tab" :class="{ on: k.id === casoId }" :aria-selected="k.id === casoId" :data-caso="k.id" @click="abrir(k.id)">{{ k.titulo }}</button>
    </div>

    <p v-if="caso.origen" class="mu" data-origen="1"><b>{{ caso.calculado ? 'Calculado con tus ventas del periodo.' : 'Datos de ejemplo.' }}</b> {{ caso.calculado ? caso.origen : (caso.nota_datos || caso.origen) }}</p>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="ev && ev.advertencia" class="aviso" role="status">Nota: {{ ev.advertencia }}</p>

    <details class="card seccion tw" open>
      <summary><span class="rotulo">Matriz de pagos</span></summary>
      <table class="dec-tabla">
        <thead>
          <tr>
            <th>Alternativa</th><th>{{ caso.columna_extra }}</th>
            <th v-for="x in caso.escenarios" :key="x" class="n">{{ x }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(a, i) in caso.alternativas" :key="a.nombre">
            <td><b>{{ a.nombre }}</b></td>
            <td class="mu">{{ a.detalle }}</td>
            <td v-for="(x, j) in caso.escenarios" :key="x">
              <input type="number" step="any" :value="pagos[i]?.[j]" :aria-label="'Pago de ' + a.nombre + ' con ' + x" @input="setPago(i, j, $event.target.value)">
            </td>
          </tr>
          <tr class="fila-prob">
            <td colspan="2"><b>Probabilidad del escenario</b><br><small class="mu">La usa solo el VME; debe sumar 1</small></td>
            <td v-for="(x, j) in caso.escenarios" :key="x">
              <input type="number" step="0.01" :value="prob[j]" :aria-label="'Probabilidad de ' + x" @input="setProb(j, $event.target.value)">
            </td>
          </tr>
        </tbody>
      </table>
      <div class="controles">
        <label class="chk">Optimismo (Hurwicz)
          <input type="range" min="0" max="100" step="1" :value="alfa * 100" aria-label="Coeficiente de optimismo de Hurwicz" @input="setAlfa($event.target.value)">
        </label>
        <b class="alfa">α = {{ alfa.toFixed(2) }}</b>
        <span class="botones"><button class="mini" type="button" @click="restablecer">Deshacer cambios</button></span>
      </div>
    </details>

    <template v-if="ev">
      <details class="card seccion tw" open>
        <summary><span class="rotulo">Resultado de cada criterio</span></summary>
        <table class="dec-tabla" data-res="1">
          <thead>
            <tr><th>Criterio</th><th v-for="a in ev.alternativas" :key="a" class="n">{{ a }}</th><th>Recomienda</th></tr>
          </thead>
          <tbody>
            <tr v-for="r in ev.resultados" :key="r.clave" :data-criterio="r.clave">
              <td><b>{{ r.clave === 'hurwicz' ? 'Hurwicz (α=' + ev.alfa.toFixed(2) + ')' : r.criterio }}</b><br><small class="mu">{{ r.tipo }}</small></td>
              <template v-if="r.valores">
                <td v-for="(v, i) in r.valores" :key="i" class="n" :class="{ gana: r.ganador === i }">{{ n2(v) }}</td>
                <td>
                  <b>{{ ev.alternativas[r.ganador] }}</b>
                  <small v-if="r.empates.length" class="mu"> (empata con {{ txtEmpate(ev, r) }})</small>
                </td>
              </template>
              <template v-else>
                <td v-for="a in ev.alternativas" :key="a" class="n mu">—</td>
                <td><small class="mu">{{ r.motivo || 'Sin datos' }}</small></td>
              </template>
            </tr>
          </tbody>
        </table>
        <details class="detalle-arrep">
          <summary>Matriz de arrepentimiento (la que usa Savage)</summary>
          <p class="mu">Cada cifra es lo que se deja de ganar, en ese escenario, por no haber elegido la mejor alternativa. Savage elige la alternativa cuyo mayor arrepentimiento sea el menor.</p>
          <table class="dec-tabla">
            <thead><tr><th>Alternativa</th><th v-for="x in ev.escenarios" :key="x" class="n">{{ x }}</th></tr></thead>
            <tbody>
              <tr v-for="(a, i) in ev.alternativas" :key="a"><td>{{ a }}</td><td v-for="(v, k) in ev.arrepentimiento[i]" :key="k" class="n">{{ n2(v) }}</td></tr>
            </tbody>
          </table>
        </details>
        <details class="detalle-ayuda">
          <summary>Cómo se lee cada criterio</summary>
          <ul><li v-for="k in criterios" :key="k.clave"><b>{{ k.nombre }}: </b>{{ k.idea }}</li></ul>
        </details>
      </details>

      <details class="card seccion" open>
        <summary><span class="rotulo">Consenso entre criterios</span></summary>
        <div v-for="v in Object.entries(ev.consenso.votos)" :key="v[0]" class="voto">
          <span>{{ v[0] }}</span>
          <span class="pista" aria-hidden="true"><span class="barra-voto" :style="{ width: pct(v[1], ev.consenso.total) + '%' }"></span></span>
          <b>{{ v[1] }} de {{ ev.consenso.total }}</b>
        </div>
        <p :class="ev.consenso.mayoria ? 'dictamen' : 'dictamen sin-mayoria'" role="status">{{ ev.consenso.mensaje }}</p>
      </details>

      <details class="card seccion" open>
        <summary><span class="rotulo">Registro de la decisión</span></summary>
        <div class="formulario">
          <label>Alternativa elegida
            <select v-model="elegida" aria-label="Alternativa elegida" @change="tocada = true">
              <option v-for="a in ev.alternativas" :key="a" :value="a">{{ a }}</option>
            </select>
          </label>
          <label>Decisión basada en
            <select v-model="base" aria-label="En qué se basó la decisión">
              <option value="consenso">Consenso de los criterios</option>
              <option v-for="k in criterios" :key="k.clave" :value="k.clave">{{ k.nombre }}</option>
            </select>
          </label>
        </div>
        <label>Notas
          <textarea v-model="notas" rows="2" maxlength="500" placeholder="Por qué se tomó esta decisión (opcional)" aria-label="Notas de la decisión"></textarea>
        </label>
        <p v-if="errorRegistro" class="err" role="alert">{{ errorRegistro }}</p>
        <p v-if="registrada" class="okmsg" role="status">{{ registrada }}</p>
        <button class="btn" type="button" data-acc="registrar" :disabled="ocupado" @click="registrar">Registrar decisión</button>
      </details>
    </template>
  </template>
</template>
