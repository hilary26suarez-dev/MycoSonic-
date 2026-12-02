// MycoSonic Web · orquestación: conecta los módulos, la interfaz y los estados.

import { crearSerial, serialSoportado } from './serial.js';
import { crearProcesador, ESCALAS, nombreNota } from './procesamiento.js';
import { crearAudio } from './audio.js';
import { crearGrafico } from './grafico.js';
import { crearSimulador } from './simulacion.js';
import { crearDetector, DESCRIPCION_METODO } from './espigas.js';
import { crearRegistro, generarPNG, mmss } from './registro.js';

// ───────────────────────── parámetros (mutables en vivo, salvo mientras se graba) ─────────────────────────
const params = {
  N: 32,
  alfa: 0.002,
  sensibilidad: 25,
  escala: 'pentatonica',
  autoSens: true,          // sensibilidad automática (solo estética: cambia qué nota suena)
  zoom: 25 * 5.5,          // media altura del gráfico, en unidades ADC
};

const REDISPARO_MS = 1600;       // si la nota no cambia, se re-toca para sostener el pad
const SIN_DATOS_MS = 2000;
const MAX_FILAS = 20 * 60 * 60 * 2;   // 2 h a 20 Hz

// ───────────────────────── referencias de la interfaz ─────────────────────────
const $ = (id) => document.getElementById(id);
const ui = {
  estado: $('estado'), estadoTexto: $('estadoTexto'), aviso: $('aviso'),
  btnConectar: $('btnConectar'), btnSim: $('btnSim'), btnMano: $('btnMano'),
  btnGrabar: $('btnGrabar'), txtGrabar: $('txtGrabar'), btnEvento: $('btnEvento'),
  btnSilencio: $('btnSilencio'), btnPanel: $('btnPanel'), btnPantalla: $('btnPantalla'),
  btnAjustar: $('btnAjustar'), btnCsv: $('btnCsv'), btnCsvEsp: $('btnCsvEsp'), btnPng: $('btnPng'),
  csvInfo: $('csvInfo'), avisoBloqueo: $('avisoBloqueo'),
  vCrudo: $('vCrudo'), vBase: $('vBase'), vDelta: $('vDelta'),
  vNota: $('vNota'), vNotaDetalle: $('vNotaDetalle'), vSps: $('vSps'),
  sSens: $('sSens'), oSens: $('oSens'), sN: $('sN'), oN: $('oN'),
  sAlfa: $('sAlfa'), oAlfa: $('oAlfa'), selEscala: $('selEscala'),
  selSonido: $('selSonido'), chkAuto: $('chkAuto'),
  sVol: $('sVol'), oVol: $('oVol'), sZoom: $('sZoom'), oZoom: $('oZoom'),
  regEstado: $('regEstado'), mTasa: $('mTasa'), mAmp: $('mAmp'), mInt: $('mInt'), mTotal: $('mTotal'),
  dlgEvento: $('dlgEvento'), inEvento: $('inEvento'), dlgEventoHora: $('dlgEventoHora'),
  escenario: document.querySelector('.escenario'),
};

// ───────────────────────── módulos ─────────────────────────
const procesador = crearProcesador(params);
const audio = crearAudio();
const grafico = crearGrafico($('grafico'), () => params);
const serial = crearSerial({ onMuestra, onEstado: onEstadoSerial });
const sim = crearSimulador({ onMuestra });

// ───────────────────────── estado de la sesión ─────────────────────────
let estado = 'desconectado';
let fuente = null;                 // 'serial' | 'simulacion'
let notaPrevia = null;
let ultimoDisparo = 0;
let ultimaMuestra = 0;
let tConexion = 0;
let ultimo = null;                 // última muestra procesada
const tiempos = [];                // marcas de tiempo del último segundo (contador de muestras/s)
let wakeLock = null;

/**
 * Grabación actual o la última terminada (se conserva para exportar).
 * filas: [timestamp_ms, t_s, crudo, suave, linea_base, delta, banda, nota_midi, espiga, evento]
 */
