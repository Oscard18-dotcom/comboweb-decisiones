const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const combosSvc = require('./combos');

const CORREO = 'ventas.demo@encombo.test';
const HORAS = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'];
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const sumaDias = (d, n) => new Date(d.getTime() + n * 86400000);
const cents = (v) => Math.round(Number(v) * 100);

const COSTOS_ANTERIORES = { Harina: 0.022, 'Azúcar': 0.026, Mantequilla: 0.14, Cacao: 0.35, 'Café molido': 0.26, Leche: 0.02, 'Té chai': 0.5, Caja: 12 };
const COSTOS_ACTUALES = { Harina: 0.035, 'Azúcar': 0.04, Mantequilla: 0.26, Cacao: 0.6, 'Café molido': 0.5, Leche: 0.028, 'Té chai': 0.9, Caja: 20 };

function rng(semilla) {
  let a = semilla >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function poisson(l, r) { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; }

const factorMes = (m, d) => (m === 12 ? (d >= 12 && d <= 24 ? 2.6 : 1.7) : m === 2 ? (d <= 14 ? 2.3 : 1.0) : m === 5 ? (d <= 10 ? 2.0 : 1.1) : m === 1 ? 0.8 : m === 10 || (m === 11 && d <= 2) ? 1.4 : m === 8 || m === 9 ? 1.2 : m === 6 || m === 7 ? 0.9 : 1.0);
const factorDia = [0.7, 0.8, 0.9, 1.0, 1.4, 1.5, 1.2];

// Qué combos se piden más en cada época del año (por la clave del combo del catálogo). Un combo que el administrador
// cree después pesa 1 todo el año.
function pesosCombo(m, d) {
  return {
    pequeno: m === 10 || (m === 11 && d <= 2) ? 6 : m === 9 || m === 11 ? 2 : 0.8,            // Combo Mini: otoño / Día de Muertos
    mediano: m === 8 || m === 9 ? 6 : m === 1 ? 2.5 : 1.4,                                     // Combo Clásico: regreso a clases
    grande: m === 12 ? 7 : (m === 11 && d >= 25) ? 5 : m === 1 ? 2 : m === 5 && d <= 10 ? 3 : 0.7, // Combo Grande: Navidad (para compartir)
    pareja: m === 2 && d <= 14 ? 8 : m === 2 ? 1.2 : 0.8,                                       // Combo Pareja: San Valentín
    personalizado: m === 5 && d <= 10 ? 4 : 2.2,
  };
}

async function ajustarCostos(c) {
  for (const [nombre, antes] of Object.entries(COSTOS_ANTERIORES))
    await c.query('UPDATE insumos SET costo_unitario=$3 WHERE nombre=$1 AND costo_unitario=$2', [nombre, antes, COSTOS_ACTUALES[nombre]]);
}

async function revertirCostos(c) {
  for (const [nombre, antes] of Object.entries(COSTOS_ANTERIORES))
    await c.query('UPDATE insumos SET costo_unitario=$2 WHERE nombre=$1 AND costo_unitario=$3', [nombre, antes, COSTOS_ACTUALES[nombre]]);
}

async function idUsuario(c) {
  const previo = (await c.query('SELECT id FROM usuarios WHERE lower(correo)=$1', [CORREO])).rows[0];
  if (previo) return previo.id;
  const hash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
  return (await c.query("INSERT INTO usuarios(nombre,correo,password_hash,rol,activo) VALUES('Ventas de demostración',$1,$2,'cliente',false) RETURNING id", [CORREO, hash])).rows[0].id;
}

async function hay(q) {
  const r = await q.query("SELECT count(*)::int AS n FROM pedidos p JOIN usuarios u ON u.id=p.cliente_id WHERE lower(u.correo)=$1", [CORREO]);
  return r.rows[0].n;
}

async function asegurar(c, hoy) {
  if (!hoy) { const [y, m, d] = require('./pedidos').todayMX().split('-').map(Number); hoy = new Date(Date.UTC(y, m - 1, d)); }
  if (await hay(c)) {
    const viejas = (await c.query("SELECT count(*)::int AS n FROM pedidos p JOIN usuarios u ON u.id=p.cliente_id WHERE lower(u.correo)=$1 AND (p.presentacion_id IS NOT NULL OR p.combo IS NULL)", [CORREO])).rows[0].n;
    if (!viejas) return 0;
    await quitar(c);
  }
  await ajustarCostos(c);
  const clienteId = await idUsuario(c);
  const productos = (await c.query('SELECT id,nombre,precio FROM productos WHERE activo ORDER BY id')).rows;
  if (!productos.length) throw new Error('Primero carga los datos iniciales del sistema (npm run db:seed).');
  const porNombre = new Map(productos.map((p) => [p.nombre, p]));
  const receta = new Map();
  for (const x of (await c.query('SELECT r.producto_id, ri.insumo_id, ri.cantidad::float / r.rinde AS por_pieza FROM recetas r JOIN receta_ingredientes ri ON ri.receta_id=r.id')).rows) {
    if (!receta.has(x.producto_id)) receta.set(x.producto_id, []);
    receta.get(x.producto_id).push([x.insumo_id, x.por_pieza]);
  }
  const combosVigentes = (await combosSvc.listar(c)).filter((k) => k.disponible);
  const llaveProductos = (nombres) => [...new Set(nombres)].sort().join('|');
  const llavesCombos = new Set(combosVigentes.map((k) => llaveProductos(k.items.map((i) => i.nombre))));
  const idCaja = (await c.query("SELECT id FROM insumos WHERE nombre='Caja'")).rows[0];

  const r = rng(20261103);
  const elegir = (pesos) => { let x = r() * pesos.reduce((a, b) => a + b, 0); for (let i = 0; i < pesos.length; i++) { x -= pesos[i]; if (x <= 0) return i; } return pesos.length - 1; };
  const fin = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate() - 1)), ini = sumaDias(fin, -364);

  const pedidos = [];
  for (let d = ini; d <= fin; d = sumaDias(d, 1)) {
    const m = d.getUTCMonth() + 1, dia = d.getUTCDate(), dow = (d.getUTCDay() + 6) % 7;
    const cuantos = poisson(2.4 * factorMes(m, dia) * factorDia[dow], r);
    const pesos = pesosCombo(m, dia);
    const opciones = [...combosVigentes.map((k) => k.clave), 'personalizado'];
    const pesoDe = (k) => pesos[k] ?? 1;
    for (let n = 0; n < cuantos; n++) {
      const clave = opciones[elegir(opciones.map(pesoDe))];
      let lineas, cajas = 1, comboNombre = 'Combo personalizado';
      if (clave === 'personalizado') {
        let nombres;
        do {
          const cuantosProd = 2 + Math.floor(r() * 2), usados = new Set();
          while (usados.size < Math.min(cuantosProd, productos.length)) usados.add(productos[Math.floor(r() * productos.length)].nombre);
          nombres = [...usados];
        } while (llavesCombos.has(llaveProductos(nombres)));
        lineas = nombres.map((nombre) => ({ producto: porNombre.get(nombre), cantidad: 1 + Math.floor(r() * 2) }));
      } else {
        const k = combosVigentes.find((x) => x.clave === clave), veces = 1 + Math.floor(r() * 2);
        lineas = k.items.map((i) => ({ producto: porNombre.get(i.nombre), cantidad: i.cantidad * veces }));
        cajas = veces; comboNombre = k.nombre;
      }
      const hora = HORAS[Math.floor(r() * HORAS.length)];
      const total = lineas.reduce((a, l) => a + cents(l.producto.precio) * l.cantidad, 0) / 100;
      const insumos = new Map();
      for (const l of lineas) for (const [ins, por] of receta.get(l.producto.id) || []) insumos.set(ins, (insumos.get(ins) || 0) + por * l.cantidad);
      if (idCaja) insumos.set(idCaja.id, (insumos.get(idCaja.id) || 0) + cajas);
      pedidos.push({ fecha: iso(d), hora, lineas, total, insumos, combo: clave, comboNombre });
    }
  }

  const LOTE = 200;
  for (let i = 0; i < pedidos.length; i += LOTE) {
    const lote = pedidos.slice(i, i + LOTE), params = [];
    const v = lote.map((p, k) => { params.push(clienteId, p.fecha, p.hora, p.total, p.fecha + ' ' + p.hora, p.combo, p.comboNombre); const b = k * 7; return `($${b + 1},$${b + 2}::date,$${b + 3}::time,$${b + 4},'Entregado',($${b + 5}::timestamp AT TIME ZONE 'America/Mexico_City'),$${b + 6},$${b + 7})`; }).join(',');
    const ids = (await c.query(`INSERT INTO pedidos(cliente_id,fecha_entrega,hora_entrega,total,estatus,creado_en,combo,combo_nombre) VALUES ${v} RETURNING id`, params)).rows.map((x) => x.id);
    const items = [], movs = [], hist = [];
    lote.forEach((p, k) => {
      const id = ids[k];
      for (const l of p.lineas) items.push([id, l.producto.id, l.cantidad, l.producto.precio]);
      for (const [ins, cant] of p.insumos) movs.push([ins, Math.round(cant * 100) / 100, id, p.fecha + ' ' + p.hora]);
      hist.push([id, p.fecha + ' ' + p.hora]);
    });
    let pr = [];
    await c.query(`INSERT INTO pedido_items(pedido_id,producto_id,cantidad,precio_unitario) VALUES ${items.map((x, j) => { pr.push(...x); return `($${j * 4 + 1},$${j * 4 + 2},$${j * 4 + 3},$${j * 4 + 4})`; }).join(',')}`, pr);
    pr = [];
    await c.query(`INSERT INTO movimientos_inventario(insumo_id,tipo,cantidad,pedido_id,creado_en) VALUES ${movs.map((x, j) => { pr.push(x[0], x[1], x[2], x[3]); return `($${j * 4 + 1},'salida',$${j * 4 + 2},$${j * 4 + 3},($${j * 4 + 4}::timestamp AT TIME ZONE 'America/Mexico_City'))`; }).join(',')}`, pr);
    pr = [];
    const filasH = [];
    hist.forEach(([id, ts]) => ['Pendiente', 'En preparación', 'Listo para entrega', 'Entregado'].forEach((e, j) => { pr.push(id, e, ts, j * 40); filasH.push(`($${pr.length - 3},$${pr.length - 2},($${pr.length - 1}::timestamp AT TIME ZONE 'America/Mexico_City') + make_interval(mins => $${pr.length}::int))`); }));
    await c.query(`INSERT INTO pedido_estatus_historial(pedido_id,estatus,creado_en) VALUES ${filasH.join(',')}`, pr);
  }
  return pedidos.length;
}

