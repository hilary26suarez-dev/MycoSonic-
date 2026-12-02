// Detección de espigas sobre el delta binado a 1 s.
//
//  1 · Binning: se promedia el delta de cada 20 muestras (1 s a 20 Hz).
//  2 · Umbral robusto: mediana ± K · 1.4826 · MAD de los últimos 600 bins (10 min).
//      MAD y no desviación estándar: una espiga grande infla la SD y se auto-oculta.
//      El factor 1.4826 escala el MAD para que equivalga a σ en ruido normal.
//  3 · Refractario: no se abre una espiga nueva hasta 30 s después del inicio de la anterior.
//  Por espiga se guarda: inicio, amplitud pico (con signo, respecto a la mediana) y duración.

export const MUESTRAS_POR_BIN = 20;
export const K_MAD = 3;
export const FACTOR_MAD = 1.4826;
export const VENTANA_BINS = 600;        // 10 min de bins de 1 s
export const REFRACTARIO_S = 30;
export const CALENTAMIENTO_BINS = 60;   // no se detecta hasta tener 1 min de historia

export const DESCRIPCION_METODO =
  `delta binado 1 s (${MUESTRAS_POR_BIN} muestras); umbral = mediana ± ${K_MAD} × ${FACTOR_MAD} × MAD ` +
  `(MAD escalado; últimos ${VENTANA_BINS} bins = 10 min); refractario ${REFRACTARIO_S} s; ` +
  `calentamiento ${CALENTAMIENTO_BINS} s; ambas polaridades`;

export function mediana(valores) {
  const s = Float64Array.from(valores).sort();
  const n = s.length;
  if (!n) return NaN;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/**
 * @param {{onEspiga?: (e) => void, onBin?: (b) => void}} callbacks
 * agregar(delta, tSeg, tMs, fila): tSeg = segundos desde el inicio de la grabación,
 *   tMs = reloj de performance.now() (para ubicar la marca en el gráfico en vivo),
 *   fila = referencia a la fila del CSV de la primera muestra del bin.
 */
export function crearDetector({ onEspiga, onBin } = {}) {
  const bins = [];          // { t, delta, mediana, umbral }
  const espigas = [];       // { n, inicio, tMs, fila, signo, pico, tPico, duracion, mediana, umbral, activa }
  let acum = 0, n = 0;
  let tBin = 0, tMsBin = 0, filaBin = null;
  let activa = null;
  let ultimoInicio = -Infinity;

  function agregar(delta, tSeg, tMs, fila) {
    if (n === 0) { tBin = tSeg; tMsBin = tMs; filaBin = fila; }
    acum += delta;
    n++;
    if (n < MUESTRAS_POR_BIN) return;
    const valor = acum / n;
    acum = 0; n = 0;
    cerrarBin(valor);
  }

  function cerrarBin(valor) {
    // umbral a partir de la historia previa (sin incluir este bin)
    let med = null, umbral = null;
    if (bins.length >= CALENTAMIENTO_BINS) {
      const hist = [];
      for (let i = Math.max(0, bins.length - VENTANA_BINS); i < bins.length; i++) hist.push(bins[i].delta);
      med = mediana(hist);
      const mad = mediana(hist.map((v) => Math.abs(v - med)));
      umbral = K_MAD * FACTOR_MAD * mad;
    }
    const bin = { t: tBin, delta: valor, mediana: med, umbral };
    bins.push(bin);

    // ¿continúa la espiga abierta? (con el umbral que tenía al empezar)
    if (activa) {
      const desv = valor - activa.mediana;
      if (Math.sign(desv) === activa.signo && Math.abs(desv) > activa.umbral) {
        activa.duracion += 1;
        if (Math.abs(desv) > Math.abs(activa.pico)) { activa.pico = desv; activa.tPico = tBin; }
      } else {
        activa.activa = false;
        activa = null;
      }
    }

    // ¿empieza una nueva?
    if (!activa && umbral > 0 && tBin - ultimoInicio >= REFRACTARIO_S) {
      const desv = valor - med;
      if (Math.abs(desv) > umbral) {
        activa = {
          n: espigas.length + 1, inicio: tBin, tMs: tMsBin, fila: filaBin,
          signo: Math.sign(desv), pico: desv, tPico: tBin, duracion: 1,
          mediana: med, umbral, activa: true,
        };
        espigas.push(activa);
        ultimoInicio = tBin;
        if (onEspiga) onEspiga(activa);
      }
    }
    if (onBin) onBin(bin);
  }

  /** Métricas: tasa en ventana de 10 min; amplitud, intervalo y conteo sobre la sesión. */
  function metricas() {
    const tFin = bins.length ? bins[bins.length - 1].t + 1 : 0;
    const calentando = bins.length < CALENTAMIENTO_BINS;
    const ventanaS = Math.min(VENTANA_BINS, tFin);
    const recientes = espigas.filter((e) => e.inicio >= tFin - VENTANA_BINS).length;
    const porMin = calentando || ventanaS <= 0 ? null : recientes / (ventanaS / 60);
    const amplitudMedia = espigas.length
      ? espigas.reduce((s, e) => s + Math.abs(e.pico), 0) / espigas.length : null;
    let intervaloMedio = null;
    if (espigas.length >= 2) {
      intervaloMedio = (espigas[espigas.length - 1].inicio - espigas[0].inicio) / (espigas.length - 1);
    }
    const ultimo = bins[bins.length - 1];
    return {
      porMin, amplitudMedia, intervaloMedio, total: espigas.length,
      calentando, faltan: Math.max(0, CALENTAMIENTO_BINS - bins.length),
      umbral: ultimo ? ultimo.umbral : null, mediana: ultimo ? ultimo.mediana : null,
    };
  }

  return { agregar, metricas, bins, espigas };
}
