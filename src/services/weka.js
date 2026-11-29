// Conjuntos de datos para Weka 3.9.6 (formato ARFF), construidos a partir del almacén de datos (esquema dw).
// Todo se genera en el servidor (Node); el navegador solo recibe y descarga los archivos.
const db = require('../db');
const wh = require('./warehouse');

const sinAcentos = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
// Nombres válidos para ARFF sin comillas: minúsculas, sin acentos, solo letras, números y guion bajo.
const slug = (s) => sinAcentos(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
const r2 = (n) => Math.round(Number(n) * 100) / 100;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const MAX_FILAS = 50000;

const nom = (nombre, valores) => ({ nombre, tipo: 'nominal', valores });
const num = (nombre) => ({ nombre, tipo: 'numerico' });

// ---------- Catálogo (texto que ve la persona y sugerencias para Weka) ----------
const CATALOGO = [
  {
    id: 'combo_temporada', titulo: 'Combo de temporada', tarea: 'Clasificación y reglas de asociación',
    pregunta: '¿Qué combo se vende más en cada temporada, mes y día de la semana?',
    que_hace: 'Weka mira cada pedido (temporada, mes, día de la semana y si fue fin de semana) y aprende qué combo se pidió. Con eso construye un árbol de decisión: una serie de preguntas del tipo «¿es Navidad? → entonces casi siempre Combo Grande».',
    como_ayuda: 'Te dice qué combo conviene destacar, preparar o promocionar en cada época. Es la evidencia detrás de la decisión «¿Qué combo conviene impulsar?»: si el árbol muestra que una temporada la domina un combo, esa alternativa tiene respaldo en los datos y no solo en la intuición.',
    decision: 'Apoya la decisión «Combo de temporada».',
    clase: 'combo',
    algoritmos: ['weka.classifiers.trees.J48', 'weka.associations.Apriori'],
    pasos: 'Classify → J48 (clase: combo) para ver qué combo domina en cada temporada; o Associate → Apriori para obtener reglas.',
    vacio: 'Todavía no hay ventas en el almacén. Abre «Almacén de datos» para cargarlas.',
  },
  {
    id: 'produccion_diaria', titulo: 'Producción diaria', tarea: 'Regresión',
    pregunta: '¿Cuántas piezas de cada combo conviene preparar según el mes, el día y la temporada?',
    que_hace: 'Weka aprende cuántas piezas de cada combo se venden según el mes, el día de la semana y la temporada, y lo expresa como una fórmula (regresión lineal) o como un árbol que da un número (REPTree).',
    como_ayuda: 'Estima la demanda esperada de un día para decidir cuántos combos preparar: producir de menos pierde ventas y producir de más desperdicia insumos. Respalda la decisión «¿Cuántos combos conviene preparar mañana?» con una demanda esperada, no con una corazonada.',
    decision: 'Apoya la decisión «Producción diaria».',
    clase: 'piezas',
    algoritmos: ['weka.classifiers.functions.LinearRegression', 'weka.classifiers.trees.M5P'],
    pasos: 'Classify → LinearRegression o M5P (clase: piezas) → validación cruzada de 10 folds → Start.',
    vacio: 'Todavía no hay ventas en el almacén. Abre «Almacén de datos» para cargarlas.',
  },
  {
    id: 'proveedor', titulo: 'Proveedor', tarea: 'Clasificación',
    pregunta: '¿Qué proveedor entrega a tiempo y en cuántos días, según el insumo, el mes y la cantidad?',
    que_hace: 'Weka estudia los pedidos recibidos (proveedor, insumo, mes y cantidad) y aprende cuáles llegan a tiempo y cuáles no. Se excluyen los días de entrega porque ya definen directamente si fue puntual.',
    como_ayuda: 'Muestra si el proveedor, el insumo o el mes realmente influyen en los retrasos. Respalda la decisión «¿Con qué proveedor conviene concentrar las compras?»: si ningún factor predice la puntualidad, la decisión debe apoyarse en precio y confianza; si alguno sí, ya sabes dónde poner atención.',
    decision: 'Apoya la decisión «Proveedor».',
    clase: 'puntual',
    algoritmos: ['weka.classifiers.trees.J48', 'weka.classifiers.bayes.NaiveBayes'],
    pasos: 'Classify → J48 (clase: puntual) y revisa en el árbol qué proveedor aparece como más puntual para cada insumo.',
    vacio: 'Todavía no hay pedidos a proveedor recibidos con fecha requerida. Regístralos en «Pedidos a proveedor».',
  },
];

// ---------- Construcción de los datos (siempre del periodo elegido) ----------
const TZ = "'America/Mexico_City'";
const llaveFecha = (iso) => Number(iso.replace(/-/g, ''));
const tituloCase = (t) => { const x = String(t || '').replace(/_/g, ' '); return x.charAt(0).toUpperCase() + x.slice(1); };

async function produccionDiaria(p) {
  const vacio = { relacion: 'produccion_diaria', atributos: [], filas: [], notas: [], bonito: {} };
  const lim = (await db.query('SELECT min(d.fecha)::text AS desde, max(d.fecha)::text AS hasta FROM dw.fact_ventas f JOIN dw.dim_fecha d USING (fecha_key) WHERE f.fecha_key BETWEEN $1 AND $2', [llaveFecha(p.desde), llaveFecha(p.hasta)])).rows[0];
  if (!lim.desde) return vacio;
  // Se usa el periodo elegido, recortado a los días que realmente tienen datos en el almacén.
  const dias = (await db.query('SELECT fecha_key, nombre_mes, nombre_dia, es_fin_semana, temporada FROM dw.dim_fecha WHERE fecha BETWEEN $1 AND $2 ORDER BY fecha_key', [lim.desde, lim.hasta])).rows;
  const combos = (await db.query('SELECT combo_key, nombre FROM dw.dim_combo WHERE combo_key IN (SELECT combo_key FROM dw.fact_ventas WHERE fecha_key BETWEEN $1 AND $2) ORDER BY combo_key', [llaveFecha(p.desde), llaveFecha(p.hasta)])).rows;
  const ventas = new Map((await db.query('SELECT fecha_key, combo_key, SUM(cantidad)::int AS piezas FROM dw.fact_ventas WHERE fecha_key BETWEEN $1 AND $2 GROUP BY fecha_key, combo_key', [llaveFecha(p.desde), llaveFecha(p.hasta)])).rows.map((x) => [x.fecha_key + ':' + x.combo_key, x.piezas]));
  if (dias.length * combos.length > MAX_FILAS) throw Object.assign(new Error('Hay demasiados días para exportar. Elige un periodo más corto.'), { status: 422 });
  const bonito = {}; for (const c of combos) bonito[slug(c.nombre)] = c.nombre; for (const d of dias) { bonito[slug(d.nombre_dia)] = d.nombre_dia; bonito[slug(d.temporada)] = d.temporada; }
  const f = [];
  for (const d of dias) for (const c of combos)
    f.push([slug(d.nombre_mes), slug(d.nombre_dia), d.es_fin_semana ? 'si' : 'no', slug(d.temporada), slug(c.nombre), ventas.get(d.fecha_key + ':' + c.combo_key) || 0]);
  return {
    relacion: 'produccion_diaria', bonito,
    atributos: [nom('mes', MESES), nom('dia_semana', DIAS), nom('fin_de_semana', ['no', 'si']), nom('temporada', [...new Set(f.map((x) => x[3]))]), nom('combo', combos.map((c) => slug(c.nombre))), num('piezas')],
    filas: f,
    notas: ['Una fila por día y por combo (incluye los días sin ventas, con 0 piezas).', 'Atributo clase: piezas (el último).'],
  };
}

async function comboTemporada(p) {
  const { rows } = await db.query(`SELECT d.nombre_mes, d.nombre_dia, d.es_fin_semana, d.temporada, c.nombre AS combo
      FROM dw.fact_ventas f JOIN dw.dim_fecha d USING (fecha_key) JOIN dw.dim_combo c USING (combo_key) WHERE f.fecha_key BETWEEN $1 AND $2 ORDER BY f.pedido_id`, [llaveFecha(p.desde), llaveFecha(p.hasta)]);
  if (rows.length > MAX_FILAS) throw Object.assign(new Error('Hay demasiados pedidos para exportar.'), { status: 422 });
  const combos = [...new Set(rows.map((x) => x.combo))];
  const bonito = {}; for (const x of rows) { bonito[slug(x.combo)] = x.combo; bonito[slug(x.temporada)] = x.temporada; }
  const f = rows.map((x) => [slug(x.temporada), slug(x.nombre_mes), slug(x.nombre_dia), x.es_fin_semana ? 'si' : 'no', slug(x.combo)]);
  return {
    relacion: 'combo_temporada', bonito,
    atributos: [nom('temporada', [...new Set(f.map((x) => x[0]))]), nom('mes', MESES), nom('dia_semana', DIAS), nom('fin_de_semana', ['no', 'si']), nom('combo', combos.map(slug))],
    filas: f,
    notas: ['Una fila por pedido. Atributo clase: combo (el último).', 'Todos los atributos son nominales, así que sirve para J48 y también para Apriori.'],
  };
}

async function proveedor(p) {
  const { rows } = await db.query(`SELECT pr.nombre AS proveedor, i.nombre AS insumo,
      to_char(pp.creado_en AT TIME ZONE ${TZ}, 'MM')::int AS mes, it.cantidad::float AS cantidad,
      GREATEST(0, (pp.recibido_en AT TIME ZONE ${TZ})::date - (pp.creado_en AT TIME ZONE ${TZ})::date) AS dias,
      CASE WHEN (pp.recibido_en AT TIME ZONE ${TZ})::date <= pp.fecha_requerida THEN 'si' ELSE 'no' END AS puntual
      FROM pedidos_proveedor pp JOIN proveedores pr ON pr.id = pp.proveedor_id
      JOIN pedido_proveedor_items it ON it.pedido_id = pp.id JOIN insumos i ON i.id = it.insumo_id
      WHERE pp.estado = 'recibido' AND pp.recibido_en IS NOT NULL AND pp.fecha_requerida IS NOT NULL
        AND (pp.creado_en AT TIME ZONE ${TZ})::date BETWEEN $1 AND $2
      ORDER BY pp.id, i.id`, [p.desde, p.hasta]);
  if (rows.length > MAX_FILAS) throw Object.assign(new Error('Hay demasiados pedidos para exportar.'), { status: 422 });
  const bonito = {}; for (const x of rows) { bonito[slug(x.proveedor)] = x.proveedor.replace(/ \(demostración\)$/, ''); bonito[slug(x.insumo)] = x.insumo; }
  const f = rows.map((x) => [slug(x.proveedor), slug(x.insumo), MESES[x.mes - 1], r2(x.cantidad), Number(x.dias), x.puntual]);
  return {
    relacion: 'proveedor', bonito,
    atributos: [nom('proveedor', [...new Set(f.map((x) => x[0]))]), nom('insumo', [...new Set(f.map((x) => x[1]))]), nom('mes', MESES), num('cantidad'), num('dias_entrega'), nom('puntual', ['no', 'si'])],
    filas: f,
    notas: ['Una fila por insumo recibido en un pedido a proveedor (solo pedidos recibidos con fecha requerida).', 'dias_entrega: días entre el pedido y la recepción. puntual: si se recibió en o antes de la fecha requerida.', 'Atributo clase: puntual (el último).'],
  };
}

const CONSTRUCTORES = { combo_temporada: comboTemporada, produccion_diaria: produccionDiaria, proveedor };
const IDS = Object.keys(CONSTRUCTORES);

// ---------- Gráficas y hallazgos sobre los mismos datos (los calcula el servidor; el navegador solo los dibuja) ----------
const agrupar = (filas, clave, valor = () => 1, op = 'suma') => {
  const m = new Map();
  for (const f of filas) { const k = clave(f), a = m.get(k) || { n: 0, s: 0 }; a.n += 1; a.s += valor(f); m.set(k, a); }
  return [...m.entries()].map(([k, a]) => ({ k, n: a.n, valor: op === 'prom' ? a.s / a.n : a.s }));
};
const pct1 = (x) => Math.round(x * 1000) / 10;
const r1 = (x) => Math.round(x * 10) / 10;

function resumenDatos(id, ds) {
  const b = (k) => ds.bonito[k] || tituloCase(k);
  const F = ds.filas, graficas = [], hallazgos = [];
  if (!F.length) return { graficas, hallazgos };
  if (id === 'combo_temporada') {
    const porCombo = agrupar(F, (f) => f[4]).sort((a, c) => c.valor - a.valor);
    graficas.push({ titulo: 'Pedidos por combo', tipo: 'barras', datos: porCombo.map((x) => ({ etiqueta: b(x.k), valor: x.valor })) });
    const porTemp = agrupar(F, (f) => f[0]);
    const lideres = porTemp.map((t) => {
      const l = agrupar(F.filter((f) => f[0] === t.k), (f) => f[4]).sort((a, c) => c.valor - a.valor)[0];
      return { temp: t.k, n: t.n, combo: l.k, share: l.valor / t.n };
    }).filter((x) => x.n >= 5).sort((a, c) => c.share - a.share);
    graficas.push({ titulo: 'Qué tanto domina el combo líder en cada temporada (% de sus pedidos)', tipo: 'barras', sufijo: ' %', datos: lideres.map((x) => ({ etiqueta: `${b(x.temp)}: ${b(x.combo)}`, valor: pct1(x.share) })) });
    for (const x of lideres.slice(0, 4)) hallazgos.push(`En ${b(x.temp)} el combo más pedido es ${b(x.combo)} (${pct1(x.share)} % de los ${x.n} pedidos).`);
    if (porTemp.length < 2) hallazgos.push('El periodo elegido solo abarca una temporada; elige trimestral, semestral o anual para comparar temporadas.');
  } else if (id === 'produccion_diaria') {
    const idx = DIAS.map((d) => ({ d, ...(agrupar(F.filter((f) => f[1] === d), () => 1, (f) => f[5], 'prom')[0] || { valor: 0, n: 0 }) })).filter((x) => x.n);
    graficas.push({ titulo: 'Piezas promedio por combo, según el día de la semana', tipo: 'columnas', datos: idx.map((x) => ({ etiqueta: tituloCase(x.d).slice(0, 3), valor: r1(x.valor) })) });
    const porCombo = agrupar(F, (f) => f[4], (f) => f[5], 'prom').sort((a, c) => c.valor - a.valor);
    graficas.push({ titulo: 'Piezas promedio por día, según el combo', tipo: 'barras', datos: porCombo.map((x) => ({ etiqueta: b(x.k), valor: r1(x.valor) })) });
    const mejor = [...idx].sort((a, c) => c.valor - a.valor)[0], peor = [...idx].sort((a, c) => a.valor - c.valor)[0];
    if (mejor) hallazgos.push(`El día con más demanda es el ${b(mejor.d).toLowerCase()} (${r1(mejor.valor)} piezas promedio por combo) y el más flojo el ${b(peor.d).toLowerCase()} (${r1(peor.valor)}).`);
    if (porCombo[0]) hallazgos.push(`El combo con mayor demanda diaria es ${b(porCombo[0].k)} (${r1(porCombo[0].valor)} piezas por día en promedio).`);
    const ceros = F.filter((f) => f[5] === 0).length;
    hallazgos.push(`${pct1(ceros / F.length)} % de las combinaciones día-combo no tuvieron ventas: ahí es donde más se desperdicia si se produce de más.`);
  } else if (id === 'proveedor') {
    const pv = agrupar(F, (f) => f[0], (f) => (f[5] === 'si' ? 1 : 0), 'prom').sort((a, c) => c.valor - a.valor);
    graficas.push({ titulo: 'Entregas puntuales por proveedor (%)', tipo: 'barras', sufijo: ' %', datos: pv.map((x) => ({ etiqueta: b(x.k), valor: pct1(x.valor) })) });
    const dp = agrupar(F, (f) => f[0], (f) => f[4], 'prom').sort((a, c) => a.valor - c.valor);
    graficas.push({ titulo: 'Días promedio de entrega por proveedor', tipo: 'barras', sufijo: ' días', datos: dp.map((x) => ({ etiqueta: b(x.k), valor: r1(x.valor) })) });
    if (pv.length) hallazgos.push(`El proveedor más puntual es ${b(pv[0].k)} (${pct1(pv[0].valor)} % de sus entregas llegan a tiempo).`);
    if (pv.length > 1) hallazgos.push(`El menos puntual es ${b(pv[pv.length - 1].k)} (${pct1(pv[pv.length - 1].valor)} %).`);
    if (dp.length) hallazgos.push(`El más rápido tarda ${r1(dp[0].valor)} días en promedio (${b(dp[0].k)}); el más lento, ${r1(dp[dp.length - 1].valor)} (${b(dp[dp.length - 1].k)}).`);
  }
  return { graficas, hallazgos };
}

// ---------- Formatos de salida ----------
function aArff(ds, p) {
  const l = [`% ${ds.relacion} - EN COMBO (ComboWeb Decisiones)`, `% Generado desde el almacén de datos (esquema dw) el ${new Date().toISOString().slice(0, 10)}.`,
    ...(p ? [`% Periodo: ${p.nombre}, del ${p.desde} al ${p.hasta}.`] : []), ...ds.notas.map((n) => '% ' + n), '', `@RELATION ${ds.relacion}`, ''];
  for (const a of ds.atributos) l.push(a.tipo === 'numerico' ? `@ATTRIBUTE ${a.nombre} NUMERIC` : `@ATTRIBUTE ${a.nombre} {${a.valores.join(',')}}`);
  l.push('', '@DATA');
  for (const f of ds.filas) l.push(f.map((v) => (v === null || v === undefined ? '?' : String(v))).join(','));
  return l.join('\n') + '\n';
}

// ---------- API del servicio ----------
async function construir(id, p = require('./periodo').resolver()) {
  if (!Object.prototype.hasOwnProperty.call(CONSTRUCTORES, id)) throw Object.assign(new Error('Ese conjunto de datos no existe.'), { status: 404 });
  return CONSTRUCTORES[id](p);
}

async function catalogo(p = require('./periodo').resolver()) {
  await wh.sincronizar();
  const out = [];
  for (const c of CATALOGO) {
    const ds = await construir(c.id, p);
    out.push({ ...c, filas: ds.filas.length, atributos: ds.atributos.length });
  }
  const demo = require('./ventas-demo');
  return { datasets: out, weka: 'Weka 3.8', periodo: { clave: p.clave, nombre: p.nombre, desde: p.desde, hasta: p.hasta }, demo: (await demo.hay(db)) > 0, demo_proveedores: (await demo.hayProveedores(db)) > 0 };
}

// Datos listos para descargar o analizar. Si el periodo no tiene filas, error 409 con un mensaje claro.
async function preparar(id, p = require('./periodo').resolver()) {
  await wh.sincronizar();
  const ds = await construir(id, p);
  if (!ds.filas.length) throw Object.assign(new Error(CATALOGO.find((c) => c.id === id).vacio + ` (Periodo: ${p.nombre.toLowerCase()}.)`), { status: 409 });
  return { ds, arff: aArff(ds, p), nombre: `${ds.relacion}_${p.clave}.arff` };
}

async function descargar(id, p) {
  const { arff, nombre } = await preparar(id, p);
  return { archivos: [{ nombre, contenido: arff, formato: 'arff' }] };
}

module.exports = { catalogo, descargar, preparar, resumenDatos, construir, aArff, slug, IDS, CATALOGO };
