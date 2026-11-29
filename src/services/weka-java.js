// Weka (librería Java) integrado al servidor: Node genera el ARFF, lanza el programa Java (java/src/AnalisisWeka.java)
// y devuelve los resultados ya calculados. El navegador nunca ve algoritmos ni datos crudos; solo el resumen.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const weka = require('./weka');

const RAIZ = path.join(__dirname, '..', '..', 'java');
const LIB = process.env.WEKA_LIB || path.join(RAIZ, 'lib');
const CLASES = process.env.WEKA_CLASES || path.join(RAIZ, 'clases');
const JAVA = process.env.JAVA_BIN || 'java';
const MEMORIA = /^\d{2,4}m$/.test(process.env.WEKA_XMX || '') ? process.env.WEKA_XMX : '256m';
const LIMITE_MS = 90000;
const EXCLUIR = { proveedor: ['dias_entrega'] };   // atributos que definen directamente la clase y darían un resultado engañoso
const HISTORIAL = 'Se excluye dias_entrega porque define directamente la clase puntual (daría 100 % sin aprender nada útil).';

let estado = null;          // caché del chequeo de disponibilidad
let ocupado = false;        // una sola JVM a la vez (la memoria del plan gratuito es limitada)

function comprobar() {
  return new Promise((resolve) => {
    let jars = [];
    try { jars = fs.readdirSync(LIB).filter((f) => /\.jar$/i.test(f)); } catch { /* sin carpeta lib */ }
    if (!jars.some((f) => /weka/i.test(f))) return resolve({ disponible: false, motivo: 'No está instalada la librería de Weka en el servidor.' });
    if (!fs.existsSync(path.join(CLASES, 'AnalisisWeka.class'))) return resolve({ disponible: false, motivo: 'Falta compilar el programa Java (java/src/AnalisisWeka.java).' });
    execFile(JAVA, ['-version'], { timeout: 10000 }, (err, _o, stderr) => {
      if (err) return resolve({ disponible: false, motivo: 'Java no está instalado en este servidor.' });
      const v = /version "([^"]+)"/.exec(stderr || '');
      resolve({ disponible: true, java: v ? v[1] : 'desconocida' });
    });
  });
}
async function disponibilidad(forzar = false) { if (!estado || forzar) estado = await comprobar(); return estado; }

function ejecutar(archivo, excluir) {
  const args = [`-Xmx${MEMORIA}`, '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true', '-cp', `${path.join(LIB, '*')}${path.delimiter}${CLASES}`, 'AnalisisWeka', archivo];
  if (excluir.length) args.push(excluir.join(','));
  return new Promise((resolve, reject) => {
    execFile(JAVA, args, { timeout: LIMITE_MS, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env: { PATH: process.env.PATH, WEKA_HOME: path.join(os.tmpdir(), 'wekahome'), HOME: os.tmpdir() } }, (err, stdout) => {
      let j = null;
      try { j = JSON.parse(String(stdout).trim().split('\n').pop()); } catch { /* sin JSON */ }
      if (j && j.error) return reject(Object.assign(new Error(j.error), { status: 422 }));
      if (err) return reject(Object.assign(new Error(err.killed ? 'El análisis tardó demasiado y se canceló. Intenta de nuevo.' : 'No se pudo ejecutar el análisis con Weka.'), { status: 502 }));
      if (!j) return reject(Object.assign(new Error('Weka no devolvió resultados.'), { status: 502 }));
      resolve(j);
    });
  });
}

// El programa Java escribe sin acentos (evita problemas de codificación); aquí se muestran bien escritos.
const BONITO = { 'ZeroR (linea base: siempre lo mas comun)': 'ZeroR (línea base: siempre lo más común)', 'J48 (arbol de decision)': 'J48 (árbol de decisión)', 'Regresion lineal': 'Regresión lineal', 'REPTree (arbol de regresion)': 'REPTree (árbol de regresión)', 'Naive Bayes': 'Naive Bayes' };
const bonito = (t) => BONITO[t] || t;
const pct = (x) => (Math.round(x * 1000) / 10).toLocaleString('es-MX') + ' %';
function lectura(j) {
  const [base, ...otros] = j.resultados;
  const mejor = j.resultados.find((r) => r.algoritmo === j.mejor) || otros[0];
  const nota = j.excluidos && j.excluidos.length ? ` Se excluyó ${j.excluidos.join(', ')} del análisis.` : '';
  if (j.tipo === 'nominal') {
    const gana = mejor.exactitud > base.exactitud + 0.02;
    return { supera_base: gana, texto: gana
      ? `${j.mejor.split(' (')[0]} acierta ${pct(mejor.exactitud)} de los casos, frente a ${pct(base.exactitud)} de la línea base (elegir siempre lo más común).${nota}`
      : `Ningún algoritmo supera con claridad a la línea base (${pct(base.exactitud)}): con estos datos no se puede predecir mejor que elegir lo más común.${nota}` };
  }
  const gana = mejor.rmse < base.rmse * 0.95;
  return { supera_base: gana, texto: gana
    ? `${j.mejor.split(' (')[0]} reduce el error típico de ${base.rmse.toFixed(2)} a ${mejor.rmse.toFixed(2)} piezas (correlación ${mejor.correlacion.toFixed(2)}).${nota}`
    : `Ningún algoritmo mejora con claridad el error de la línea base (${base.rmse.toFixed(2)} piezas).${nota}` };
}

async function analizar(id, periodo = require('./periodo').resolver()) {
  if (!weka.IDS.includes(id)) throw Object.assign(new Error('Ese conjunto de datos no existe.'), { status: 404 });
  const d = await disponibilidad();
  if (!d.disponible) throw Object.assign(new Error(d.motivo), { status: 503 });
  if (ocupado) throw Object.assign(new Error('Ya hay un análisis en curso. Espera unos segundos e inténtalo de nuevo.'), { status: 429 });
  ocupado = true;
  const archivo = path.join(os.tmpdir(), `combo-${crypto.randomBytes(8).toString('hex')}.arff`);
  try {
    const { ds, arff } = await weka.preparar(id, periodo);       // 409 si todavía no hay datos en ese periodo
    fs.writeFileSync(archivo, arff, { mode: 0o600 });
    const t0 = Date.now();
    const j = await ejecutar(archivo, EXCLUIR[id] || []);
    j.validacion = String(j.validacion).replace('validacion cruzada', 'validación cruzada');
    const orig = j.mejor;
    const nombre = weka.CATALOGO.find((c) => c.id === id).titulo;
    const lec = lectura(j);
    j.resultados = j.resultados.map((r) => ({ ...r, algoritmo: bonito(r.algoritmo) })); j.mejor = bonito(orig);
    return { id, titulo: nombre, periodo: { clave: periodo.clave, nombre: periodo.nombre, desde: periodo.desde, hasta: periodo.hasta }, ...weka.resumenDatos(id, ds), ...j, ...lec, segundos: Math.round((Date.now() - t0) / 100) / 10, nota_exclusion: (EXCLUIR[id] || []).length ? HISTORIAL : null };
  } finally { ocupado = false; try { fs.rmSync(archivo, { force: true }); } catch { /* ya no existe */ } }
}

module.exports = { analizar, disponibilidad };
