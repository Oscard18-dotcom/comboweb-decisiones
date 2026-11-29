// Capa de acceso al servidor. Aquí NO hay cálculos: todo (algoritmos, datos, Weka) se resuelve en el servidor Node.
async function pedir(metodo, url, cuerpo) {
  let token = null;
  try { token = sessionStorage.getItem('t'); } catch { /* sin almacenamiento */ }
  let r;
  try {
    r = await fetch(url, {
      method: metodo,
      headers: { ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
  } catch { throw new Error('No hay conexión con el servidor.'); }
  let j = {};
  try { j = await r.json(); } catch { /* respuesta sin JSON */ }
  if (!r.ok) {
    if (r.status === 401 && token) window.parent.postMessage({ tipo: 'sesion-expirada' }, window.location.origin);
    throw new Error((typeof j.error === 'string' && j.error) || 'Ocurrió un error.');
  }
  return j;
}

export const api = {
  casos: () => pedir('GET', '/api/decisiones/casos'),
  evaluar: (m) => pedir('POST', '/api/decisiones/evaluar', m),
  registrar: (c) => pedir('POST', '/api/decisiones', c),
  decisiones: () => pedir('GET', '/api/decisiones'),
  situacion: (periodo) => pedir('GET', '/api/decisiones/situacion?periodo=' + encodeURIComponent(periodo)),
  resumen: () => pedir('GET', '/api/warehouse/resumen'),
  cargarWarehouse: (demo) => pedir('POST', '/api/warehouse/cargar', { demo }),
  exportarWarehouse: () => pedir('GET', '/api/warehouse/exportar'),
  conjuntosWeka: () => pedir('GET', '/api/warehouse/weka'),
  wekaJavaEstado: () => pedir('GET', '/api/warehouse/weka-java/estado'),
  analizarWeka: (id) => pedir('POST', '/api/warehouse/weka-java/' + encodeURIComponent(id)),
  descargarWeka: (id) => pedir('GET', '/api/warehouse/weka/' + encodeURIComponent(id)),
};

export function descargar(archivos) {
  for (const f of archivos) {
    const arff = f.nombre.endsWith('.arff');
    const url = URL.createObjectURL(new Blob([arff ? f.contenido : '﻿' + f.contenido], { type: arff ? 'text/plain;charset=utf-8' : 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = f.nombre; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
export const fechaHora = (f) => new Date(f).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export const n0 = (v) => nf.format(v);
export const n2 = (v) => nf2.format(v);
export const pct0 = (v) => Math.round(v * 100) + '%';
export function irA(clave) {
  if (window.parent !== window) window.parent.postMessage({ tipo: 'abrir-pestana', k: clave }, window.location.origin);
}
