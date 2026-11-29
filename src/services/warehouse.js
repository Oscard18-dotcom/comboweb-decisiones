const db = require('../db');
const combosSvc = require('./combos');
const demo = require('./ventas-demo');

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const pad = (n) => String(n).padStart(2, '0');
const aClave = (d) => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const sumaDias = (d, n) => new Date(d.getTime() + n * 86400000);

function temporada(m, d) {
  if ((m === 2 && d >= 1 && d <= 14)) return 'San Valentín';
  if (m === 5 && d >= 1 && d <= 10) return 'Día de las Madres';
  if ((m === 11 && d >= 25) || m === 12 || (m === 1 && d <= 6)) return 'Navidad';
  if (m === 10 || (m === 11 && d <= 2)) return 'Otoño y Día de Muertos';
  if (m >= 8 && m <= 9) return 'Regreso a clases';
  return 'Temporada regular';
}
function filaFecha(d) {
  const dow = ((d.getUTCDay() + 6) % 7) + 1, m = d.getUTCMonth() + 1;
  return [aClave(d), iso(d), d.getUTCFullYear(), Math.ceil(m / 3), m, MESES[m - 1], d.getUTCDate(), dow, DIAS[dow - 1], dow >= 6, temporada(m, d.getUTCDate())];
}
async function asegurarFechas(c, desde, hasta) {
  const filas = []; for (let d = desde; d <= hasta; d = sumaDias(d, 1)) filas.push(filaFecha(d));
  for (let i = 0; i < filas.length; i += 300) {
    const lote = filas.slice(i, i + 300), params = [];
    const v = lote.map((f, k) => { params.push(...f); return '(' + f.map((_, j) => '$' + (k * 11 + j + 1)).join(',') + ')'; }).join(',');
    await c.query(`INSERT INTO dw.dim_fecha(fecha_key,fecha,anio,trimestre,mes,nombre_mes,dia,dia_semana,nombre_dia,es_fin_semana,temporada) VALUES ${v} ON CONFLICT (fecha_key) DO NOTHING`, params);
  }
}

const TZ = "'America/Mexico_City'";
const num = (x) => Number(x || 0);
const r2 = (n) => Math.round(Number(n) * 100) / 100;

// Las dimensiones salen del catálogo de combos (los activos o no) y de lo que ya se vendió (aunque el combo se haya eliminado).
async function refrescarDimensiones(c) {
  const poner = (clave, nombre, productos) => c.query('INSERT INTO dw.dim_combo(clave,nombre,productos) VALUES($1,$2,$3) ON CONFLICT (clave) DO UPDATE SET nombre=EXCLUDED.nombre, productos=EXCLUDED.productos', [clave, nombre, productos]);
  const vivos = await combosSvc.listar(c), claves = new Set(['personalizado']);
  for (const k of vivos) { claves.add(k.clave); await poner(k.clave, k.nombre, k.items.map((i) => `${i.cantidad} ${i.nombre}`).join(' + ').slice(0, 250) || '—'); }
  await poner('personalizado', 'Combo personalizado', 'A elección del cliente');
  for (const x of (await c.query("SELECT combo, max(combo_nombre) AS nombre FROM pedidos WHERE combo IS NOT NULL AND combo <> 'personalizado' GROUP BY combo")).rows)
    if (!claves.has(x.combo)) await poner(x.combo, `${x.nombre || x.combo} (eliminado)`.slice(0, 60), '—');
}