let grab = null;
const COL = { ESPIGA: 8, EVENTO: 9 };
const VACIO = { bins: [], espigas: [], eventos: [] };
const datosRegistro = () => (grab ? { bins: grab.detector.bins, espigas: grab.detector.espigas, eventos: grab.eventos } : VACIO);
const registro = crearRegistro($('registro'), datosRegistro);

function nuevaSesion(f) {
  fuente = f;
  procesador.reiniciar();
  grafico.limpiar();
  notaPrevia = null;
  ultimo = null;
}

// ───────────────────────── flujo de datos (por muestra) ─────────────────────────
function onMuestra(crudo) {
  const ahora = performance.now();
  const r = procesador.procesar(crudo);
  r.tMs = ahora;

  // MÓDULO 3: actúa cuando la nota cambia, y re-dispara si se sostiene
  if (r.nota !== notaPrevia || ahora - ultimoDisparo > REDISPARO_MS) {
    audio.tocarNota(r.nota);
    ultimoDisparo = ahora;
  }
  r.cambio = notaPrevia !== null && r.nota !== notaPrevia;
  notaPrevia = r.nota;

  // MÓDULO 4: solo se guarda; el dibujo ocurre en requestAnimationFrame
  grafico.agregar(r);

  ultimo = r;
  ultimaMuestra = ahora;
  tiempos.push(ahora);

  // grabación: fila de CSV + binning y detección de espigas
  if (grab && grab.activa) {
    if (grab.t0 === null) grab.t0 = ahora;
    const tSeg = (ahora - grab.t0) / 1000;
    const fila = [Date.now(), tSeg, crudo, r.suave, r.lineaBase, r.delta, r.paso, r.nota, '', ''];
    if (grab.filas.length < MAX_FILAS) grab.filas.push(fila);
    grab.detector.agregar(r.delta, tSeg, ahora, fila);
  }

  if (estado === 'conectando' || estado === 'sinDatos') setEstado('conectado');
}

function onEspiga(e) {
  if (e.fila) e.fila[COL.ESPIGA] = e.signo > 0 ? '+1' : '-1';
  grafico.agregarMarca({ tMs: e.tMs, tipo: 'espiga', texto: `#${e.n}`, signo: e.signo });
}

// ───────────────────────── estados visibles ─────────────────────────
const ESTADOS = {
  sinSoporte:   { tono: 'gris',    texto: 'Sin Web Serial' },
  desconectado: { tono: 'gris',    texto: 'Desconectado' },
  conectando:   { tono: 'ambar',   texto: 'Conectando…', pulsa: true },
  conectado:    { tono: 'verde',   texto: 'Conectado' },
  sinDatos:     { tono: 'ambar',   texto: 'Sin datos — revisá el cable' },
  ocupado:      { tono: 'rojo',    texto: 'Puerto ocupado' },
  cable:        { tono: 'rojo',    texto: 'Cable desconectado' },
  error:        { tono: 'rojo',    texto: 'Error de conexión' },
  simulacion:   { tono: 'violeta', texto: 'Simulación' },
};

