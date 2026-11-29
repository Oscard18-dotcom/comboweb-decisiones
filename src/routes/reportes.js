const router = require('express').Router();
const db = require('../db');
const { auth, roles } = require('../middleware/auth');
const { wrap } = require('../util');
const svc = require('../services/pedidos');

router.use(auth, roles('admin'));

const TZ = "'America/Mexico_City'";
const FECHA = `(p.creado_en AT TIME ZONE ${TZ})::date`; // el día en que se hizo el pedido, hora de México
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const ESTATUS = ['Pendiente', 'En preparación', 'Listo para entrega', 'Entregado'];
const UNIDAD = { dia: 'day', semana: 'week', mes: 'month' };

const PERIODOS = ['hoy', 'semana', 'mes', 'trimestre', 'semestre', 'anio', 'total', 'ultimos30', 'rango'];
function inicioPeriodo(periodo, hoy) {
  const [y, m] = hoy.split('-').map(Number), pad = (n) => String(n).padStart(2, '0');
  if (periodo === 'hoy') return hoy;
  if (periodo === 'ultimos30') return svc.addDays(hoy, -29);
  if (periodo === 'semana') { const dow = (new Date(hoy + 'T12:00:00Z').getUTCDay() + 6) % 7; return svc.addDays(hoy, -dow); }
  if (periodo === 'mes') return `${y}-${pad(m)}-01`;
  if (periodo === 'trimestre') return `${y}-${pad(Math.floor((m - 1) / 3) * 3 + 1)}-01`;
  if (periodo === 'semestre') return `${y}-${m <= 6 ? '01' : '07'}-01`;
  if (periodo === 'anio') return `${y}-01-01`;
  return null;
}
/* Mismo selector de periodo para TODOS los reportes: ?periodo=hoy|semana|mes|anio|ultimos30|total|rango (+desde/hasta).
   Sin "periodo" se aceptan desde/hasta sueltos (compatibilidad); sin nada, los últimos 30 días. */
