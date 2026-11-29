// Pruebas de los archivos para Weka: seguridad de la API y validez estricta del formato ARFF.
const app = require('../src/app');
const db = require('../src/db');
const wh = require('../src/services/warehouse');
const weka = require('../src/services/weka');
const PER = require('../src/services/periodo');
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); } };
const server = app.listen(0);
const B = `http://localhost:${server.address().port}`;
async function call(m, p, body, tok) {
  const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const texto = await r.text(); let j = {}; try { j = JSON.parse(texto); } catch (e) { }
  return { s: r.status, j, texto };
}

// Lector ARFF estricto (mismas reglas que Weka: atributos declarados, nominales cerrados, "?" = perdido).
function leerArff(txt) {
  const attrs = []; let rel = null, datos = false; const filas = []; const errores = [];
  txt.split('\n').forEach((raw, i) => {
    const l = raw.trim(); if (!l || l.startsWith('%')) return;
    if (!datos) {
      let m;
      if ((m = /^@relation\s+(\S+)$/i.exec(l))) rel = m[1];
      else if ((m = /^@attribute\s+(\S+)\s+(numeric|\{[^}]*\})$/i.exec(l))) attrs.push({ n: m[1], num: /numeric/i.test(m[2]), v: /numeric/i.test(m[2]) ? null : m[2].slice(1, -1).split(',') });
      else if (/^@data$/i.test(l)) datos = true;
      else errores.push(`línea ${i + 1}: no válida «${l}»`);
    } else {
      const c = l.split(',');
      if (c.length !== attrs.length) { errores.push(`línea ${i + 1}: ${c.length} valores y ${attrs.length} atributos`); return; }
      c.forEach((v, k) => {
        if (v === '?') return;
        if (attrs[k].num) { if (!Number.isFinite(Number(v))) errores.push(`línea ${i + 1}: «${v}» no es numérico`); }
        else if (!attrs[k].v.includes(v)) errores.push(`línea ${i + 1}: «${v}» no está en los valores de ${attrs[k].n}`);
      });
      filas.push(c);
    }
  });
  return { rel, attrs, filas, errores, datos };
}

