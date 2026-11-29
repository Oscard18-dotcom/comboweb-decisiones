const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { auth, roles } = require('../middleware/auth');
const { wrap } = require('../util');
const wh = require('../services/warehouse');
const weka = require('../services/weka');
const wekaJava = require('../services/weka-java');
const periodos = require('../services/periodo');
// Resuelve ?periodo= (lista cerrada). Devuelve null si ya respondió con el error.
function periodoDe(req, res) { try { return periodos.resolver(req.query.periodo); } catch (e) { res.status(e.status || 400).json({ error: e.message }); return null; } }

router.use(auth, roles('admin'));
router.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 200, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiadas consultas. Intenta de nuevo en unos minutos.' } }));

router.get('/resumen', wrap(async (req, res) => {
  const p = periodoDe(req, res); if (!p) return;
  res.json(await wh.resumen(p));
}));
router.post('/cargar', wrap(async (req, res) => {
  const r = await wh.cargar({ demo: !!(req.body && req.body.demo === true), usuarioId: req.user.id });
  res.json({ ok: true, ...r });
}));
router.delete('/demo', wrap(async (req, res) => res.json({ ok: true, borradas: await wh.quitarDemo() })));
router.get('/exportar', wrap(async (req, res) => res.json(await wh.exportar())));

// Conjuntos de datos para Weka (formato ARFF). Todo se arma en el servidor; el id se valida contra una lista fija.
router.get('/weka', wrap(async (req, res) => { const p = periodoDe(req, res); if (!p) return; res.json(await weka.catalogo(p)); }));
router.get('/weka/:id', wrap(async (req, res) => {
  const id = String(req.params.id);
  if (!weka.IDS.includes(id)) return res.status(404).json({ error: 'Ese conjunto de datos no existe.' });
  const p = periodoDe(req, res); if (!p) return;
  try { res.json(await weka.descargar(id, p)); }
  catch (e) { if (e.status >= 400 && e.status < 500) return res.status(e.status).json({ error: e.message }); throw e; }
}));

// Análisis con Weka (Java) ejecutado en el servidor. Más estricto que el resto: es una operación costosa.
const limiteAnalisis = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiados análisis seguidos. Intenta de nuevo en unos minutos.' } });
router.get('/weka-java/estado', wrap(async (req, res) => res.json(await wekaJava.disponibilidad())));
router.post('/weka-java/:id', limiteAnalisis, wrap(async (req, res) => {
  const id = String(req.params.id);
  if (!weka.IDS.includes(id)) return res.status(404).json({ error: 'Ese conjunto de datos no existe.' });
  const p = periodoDe(req, res); if (!p) return;
  try { res.json(await wekaJava.analizar(id, p)); }
  catch (e) { if (e.status >= 400 && e.status < 600) return res.status(e.status).json({ error: e.message }); throw e; }
}));

module.exports = router;