function setEstado(e, detalle) {
  estado = e;
  const def = ESTADOS[e];
  ui.estado.dataset.tono = def.tono;
  ui.estado.classList.toggle('pulsa', !!def.pulsa);
  ui.estadoTexto.textContent = def.texto;

  // botón principal: un solo botón que alterna
  const serialActivo = e === 'conectando' || e === 'conectado' || e === 'sinDatos';
  ui.btnConectar.textContent = serialActivo ? 'Desconectar' : e === 'cable' ? 'Reconectar' : 'Conectar';
  ui.btnConectar.classList.toggle('peligro', e === 'cable');
  ui.btnConectar.disabled = !serialSoportado() || e === 'simulacion';

  ui.btnSim.textContent = e === 'simulacion' ? 'Detener simulación' : 'Simulación';
  ui.btnSim.disabled = serialActivo || e === 'cable';
  ui.btnMano.hidden = e !== 'simulacion';
  actualizarBotonGrabar();

  // aviso
  let aviso = '', info = false;
  if (e === 'sinSoporte') {
    aviso = 'Abrí esta página en Chrome o Edge de escritorio: este navegador no tiene Web Serial. El modo Simulación sí funciona acá.';
  } else if (e === 'ocupado') {
    aviso = 'Cerrá el Monitor Serie del Arduino IDE (o cualquier otro programa que esté usando el puerto) y volvé a tocar Conectar.';
  } else if (e === 'cable') {
    aviso = 'Se perdió el ESP32. Revisá el cable USB y tocá Reconectar. El gráfico quedó congelado con lo último que llegó.' +
      (grab && grab.activa ? ' La grabación sigue abierta: al reconectar continúa (con un hueco).' : '');
  } else if (e === 'error') {
    aviso = `No se pudo abrir el puerto${detalle && detalle.message ? `: ${detalle.message}` : '.'}`;
  } else if (e === 'sinDatos') {
    aviso = 'El puerto está abierto pero no llegan datos. ¿Es el puerto correcto? ¿Tiene cargado el firmware de MycoSonic?';
    info = true;
  }
  ui.aviso.hidden = !aviso;
  ui.aviso.textContent = aviso;
  ui.aviso.classList.toggle('info', info);

  // mensaje sobre el gráfico (nunca se borra el gráfico ante un error)
  if (e === 'cable') grafico.setMensaje('Señal congelada — reconectá el cable', true);
  else if (e === 'conectando') grafico.setMensaje('Conectando… descartando el arranque del ESP32');
  else if (e === 'sinDatos') grafico.setMensaje('Sin datos — revisá el cable', true);
  else if ((e === 'desconectado' || e === 'sinSoporte') && grafico.cuenta() === 0)
    grafico.setMensaje('Tocá Conectar, o Simulación para probar sin hardware');
  else if (e === 'desconectado') grafico.setMensaje('Desconectado — se muestra lo último registrado');
  else grafico.setMensaje('');

  if (e === 'conectado' || e === 'simulacion') pedirWakeLock();
  actualizarDron();
}

// nota grave de fondo: la tónica de la escala una octava abajo, solo mientras llegan datos
function actualizarDron() {
  const sonando = estado === 'conectado' || estado === 'simulacion';
  audio.setDron(sonando ? ESCALAS[params.escala][0] - 12 : null);
}

let reconectando = false;
let pendienteNuevaSesion = false;

function onEstadoSerial(e, detalle) {
  switch (e) {
    case 'conectando':
      if (pendienteNuevaSesion) nuevaSesion('serial');
      pendienteNuevaSesion = false;
      tConexion = performance.now();
      setEstado('conectando');
      break;
    case 'cancelado':
      setEstado(reconectando ? 'cable' : 'desconectado');
      break;
    case 'ocupado':
    case 'error':
      setEstado(reconectando ? 'cable' : e, detalle);
      if (reconectando) {               // dejar claro por qué falló sin perder el estado rojo
        ui.aviso.hidden = false;
        ui.aviso.textContent = e === 'ocupado'
          ? 'Puerto ocupado: cerrá el Monitor Serie del Arduino IDE y volvé a tocar Reconectar.'
          : `No se pudo reabrir el puerto${detalle && detalle.message ? `: ${detalle.message}` : '.'} Revisá el cable y tocá Reconectar.`;
      }
      break;
    case 'cable':
      setEstado('cable');
      break;
    case 'desconectado':
      detenerGrabacion();
      setEstado('desconectado');
      break;
  }
}

// ───────────────────────── acciones ─────────────────────────
ui.btnConectar.addEventListener('click', async () => {
  if (estado === 'conectando' || estado === 'conectado' || estado === 'sinDatos') {
    await serial.desconectar();
    return;
  }
  // AudioContext y requestPort en el MISMO click: el audio se arranca primero, sin await,
  // para que el selector de puertos no consuma la ventana de activación del usuario.
  audio.iniciar().catch(() => {});
  reconectando = estado === 'cable';
  pendienteNuevaSesion = !reconectando;
  await serial.conectar({ reusar: reconectando });
});

