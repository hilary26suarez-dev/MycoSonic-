// MÓDULO 4 · Gráfico en vivo (Canvas 2D)
// Dibuja en requestAnimationFrame, no por muestra. Buffer circular de 600 muestras (30 s a 20 Hz).
//
// Eje vertical: centrado en la línea base, en unidades ADC con un zoom fijo (`params.zoom` =
// media altura en unidades ADC). La curva no cambia de tamaño al mover la sensibilidad; lo que
// se mueve son las bandas de nota. Cada punto se dibuja respecto a la línea base QUE TENÍA en
// ese momento (es decir, se grafica su delta), así las bandas coinciden con las notas que sonaron.

import { ESCALAS, nombreNota } from './procesamiento.js';

export const CAPACIDAD = 600;

const C = {
  fondo: '#0d1310',
  rejilla: 'rgba(160, 200, 175, 0.07)',
  bandaA: 'rgba(120, 200, 150, 0.035)',
  bandaB: 'rgba(120, 200, 150, 0.075)',
  bandaActual: 'rgba(110, 231, 160, 0.16)',
  borde: 'rgba(160, 210, 180, 0.22)',
  base: '#ff7a6b',
  cambio: 'rgba(110, 231, 160, 0.55)',
  crudo: 'rgba(170, 180, 190, 0.38)',
  suave: '#4fa8ff',
  punto: '#7cc4ff',
  espiga: '#ffc155',
  evento: '#b49cff',
  texto: 'rgba(225, 238, 230, 0.85)',
  textoTenue: 'rgba(200, 220, 208, 0.5)',
};

