// Matrices de decisión calculadas con las ventas y las compras reales del periodo elegido.
// Si el periodo no tiene datos suficientes se usa el ejemplo guardado (casos-decision.json) y se avisa.
const db = require('../db');
const wh = require('./warehouse');
const base = require('./decisiones');
const ped = require('./pedidos');

const TZ = "'America/Mexico_City'";
const llave = (iso) => Number(iso.replace(/-/g, ''));
const r0 = (n) => Math.round(Number(n));
const MIN_PESOS = 0;

function percentil(valores, q) {
  const v = [...valores].sort((a, b) => a - b);
  if (!v.length) return 0;
  const pos = (v.length - 1) * q, i = Math.floor(pos), f = pos - i;
  return v[i] + (v[Math.min(i + 1, v.length - 1)] - v[i]) * f;
}
const lunes = (iso) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };

// Semanas completas del periodo (de lunes a domingo); si hay menos de 3 se usan todas las que toquen el periodo.
function semanas(desde, hasta) {
  const todas = []; for (let l = lunes(desde); l <= hasta; l = ped.addDays(l, 7)) todas.push(l);
  const completas = todas.filter((l) => l >= desde && ped.addDays(l, 6) <= hasta);
  return completas.length >= 3 ? completas : todas;
}

function conBase(caso, extra) { return { ...caso, ...extra }; }
const estatico = (id, p, motivo) => conBase(base.caso(id), { calculado: false, periodo: p.clave, nota_datos: `${motivo} Se muestran los datos de ejemplo.` });

async function comboTemporada(p) {
  const ej = base.caso('combo-temporada');
  const filas = (await db.query(`SELECT c.nombre, c.productos, to_char(d.fecha,'YYYY-MM-DD') AS dia, SUM(f.ingreso - f.costo) AS utilidad
      FROM dw.fact_ventas f JOIN dw.dim_fecha d USING (fecha_key) JOIN dw.dim_combo c USING (combo_key)
     WHERE f.fecha_key BETWEEN $1 AND $2 AND c.clave <> 'personalizado' GROUP BY c.nombre, c.productos, d.fecha`, [llave(p.desde), llave(p.hasta)])).rows;
  const porCombo = new Map();
  for (const x of filas) { const c = porCombo.get(x.nombre) || { productos: x.productos, dias: new Map() }; c.dias.set(x.dia, Number(x.utilidad)); porCombo.set(x.nombre, c); }
  if (porCombo.size < 2) return estatico('combo-temporada', p, 'No hay ventas de al menos dos combos del catálogo en este periodo.');
  const sem = semanas(p.desde, p.hasta);
  const calc = [...porCombo.entries()].map(([nombre, c]) => {
    const serie = sem.map((l) => { let t = 0; for (let k = 0; k < 7; k++) t += c.dias.get(ped.addDays(l, k)) || 0; return t; });
    return { nombre, productos: c.productos, total: serie.reduce((a, x) => a + x, 0), pagos: [r0(percentil(serie, 0.8)), r0(percentil(serie, 0.5)), r0(percentil(serie, 0.2))] };
  }).sort((a, b) => b.total - a.total).slice(0, 5);
  return conBase(ej, {
    calculado: true, periodo: p.clave,
    pregunta: '¿Qué combo conviene impulsar?', unidad: 'pesos de utilidad por semana',
    origen: `Calculado con las ventas reales del ${p.desde} al ${p.hasta} (${sem.length} semanas): utilidad semanal del combo (ventas menos costo de insumos) en una semana de demanda alta (percentil 80), media (mediana) y baja (percentil 20).`,
    columna_extra: 'Contenido', escenarios: ['demanda alta', 'demanda media', 'demanda baja'], probabilidades: [0.25, 0.5, 0.25],
    alternativas: calc.map((c) => ({ nombre: c.nombre, detalle: c.productos, pagos: c.pagos })),
  });
}

async function produccionDiaria(p) {
  const ej = base.caso('produccion-diaria');
  const ayer = ped.addDays(ped.todayMX(), -1), hasta = p.hasta < ayer ? p.hasta : ayer;
  const filas = (await db.query(`SELECT to_char(d.fecha,'YYYY-MM-DD') AS dia, COUNT(*)::int AS pedidos, SUM(f.ingreso - f.costo) AS utilidad, SUM(f.costo) AS costo
      FROM dw.fact_ventas f JOIN dw.dim_fecha d USING (fecha_key) WHERE f.fecha_key BETWEEN $1 AND $2 GROUP BY d.fecha`, [llave(p.desde), llave(hasta)])).rows;
  if (filas.length < 7) return estatico('produccion-diaria', p, 'Hay menos de 7 días con ventas en este periodo.');
  const por = new Map(filas.map((x) => [x.dia, x]));
  const inicio = filas.map((x) => x.dia).sort()[0], demanda = [];
  for (let d = inicio; d <= hasta; d = ped.addDays(d, 1)) demanda.push(por.has(d) ? por.get(d).pedidos : 0);
  const pedidos = filas.reduce((a, x) => a + x.pedidos, 0), u = filas.reduce((a, x) => a + Number(x.utilidad), 0) / pedidos, c = filas.reduce((a, x) => a + Number(x.costo), 0) / pedidos;
  if (!(u > 0)) return estatico('produccion-diaria', p, 'La utilidad por combo del periodo no es positiva.');
  let niveles = [percentil(demanda, 0.2), percentil(demanda, 0.5), percentil(demanda, 0.8)].map(Math.round);
  for (let i = 1; i < 3; i++) if (niveles[i] <= niveles[i - 1]) niveles[i] = niveles[i - 1] + 1;
  const extra = Math.max(niveles[2] + 1, Math.round(percentil(demanda, 0.95)));
  const preparar = [...niveles, extra];
  const pago = (k, dem) => r0(u * Math.min(k, dem) - c * Math.max(0, k - dem));
  return conBase(ej, {
    calculado: true, periodo: p.clave,
    pregunta: '¿Cuántos combos conviene preparar mañana?', unidad: 'pesos de utilidad del día',
    origen: `Calculado con ${demanda.length} días del ${inicio} al ${hasta}: cada combo vendido deja $${u.toFixed(2)} de utilidad y cada combo que sobra se pierde ($${c.toFixed(2)} de costo de insumos). Utilidad = ${u.toFixed(2)} × combos vendidos − ${c.toFixed(2)} × combos que sobran. La demanda baja, normal y alta son los percentiles 20, 50 y 80 de los combos vendidos por día.`,
    columna_extra: 'Cantidad', escenarios: niveles.map((n) => `demanda de ${n} pedidos`), probabilidades: [0.2, 0.5, 0.3],
    alternativas: preparar.map((k) => ({ nombre: `Preparar ${k}`, detalle: `${k} combos`, pagos: niveles.map((dem) => pago(k, dem)) })),
  });
}