ui.btnSim.addEventListener('click', () => {
  if (sim.activo()) {
    sim.detener();
    detenerGrabacion();
    setEstado(serialSoportado() ? 'desconectado' : 'sinSoporte');
    return;
  }
  audio.iniciar().catch(() => {});
  nuevaSesion('simulacion');
  sim.iniciar();
  setEstado('simulacion');
});

ui.btnMano.addEventListener('click', () => sim.perturbar());

function alternarSilencio() {
  const s = !audio.silenciado();
  audio.setSilencio(s);
  ui.btnSilencio.textContent = s ? 'Activar sonido' : 'Silenciar';
  ui.btnSilencio.classList.toggle('activo', s);
  if (!s) ultimoDisparo = 0;            // que vuelva a sonar en la próxima muestra
}
ui.btnSilencio.addEventListener('click', alternarSilencio);

function alternarPanel() {
  const oculto = ui.escenario.classList.toggle('sin-panel');
  ui.btnPanel.textContent = oculto ? 'Mostrar controles' : 'Ocultar controles';
}
ui.btnPanel.addEventListener('click', alternarPanel);

function alternarPantalla() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}
ui.btnPantalla.addEventListener('click', alternarPantalla);

// ───────────────────────── grabación ─────────────────────────
const recibiendoDatos = () => estado === 'conectado' || estado === 'simulacion';
let confirmarHasta = 0;

function alternarGrabacion() {
  if (grab && grab.activa) { detenerGrabacion(); return; }
  if (!recibiendoDatos()) return;

  // la grabación anterior sin CSV exportado se reemplaza solo con un segundo click
  const sinExportar = grab && !grab.exportado && grab.filas.length > 0;
  if (sinExportar && performance.now() > confirmarHasta) {
    confirmarHasta = performance.now() + 4000;
    actualizarBotonGrabar();
    setTimeout(actualizarBotonGrabar, 4100);
    return;
  }
  confirmarHasta = 0;

  grab = {
    activa: true,
    fuente,
    inicio: new Date(),
    fin: null,
    t0: null,
    params: { N: params.N, alfa: params.alfa, sensibilidad: params.sensibilidad, escala: params.escala,
      autoSens: params.autoSens, sonido: audio.modo() },
    filas: [],
    eventos: [],
    exportado: false,
    detector: crearDetector({ onEspiga, onBin: () => registro.marcarSucio() }),
  };
  bloquearParametros(true);
  actualizarBotonGrabar();
  actualizarInfoGrabacion();
  registro.marcarSucio();
}

function detenerGrabacion() {
  if (!grab || !grab.activa) return;
  grab.activa = false;
  grab.fin = new Date();
  bloquearParametros(false);
  actualizarBotonGrabar();
  actualizarInfoGrabacion();
}

function bloquearParametros(b) {
  for (const el of [ui.sN, ui.sAlfa, ui.selEscala, ui.chkAuto]) el.disabled = b;
  ui.sSens.disabled = b || params.autoSens;
  ui.avisoBloqueo.hidden = !b;
}

function duracionGrabacion() {
  if (!grab || !grab.filas.length) return 0;
  return grab.filas[grab.filas.length - 1][1];
}

function actualizarBotonGrabar() {
  const activa = !!(grab && grab.activa);
  const confirmando = !activa && performance.now() < confirmarHasta;
  ui.btnGrabar.classList.toggle('grabando', activa);
  ui.btnGrabar.classList.toggle('confirmar', confirmando);
  ui.txtGrabar.textContent = activa ? `Detener ${mmss(duracionGrabacion())}`
    : confirmando ? '¿Reemplazar? No exportaste el CSV' : 'Grabar';
  ui.btnGrabar.disabled = !activa && !recibiendoDatos();
}

ui.btnGrabar.addEventListener('click', alternarGrabacion);