async function cargarPedidos(c) {
  await c.query('DELETE FROM dw.fact_ventas');
  await c.query('DELETE FROM dw.dim_combo');          // se reconstruye con los combos de hoy (los viejos ya no aplican)
  await refrescarDimensiones(c);
  const { rows } = await c.query(`
    SELECT p.id, to_char((p.creado_en AT TIME ZONE ${TZ})::date,'YYYYMMDD')::int AS fkey, to_char((p.creado_en AT TIME ZONE ${TZ})::date,'YYYY-MM-DD') AS f,
           p.total, p.combo,
           (SELECT COALESCE(sum(cantidad),0) FROM pedido_items WHERE pedido_id=p.id)::int AS piezas,
           COALESCE((SELECT sum(m.cantidad*i.costo_unitario) FROM movimientos_inventario m JOIN insumos i ON i.id=m.insumo_id WHERE m.pedido_id=p.id AND m.tipo='salida'),0) AS costo
      FROM pedidos p ORDER BY p.id`);
  if (!rows.length) return 0;
  const fechas = rows.map((x) => x.f).sort();
  const aDate = (t) => { const [y, m, d] = t.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  await asegurarFechas(c, aDate(fechas[0]), aDate(fechas[fechas.length - 1]));
  const combos = Object.fromEntries((await c.query('SELECT combo_key, clave FROM dw.dim_combo')).rows.map((x) => [x.clave, x.combo_key]));
  const filas = rows.filter((x) => x.piezas > 0).map((x) => [x.fkey, combos[x.combo] || combos.personalizado, x.id, x.piezas, x.total, x.costo]);
  for (let i = 0; i < filas.length; i += 500) {
    const lote = filas.slice(i, i + 500), params = [];
    const v = lote.map((f, k) => { params.push(...f); return '(' + f.map((_, j) => '$' + (k * 6 + j + 1)).join(',') + ')'; }).join(',');
    await c.query(`INSERT INTO dw.fact_ventas(fecha_key,combo_key,pedido_id,cantidad,ingreso,costo) VALUES ${v}`, params);
  }
  return filas.length;
}

async function cargar({ demo: conDemo = false, usuarioId = null } = {}) {
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    const creadas = conDemo ? await demo.asegurar(c) : 0;
    if (conDemo) await demo.asegurarProveedores(c);
    const pedidos = await cargarPedidos(c);
    await c.query('INSERT INTO dw.carga_log(usuario_id,tipo,filas,detalle) VALUES($1,$2,$3,$4)', [usuarioId, 'pedidos', pedidos, `pedidos cargados: ${pedidos}` + (creadas ? `; ventas de demostración registradas: ${creadas}` : '')]);
    await c.query('COMMIT');
    return { pedidos, demo: creadas };
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

async function quitarDemo() {
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    const borradas = await demo.quitar(c);
    await cargarPedidos(c);
    await c.query('COMMIT');
    return borradas;
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

async function conciliacion() {
  const [s] = (await db.query(`SELECT count(*)::int AS pedidos, COALESCE(sum(p.total),0) AS ventas,
      COALESCE((SELECT sum(m.cantidad*i.costo_unitario) FROM movimientos_inventario m JOIN insumos i ON i.id=m.insumo_id WHERE m.tipo='salida' AND m.pedido_id IS NOT NULL),0) AS costo FROM pedidos p`)).rows;
  const [w] = (await db.query('SELECT count(*)::int AS pedidos, COALESCE(sum(ingreso),0) AS ventas, COALESCE(sum(costo),0) AS costo FROM dw.fact_ventas')).rows;
  const sistema = { pedidos: s.pedidos, ventas: r2(s.ventas), costo: r2(s.costo) }, almacen = { pedidos: w.pedidos, ventas: r2(w.ventas), costo: r2(w.costo) };
  return { sistema, almacen, coincide: sistema.pedidos === almacen.pedidos && Math.abs(sistema.ventas - almacen.ventas) < 0.01 && Math.abs(sistema.costo - almacen.costo) < 0.05 };
}

async function sincronizar() {
  let conc = await conciliacion();
  if (!conc.coincide && conc.sistema.pedidos > 0) {
    const c = await db.pool.connect();
    try { await c.query('BEGIN'); const n = await cargarPedidos(c); await c.query('INSERT INTO dw.carga_log(tipo,filas,detalle) VALUES($1,$2,$3)', ['sincronizacion', n, 'Se actualizó para coincidir con los pedidos del sistema']); await c.query('COMMIT'); }
    catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    conc = await conciliacion();
  }
  return conc;
}

// Todo el resumen se calcula solo con las ventas del periodo elegido (por omisión, los últimos 30 días).
async function resumen(periodo = require('./periodo').resolver()) {
  const conc = await sincronizar();
  const { desde, hasta } = periodo;
  const q = async (sql) => (await db.query(sql, [desde, hasta])).rows;
  const EN = 'f.fecha_key BETWEEN to_char($1::date,\'YYYYMMDD\')::int AND to_char($2::date,\'YYYYMMDD\')::int';
  const [k] = await q(`SELECT COALESCE(SUM(ingreso),0) AS ingreso, COALESCE(SUM(costo),0) AS costo, COALESCE(SUM(cantidad),0) AS piezas, COUNT(*) AS pedidos FROM dw.fact_ventas f WHERE ${EN}`);
  const meses = await q(`SELECT d.anio, d.mes, d.nombre_mes, SUM(f.ingreso) AS ingreso, SUM(f.ingreso-f.costo) AS utilidad, SUM(f.cantidad) AS piezas FROM dw.fact_ventas f JOIN dw.dim_fecha d USING (fecha_key) WHERE ${EN} GROUP BY d.anio,d.mes,d.nombre_mes ORDER BY d.anio,d.mes`);
  const combos = await q(`SELECT c.nombre, c.productos, COUNT(*) AS pedidos, SUM(f.cantidad) AS piezas, SUM(f.ingreso) AS ingreso, SUM(f.ingreso-f.costo) AS utilidad FROM dw.fact_ventas f JOIN dw.dim_combo c USING (combo_key) WHERE ${EN} GROUP BY c.nombre,c.productos ORDER BY ingreso DESC`);
  const dias = await q(`SELECT d.dia_semana, d.nombre_dia, SUM(f.ingreso) AS ingreso, SUM(f.cantidad) AS piezas FROM dw.fact_ventas f JOIN dw.dim_fecha d USING (fecha_key) WHERE ${EN} GROUP BY d.dia_semana,d.nombre_dia ORDER BY d.dia_semana`);
  const temporadas = await q(`SELECT d.temporada, SUM(f.ingreso) AS ingreso, SUM(f.cantidad) AS piezas, COUNT(DISTINCT d.fecha_key) AS dias FROM dw.fact_ventas f JOIN dw.dim_fecha d USING (fecha_key) WHERE ${EN} GROUP BY d.temporada ORDER BY ingreso DESC`);
  const [ult] = (await db.query('SELECT l.creado_en, l.tipo, l.filas, l.detalle FROM dw.carga_log l ORDER BY l.id DESC LIMIT 1')).rows;
  const [total] = (await db.query('SELECT COUNT(*) AS n FROM dw.fact_ventas')).rows;
  const ingreso = num(k.ingreso), costo = num(k.costo);
  return { periodo: { clave: periodo.clave, nombre: periodo.nombre, dias: periodo.dias, desde, hasta }, filas: { pedidos: num(total.n), en_periodo: num(k.pedidos) }, ultima_carga: ult || null, conciliacion: conc,
    kpis: { ingreso, utilidad: ingreso - costo, margen: ingreso ? (ingreso - costo) / ingreso : 0, piezas: num(k.piezas), pedidos: num(k.pedidos) },
    meses: meses.map((x) => ({ etiqueta: `${x.nombre_mes} ${x.anio}`, anio: x.anio, mes: x.mes, ingreso: num(x.ingreso), utilidad: num(x.utilidad), piezas: num(x.piezas) })),
    combos: combos.map((x) => ({ nombre: x.nombre, productos: x.productos, pedidos: num(x.pedidos), piezas: num(x.piezas), ingreso: num(x.ingreso), utilidad: num(x.utilidad) })),
    dias: dias.map((x) => ({ dia: x.nombre_dia, ingreso: num(x.ingreso), piezas: num(x.piezas) })),
    temporadas: temporadas.map((x) => ({ temporada: x.temporada, ingreso: num(x.ingreso), piezas: num(x.piezas), dias: num(x.dias), ingreso_por_dia: num(x.dias) ? num(x.ingreso) / num(x.dias) : 0 })) };
}

const celda = (x) => { const s = x == null ? '' : x instanceof Date ? x.toISOString().slice(0, 10) : String(x); const t = /^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s)) ? "'" + s : s; return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const csv = (cols, rows) => [cols.join(','), ...rows.map((r) => cols.map((c) => celda(r[c])).join(','))].join('\n') + '\n';
async function exportar() {
  const q = async (sql) => (await db.query(sql)).rows;
  const f = await q("SELECT fecha_key, to_char(fecha,'YYYY-MM-DD') AS fecha, anio, trimestre, mes, nombre_mes, dia, dia_semana, nombre_dia, es_fin_semana, temporada FROM dw.dim_fecha WHERE fecha_key IN (SELECT DISTINCT fecha_key FROM dw.fact_ventas) ORDER BY fecha_key");
  const cb = await q('SELECT combo_key, clave, nombre, productos FROM dw.dim_combo ORDER BY combo_key');
  const h = await q('SELECT id AS venta_id, fecha_key, combo_key, pedido_id, cantidad, ingreso, round(costo,2) AS costo FROM dw.fact_ventas ORDER BY id');
  return { archivos: [
    { nombre: 'dw_dim_fecha.csv', contenido: csv(['fecha_key', 'fecha', 'anio', 'trimestre', 'mes', 'nombre_mes', 'dia', 'dia_semana', 'nombre_dia', 'es_fin_semana', 'temporada'], f) },
    { nombre: 'dw_dim_combo.csv', contenido: csv(['combo_key', 'clave', 'nombre', 'productos'], cb) },
    { nombre: 'dw_fact_ventas.csv', contenido: csv(['venta_id', 'fecha_key', 'combo_key', 'pedido_id', 'cantidad', 'ingreso', 'costo'], h) }] };
}

module.exports = { cargar, quitarDemo, resumen, exportar, temporada, conciliacion, sincronizar };
