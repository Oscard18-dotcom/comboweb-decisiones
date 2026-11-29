// Periodos de análisis que comparten toda la pantalla de Toma de decisiones (situación, matrices, almacén de datos y Weka).
// Lista cerrada: el cliente solo puede elegir una de estas claves.
const ped = require('./pedidos');

const PERIODOS = {
  '30d': { dias: 30, nombre: 'Últimos 30 días', corto: '30 días' },
  trimestral: { dias: 90, nombre: 'Trimestral (90 días)', corto: 'trimestre' },
  semestral: { dias: 180, nombre: 'Semestral (180 días)', corto: 'semestre' },
  anual: { dias: 365, nombre: 'Anual (365 días)', corto: 'año' },
};
const LISTA = Object.entries(PERIODOS).map(([clave, v]) => ({ clave, nombre: v.nombre }));

// Devuelve { clave, nombre, dias, desde, hasta } o lanza un error 400 con mensaje en español.
function resolver(valor) {
  const clave = valor === undefined || valor === null || valor === '' ? '30d' : String(valor);
  if (!Object.hasOwn(PERIODOS, clave)) throw Object.assign(new Error('Elige 30 días, trimestral, semestral o anual.'), { status: 400 });
  const p = PERIODOS[clave], hasta = ped.todayMX();
  return { clave, nombre: p.nombre, corto: p.corto, dias: p.dias, desde: ped.addDays(hasta, -(p.dias - 1)), hasta };
}

module.exports = { PERIODOS, LISTA, resolver };