// ───────────────────────── eventos anotados ─────────────────────────
let contadorEventos = 0;
let eventoAbierto = null;     // { ev, marca }

function marcarEvento() {
  if (!ultimo) return;
  if (eventoAbierto) cerrarDialogoEvento(true);
  const ahora = performance.now();
  const etiqueta = `Evento ${++contadorEventos}`;
  const marca = { tMs: ahora, tipo: 'evento', texto: etiqueta };
  grafico.agregarMarca(marca);

  let ev = null;
  if (grab && grab.activa && grab.t0 !== null && grab.filas.length) {
    const fila = grab.filas[grab.filas.length - 1];
    ev = { t: (ahora - grab.t0) / 1000, etiqueta, fila };
    fila[COL.EVENTO] = etiqueta;
    grab.eventos.push(ev);
    registro.marcarSucio();
  }

  eventoAbierto = { ev, marca };
  ui.inEvento.value = '';
  ui.inEvento.placeholder = `${etiqueta} — p. ej. mano cerca, riego, luz encendida`;
  ui.dlgEventoHora.textContent = ev ? `en ${mmss(ev.t)}` : '(no se está grabando: solo queda en el gráfico)';
  ui.dlgEvento.hidden = false;
  ui.inEvento.focus();
}

function cerrarDialogoEvento(guardar) {
  if (!eventoAbierto) return;
  const { ev, marca } = eventoAbierto;
  eventoAbierto = null;
  const texto = ui.inEvento.value.replace(/\s+/g, ' ').trim();
  if (guardar && texto) {
    marca.texto = texto;
    if (ev) { ev.etiqueta = texto; ev.fila[COL.EVENTO] = texto; registro.marcarSucio(); }
  }
  ui.dlgEvento.hidden = true;
  ui.inEvento.blur();
}

ui.btnEvento.addEventListener('click', marcarEvento);
ui.inEvento.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); cerrarDialogoEvento(true); }
  else if (e.key === 'Escape') { e.preventDefault(); cerrarDialogoEvento(false); }
});
ui.inEvento.addEventListener('blur', () => cerrarDialogoEvento(true));

// ───────────────────────── controles en vivo ─────────────────────────
const ALFA_MIN = 0.0002, ALFA_MAX = 0.05;
const ZOOM_MIN = 10, ZOOM_MAX = 3000;
const logDeSlider = (v, min, max) => min * Math.pow(max / min, v / 1000);
const sliderDeLog = (x, min, max) => Math.round((Math.log(x / min) / Math.log(max / min)) * 1000);

function formatoAlfa(a) { return a < 0.001 ? a.toFixed(5) : a < 0.01 ? a.toFixed(4) : a.toFixed(3); }

ui.sSens.addEventListener('input', () => {
  params.sensibilidad = +ui.sSens.value;
  ui.oSens.textContent = params.sensibilidad;
});
ui.sN.addEventListener('input', () => {
  params.N = +ui.sN.value;              // el while del procesador recorta la ventana
  ui.oN.textContent = params.N;
});
ui.sAlfa.addEventListener('input', () => {
  params.alfa = logDeSlider(+ui.sAlfa.value, ALFA_MIN, ALFA_MAX);
  ui.oAlfa.textContent = formatoAlfa(params.alfa);
});
ui.selEscala.addEventListener('change', () => { params.escala = ui.selEscala.value; actualizarDron(); });
ui.selSonido.addEventListener('change', () => { audio.setModo(ui.selSonido.value); });
ui.chkAuto.addEventListener('change', () => {
  params.autoSens = ui.chkAuto.checked;
  ui.sSens.disabled = params.autoSens || !!(grab && grab.activa);
  if (!params.autoSens) ui.oSens.textContent = params.sensibilidad;
});
ui.sSens.disabled = params.autoSens;
ui.sVol.addEventListener('input', () => {
  audio.setVolumen(+ui.sVol.value);
  ui.oVol.textContent = `${Math.round(ui.sVol.value * 100)} %`;
});
ui.sZoom.addEventListener('input', () => {
  params.zoom = logDeSlider(+ui.sZoom.value, ZOOM_MIN, ZOOM_MAX);
  ui.oZoom.textContent = `±${Math.round(params.zoom)}`;
});