async function proveedor(p) {
  const ej = base.caso('proveedor');
  const filas = (await db.query(`SELECT pr.nombre, pp.id,
      GREATEST(0, (pp.recibido_en AT TIME ZONE ${TZ})::date - (pp.creado_en AT TIME ZONE ${TZ})::date) AS dias,
      GREATEST(0, (pp.recibido_en AT TIME ZONE ${TZ})::date - pp.fecha_requerida) AS retraso
      FROM pedidos_proveedor pp JOIN proveedores pr ON pr.id = pp.proveedor_id
     WHERE pp.estado = 'recibido' AND pp.recibido_en IS NOT NULL AND pp.fecha_requerida IS NOT NULL
       AND (pp.creado_en AT TIME ZONE ${TZ})::date BETWEEN $1 AND $2`, [p.desde, p.hasta])).rows;
  const por = new Map();
  for (const x of filas) { const a = por.get(x.nombre) || []; a.push(x); por.set(x.nombre, a); }
  const buenos = [...por.entries()].filter(([, v]) => v.length >= 2);
  if (buenos.length < 2) return estatico('proveedor', p, 'Hay menos de dos proveedores con 2 o más pedidos recibidos en este periodo.');
  const [{ u }] = (await db.query('SELECT COALESCE(SUM(f.ingreso - f.costo),0) AS u FROM dw.fact_ventas f WHERE f.fecha_key BETWEEN $1 AND $2', [llave(p.desde), llave(p.hasta)])).rows;
  const utilDia = Number(u) / p.dias;
  if (!(utilDia > 0)) return estatico('proveedor', p, 'No hay utilidad de ventas en este periodo para valorar los retrasos.');
  const factores = [0.1, 0.25, 0.5], meses = p.dias / 30;
  const alternativas = buenos.map(([nombre, v]) => {
    const tarde = v.filter((x) => x.retraso > 0), puntual = 1 - tarde.length / v.length;
    const retrasoProm = tarde.length ? tarde.reduce((a, x) => a + Number(x.retraso), 0) / tarde.length : 0;
    const diasProm = v.reduce((a, x) => a + Number(x.dias), 0) / v.length, porMes = v.length / meses;
    const perdidaPorPedido = (1 - puntual) * retrasoProm + 0.1 * diasProm;      // días de producción afectados por cada pedido
    return { nombre: nombre.replace(/ \(demostración\)$/, ''), detalle: `${Math.round(puntual * 100)} % puntual · ${diasProm.toFixed(1)} días · ${v.length} pedidos`,
      pagos: factores.map((f) => r0(utilDia * 30 - porMes * perdidaPorPedido * f * utilDia)), orden: puntual };
  }).sort((a, b) => b.orden - a.orden).slice(0, 6).map(({ orden, ...a }) => a);
  return conBase(ej, {
    calculado: true, periodo: p.clave,
    pregunta: '¿Con qué proveedor conviene concentrar las compras del mes?', unidad: 'pesos de utilidad mensual estimada, descontando lo que cuestan los retrasos',
    origen: `Calculado con los pedidos recibidos del ${p.desde} al ${p.hasta}. Para cada proveedor se mide su puntualidad, el retraso promedio y los días de entrega; cada día de insumos que falta frena una parte de la utilidad diaria ($${utilDia.toFixed(2)}): 10 % si el impacto es bajo, 25 % normal y 50 % alto. Es una estimación: puedes editar cualquier cifra de la matriz.`,
    columna_extra: 'Desempeño', escenarios: ['impacto bajo', 'impacto normal', 'impacto alto'], probabilidades: [0.3, 0.5, 0.2],
    alternativas,
  });
}

// Los tres casos con los datos del periodo. Cada uno se resuelve por separado: si falla uno, no se pierden los demás.
async function casos(p) {
  await wh.sincronizar();
  const hacer = { 'combo-temporada': comboTemporada, 'produccion-diaria': produccionDiaria, proveedor };
  const out = [];
  for (const c of base.casos()) {
    try { out.push(await hacer[c.id](p)); } catch (e) { out.push(estatico(c.id, p, 'No se pudieron calcular los datos del periodo.')); }
  }
  return out;
}

module.exports = { casos, percentil, semanas };
