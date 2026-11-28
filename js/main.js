// MycoSonic Web · orquestación: conecta los 4 módulos, la interfaz y los estados.

import { crearSerial, serialSoportado } from './serial.js';
import { crearProcesador, ESCALAS, nombreNota } from './procesamiento.js';
import { crearAudio } from './audio.js';
import { crearGrafico } from './grafico.js';
import { crearSimulador } from './simulacion.js';

// ───────────────────────── parámetros (mutables en vivo) ─────────────────────────
const params = {
  N: 32,
  alfa: 0.002,
  sensibilidad: 25,
  escala: 'pentatonica',
  zoom: 25 * 5.5,          // media altura del gráfico, en unidades ADC
};

const REDISPARO_MS = 1600;       // si la nota no cambia, se re-toca para sostener el pad
const SIN_DATOS_MS = 2000;
const MAX_REGISTRO = 20 * 60 * 60 * 2;   // 2 h a 20 Hz

// ───────────────────────── referencias de la interfaz ─────────────────────────
const $ = (id) => document.getElementById(id);
const ui = {
  estado: $('estado'), estadoTexto: $('estadoTexto'), aviso: $('aviso'),
  btnConectar: $('btnConectar'), btnSim: $('btnSim'), btnMano: $('btnMano'),
  btnSilencio: $('btnSilencio'), btnPanel: $('btnPanel'), btnPantalla: $('btnPantalla'),
  btnAjustar: $('btnAjustar'), btnCsv: $('btnCsv'), csvInfo: $('csvInfo'),
  vCrudo: $('vCrudo'), vBase: $('vBase'), vDelta: $('vDelta'),
  vNota: $('vNota'), vNotaDetalle: $('vNotaDetalle'), vSps: $('vSps'), vSpsDetalle: $('vSpsDetalle'),
  sSens: $('sSens'), oSens: $('oSens'), sN: $('sN'), oN: $('oN'),
  sAlfa: $('sAlfa'), oAlfa: $('oAlfa'), selEscala: $('selEscala'),
  sVol: $('sVol'), oVol: $('oVol'), sZoom: $('sZoom'), oZoom: $('oZoom'),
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
let registro = [];                 // sesión completa, para el CSV
let tInicioSesion = 0;
let wakeLock = null;

function nuevaSesion(f) {
  fuente = f;
  procesador.reiniciar();
  grafico.limpiar();
  registro = [];
  notaPrevia = null;
  ultimo = null;
  tInicioSesion = Date.now();
  actualizarCsvInfo();
}

// ───────────────────────── flujo de datos (por muestra) ─────────────────────────
function onMuestra(crudo) {
  const ahora = performance.now();
  const r = procesador.procesar(crudo);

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

  if (registro.length < MAX_REGISTRO) {
    registro.push([Date.now(), crudo, r.suave, r.lineaBase, r.delta, r.paso, r.nota,
      params.escala, params.sensibilidad, params.N, params.alfa]);
  }

  if (estado === 'conectando' || estado === 'sinDatos') setEstado('conectado');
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

  // aviso
  let aviso = '', info = false;
  if (e === 'sinSoporte') {
    aviso = 'Abrí esta página en Chrome o Edge de escritorio: este navegador no tiene Web Serial. El modo Simulación sí funciona acá.';
  } else if (e === 'ocupado') {
    aviso = 'Cerrá el Monitor Serie del Arduino IDE (o cualquier otro programa que esté usando el puerto) y volvé a tocar Conectar.';
  } else if (e === 'cable') {
    aviso = 'Se perdió el ESP32. Revisá el cable USB y tocá Reconectar. El gráfico quedó congelado con lo último que llegó.';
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
ui.selEscala.addEventListener('change', () => { params.escala = ui.selEscala.value; });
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
  params.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, params.sensibilidad * (medio + 0.5)));
  ui.sZoom.value = sliderDeLog(params.zoom, ZOOM_MIN, ZOOM_MAX);
  ui.oZoom.textContent = `±${Math.round(params.zoom)}`;
}
ui.btnAjustar.addEventListener('click', ajustarZoom);

// ───────────────────────── exportar CSV ─────────────────────────
function actualizarCsvInfo() {
  const n = registro.length;
  const min = (n / 20 / 60).toFixed(1);
  ui.csvInfo.textContent = `${n.toLocaleString('es-CR')} muestras registradas en esta sesión (~${min} min).`;
  ui.btnCsv.disabled = n === 0;
}

ui.btnCsv.addEventListener('click', () => {
  if (!registro.length) return;
  const encabezado = 'timestamp_iso,t_s,fuente,crudo,suave,linea_base,delta,paso,nota_midi,nota,escala,sensibilidad,N,alfa';
  const t0 = registro[0][0];
  const filas = registro.map(([t, crudo, suave, base, delta, paso, nota, escala, sens, N, alfa]) =>
    [new Date(t).toISOString(), ((t - t0) / 1000).toFixed(3), fuente, crudo,
      suave.toFixed(3), base.toFixed(3), delta.toFixed(3), paso, nota, nombreNota(nota),
      escala, sens, N, alfa.toPrecision(4)].join(','));
  const blob = new Blob([encabezado + '\n' + filas.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
  const fecha = new Date(tInicioSesion);
  const pad = (x) => String(x).padStart(2, '0');
  const nombre = `mycosonic_${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}_` +
    `${pad(fecha.getHours())}-${pad(fecha.getMinutes())}-${pad(fecha.getSeconds())}${fuente === 'simulacion' ? '_sim' : ''}.csv`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

// ───────────────────────── atajos de teclado ─────────────────────────
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.tagName === 'SELECT') return;
  switch (e.key.toLowerCase()) {
    case 'm': alternarSilencio(); break;
    case 'h': alternarPanel(); break;
    case 'f': alternarPantalla(); break;
    case 'a': ajustarZoom(); break;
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

// ───────────────────────── vigilancia y lecturas (por frame) ─────────────────────────
setInterval(() => {
  const ahora = performance.now();
  if (estado === 'conectado' && ahora - ultimaMuestra > SIN_DATOS_MS) setEstado('sinDatos');
  if (estado === 'conectando' && ahora - tConexion > 1000 + SIN_DATOS_MS) setEstado('sinDatos');
  actualizarCsvInfo();
}, 250);

const signo = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±');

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
  requestAnimationFrame(actualizarLecturas);
}
requestAnimationFrame(actualizarLecturas);

// ───────────────────────── arranque ─────────────────────────
setEstado(serialSoportado() ? 'desconectado' : 'sinSoporte');
actualizarCsvInfo();

// index.html?sim → arranca la simulación al cargar (prueba de proyector sin hardware).
// El navegador no deja sonar audio sin un gesto: arranca al primer click en la página.
if (new URLSearchParams(location.search).has('sim')) {
  nuevaSesion('simulacion');
  sim.iniciar();
  setEstado('simulacion');
  document.addEventListener('pointerdown', () => audio.iniciar().catch(() => {}), { once: true });
}
