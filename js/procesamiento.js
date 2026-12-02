// MÓDULO 2 · Procesamiento de señal
// media móvil → línea base exponencial → delta → índice de nota (con histéresis)

export const ESCALAS = {
  pentatonica: [57, 59, 61, 64, 66, 69, 71, 73, 76, 78, 81],
  menor:       [57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74],
  cromatica:   [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70],
};

export const NOMBRES_ESCALA = {
  pentatonica: 'Pentatónica',
  menor: 'Menor',
  cromatica: 'Cromática',
};

const NOMBRES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const nombreNota = (midi) => NOMBRES[midi % 12] + (Math.floor(midi / 12) - 1);
export const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// Margen extra, en fracciones de banda, que la señal debe cruzar más allá del
// borde para cambiar de nota. Evita que el ruido haga tartamudear la nota cuando
// la señal queda justo sobre una raya.
export const HISTERESIS = 0.2;

// Sensibilidad automática (solo estética: cambia qué nota suena, no el delta ni las espigas).
// Cada segundo mira cuánto varió el delta en los últimos 2 min y elige la sensibilidad para que
// esa variación (percentil 90) llegue a la banda ±4. También centra las notas en la mediana del
// delta, para que la melodía suba y baje alrededor de la nota central.
const AUTO_VENTANA_S = 120;
const AUTO_MIN_S = 15;          // antes de esto se usa la sensibilidad manual
const AUTO_SENS_MIN = 2;        // piso, en unidades ADC por nota
const AUTO_SUAVE = 0.15;        // qué tan rápido se adapta (por segundo)

function mediana(v) {
  const s = Float64Array.from(v).sort();
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/**
 * @param {{N:number, alfa:number, sensibilidad:number, escala:string, autoSens?:boolean}} params
 *        Objeto mutable: los sliders lo modifican y el cambio aplica en la siguiente muestra.
 *        El procesador escribe params.sensEfectiva y params.centro (para el gráfico).
 */
export function crearProcesador(params) {
  let ventana = [];
  let suma = 0;
  let lineaBase = null;
  let pasoPrevio = null;
  let hist = [], acumBin = 0, contBin = 0;
  let autoSens = null, autoCentro = null;

  function procesar(crudo) {
    // 1 · media móvil (el while también recorta si N bajó en vivo)
    ventana.push(crudo);
    suma += crudo;
    while (ventana.length > params.N) suma -= ventana.shift();
    const suave = suma / ventana.length;

    // 2 · línea base exponencial
    if (lineaBase === null) lineaBase = suave;
    else lineaBase = (1 - params.alfa) * lineaBase + params.alfa * suave;

    // 3 · desviación
    const delta = suave - lineaBase;

    // 4 · mapeo a índice de nota, con histéresis
    const escala = ESCALAS[params.escala];
    const medio = Math.floor(escala.length / 2);

    // sensibilidad automática: se actualiza una vez por segundo (20 muestras)
    acumBin += delta;
    if (++contBin === 20) {
      hist.push(acumBin / 20);
      if (hist.length > AUTO_VENTANA_S) hist.shift();
      acumBin = 0; contBin = 0;
      if (hist.length >= AUTO_MIN_S) {
        const med = mediana(hist);
        const dev = hist.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
        const p90 = dev[Math.floor(dev.length * 0.9)];
        const objetivo = Math.max(AUTO_SENS_MIN, p90 / (medio - 1));
        autoSens = autoSens === null ? objetivo : autoSens + AUTO_SUAVE * (objetivo - autoSens);
        autoCentro = autoCentro === null ? med : autoCentro + AUTO_SUAVE * (med - autoCentro);
      }
    }
    const usarAuto = !!params.autoSens && autoSens !== null;
    const sens = usarAuto ? autoSens : params.sensibilidad;
    const centro = usarAuto ? autoCentro : 0;
    params.sensEfectiva = sens;
    params.centro = centro;

    const x = (delta - centro) / sens;               // posición continua, en bandas
    let paso = pasoPrevio;
    if (paso === null || Math.abs(x - paso) > 0.5 + HISTERESIS) paso = Math.round(x);
    paso = Math.max(-medio, Math.min(medio, paso));
    pasoPrevio = paso;

    const indice = paso + medio;
    const nota = escala[indice];
    return { crudo, suave, lineaBase, delta, nota, indice, paso };
  }

  function reiniciar() {
    ventana = [];
    suma = 0;
    lineaBase = null;
    pasoPrevio = null;
    hist = []; acumBin = 0; contBin = 0;
    autoSens = null; autoCentro = null;
  }

  return { procesar, reiniciar };
}
