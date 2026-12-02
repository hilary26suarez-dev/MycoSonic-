// MÓDULO 3 · Síntesis de audio (Web Audio API)
// Cada nota crea su propia voz (2 osciladores → envolvente → filtro) y se descarta al terminar.
// La cadena de salida (reverb, master, limitador, silencio) se crea una sola vez.

import { hz } from './procesamiento.js';

const ATAQUE = 0.35;        // entrada suave
const DECAIMIENTO = 0.4;    // caída leve al nivel sostenido
const SOSTENIDO = 1.2;      // más largo que el intervalo entre cambios → superposición
const LIBERACION = 2.0;     // cola larga → pad continuo
const MAX_VOCES = 24;       // red de seguridad para el CPU

function generarImpulso(ctx, segundos) {
  const n = Math.floor(ctx.sampleRate * segundos);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const datos = buf.getChannelData(c);
    for (let i = 0; i < n; i++)
      datos[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5);
  }
  return buf;
}

export function crearAudio() {
  let ctx = null;
  let master, limitador, reverb, humedo, silencio;
  let voces = 0;
  let volumen = 0.35;
  let silenciado = false;
  // 'armonioso': acorde (nota + quinta), timbre suave y nota grave de fondo · 'clasico': una nota
  let modo = 'armonioso';
  let dron = null;          // { oscs, gan, midi }
  let dronQuerido = null;   // midi del dron que debería sonar, o null

  function construir() {
    ctx = new AudioContext();

    master = ctx.createGain();
    master.gain.value = volumen;

    limitador = ctx.createDynamicsCompressor();
    limitador.threshold.value = -6;
    limitador.ratio.value = 12;

    silencio = ctx.createGain();          // corta audio sin tocar el volumen elegido
    silencio.gain.value = silenciado ? 0 : 1;

    reverb = ctx.createConvolver();
    reverb.buffer = generarImpulso(ctx, 2.6);   // 2.6 s de cola
    humedo = ctx.createGain();
    humedo.gain.value = 0.7;

    master.connect(limitador).connect(silencio).connect(ctx.destination);
    reverb.connect(humedo).connect(master);
  }

  /** Llamar sincrónicamente dentro del click (antes de cualquier await). */
  function iniciar() {
    if (!ctx) construir();
    return ctx.resume().then(() => actualizarDron());
  }

  function tocarNota(midi) {
    if (!ctx || ctx.state !== 'running' || silenciado) return;
    if (voces >= MAX_VOCES) return;

    const t = ctx.currentTime;
    const f = hz(midi);
    const suave = modo === 'armonioso';
    const ataque = suave ? 0.6 : ATAQUE;
    const liberacion = suave ? 3.0 : LIBERACION;

    // clásico: dos triangulares desafinadas · armonioso: senoidal + triangular y la quinta encima
    const oscs = [];
    const nuevo = (tipo, frec, detune, ganancia) => {
      const o = ctx.createOscillator();
      o.type = tipo; o.frequency.value = frec; o.detune.value = detune;
      const gg = ctx.createGain(); gg.gain.value = ganancia;
      o.connect(gg); oscs.push([o, gg]);
    };
    if (suave) {
      nuevo('sine', f, 0, 1);
      nuevo('triangle', f, 5, 0.35);
      nuevo('sine', f * 1.5, -3, 0.45);   // quinta justa
    } else {
      nuevo('triangle', f, 0, 1);
      nuevo('triangle', f, 7, 1);
    }

    const env = ctx.createGain();
    const filtro = ctx.createBiquadFilter();
    filtro.type = 'lowpass';
    filtro.frequency.value = suave ? 1300 : 2000;

    for (const [, gg] of oscs) gg.connect(env);
    env.connect(filtro);
    filtro.connect(master);               // seco
    filtro.connect(reverb);               // húmedo

    // envolvente ADSR (el pico baja un poco en armonioso porque suenan más osciladores)
    const pico = suave ? 0.17 : 0.25;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(pico, t + ataque);
    env.gain.linearRampToValueAtTime(pico * 0.72, t + ataque + DECAIMIENTO);
    env.gain.setTargetAtTime(0, t + SOSTENIDO, liberacion / 3);

    // Se detiene un poco después de la liberación para que la cola exponencial
    // llegue prácticamente a cero y no haya chasquido al cortar.
    const fin = t + SOSTENIDO + liberacion * 1.6;
    for (const [o] of oscs) { o.start(t); o.stop(fin); }
    voces++;

    // Desconectar los nodos terminados: sin esto el audio se degrada en 20 minutos.
    oscs[0][0].onended = () => {
      for (const [o, gg] of oscs) { o.disconnect(); gg.disconnect(); }
      env.disconnect(); filtro.disconnect();
      voces--;
    };
  }

  // ── nota grave de fondo (dron): suena continua mientras llegan datos en modo armonioso ──
  function apagarDron() {
    if (!dron) return;
    const d = dron; dron = null;
    const t = ctx.currentTime;
    d.gan.gain.cancelScheduledValues(t);
    d.gan.gain.setTargetAtTime(0, t, 0.6);
    setTimeout(() => { for (const o of d.oscs) { o.stop(); o.disconnect(); } d.gan.disconnect(); }, 4000);
  }

  function actualizarDron() {
    if (!ctx || ctx.state !== 'running') return;
    const midi = modo === 'armonioso' ? dronQuerido : null;
    if (dron && dron.midi === midi) return;
    apagarDron();
    if (midi === null) return;
    const t = ctx.currentTime;
    const gan = ctx.createGain();
    gan.gain.setValueAtTime(0, t);
    gan.gain.setTargetAtTime(0.07, t, 1.5);     // entra despacio
    const filtro = ctx.createBiquadFilter();
    filtro.type = 'lowpass'; filtro.frequency.value = 600;
    const oscs = [];
    for (const [m, det] of [[midi, -4], [midi, 4], [midi + 7, 0]]) {
      const o = ctx.createOscillator();
      o.type = 'sine'; o.frequency.value = hz(m); o.detune.value = det;
      o.connect(filtro); o.start(t); oscs.push(o);
    }
    filtro.connect(gan);
    gan.connect(master); gan.connect(reverb);
    oscs.push({ stop() {}, disconnect() { filtro.disconnect(); } });
    dron = { oscs, gan, midi };
  }

  /** midi = nota grave a sostener, o null para apagarla. */
  function setDron(midi) { dronQuerido = midi; actualizarDron(); }

  function setModo(m) { modo = m; actualizarDron(); }

  function setVolumen(v) {
    volumen = v;
    if (master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.05);
  }

  function setSilencio(s) {
    silenciado = s;
    if (silencio) silencio.gain.setTargetAtTime(s ? 0 : 1, ctx.currentTime, 0.08);
  }

  return {
    iniciar,
    tocarNota,
    setDron,
    setModo,
    modo: () => modo,
    setVolumen,
    setSilencio,
    silenciado: () => silenciado,
    estado: () => (ctx ? ctx.state : 'sin-iniciar'),
    voces: () => voces,
  };
}