export function crearGrafico(canvas, obtenerParams) {
  const g = canvas.getContext('2d');
  const buf = new Array(CAPACIDAD);
  let inicio = 0;
  let cuenta = 0;
  let marcas = [];           // { tMs, tipo: 'espiga'|'evento', texto, signo }
  let mensaje = '';          // texto superpuesto (vacío = nada)
  let congelado = false;

  const en = (i) => buf[(inicio + i) % CAPACIDAD];   // 0 = más vieja

  function agregar(m) {
    if (cuenta < CAPACIDAD) buf[(inicio + cuenta++) % CAPACIDAD] = m;
    else { buf[inicio] = m; inicio = (inicio + 1) % CAPACIDAD; }
  }

  function limpiar() { inicio = 0; cuenta = 0; marcas = []; }

  function agregarMarca(mk) {
    marcas.push(mk);
    const limite = mk.tMs - 60000;              // no acumular marcas que ya salieron del gráfico
    if (marcas[0].tMs < limite) marcas = marcas.filter((x) => x.tMs >= limite);
  }

  function ajustarTamano() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);   // setTransform en vez de scale: no se acumula
  }

  function dibujar() {
    ajustarTamano();
    const W = canvas.clientWidth, H = canvas.clientHeight;
    const p = obtenerParams();
    const escala = ESCALAS[p.escala];
    const medio = Math.floor(escala.length / 2);
    // con sensibilidad automática las bandas usan la sensibilidad y el centro que eligió el procesador
    const sens = p.autoSens && p.sensEfectiva ? p.sensEfectiva : p.sensibilidad;
    const c0 = p.autoSens && p.centro ? p.centro : 0;

    const m = { l: 104, r: 84, t: 16, b: 40 };
    const pw = Math.max(10, W - m.l - m.r);
    const ph = Math.max(10, H - m.t - m.b);
    const cy = m.t + ph / 2;
    const y = (d) => cy - (d / p.zoom) * (ph / 2);
    const dx = pw / (CAPACIDAD - 1);
    const x = (i) => m.l + pw - (cuenta - 1 - i) * dx;

    g.clearRect(0, 0, W, H);
    g.fillStyle = C.fondo;
    g.fillRect(m.l, m.t, pw, ph);

    const actual = cuenta ? en(cuenta - 1) : null;

    // ── rejilla vertical: cada 5 s ──
    g.font = '14px "JetBrains Mono", ui-monospace, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.lineWidth = 1;
    for (let s = 0; s <= 30; s += 5) {
      const xx = m.l + pw - s * 20 * dx;
      g.strokeStyle = C.rejilla;
      g.beginPath(); g.moveTo(xx, m.t); g.lineTo(xx, m.t + ph); g.stroke();
      g.fillStyle = C.textoTenue;
      g.fillText(s === 0 ? 'ahora' : `−${s} s`, xx, m.t + ph + 10);
    }

    // ── bandas de nota ──
    g.save();
    g.beginPath(); g.rect(m.l, m.t, pw, ph); g.clip();
    for (let k = -medio; k <= medio; k++) {
      const arriba = k === medio ? m.t - 1 : y(c0 + (k + 0.5) * sens);
      const abajo = k === -medio ? m.t + ph + 1 : y(c0 + (k - 0.5) * sens);
      if (abajo < m.t || arriba > m.t + ph) continue;
      g.fillStyle = actual && actual.paso === k ? C.bandaActual : (k % 2 === 0 ? C.bandaB : C.bandaA);
      g.fillRect(m.l, arriba, pw, abajo - arriba);
    }
    g.strokeStyle = C.borde;
    g.lineWidth = 1;
    for (let k = -medio; k < medio; k++) {
      const yy = y(c0 + (k + 0.5) * sens);
      if (yy < m.t || yy > m.t + ph) continue;
      g.beginPath(); g.moveTo(m.l, yy); g.lineTo(m.l + pw, yy); g.stroke();
    }
    g.restore();

    // etiquetas de banda (solo si caben)
    const altoBanda = (sens / p.zoom) * (ph / 2);
    if (altoBanda >= 17) {
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      for (let k = -medio; k <= medio; k++) {
        // las bandas extremas se extienden hasta el borde del gráfico
        const arriba = Math.max(m.t, k === medio ? m.t : y(c0 + (k + 0.5) * sens));
        const abajo = Math.min(m.t + ph, k === -medio ? m.t + ph : y(c0 + (k - 0.5) * sens));
        if (abajo - arriba < 16) continue;            // parte visible demasiado chica
        const yy = (arriba + abajo) / 2;
        const activa = actual && actual.paso === k;
        g.fillStyle = activa ? '#9ff5c4' : C.textoTenue;
        g.font = `${activa ? '600 ' : ''}14px "JetBrains Mono", ui-monospace, monospace`;
        const signo = k > 0 ? `+${k}` : k === 0 ? ' 0' : `−${-k}`;
        g.fillText(`${signo}  ${nombreNota(escala[k + medio])}`, m.l - 12, yy);
      }
    } else {
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillStyle = C.textoTenue;
      g.font = '14px "JetBrains Mono", ui-monospace, monospace';
      g.fillText(`+${Math.round(p.zoom)}`, m.l - 12, m.t + 9);
      g.fillText(`−${Math.round(p.zoom)}`, m.l - 12, m.t + ph - 9);
    }

    // ── línea base ──
    g.save();
    g.setLineDash([8, 6]);
    g.strokeStyle = C.base;
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(m.l, cy); g.lineTo(m.l + pw, cy); g.stroke();
    g.restore();
    g.fillStyle = C.base;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.font = '600 14px "Inter", system-ui, sans-serif';
    g.fillText('base', m.l + pw + 12, cy);

    if (cuenta > 0) {
      g.save();
      g.beginPath(); g.rect(m.l, m.t, pw, ph); g.clip();

      // ── marcas verticales de cambio de nota ──
      g.setLineDash([4, 6]);
      g.strokeStyle = C.cambio;
      g.lineWidth = 2;
      g.beginPath();
      for (let i = 1; i < cuenta; i++) {
        if (en(i).cambio) { const xx = x(i); g.moveTo(xx, m.t); g.lineTo(xx, m.t + ph); }
      }
      g.stroke();
      g.setLineDash([]);

      // ── espigas y eventos (ubicados por tiempo: muestras a 20 Hz = 50 ms) ──
      const tUltimo = actual.tMs;
      for (const mk of marcas) {
        const xx = m.l + pw - ((tUltimo - mk.tMs) / 50) * dx;
        if (xx < m.l || xx > m.l + pw) continue;
        const esEvento = mk.tipo === 'evento';
        g.strokeStyle = esEvento ? C.evento : C.espiga;
        g.lineWidth = 2.5;
        g.setLineDash(esEvento ? [3, 4] : []);
        g.beginPath(); g.moveTo(xx, m.t); g.lineTo(xx, m.t + ph); g.stroke();
        g.setLineDash([]);
        g.font = '600 14px "Inter", system-ui, sans-serif';
        const texto = esEvento ? mk.texto : `${mk.signo > 0 ? '▲' : '▼'} espiga ${mk.texto}`;
        const ancho = g.measureText(texto).width;
        const tx = xx + 6 + ancho > m.l + pw ? xx - 6 - ancho : xx + 6;
        const ty = m.t + (esEvento ? 30 : 10);
        g.fillStyle = 'rgba(13, 19, 16, 0.85)';
        g.fillRect(tx - 3, ty - 2, ancho + 6, 19);
        g.fillStyle = esEvento ? C.evento : C.espiga;
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillText(texto, tx, ty);
      }

      g.lineJoin = 'round';
      g.lineCap = 'round';

      // ── línea cruda ──
      g.strokeStyle = C.crudo;
      g.lineWidth = 2.6;
      g.beginPath();
      for (let i = 0; i < cuenta; i++) {
        const s = en(i);
        const yy = y(s.crudo - s.lineaBase);
        i ? g.lineTo(x(i), yy) : g.moveTo(x(i), yy);
      }
      g.stroke();

      // ── línea suavizada ──
      g.strokeStyle = C.suave;
      g.lineWidth = 2.1 * 1.4;     // un poco más gruesa que el mínimo: se proyecta
      g.beginPath();
      for (let i = 0; i < cuenta; i++) {
        const yy = y(en(i).delta);
        i ? g.lineTo(x(i), yy) : g.moveTo(x(i), yy);
      }
      g.stroke();
      g.restore();

      // ── punto del valor actual (con flecha si se sale del eje) ──
      const ya = y(actual.delta);
      const xa = m.l + pw;
      const fuera = ya < m.t ? -1 : ya > m.t + ph ? 1 : 0;
      const yp = Math.max(m.t, Math.min(m.t + ph, ya));
      if (!fuera) {
        g.fillStyle = 'rgba(79, 168, 255, 0.25)';
        g.beginPath(); g.arc(xa, yp, 11, 0, Math.PI * 2); g.fill();
        g.fillStyle = C.punto;
        g.beginPath(); g.arc(xa, yp, 6, 0, Math.PI * 2); g.fill();
      } else {
        g.fillStyle = C.punto;
        g.beginPath();
        g.moveTo(xa, yp + fuera * 2);
        g.lineTo(xa - 8, yp - fuera * 12);
        g.lineTo(xa + 8, yp - fuera * 12);
        g.closePath(); g.fill();
      }
      // nombre de la nota junto al punto (se corre si taparía la etiqueta "base")
      g.fillStyle = C.punto;
      g.textAlign = 'left';
      g.font = '600 15px "JetBrains Mono", ui-monospace, monospace';
      const etiquetaY = Math.max(m.t + 10, Math.min(m.t + ph - 10, yp + (Math.abs(yp - cy) < 18 ? 20 : 0)));
      g.fillText(nombreNota(actual.nota), xa + 12, etiquetaY);
    }

    // borde del área
    g.strokeStyle = 'rgba(160, 210, 180, 0.18)';
    g.lineWidth = 1;
    g.strokeRect(m.l + 0.5, m.t + 0.5, pw - 1, ph - 1);

    // ── mensaje superpuesto ──
    if (mensaje) {
      g.font = '600 18px "Inter", system-ui, sans-serif';
      const tw = g.measureText(mensaje).width;
      const bx = m.l + pw / 2, by = m.t + 34;
      g.fillStyle = congelado ? 'rgba(80, 14, 14, 0.85)' : 'rgba(13, 19, 16, 0.85)';
      g.strokeStyle = congelado ? 'rgba(255, 110, 100, 0.7)' : 'rgba(160, 210, 180, 0.3)';
      g.beginPath();
      g.roundRect(bx - tw / 2 - 18, by - 20, tw + 36, 40, 10);
      g.fill(); g.stroke();
      g.fillStyle = congelado ? '#ffd2cc' : C.texto;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(mensaje, bx, by);
    }
  }

  function bucle() {
    dibujar();
    requestAnimationFrame(bucle);
  }
  requestAnimationFrame(bucle);

  return {
    agregar,
    agregarMarca,
    limpiar,
    cuenta: () => cuenta,
    setMensaje(texto, esCongelado = false) { mensaje = texto; congelado = esCongelado; },
  };
}