function ajustarZoom() {
  const medio = Math.floor(ESCALAS[params.escala].length / 2);
  const auto = params.autoSens && params.sensEfectiva;
  const sens = auto ? params.sensEfectiva : params.sensibilidad;
  const centro = auto ? Math.abs(params.centro || 0) : 0;
  params.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, centro + sens * (medio + 0.5)));
  ui.sZoom.value = sliderDeLog(params.zoom, ZOOM_MIN, ZOOM_MAX);
  ui.oZoom.textContent = `±${Math.round(params.zoom)}`;
}
ui.btnAjustar.addEventListener('click', ajustarZoom);

// ───────────────────────── exportar ─────────────────────────
function actualizarInfoGrabacion() {
  const n = grab ? grab.filas.length : 0;
  ui.btnCsv.disabled = n === 0;
  ui.btnCsvEsp.disabled = n === 0;
  ui.btnPng.disabled = !grab || grab.detector.bins.length === 0;
  if (!grab) { ui.csvInfo.textContent = 'Tocá ● Grabar para registrar una sesión.'; return; }
  const dur = mmss(duracionGrabacion());
  ui.csvInfo.textContent = grab.activa
    ? `Grabando: ${n.toLocaleString('es-CR')} muestras (${dur}). Podés exportar sin detener.`
    : `Última grabación: ${n.toLocaleString('es-CR')} muestras (${dur})${grab.exportado ? '' : ' · CSV sin exportar'}.`;
}

function muestrasPorSegundo() {
  const n = grab.filas.length, d = duracionGrabacion();
  return n > 1 && d > 0 ? (n - 1) / d : 0;
}

const csvCampo = (v) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function encabezadoSesion() {
  const p = grab.params;
  return [
    '# MycoSonic — grabación',
    `# inicio: ${grab.inicio.toISOString()}`,
    `# fin: ${grab.fin ? grab.fin.toISOString() : 'en curso al exportar'}`,
    `# fuente: ${grab.fuente === 'simulacion' ? 'simulacion (datos falsos, no experimentales)' : 'serial (ESP32)'}`,
    `# sensibilidad: ${p.autoSens ? 'automatica (solo sonido; no afecta delta ni espigas)' : p.sensibilidad}`,
    `# sonido: ${p.sonido}`,
    `# suavizado_N: ${p.N}`,
    `# alfa: ${p.alfa.toPrecision(4)}`,
    `# escala: ${p.escala}`,
    `# muestras_por_segundo: ${muestrasPorSegundo().toFixed(2)}`,
    `# muestras: ${grab.filas.length}`,
    `# duracion_s: ${duracionGrabacion().toFixed(1)}`,
    `# espigas_detectadas: ${grab.detector.espigas.length}`,
    `# eventos: ${grab.eventos.length}`,
    `# metodo_espigas: ${DESCRIPCION_METODO}`,
  ];
}

function nombreArchivo(sufijo, ext) {
  const f = grab.inicio;
  const pad = (x) => String(x).padStart(2, '0');
  return `mycosonic_${f.getFullYear()}-${pad(f.getMonth() + 1)}-${pad(f.getDate())}_` +
    `${pad(f.getHours())}-${pad(f.getMinutes())}-${pad(f.getSeconds())}` +
    `${grab.fuente === 'simulacion' ? '_sim' : ''}_${sufijo}.${ext}`;
}

function descargar(blob, nombre) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

