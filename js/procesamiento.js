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

/**
 * @param {{N:number, alfa:number, sensibilidad:number, escala:string}} params
 *        Objeto mutable: los sliders lo modifican y el cambio aplica en la siguiente muestra.
 */
export function crearProcesador(params) {
  let ventana = [];
  let suma = 0;
  let lineaBase = null;
  let pasoPrevio = null;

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
    const x = delta / params.sensibilidad;          // posición continua, en bandas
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
  }

  return { procesar, reiniciar };
}