(async () => {
  try {
    const login = async (c) => (await call('POST', '/api/auth/login', { correo: c, password: process.env.SEED_PASSWORD })).j.token;
    const admin = await login('admin@encombo.test'), cocina = await login('cocina@encombo.test'), almacen = await login('almacen@encombo.test');
    const rc = await call('POST', '/api/auth/register', { acepta_privacidad: true, nombre: 'Cliente Weka', correo: `weka${Date.now()}@prueba.test`, password: 'secreta123' }); const cli = rc.j.token;
    const rutas = ['/api/warehouse/weka', '/api/warehouse/weka/produccion_diaria', '/api/warehouse/weka/proveedor', '/api/warehouse/weka/combo_temporada'];
    for (const [n, tok] of [['sin sesión', undefined], ['cliente', cli], ['cocina', cocina], ['almacén', almacen]]) {
      const r = await Promise.all(rutas.map((x) => call('GET', x, undefined, tok)));
      const esp = tok ? 403 : 401; t(`${n}: catálogo y descargas de Weka → ${esp}`, r.every((x) => x.s === esp), r.map((x) => x.s).join());
    }

    const q = async (sql) => (await db.query(sql)).rows[0];
    await wh.quitarDemo(); await db.query('DELETE FROM dw.fact_ventas');
    const provsReales = (await q("SELECT count(*)::int n FROM pedidos_proveedor WHERE estado='recibido' AND fecha_requerida IS NOT NULL")).n;
    for (const id of ['produccion_diaria', 'combo_temporada']) {
      const r = await call('GET', `/api/warehouse/weka/${id}`, undefined, admin);
      t(`${id}: sin ventas en el almacén responde 409 con mensaje claro`, r.s === 409 && /Todavía no hay ventas/.test(r.j.error || ''), r.texto.slice(0, 120));
    }
    if (!provsReales) { const r = await call('GET', '/api/warehouse/weka/proveedor', undefined, admin); t('proveedor: sin pedidos recibidos responde 409 con mensaje claro', r.s === 409 && /pedidos a proveedor/.test(r.j.error || ''), r.texto.slice(0, 140)); }

    await wh.cargar({ demo: true });
    t('la demostración agrega 3 proveedores y sus pedidos recibidos', (await q("SELECT count(*)::int n FROM proveedores WHERE correo LIKE '%@proveedor.demo.encombo.test'")).n === 3 && (await q("SELECT count(*)::int n FROM pedidos_proveedor WHERE nota='Pedido de demostración' AND estado='recibido'")).n > 50);
    await wh.cargar({ demo: true });
    t('cargar la demostración dos veces no duplica proveedores', (await q("SELECT count(*)::int n FROM proveedores WHERE correo LIKE '%@proveedor.demo.encombo.test'")).n === 3);

    let r = await call('GET', '/api/warehouse/weka?periodo=anual', undefined, admin);
    const ds = r.j.datasets || [];
    t('catálogo: 3 conjuntos (combo de temporada, producción diaria y proveedor) con filas', r.s === 200 && ds.map((d) => d.id).join() === 'combo_temporada,produccion_diaria,proveedor' && ds.every((d) => d.titulo && d.pregunta && d.algoritmos.length && d.clase && d.filas > 0 && d.que_hace && d.como_ayuda && d.decision) && r.j.periodo.clave === 'anual' && /Weka 3/.test(r.j.weka), r.texto.slice(0, 200));

    const per = PER.resolver('anual'), K = (f) => Number(f.replace(/-/g, '')), W = `fecha_key BETWEEN ${K(per.desde)} AND ${K(per.hasta)}`;
    const hechos = (await q(`SELECT count(*)::int n FROM dw.fact_ventas WHERE ${W}`)).n;
    const dias = (await q(`SELECT count(*)::int n FROM dw.dim_fecha WHERE fecha BETWEEN (SELECT min(d.fecha) FROM dw.dim_fecha d JOIN dw.fact_ventas f USING(fecha_key) WHERE f.${W}) AND (SELECT max(d.fecha) FROM dw.dim_fecha d JOIN dw.fact_ventas f USING(fecha_key) WHERE f.${W})`)).n;
    const nCombos = (await q(`SELECT count(DISTINCT combo_key)::int n FROM dw.fact_ventas WHERE ${W}`)).n;
    const get = async (id, k = 'anual') => (await call('GET', `/api/warehouse/weka/${id}?periodo=${k}`, undefined, admin));

    for (const id of weka.IDS) {
      r = await get(id);
      const a = r.j.archivos && r.j.archivos[0]; const x = a ? leerArff(a.contenido) : { errores: ['sin archivo'], attrs: [], filas: [] };
      t(`${id}.arff: formato ARFF válido (relación, atributos, @DATA, valores dentro de su dominio)`, r.s === 200 && r.j.archivos.length === 1 && a.nombre === `${id}_anual.arff` && x.rel === id && x.datos && x.attrs.length >= 5 && x.errores.length === 0, x.errores.slice(0, 3).join(' | '));
      t(`${id}.arff: sin acentos ni espacios en nombres y valores nominales`, x.attrs.every((y) => /^[a-z0-9_]+$/.test(y.n) && (y.num || y.v.every((v) => /^[a-z0-9_]+$/.test(v)))));
      t(`${id}.arff: el catálogo y la descarga tienen el mismo número de filas`, ds.find((d) => d.id === id).filas === x.filas.length, `${x.filas.length}`);
    }

    const prod = leerArff((await get('produccion_diaria')).j.archivos[0].contenido);
    const piezasArff = prod.filas.reduce((s, f) => s + Number(f[f.length - 1]), 0), piezasDw = (await q(`SELECT COALESCE(sum(cantidad),0)::int n FROM dw.fact_ventas WHERE ${W}`)).n;
    t('produccion_diaria: una fila por día (incluye días sin ventas) y combo; las piezas suman lo mismo que el almacén', prod.filas.length === dias * nCombos && piezasArff === piezasDw, `${prod.filas.length} vs ${dias * nCombos}; ${piezasArff} vs ${piezasDw}`);
    t('produccion_diaria: la clase (última columna) es piezas y es numérica', prod.attrs[prod.attrs.length - 1].num && prod.attrs[prod.attrs.length - 1].n === 'piezas');

    const ct = leerArff((await get('combo_temporada')).j.archivos[0].contenido);
    t('combo_temporada: una fila por pedido, todo nominal y la clase es combo', ct.filas.length === hechos && ct.attrs.every((y) => !y.num) && ct.attrs[ct.attrs.length - 1].n === 'combo');
    const conteoCombo = (nombre) => ct.filas.filter((f) => f[f.length - 1] === nombre).length;
    t('combo_temporada: coincide con el almacén (pedidos de Combo Mini)', conteoCombo('combo_mini') === (await q(`SELECT count(*)::int n FROM dw.fact_ventas f JOIN dw.dim_combo c USING(combo_key) WHERE c.clave='pequeno' AND f.${W}`)).n);
    const ctNavidad = ct.filas.filter((f) => f[0] === 'navidad');
    t('combo_temporada: en temporada de Navidad el combo más vendido es el Combo Grande (patrón de la demostración)', ctNavidad.length > 0 && (() => { const m = {}; ctNavidad.forEach((f) => { m[f[4]] = (m[f[4]] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1])[0][0] === 'combo_grande'; })());

    const pv = leerArff((await get('proveedor')).j.archivos[0].contenido);
    const itemsDb = (await q(`SELECT count(*)::int n FROM pedidos_proveedor pp JOIN pedido_proveedor_items it ON it.pedido_id=pp.id WHERE pp.estado='recibido' AND pp.recibido_en IS NOT NULL AND pp.fecha_requerida IS NOT NULL AND (pp.creado_en AT TIME ZONE 'America/Mexico_City')::date BETWEEN '${per.desde}' AND '${per.hasta}'`)).n;
    t('proveedor: una fila por insumo de cada pedido recibido', pv.filas.length === itemsDb && itemsDb > 50, `${pv.filas.length} vs ${itemsDb}`);
    t('proveedor: la clase es puntual (si/no) y aparecen los 3 proveedores', pv.attrs[pv.attrs.length - 1].n === 'puntual' && pv.attrs[0].v.length >= 3 && new Set(pv.filas.map((f) => f[5])).size === 2);
    const tasa = (nombre) => { const f = pv.filas.filter((x) => x[0] === nombre); return f.filter((x) => x[5] === 'si').length / f.length; };
    t('proveedor: refleja las diferencias entre proveedores (La Espiga más puntual que Insumos del Valle)', tasa('la_espiga_demostracion') > tasa('insumos_del_valle_demostracion') + 0.2, `${tasa('la_espiga_demostracion')} vs ${tasa('insumos_del_valle_demostracion')}`);
    t('proveedor: dias_entrega es numérico y coherente con la puntualidad (puntual = 3 días o menos)', pv.filas.every((f) => (Number(f[4]) <= 3) === (f[5] === 'si')));

    // El periodo cambia los datos que llegan a Weka
    const filasPer = {};
    for (const k of ['30d', 'trimestral', 'semestral', 'anual']) { filasPer[k] = {}; for (const id of weka.IDS) { const g = await get(id, k); filasPer[k][id] = g.s === 200 ? leerArff(g.j.archivos[0].contenido).filas.length : -1; } }
    t('periodo: más largo = más filas en combo_temporada y produccion_diaria (30 días < trimestre < semestre ≤ año)', filasPer['30d'].combo_temporada < filasPer.trimestral.combo_temporada && filasPer.trimestral.combo_temporada < filasPer.semestral.combo_temporada && filasPer.semestral.combo_temporada <= filasPer.anual.combo_temporada && filasPer['30d'].produccion_diaria < filasPer.trimestral.produccion_diaria && filasPer.trimestral.produccion_diaria < filasPer.semestral.produccion_diaria, JSON.stringify(filasPer));
    t('periodo: el archivo lleva el periodo en su nombre y en su encabezado', (await get('combo_temporada', 'semestral')).j.archivos[0].nombre === 'combo_temporada_semestral.arff' && /% Periodo: Semestral/.test((await get('combo_temporada', 'semestral')).j.archivos[0].contenido));
    t('periodo: sin periodo se usa 30 días', (await call('GET', '/api/warehouse/weka/combo_temporada', undefined, admin)).j.archivos[0].nombre === 'combo_temporada_30d.arff');
    for (const mal of ['999', '__proto__', "30d'--", 'toString']) {
      const m = await call('GET', `/api/warehouse/weka/combo_temporada?periodo=${encodeURIComponent(mal)}`, undefined, admin), m2 = await call('GET', `/api/warehouse/weka?periodo=${encodeURIComponent(mal)}`, undefined, admin);
      t(`periodo no permitido «${mal}» → 400 sin detalles internos`, m.s === 400 && m2.s === 400 && !/at |Error:|@RELATION/.test(m.texto + m2.texto), m.s + ',' + m2.s);
    }
    for (const mal of ['todos', '../../etc/passwd', 'x', 'proveedor;DROP', "'%20OR%201=1", 'nivel_demanda']) {
      const m = await call('GET', `/api/warehouse/weka/${mal}`, undefined, admin);
      t(`id no permitido «${mal}» → 404 sin filtrar datos`, m.s === 404 && !/@RELATION/.test(m.texto), m.s);
    }
    r = await call('GET', '/api/warehouse/weka/produccion_diaria?formato=csv&periodo=30d', undefined, admin);
    t('solo se entrega ARFF (el parámetro formato ya no existe)', r.s === 200 && r.j.archivos.length === 1 && r.j.archivos[0].nombre === 'produccion_diaria_30d.arff');

    // --- Análisis con Weka en Java ---
    for (const [n, tok] of [['sin sesión', undefined], ['cocina', cocina], ['almacén', almacen]]) {
      const a = await call('POST', '/api/warehouse/weka-java/proveedor', undefined, tok), b = await call('GET', '/api/warehouse/weka-java/estado', undefined, tok);
      t(`Weka Java: ${n} no puede analizar ni ver el estado`, [a.s, b.s].every((x) => x === (tok ? 403 : 401)), [a.s, b.s].join());
    }
    for (const mal of ['todos', '../../etc/passwd', 'proveedor;rm -rf /', '$(id)', '__proto__']) {
      const m = await call('POST', `/api/warehouse/weka-java/${encodeURIComponent(mal)}`, undefined, admin);
      t(`Weka Java: id no permitido «${mal}» → 404`, m.s === 404 && !/at |Error:/.test(m.texto), m.s);
    }
    const est = await call('GET', '/api/warehouse/weka-java/estado', undefined, admin);
    t('Weka Java: el estado dice si Java y la librería están disponibles', est.s === 200 && typeof est.j.disponible === 'boolean' && (est.j.disponible || /Java|Weka/.test(est.j.motivo)), est.texto);
    if (est.j.disponible) {
      const a = await call('POST', '/api/warehouse/weka-java/combo_temporada?periodo=anual', undefined, admin);
      t('Weka Java: combo_temporada devuelve ZeroR, J48 y Naive Bayes con exactitud entre 0 y 1', a.s === 200 && a.j.tipo === 'nominal' && a.j.resultados.length === 3 && a.j.resultados.every((x) => x.exactitud >= 0 && x.exactitud <= 1) && /J48/.test(a.j.mejor) && a.j.weka, a.texto.slice(0, 200));
      t('Weka Java: J48 supera a la línea base en combo_temporada y lo explica', a.j.supera_base === true && /línea base/.test(a.j.texto));
      const b = await call('POST', '/api/warehouse/weka-java/produccion_diaria?periodo=anual', undefined, admin);
      t('Weka Java: produccion_diaria es de regresión (RMSE, MAE y correlación)', b.s === 200 && b.j.tipo === 'numerica' && b.j.resultados.every((x) => x.rmse > 0 && x.mae > 0), b.texto.slice(0, 200));
      const c = await call('POST', '/api/warehouse/weka-java/proveedor?periodo=anual', undefined, admin);
      t('Weka Java: proveedor excluye dias_entrega (si no, daría 100 % engañoso)', c.s === 200 && c.j.excluidos.join() === 'dias_entrega' && c.j.resultados.every((x) => x.exactitud < 0.99) && !!c.j.nota_exclusion, c.texto.slice(0, 200));
      const g = (x) => (x.j.graficas || []);
      t('Weka Java: devuelve gráficas (datos de barras) y hallazgos en palabras', [a, b, c].every((x) => g(x).length >= 2 && g(x).every((y) => y.titulo && y.datos.length > 0 && y.datos.every((d) => d.etiqueta && Number.isFinite(d.valor))) && Array.isArray(x.j.hallazgos) && x.j.hallazgos.length >= 2 && x.j.periodo.clave === 'anual'), [a, b, c].map((x) => g(x).length + '/' + (x.j.hallazgos || []).length).join());
      t('Weka Java: los nombres de combos y proveedores salen legibles (sin guiones bajos)', !/combo_|_demostracion/.test(JSON.stringify([a.j.graficas, a.j.hallazgos, c.j.graficas, c.j.hallazgos])) && /Combo Grande/.test(JSON.stringify(a.j.hallazgos)) && /La Espiga/.test(JSON.stringify(c.j.hallazgos)));
      const a30 = await call('POST', '/api/warehouse/weka-java/combo_temporada?periodo=30d', undefined, admin), a90 = await call('POST', '/api/warehouse/weka-java/combo_temporada?periodo=trimestral', undefined, admin);
      t('Weka Java: el periodo cambia el análisis (filas y hallazgos distintos en 30 días, trimestre y año)', a30.s === 200 && a90.s === 200 && a30.j.instancias < a90.j.instancias && a90.j.instancias < a.j.instancias && a30.j.periodo.clave === '30d' && JSON.stringify(a30.j.hallazgos) !== JSON.stringify(a.j.hallazgos), [a30.j.instancias, a90.j.instancias, a.j.instancias].join());
      t('Weka Java: periodo inválido → 400', (await call('POST', '/api/warehouse/weka-java/combo_temporada?periodo=hoy', undefined, admin)).s === 400);
      t('Weka Java: la respuesta no incluye rutas del servidor ni el contenido del ARFF', !/combo-[0-9a-f]{16}|\/tmp\/|@RELATION|@DATA/.test(a.texto + b.texto + c.texto));
      const [p1, p2] = await Promise.all([call('POST', '/api/warehouse/weka-java/produccion_diaria?periodo=30d', undefined, admin), call('POST', '/api/warehouse/weka-java/produccion_diaria?periodo=30d', undefined, admin)]);
      t('Weka Java: un segundo análisis simultáneo se rechaza con 429 (una JVM a la vez)', [p1.s, p2.s].sort().join() === '200,429', [p1.s, p2.s].join());
      t('Weka Java: no quedan archivos temporales', require('fs').readdirSync(require('os').tmpdir()).filter((f) => /^combo-[0-9a-f]{16}\.arff$/.test(f)).length === 0);
    } else console.log('INFO sin Java en este equipo: se omiten las pruebas del análisis con Java.');

    await wh.quitarDemo();
    t('quitar la demostración elimina también a los proveedores de demostración y sus pedidos', (await q("SELECT count(*)::int n FROM proveedores WHERE correo LIKE '%@proveedor.demo.encombo.test'")).n === 0 && (await q("SELECT count(*)::int n FROM pedidos_proveedor WHERE nota='Pedido de demostración'")).n === 0);
  } catch (e) { fail++; console.log('FAIL error inesperado', e.stack || e.message); }
  finally {
    try { await wh.quitarDemo(); await require('../src/services/ventas-demo').revertirCostos(db); await db.query('DELETE FROM dw.fact_ventas'); } catch (e) { console.log('Aviso: limpieza incompleta:', e.message); }
    console.log(`\n${pass} correctas, ${fail} fallidas`); server.close(); await db.pool.end(); process.exit(fail ? 1 : 0);
  }
})();