ui.btnCsv.addEventListener('click', () => {
  if (!grab || !grab.filas.length) return;
  const columnas = 'timestamp_iso,t_s,crudo,suave,linea_base,delta,banda,nota_midi,nota,espiga,evento';
  const filas = grab.filas.map(([t, ts, crudo, suave, base, delta, banda, nota, espiga, evento]) =>
    [new Date(t).toISOString(), ts.toFixed(3), crudo, suave.toFixed(3), base.toFixed(3), delta.toFixed(3),
      banda, nota, nombreNota(nota), espiga, csvCampo(evento)].join(','));
  const texto = [...encabezadoSesion(), columnas, ...filas].join('\n') + '\n';
  descargar(new Blob([texto], { type: 'text/csv;charset=utf-8' }), nombreArchivo('muestras', 'csv'));
  grab.exportado = true;
  actualizarInfoGrabacion();
});

ui.btnCsvEsp.addEventListener('click', () => {
  if (!grab) return;
  const columnas = 'n,inicio_s,inicio_min_s,inicio_iso,signo,amplitud_pico_adc,t_pico_s,duracion_s,mediana_ref,umbral_ref';
  const filas = grab.detector.espigas.map((e) =>
    [e.n, e.inicio.toFixed(2), mmss(e.inicio), e.fila ? new Date(e.fila[0]).toISOString() : '',
      e.signo > 0 ? '+' : '-', e.pico.toFixed(3), e.tPico.toFixed(2), e.duracion,
      e.mediana.toFixed(3), e.umbral.toFixed(3)].join(','));
  const texto = [...encabezadoSesion(), columnas, ...filas].join('\n') + '\n';
  descargar(new Blob([texto], { type: 'text/csv;charset=utf-8' }), nombreArchivo('espigas', 'csv'));
});

ui.btnPng.addEventListener('click', async () => {
  if (!grab || !grab.detector.bins.length) return;
  const m = grab.detector.metricas();
  const p = grab.params;
  const fecha = grab.inicio.toLocaleString('es-CR', { dateStyle: 'long', timeStyle: 'short' });
  const partes = [
    grab.fuente === 'simulacion' ? 'SIMULACIÓN (datos no experimentales)' : 'Sustrato micelial · ESP32',
    fecha,
    `duración ${mmss(duracionGrabacion())}`,
    `${m.total} espiga${m.total === 1 ? '' : 's'}`,
  ];
  if (m.porMin !== null) partes.push(`${m.porMin.toFixed(2)} espigas/min (últimos 10 min)`);
  if (m.intervaloMedio !== null) partes.push(`intervalo medio ${m.intervaloMedio.toFixed(1)} s`);
  const blob = await generarPNG(datosRegistro(), {
    titulo: 'MycoSonic — señal del sustrato (Δ binado a 1 s)',
    subtitulo: partes.join(' · '),
    metodo: `Detección: ${DESCRIPCION_METODO}. Procesamiento: N = ${p.N}, alfa = ${p.alfa.toPrecision(3)}, ` +
      `${muestrasPorSegundo().toFixed(1)} muestras/s.`,
  });
  descargar(blob, nombreArchivo('figura', 'png'));
});

// ───────────────────────── atajos de teclado ─────────────────────────
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.tagName === 'SELECT' || e.target.type === 'text') return;
  switch (e.key.toLowerCase()) {
    case 'm': alternarSilencio(); break;
    case 'h': alternarPanel(); break;
    case 'f': alternarPantalla(); break;
    case 'a': ajustarZoom(); break;
    case 'g': alternarGrabacion(); break;
    case 'e': marcarEvento(); break;      // preventDefault evita que la "e" se escriba en la etiqueta
    default: return;
  }
  e.preventDefault();
});