async function resolverPeriodo(req, res) {
  const hoy = svc.todayMX();
  let periodo = req.query.periodo;
  if (periodo === undefined) periodo = req.query.desde || req.query.hasta ? 'rango' : 'ultimos30';
  if (!PERIODOS.includes(periodo)) { res.status(400).json({ error: 'Elige hoy, semana, mes, anio, ultimos30, total o rango.' }); return null; }
  let hasta = hoy, desde = inicioPeriodo(periodo, hoy);
  if (periodo === 'rango') {
    if (req.query.periodo === 'rango' && (!req.query.desde || !req.query.hasta)) { res.status(400).json({ error: 'Elige la fecha inicial y la final.' }); return null; }
    desde = req.query.desde || svc.addDays(req.query.hasta || hoy, -29); hasta = req.query.hasta || hoy;
    if (!svc.fechaValida(desde) || !svc.fechaValida(hasta)) { res.status(400).json({ error: 'Las fechas deben tener el formato AAAA-MM-DD.' }); return null; }
    if (desde > hasta) { res.status(400).json({ error: 'La fecha inicial debe ser anterior o igual a la final.' }); return null; }
    if ((Date.parse(hasta) - Date.parse(desde)) / 864e5 > 1830) { res.status(400).json({ error: 'El rango máximo es de 5 años.' }); return null; }
  } else if (!desde) {
    desde = (await db.query(`SELECT least(coalesce(min(${FECHA}), $1::date), $1::date)::text AS d FROM pedidos p`, [hoy])).rows[0].d;
  }
  return { periodo, desde, hasta };
}
/* Gastos de compras a proveedores: lo que se pidió (enviado/recibido) cuenta el día en que se envió el pedido, hora de México */
async function gastosCompras(desde, hasta) {
  const { rows } = await db.query(
    `SELECT pp.id, pp.total, pr.nombre AS proveedor, (pp.enviado_en AT TIME ZONE ${TZ})::date::text AS fecha
       FROM pedidos_proveedor pp JOIN proveedores pr ON pr.id = pp.proveedor_id
      WHERE pp.estado IN ('enviado','recibido') AND (pp.enviado_en AT TIME ZONE ${TZ})::date BETWEEN $1 AND $2 ORDER BY pp.enviado_en`, [desde, hasta]);
  return { total: r2(rows.reduce((a, x) => a + Number(x.total), 0)), pedidos: rows.length,
    detalle: rows.map((x) => ({ folio: require('../services/compras').folioPP(x.id), proveedor: x.proveedor, fecha: x.fecha, total: r2(x.total) })) };
}
// CSV para abrir en Excel (con BOM para que respete los acentos). Los textos que empiezan con = + - @ se neutralizan
// para que no se ejecuten como fórmulas; los números no se tocan.
const celda = (v) => {
  let s = v == null ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
function csv(res, nombre, cabecera, filas) {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${nombre}.csv"` });
  res.send('\uFEFF' + [cabecera, ...filas].map((f) => f.map(celda).join(',')).join('\r\n') + '\r\n');
}

/* Dashboard: lo importante del día en una sola consulta */
router.get('/dashboard', wrap(async (req, res) => {
  const hoy = svc.todayMX();
  const [ventas, est, entregas, reorden, prox, serie, notif, rev, ppx, gh, sol, dec] = await Promise.all([
    db.query(`SELECT count(*)::int AS n, coalesce(sum(total),0) AS total FROM pedidos p WHERE ${FECHA} = $1`, [hoy]),
    db.query('SELECT estatus, count(*)::int AS n FROM pedidos GROUP BY estatus'),
    db.query("SELECT count(*)::int AS n FROM pedidos WHERE fecha_entrega=$1 AND estatus<>'Entregado'", [hoy]),
    db.query('SELECT id,nombre,unidad,stock,stock_minimo FROM insumos WHERE activo AND stock <= stock_minimo ORDER BY nombre'),
    db.query(`SELECT p.id,p.estatus,p.fecha_entrega::text AS fecha,left(p.hora_entrega::text,5) AS hora,u.nombre AS cliente FROM pedidos p JOIN usuarios u ON u.id=p.cliente_id
               WHERE p.estatus<>'Entregado' ORDER BY p.fecha_entrega,p.hora_entrega,p.id LIMIT 5`),
    db.query(`SELECT d::date::text AS fecha, coalesce(s.pedidos,0)::int AS pedidos, coalesce(s.ventas,0) AS ventas
                FROM generate_series($1::date - 6, $1::date, '1 day') d
                LEFT JOIN (SELECT ${FECHA} AS f, count(*) AS pedidos, sum(total) AS ventas FROM pedidos p GROUP BY 1) s ON s.f = d::date ORDER BY d`, [hoy]),
    db.query("SELECT estado, count(*)::int AS n FROM notificaciones WHERE estado IN ('fallida','error','pendiente') GROUP BY estado"),
    db.query(`SELECT c.id,c.total,c.proveedor,c.referencia,c.creado_en,u.nombre AS cliente FROM checkouts c JOIN usuarios u ON u.id=c.cliente_id WHERE c.estado='revision' ORDER BY c.creado_en DESC LIMIT 5`),
    db.query("SELECT count(*)::int AS n FROM pedidos_proveedor WHERE estado='enviado' AND NOT stock_aplicado"),
    gastosCompras(hoy, hoy),
    db.query("SELECT count(*)::int AS n FROM pedidos_proveedor WHERE estado='solicitado'"),
    db.query(`SELECT d.id,d.titulo,d.alternativa,d.base,d.creado_en,u.nombre AS usuario,count(*) OVER ()::int AS total
                FROM decisiones d LEFT JOIN usuarios u ON u.id=d.usuario_id ORDER BY d.id DESC LIMIT 1`),
  ]);
  const porEstatus = Object.fromEntries(ESTATUS.map((e) => [e, (est.rows.find((x) => x.estatus === e) || { n: 0 }).n]));
  const nt = Object.fromEntries(notif.rows.map((x) => [x.estado, x.n]));
  res.json({ hoy,
    ventas_hoy: r2(ventas.rows[0].total), pedidos_hoy: ventas.rows[0].n, entregas_pendientes_hoy: entregas.rows[0].n, por_estatus: porEstatus,
    insumos_en_reorden: reorden.rows.length, alertas_reorden: reorden.rows.slice(0, 8).map((x) => ({ ...x, stock: Number(x.stock), stock_minimo: Number(x.stock_minimo) })),
    proximas_entregas: prox.rows.map((x) => ({ ...x, folio: svc.folio(x.id) })),
    ventas_7_dias: serie.rows.map((x) => ({ fecha: x.fecha, pedidos: x.pedidos, ventas: r2(x.ventas) })),
    notificaciones: { fallidas: nt.fallida || 0, con_error: nt.error || 0, pendientes: nt.pendiente || 0 },
    pedidos_proveedor_por_recibir: ppx.rows[0].n, gastos_hoy: gh.total, compras_hoy: gh.pedidos, solicitudes_pendientes: sol.rows[0].n,
    decisiones: { total: dec.rows[0] ? dec.rows[0].total : 0, ultima: dec.rows[0] ? { id: dec.rows[0].id, titulo: dec.rows[0].titulo, alternativa: dec.rows[0].alternativa, base: dec.rows[0].base, creado_en: dec.rows[0].creado_en, usuario: dec.rows[0].usuario } : null },
    pagos_en_revision: rev.rows.length, pagos_revision: rev.rows.map((x) => ({ ...x, total: Number(x.total) })) });
}));

const combosSvc = require('../services/combos');
/* Ventas por periodo: ventas, costo de insumos y utilidad bruta */
async function ventasPorCombo(desde, hasta) {
  const { rows } = await db.query(
    `SELECT p.combo, max(p.combo_nombre) AS combo_nombre, count(*)::int AS pedidos, coalesce(sum(p.total),0) AS ventas, coalesce(sum((SELECT sum(i.cantidad) FROM pedido_items i WHERE i.pedido_id=p.id)),0)::int AS piezas
       FROM pedidos p WHERE ${FECHA} BETWEEN $1 AND $2 GROUP BY p.combo`, [desde, hasta]);
  const por = new Map(rows.map((x) => [x.combo, x]));
  const fila = (clave, nombre, contenido, x) => ({ clave, nombre, contenido, pedidos: x ? x.pedidos : 0, piezas: x ? x.piezas : 0, ventas: x ? r2(x.ventas) : 0 });
  const vivos = await combosSvc.listar();
  const lista = vivos.map((c) => fila(c.clave, c.nombre, c.items.map((i) => `${i.cantidad} ${i.nombre}`).join(' + '), por.get(c.clave)));
  const iPers = lista.push(fila('personalizado', 'Combo personalizado', 'Cualquier mezcla', por.get('personalizado'))) - 1;
  const conocidos = new Set(['personalizado', ...vivos.map((c) => c.clave)]);
  let resto = { pedidos: 0, piezas: 0, ventas: 0 };
  for (const x of rows) {
    if (conocidos.has(x.combo)) continue;
    if (x.combo) lista.push(fila(x.combo, `${x.combo_nombre || x.combo} (eliminado)`, '—', x));
    else resto = { pedidos: resto.pedidos + x.pedidos, piezas: resto.piezas + x.piezas, ventas: resto.ventas + Number(x.ventas) };
  }
  // Los pedidos anteriores (sin combo registrado) se cuentan como pedidos personalizados
  if (resto.pedidos) { const p0 = lista[iPers]; lista[iPers] = { ...p0, pedidos: p0.pedidos + resto.pedidos, piezas: p0.piezas + resto.piezas, ventas: r2(p0.ventas + resto.ventas) }; }
  return lista;
}

router.get('/ventas-periodo', wrap(async (req, res) => {
  if (req.query.periodo === undefined) req.query.periodo = 'hoy';
  const pr = await resolverPeriodo(req, res); if (!pr) return;
  const { periodo, desde, hasta } = pr;
  const dias = (Date.parse(hasta) - Date.parse(desde)) / 864e5;
  const unidad = dias === 0 ? 'hour' : dias <= 31 ? 'day' : dias <= 100 ? 'week' : dias <= 1100 ? 'month' : 'year';
  const { rows } = await db.query(
    `WITH base AS (SELECT p.id, p.total, (p.creado_en AT TIME ZONE ${TZ}) AS ts FROM pedidos p WHERE ${FECHA} BETWEEN $1 AND $2),
          costos AS (SELECT m.pedido_id, sum(m.cantidad * i.costo_unitario) AS costo FROM movimientos_inventario m JOIN insumos i ON i.id = m.insumo_id
                      WHERE m.tipo = 'salida' AND m.pedido_id IN (SELECT id FROM base) GROUP BY m.pedido_id)
     SELECT to_char(date_trunc($3, b.ts), 'YYYY-MM-DD HH24:MI') AS periodo, count(*)::int AS pedidos, sum(b.total) AS ventas, coalesce(sum(c.costo), 0) AS costo
       FROM base b LEFT JOIN costos c ON c.pedido_id = b.id GROUP BY 1 ORDER BY 1`, [desde, hasta, unidad]);
  const tot = rows.reduce((a, x) => ({ pedidos: a.pedidos + x.pedidos, ventas: a.ventas + Number(x.ventas), costo: a.costo + Number(x.costo) }), { pedidos: 0, ventas: 0, costo: 0 });
  const combos = (await ventasPorCombo(desde, hasta)).map((x) => ({ nombre: x.nombre, pedidos: x.pedidos, ventas: x.ventas }));
  const gas = await gastosCompras(desde, hasta);
  res.json({ periodo, desde, hasta, unidad, pedidos: tot.pedidos, ventas: r2(tot.ventas), costo: r2(tot.costo), utilidad: r2(tot.ventas - tot.costo), gastos: gas.total, compras: gas.pedidos, gastos_detalle: gas.detalle, utilidad_neta: r2(tot.ventas - gas.total), margen_neto_pct: tot.ventas > 0 ? Math.round((tot.ventas - gas.total) / tot.ventas * 1000) / 10 : 0,
    margen_pct: tot.ventas > 0 ? Math.round((tot.ventas - tot.costo) / tot.ventas * 1000) / 10 : 0, ticket_promedio: tot.pedidos ? r2(tot.ventas / tot.pedidos) : 0,
    serie: rows.map((x) => ({ periodo: x.periodo, pedidos: x.pedidos, ventas: r2(x.ventas) })),
    combos });
}));

router.get('/ventas', wrap(async (req, res) => {
  const rg = await resolverPeriodo(req, res); if (!rg) return;
  const dias = (Date.parse(rg.hasta) - Date.parse(rg.desde)) / 864e5;
  const agrupar = req.query.agrupar || (dias <= 62 ? 'dia' : dias <= 400 ? 'semana' : 'mes');
  if (!UNIDAD[agrupar]) return res.status(400).json({ error: 'Agrupa por dia, semana o mes.' });
  const { rows } = await db.query(
    `WITH base AS (SELECT p.id, p.total, ${FECHA} AS f FROM pedidos p WHERE ${FECHA} BETWEEN $1 AND $2),
          costos AS (SELECT m.pedido_id, sum(m.cantidad * i.costo_unitario) AS costo FROM movimientos_inventario m JOIN insumos i ON i.id = m.insumo_id
                      WHERE m.tipo = 'salida' AND m.pedido_id IN (SELECT id FROM base) GROUP BY m.pedido_id)
     SELECT date_trunc($3, b.f::timestamp)::date::text AS periodo, count(*)::int AS pedidos, sum(b.total) AS ventas, coalesce(sum(c.costo), 0) AS costo
       FROM base b LEFT JOIN costos c ON c.pedido_id = b.id GROUP BY 1 ORDER BY 1`, [rg.desde, rg.hasta, UNIDAD[agrupar]]);
  const periodos = rows.map((x) => ({ periodo: x.periodo, pedidos: x.pedidos, ventas: r2(x.ventas), costo: r2(x.costo), utilidad: r2(Number(x.ventas) - Number(x.costo)) }));
  const tot = rows.reduce((a, x) => ({ pedidos: a.pedidos + x.pedidos, ventas: a.ventas + Number(x.ventas), costo: a.costo + Number(x.costo) }), { pedidos: 0, ventas: 0, costo: 0 });
  const totales = { pedidos: tot.pedidos, ventas: r2(tot.ventas), costo: r2(tot.costo), utilidad: r2(tot.ventas - tot.costo), margen_pct: tot.ventas > 0 ? Math.round((tot.ventas - tot.costo) / tot.ventas * 1000) / 10 : 0 };
  const top = (await db.query(
    `SELECT pd.nombre, sum(i.cantidad)::int AS piezas, sum(i.cantidad * i.precio_unitario) AS ventas FROM pedido_items i JOIN pedidos p ON p.id = i.pedido_id
       JOIN productos pd ON pd.id = i.producto_id WHERE ${FECHA} BETWEEN $1 AND $2 GROUP BY pd.nombre ORDER BY piezas DESC, pd.nombre LIMIT 10`, [rg.desde, rg.hasta])).rows
    .map((x) => ({ nombre: x.nombre, piezas: x.piezas, ventas: r2(x.ventas) }));
  const combos = await ventasPorCombo(rg.desde, rg.hasta);
  const gas = await gastosCompras(rg.desde, rg.hasta);
  totales.gastos = gas.total; totales.resultado = r2(totales.utilidad - gas.total);
  if (req.query.formato === 'csv')
    return csv(res, `ventas-${rg.desde}-a-${rg.hasta}`, ['Periodo', 'Pedidos', 'Ventas', 'Costo de insumos', 'Utilidad bruta'],
      [...periodos.map((x) => [x.periodo, x.pedidos, x.ventas.toFixed(2), x.costo.toFixed(2), x.utilidad.toFixed(2)]), ['TOTAL', totales.pedidos, totales.ventas.toFixed(2), totales.costo.toFixed(2), totales.utilidad.toFixed(2)],
        ['Gastos de compras a proveedores', gas.pedidos, '', gas.total.toFixed(2), ''], ['Resultado (utilidad bruta - gastos)', '', '', '', totales.resultado.toFixed(2)]]);
  res.json({ ...rg, agrupar, periodos, totales, top_productos: top, combos, gastos_compras: gas });
}));

/* Pedidos por estatus (de los pedidos hechos en el rango) */
router.get('/estatus', wrap(async (req, res) => {
  const rg = await resolverPeriodo(req, res); if (!rg) return;
  const { rows } = await db.query(`SELECT p.estatus, count(*)::int AS n FROM pedidos p WHERE ${FECHA} BETWEEN $1 AND $2 GROUP BY p.estatus`, [rg.desde, rg.hasta]);
  const estatus = ESTATUS.map((e) => ({ estatus: e, pedidos: (rows.find((x) => x.estatus === e) || { n: 0 }).n }));
  const total = estatus.reduce((a, x) => a + x.pedidos, 0);
  if (req.query.formato === 'csv') return csv(res, `pedidos-por-estatus-${rg.desde}-a-${rg.hasta}`, ['Estatus', 'Pedidos'], [...estatus.map((x) => [x.estatus, x.pedidos]), ['TOTAL', total]]);
  res.json({ ...rg, estatus, total });
}));

router.get('/decisiones', wrap(async (req, res) => {
  const rg = await resolverPeriodo(req, res); if (!rg) return;
  const { rows } = await db.query(
    `SELECT d.id,d.titulo,d.alternativa,d.base,d.notas,d.resultados,d.creado_en,u.nombre AS usuario
       FROM decisiones d LEFT JOIN usuarios u ON u.id=d.usuario_id
      WHERE (d.creado_en AT TIME ZONE ${TZ})::date BETWEEN $1 AND $2 ORDER BY d.creado_en DESC, d.id DESC`, [rg.desde, rg.hasta]);
  const decisiones = rows.map((x) => {
    const c = x.resultados && x.resultados.consenso;
    return { id: x.id, fecha: x.creado_en, titulo: x.titulo, alternativa: x.alternativa, base: x.base, usuario: x.usuario, notas: x.notas,
      coincide_con_consenso: c ? c.ganadora === x.alternativa : null, consenso: c ? c.ganadora : null };
  });
  const porBase = Object.entries(decisiones.reduce((a, x) => { a[x.base] = (a[x.base] || 0) + 1; return a; }, {})).map(([base, n]) => ({ base, decisiones: n }));
  const siguieron = decisiones.filter((x) => x.coincide_con_consenso === true).length;
  if (req.query.formato === 'csv')
    return csv(res, `decisiones-${rg.desde}-a-${rg.hasta}`, ['Fecha', 'Tema', 'Alternativa elegida', 'Basada en', 'Consenso recomendaba', 'Registro', 'Notas'],
      decisiones.map((x) => [new Date(x.fecha).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' }), x.titulo, x.alternativa, x.base, x.consenso || '', x.usuario || '', x.notas || '']));
  res.json({ ...rg, decisiones, total: decisiones.length, siguieron_consenso: siguieron, por_base: porBase });
}));

/* Existencias de inventario y su valor */
router.get('/existencias', wrap(async (req, res) => {
  const { rows } = await db.query('SELECT nombre,unidad,stock,stock_minimo,costo_unitario FROM insumos WHERE activo ORDER BY nombre');
  const insumos = rows.map((x) => ({ nombre: x.nombre, unidad: x.unidad, stock: Number(x.stock), stock_minimo: Number(x.stock_minimo), costo_unitario: Number(x.costo_unitario),
    valor: r2(Number(x.stock) * Number(x.costo_unitario)), estado: Number(x.stock) <= Number(x.stock_minimo) ? 'Reorden' : 'OK' }));
  const totales = { valor: r2(insumos.reduce((a, x) => a + x.stock * x.costo_unitario, 0)), en_reorden: insumos.filter((x) => x.estado === 'Reorden').length };
  if (req.query.formato === 'csv')
    return csv(res, 'existencias', ['Insumo', 'Unidad', 'Stock', 'Minimo', 'Costo unitario', 'Valor', 'Estado'],
      [...insumos.map((x) => [x.nombre, x.unidad, x.stock, x.stock_minimo, x.costo_unitario, x.valor.toFixed(2), x.estado]), ['TOTAL', '', '', '', '', totales.valor.toFixed(2), '']]);
  res.json({ insumos, totales });
}));

module.exports = router;