// ---------- Proveedores de demostración (para la decisión "proveedor") ----------
const PROV_DOMINIO = '@proveedor.demo.encombo.test';
// Los mismos proveedores del caso de ejemplo «¿Con qué proveedor conviene concentrar las compras de harina y azúcar?».
// Todos surten harina y azúcar; cambian la puntualidad y los días de entrega (por eso la decisión tiene algo que comparar).
const PROVEEDORES_DEMO = [
  { nombre: 'Harinas del Golfo', correo: 'golfo' + PROV_DOMINIO, insumos: ['Harina', 'Azúcar', 'Mantequilla'], dias: 2, puntual: 0.9 },
  { nombre: 'Mayorista de Xalapa', correo: 'mayorista' + PROV_DOMINIO, insumos: ['Harina', 'Azúcar', 'Leche', 'Café molido'], dias: 3, puntual: 0.72 },
  { nombre: 'Distribuidora La Central', correo: 'central' + PROV_DOMINIO, insumos: ['Harina', 'Azúcar', 'Cacao', 'Té chai'], dias: 4, puntual: 0.4 },
  { nombre: 'Proveedor local de Coatepec', correo: 'coatepec' + PROV_DOMINIO, insumos: ['Harina', 'Azúcar', 'Café molido', 'Caja'], dias: 2, puntual: 0.97 },
];
async function hayProveedores(q) {
  return (await q.query('SELECT count(*)::int AS n FROM proveedores WHERE correo LIKE $1', ['%' + PROV_DOMINIO])).rows[0].n;
}
async function asegurarProveedores(c, hoy) {
  if (await hayProveedores(c)) {
    // Si quedaron los proveedores de una versión anterior (otros nombres), se reemplazan por los actuales.
    const filas = (await c.query('SELECT nombre, notas FROM proveedores WHERE correo LIKE $1 ORDER BY nombre', ['%' + PROV_DOMINIO])).rows;
    if (filas.map((x) => x.nombre).join('|') === PROVEEDORES_DEMO.map((x) => x.nombre).sort().join('|') && filas.every((x) => /\(v2\)/.test(x.notas || ''))) return 0;
    await quitarProveedores(c);
  }
  if (!hoy) { const [y, m, d] = require('./pedidos').todayMX().split('-').map(Number); hoy = new Date(Date.UTC(y, m - 1, d)); }
  const insumos = new Map((await c.query('SELECT id,nombre,stock_minimo FROM insumos')).rows.map((x) => [x.nombre, x]));
  const r = rng(20261122), fin = sumaDias(hoy, -8);
  let creados = 0;
  for (const [k, pv] of PROVEEDORES_DEMO.entries()) {
    const id = (await c.query('INSERT INTO proveedores(nombre,correo,contacto,notas,activo) VALUES($1,$2,$3,$4,true) RETURNING id', [pv.nombre, pv.correo, 'Datos de demostración', 'Proveedor de demostración (v2) para practicar con la toma de decisiones y Weka'])).rows[0].id;
    const lista = pv.insumos.map((n) => insumos.get(n)).filter(Boolean);
    for (const i of lista) await c.query('INSERT INTO proveedor_insumos(proveedor_id,insumo_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, i.id]);
    if (!lista.length) continue;
    for (let d = sumaDias(fin, -364 + k * 3); d <= fin; d = sumaDias(d, 7)) {
      const bien = r() < pv.puntual;
      const dias = bien ? Math.min(3, Math.max(1, pv.dias - 1 + Math.floor(r() * 3))) : 4 + Math.floor(r() * 3);
      const pid = (await c.query(`INSERT INTO pedidos_proveedor(proveedor_id,estado,suma_stock_en,stock_aplicado,nota,fecha_requerida,creado_en,recibido_en)
        VALUES($1,'recibido','recepcion',true,'Pedido de demostración',$2::date + 3,($2::date + time '09:00') AT TIME ZONE 'America/Mexico_City',(($2::date + $3::int) + time '12:00') AT TIME ZONE 'America/Mexico_City') RETURNING id`, [id, iso(d), dias])).rows[0].id;
      const cuantos = 1 + Math.floor(r() * Math.min(3, lista.length)), usados = new Set();
      while (usados.size < cuantos) usados.add(lista[Math.floor(r() * lista.length)]);
      for (const i of usados) await c.query('INSERT INTO pedido_proveedor_items(pedido_id,insumo_id,cantidad) VALUES($1,$2,$3)', [pid, i.id, Math.max(1, Math.round(Number(i.stock_minimo) * (1 + Math.floor(r() * 3))))]);
      creados++;
    }
  }
  return creados;
}
async function quitarProveedores(c) {
  const ids = `SELECT id FROM proveedores WHERE correo LIKE '%${PROV_DOMINIO}'`;
  await c.query(`DELETE FROM pedidos_proveedor WHERE proveedor_id IN (${ids})`);
  await c.query(`DELETE FROM proveedores WHERE correo LIKE '%${PROV_DOMINIO}'`);
}

async function quitar(c) {
  await quitarProveedores(c);
  const ids = `SELECT p.id FROM pedidos p JOIN usuarios u ON u.id=p.cliente_id WHERE lower(u.correo)='${CORREO}'`;
  await c.query(`DELETE FROM movimientos_inventario WHERE pedido_id IN (${ids})`);
  const r = await c.query(`DELETE FROM pedidos WHERE id IN (${ids})`);
  return r.rowCount;
}

async function asegurarConexion(hoy) {
  const c = await db.pool.connect();
  try { await c.query('BEGIN'); const n = await asegurar(c, hoy); await c.query('COMMIT'); return n; }
  catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

async function asegurarProveedoresConexion(hoy) {
  const c = await db.pool.connect();
  try { await c.query('BEGIN'); const n = await asegurarProveedores(c, hoy); await c.query('COMMIT'); return n; }
  catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

module.exports = { CORREO, asegurar, quitar, hay, asegurarProveedores, asegurarProveedoresConexion, hayProveedores, ajustarCostos, revertirCostos, asegurarConexion, COSTOS_ACTUALES };