// ───────────────────────── pantalla siempre encendida ─────────────────────────
async function pedirWakeLock() {
  if (wakeLock || !('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (_) { /* no crítico */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (estado === 'conectado' || estado === 'simulacion')) pedirWakeLock();
});

// ───────────────────────── vigilancia, métricas y lecturas ─────────────────────────
setInterval(() => {
  const ahora = performance.now();
  if (estado === 'conectado' && ahora - ultimaMuestra > SIN_DATOS_MS) setEstado('sinDatos');
  if (estado === 'conectando' && ahora - tConexion > 1000 + SIN_DATOS_MS) setEstado('sinDatos');
  actualizarInfoGrabacion();
  actualizarMetricas();
  ui.btnEvento.disabled = !ultimo;
}, 250);

function actualizarMetricas() {
  if (!grab) {
    ui.regEstado.textContent = 'sin grabar';
    ui.regEstado.classList.remove('rec');
    ui.mTasa.textContent = ui.mAmp.textContent = ui.mInt.textContent = '—';
    ui.mTotal.textContent = '0';
    return;
  }
  const m = grab.detector.metricas();
  const dur = mmss(duracionGrabacion());
  let texto = grab.activa ? `● grabando ${dur}` : `grabación de ${dur}`;
  if (m.calentando) texto += ` · calibrando umbral (faltan ${m.faltan} s)`;
  else if (m.umbral !== null) texto += ` · umbral ±${m.umbral.toFixed(1)} ADC`;
  ui.regEstado.textContent = texto;
  ui.regEstado.classList.toggle('rec', grab.activa);
  ui.mTasa.textContent = m.porMin === null ? '—' : m.porMin.toFixed(2);
  ui.mAmp.textContent = m.amplitudMedia === null ? '—' : m.amplitudMedia.toFixed(1);
  ui.mInt.textContent = m.intervaloMedio === null ? '—' : m.intervaloMedio.toFixed(1);
  ui.mTotal.textContent = m.total;
}

const signo = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±');

let ultimoAuto = 0;
function actualizarLecturas() {
  const ahora = performance.now();
  while (tiempos.length && ahora - tiempos[0] > 1000) tiempos.shift();
  const sps = tiempos.length;
  const recibiendo = estado === 'conectado' || estado === 'sinDatos' || estado === 'simulacion';
  ui.vSps.textContent = sps;
  ui.vSps.className = !recibiendo ? '' : sps === 0 ? 'cero' : Math.abs(sps - 20) <= 1 ? 'ok' : 'mal';

  if (ultimo) {
    ui.vCrudo.textContent = ultimo.crudo;
    ui.vBase.textContent = ultimo.lineaBase.toFixed(1);
    ui.vDelta.textContent = `${signo(ultimo.delta)}${Math.abs(ultimo.delta).toFixed(1)}`;
    ui.vNota.textContent = nombreNota(ultimo.nota);
    const p = ultimo.paso;
    ui.vNotaDetalle.textContent = `MIDI ${ultimo.nota} · banda ${p > 0 ? '+' + p : p === 0 ? '0' : '−' + -p}`;
  } else {
    ui.vCrudo.textContent = ui.vBase.textContent = ui.vDelta.textContent = ui.vNota.textContent = '—';
    ui.vNotaDetalle.textContent = ' ';
  }
  if (params.autoSens && params.sensEfectiva && ahora - ultimoAuto > 1000) {
    ultimoAuto = ahora;
    ui.oSens.textContent = `auto · ${params.sensEfectiva.toFixed(1)}`;
    ajustarZoom();                       // el gráfico sigue a la sensibilidad automática
  }
  if (grab && grab.activa) {
    const t = `Detener ${mmss(duracionGrabacion())}`;
    if (ui.txtGrabar.textContent !== t) ui.txtGrabar.textContent = t;
  }
  requestAnimationFrame(actualizarLecturas);
}
requestAnimationFrame(actualizarLecturas);

// ───────────────────────── arranque ─────────────────────────
setEstado(serialSoportado() ? 'desconectado' : 'sinSoporte');
actualizarInfoGrabacion();
actualizarMetricas();

// index.html?sim → arranca la simulación al cargar (prueba de proyector sin hardware).
// El navegador no deja sonar audio sin un gesto: arranca al primer click en la página.
if (new URLSearchParams(location.search).has('sim')) {
  nuevaSesion('simulacion');
  sim.iniciar();
  setEstado('simulacion');
  document.addEventListener('pointerdown', () => audio.iniciar().catch(() => {}), { once: true });
}
