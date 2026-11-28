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
    return ctx.resume();
  }

  function tocarNota(midi) {
    if (!ctx || ctx.state !== 'running' || silenciado) return;
    if (voces >= MAX_VOCES) return;

    const t = ctx.currentTime;
    const f = hz(midi);

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.type = oscB.type = 'triangle';
    oscA.frequency.value = f;
    oscB.frequency.value = f;
    oscB.detune.value = 7;

    const env = ctx.createGain();
    const filtro = ctx.createBiquadFilter();
    filtro.type = 'lowpass';
    filtro.frequency.value = 2000;

    oscA.connect(env); oscB.connect(env);
    env.connect(filtro);
    filtro.connect(master);               // seco
    filtro.connect(reverb);               // húmedo

    // envolvente ADSR
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.25, t + ATAQUE);
    env.gain.linearRampToValueAtTime(0.18, t + ATAQUE + DECAIMIENTO);
    env.gain.setTargetAtTime(0, t + SOSTENIDO, LIBERACION / 3);

    oscA.start(t); oscB.start(t);
    // Se detiene un poco después de LIBERACION para que la cola exponencial
    // llegue prácticamente a cero y no haya chasquido al cortar.
    const fin = t + SOSTENIDO + LIBERACION * 1.6;
    oscA.stop(fin); oscB.stop(fin);
    voces++;

    // Desconectar los nodos terminados: sin esto el audio se degrada en 20 minutos.
    oscA.onended = () => {
      oscA.disconnect(); oscB.disconnect();
      env.disconnect(); filtro.disconnect();
      voces--;
    };
  }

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
    setVolumen,
    setSilencio,
    silenciado: () => silenciado,
    estado: () => (ctx ? ctx.state : 'sin-iniciar'),
    voces: () => voces,
  };
}
