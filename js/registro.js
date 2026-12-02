// Gráfico "Registro": delta binado (1 s) de toda la grabación, con umbral, espigas y eventos.
// La misma función dibuja la vista en pantalla (tema oscuro) y la figura PNG del póster (tema claro).

import { K_MAD, FACTOR_MAD } from './espigas.js';

const TEMAS = {
  oscuro: {
    fondo: '#0d1310', marco: 'rgba(160, 210, 180, 0.18)', rejilla: 'rgba(160, 200, 175, 0.08)',
    cero: 'rgba(200, 220, 208, 0.35)', texto: 'rgba(225, 238, 230, 0.85)', tenue: 'rgba(200, 220, 208, 0.55)',
    traza: '#4fa8ff', umbral: 'rgba(255, 193, 85, 0.75)', espigaArriba: '#ffc155', espigaAbajo: '#ff8a7a',
    sombra: 'rgba(255, 193, 85, 0.13)', evento: '#b49cff',
  },
  claro: {
    fondo: '#ffffff', marco: '#9aa5a0', rejilla: '#e6ebe8',
    cero: '#8a958f', texto: '#16201b', tenue: '#56635c',
    traza: '#1f5fbf', umbral: '#c77d00', espigaArriba: '#c77d00', espigaAbajo: '#c0392b',
    sombra: 'rgba(199, 125, 0, 0.14)', evento: '#6a3fc1',
  },
};

const PASOS_S = [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

export const mmss = (s) => {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  const p = (v) => String(v).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
};

/**
 * @param g     contexto 2D ya escalado (unidades lógicas)
 * @param caja  { x, y, w, h } área disponible
 * @param d     { bins, espigas, eventos }
 * @param op    { tema: 'oscuro'|'claro', fuente: número base de px }
 */
export function dibujarRegistro(g, caja, d, op = {}) {
  const T = TEMAS[op.tema || 'oscuro'];
  const fs = op.fuente || 14;
  const mono = `"JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace`;
  const sans = `"Inter", "Segoe UI", system-ui, sans-serif`;

  const m = { l: fs * 5.2, r: fs * 1.4, t: fs * 1.9, b: fs * 3.4 };
  const px = caja.x + m.l, py = caja.y + m.t;
  const pw = Math.max(10, caja.w - m.l - m.r), ph = Math.max(10, caja.h - m.t - m.b);

  g.fillStyle = T.fondo;
  g.fillRect(px, py, pw, ph);

  const bins = d.bins;
  const dur = Math.max(60, bins.length ? bins[bins.length - 1].t + 1 : 0);

  // escala vertical simétrica alrededor de 0 que incluya traza y umbrales
  let ymax = 5;
  for (const b of bins) {
    ymax = Math.max(ymax, Math.abs(b.delta));
    if (b.umbral !== null) ymax = Math.max(ymax, Math.abs(b.mediana + b.umbral), Math.abs(b.mediana - b.umbral));
  }
  ymax *= 1.15;
  const X = (t) => px + (t / dur) * pw;
  const Y = (v) => py + ph / 2 - (v / ymax) * (ph / 2);

  // ── rejilla y ejes ──
  g.lineWidth = Math.max(1, fs / 14);
  g.font = `${fs}px ${mono}`;
  g.fillStyle = T.tenue;
  const paso = PASOS_S.find((p) => dur / p <= 10) || 7200;
  g.textAlign = 'center';
  g.textBaseline = 'top';
  for (let t = 0; t <= dur + 0.001; t += paso) {
    g.strokeStyle = T.rejilla;
    g.beginPath(); g.moveTo(X(t), py); g.lineTo(X(t), py + ph); g.stroke();
    g.fillText(mmss(t), X(t), py + ph + fs * 0.5);
  }
  const pasoY = pasoBonito(ymax / 3);
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  for (let v = -Math.floor(ymax / pasoY) * pasoY; v <= ymax; v += pasoY) {
    g.strokeStyle = Math.abs(v) < 1e-9 ? T.cero : T.rejilla;
    g.beginPath(); g.moveTo(px, Y(v)); g.lineTo(px + pw, Y(v)); g.stroke();
    g.fillText(formatoY(v), px - fs * 0.6, Y(v));
  }

  // títulos de ejes
  g.fillStyle = T.tenue;
  g.font = `${fs}px ${sans}`;
  g.textAlign = 'center';
  g.textBaseline = 'bottom';
  g.fillText('Tiempo desde el inicio de la grabación (min:s)', px + pw / 2, caja.y + caja.h);
  g.save();
  g.translate(caja.x + fs * 0.9, py + ph / 2);
  g.rotate(-Math.PI / 2);
  g.textBaseline = 'middle';
  g.fillText('Δ binado 1 s (unidades ADC)', 0, 0);
  g.restore();

  g.save();
  g.beginPath(); g.rect(px, py, pw, ph); g.clip();

  // ── espigas: sombra sobre su duración ──
  g.fillStyle = T.sombra;
  for (const e of d.espigas) g.fillRect(X(e.inicio), py, Math.max(2, X(e.inicio + e.duracion) - X(e.inicio)), ph);

  // ── umbral (mediana ± K·1.4826·MAD), escalonado ──
  g.strokeStyle = T.umbral;
  g.lineWidth = Math.max(1.5, fs / 9);
  g.setLineDash([fs * 0.5, fs * 0.4]);
  for (const s of [1, -1]) {
    g.beginPath();
    let abierto = false;
    for (const b of bins) {
      if (b.umbral === null) { abierto = false; continue; }
      const yy = Y(b.mediana + s * b.umbral);
      if (!abierto) { g.moveTo(X(b.t), yy); abierto = true; } else g.lineTo(X(b.t), yy);
      g.lineTo(X(b.t + 1), yy);
    }
    g.stroke();
  }
  g.setLineDash([]);

  // ── eventos ──
  g.strokeStyle = T.evento;
  g.lineWidth = Math.max(1.5, fs / 8);
  g.setLineDash([fs * 0.25, fs * 0.3]);
  for (const ev of d.eventos) { g.beginPath(); g.moveTo(X(ev.t), py); g.lineTo(X(ev.t), py + ph); g.stroke(); }
  g.setLineDash([]);

  // ── traza ──
  g.strokeStyle = T.traza;
  g.lineWidth = Math.max(2, fs / 6);
  g.lineJoin = 'round';
  g.beginPath();
  let prev = null;
  for (const b of bins) {
    const xx = X(b.t + 0.5), yy = Y(b.delta);
    if (prev === null || b.t - prev > 2.5) g.moveTo(xx, yy); else g.lineTo(xx, yy);   // corta en huecos
    prev = b.t;
  }
  g.stroke();
  g.restore();

  // ── marcadores de espiga (fuera del clip para que el número no se corte) ──
  g.font = `600 ${fs}px ${mono}`;
  g.textAlign = 'center';
  for (const e of d.espigas) {
    const xx = X(e.tPico + 0.5);
    const yy = Math.max(py + fs, Math.min(py + ph - fs, Y(e.mediana + e.pico)));
    const arriba = e.signo > 0;
    g.fillStyle = arriba ? T.espigaArriba : T.espigaAbajo;
    const s = fs * 0.55, off = arriba ? -fs * 0.5 : fs * 0.5;
    g.beginPath();
    if (arriba) { g.moveTo(xx, yy + off - s); g.lineTo(xx - s, yy + off + s * 0.6); g.lineTo(xx + s, yy + off + s * 0.6); }
    else { g.moveTo(xx, yy + off + s); g.lineTo(xx - s, yy + off - s * 0.6); g.lineTo(xx + s, yy + off - s * 0.6); }
    g.closePath(); g.fill();
    g.textBaseline = arriba ? 'bottom' : 'top';
    g.fillText(String(e.n), xx, yy + off + (arriba ? -s * 1.1 : s * 1.1));
  }

  // etiquetas de eventos: arriba dentro del área, en la primera de 3 filas donde no se pisen
  g.font = `600 ${fs * 0.9}px ${sans}`;
  g.textAlign = 'left';
  g.textBaseline = 'top';
  const finFila = [-Infinity, -Infinity, -Infinity];
  for (const ev of d.eventos) {
    const xx = X(ev.t);
    const texto = recortar(g, ev.etiqueta, fs * 12);
    const ancho = g.measureText(texto).width;
    // si no cabe a la derecha de la línea (evento cerca del final), va a la izquierda
    const tx = xx + 5 + ancho > px + pw - 2 ? xx - 5 - ancho : xx + 5;
    let fila = finFila.findIndex((fin) => tx - 3 > fin);
    if (fila === -1) fila = 2;
    const ty = py + fs * 0.3 + fila * fs * 1.2;
    g.fillStyle = T.fondo;                    // fondo para que se lea sobre la traza
    g.fillRect(tx - 3, ty - 1, ancho + 6, fs * 1.05);
    g.fillStyle = T.evento;
    g.fillText(texto, tx, ty);
    finFila[fila] = tx + ancho + 5;
  }

  // marco
  g.strokeStyle = T.marco;
  g.lineWidth = 1;
  g.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);

  if (!bins.length && op.vacio) {
    g.fillStyle = T.tenue;
    g.font = `600 ${fs * 1.15}px ${sans}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(op.vacio, px + pw / 2, py + ph / 2);
  }
}

function pasoBonito(x) {
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const f = x / e;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e;
}

function formatoY(v) {
  if (Math.abs(v) < 1e-9) return '0';
  const t = Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1);
  return v > 0 ? `+${t}` : t.replace('-', '−');
}

function recortar(g, texto, max) {
  if (g.measureText(texto).width <= max) return texto;
  let t = texto;
  while (t.length > 1 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

/** Vista en pantalla: redibuja solo cuando hay datos nuevos o cambia el tamaño. */
export function crearRegistro(canvas, obtenerDatos) {
  const g = canvas.getContext('2d');
  let sucio = true;
  let w = 0, h = 0, dprPrevio = 0;

  function frame() {
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (cw !== w || ch !== h || dpr !== dprPrevio) {
      w = cw; h = ch; dprPrevio = dpr;
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      sucio = true;
    }
    if (sucio && w > 0 && h > 0) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      dibujarRegistro(g, { x: 0, y: 0, w, h }, obtenerDatos(), {
        tema: 'oscuro', fuente: 14, vacio: 'Tocá ● Grabar para registrar la sesión y detectar espigas',
      });
      sucio = false;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return { marcarSucio() { sucio = true; } };
}

/**
 * Figura del póster: PNG de 3000 × 1500 px, fondo blanco, con título, leyenda y método.
 * @param meta { titulo, subtitulo, metodo }
 */
export function generarPNG(datos, meta) {
  const W = 1500, H = 750, escala = 2;
  const c = document.createElement('canvas');
  c.width = W * escala;
  c.height = H * escala;
  const g = c.getContext('2d');
  g.scale(escala, escala);
  const T = TEMAS.claro;
  const sans = `"Inter", "Segoe UI", system-ui, sans-serif`;

  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);

  g.fillStyle = T.texto;
  g.font = `700 26px ${sans}`;
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.fillText(meta.titulo, 40, 28);
  g.fillStyle = T.tenue;
  g.font = `17px ${sans}`;
  g.fillText(meta.subtitulo, 40, 64);

  // leyenda
  const items = [
    ['linea', T.traza, 'Δ binado 1 s'],
    ['guion', T.umbral, `umbral: mediana ± ${K_MAD}·${FACTOR_MAD}·MAD`],
    ['tri', T.espigaArriba, 'espiga (+) · número'],
    ['tri-abajo', T.espigaAbajo, 'espiga (−)'],
    ['caja', T.sombra, 'duración de la espiga'],
    ['punteo', T.evento, 'evento anotado'],
  ];
  let lx = 40;
  const ly = 100;
  g.font = `16px ${sans}`;
  g.textBaseline = 'middle';
  for (const [tipo, color, texto] of items) {
    g.strokeStyle = g.fillStyle = color;
    g.lineWidth = tipo === 'linea' ? 3.5 : 2.5;
    if (tipo === 'linea' || tipo === 'guion' || tipo === 'punteo') {
      g.setLineDash(tipo === 'guion' ? [8, 6] : tipo === 'punteo' ? [4, 4] : []);
      g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx + 30, ly); g.stroke();
      g.setLineDash([]);
    } else if (tipo === 'caja') {
      g.fillRect(lx, ly - 9, 30, 18);
    } else {
      const s = 8, cx = lx + 15;
      g.beginPath();
      if (tipo === 'tri') { g.moveTo(cx, ly - s); g.lineTo(cx - s, ly + s * 0.7); g.lineTo(cx + s, ly + s * 0.7); }
      else { g.moveTo(cx, ly + s); g.lineTo(cx - s, ly - s * 0.7); g.lineTo(cx + s, ly - s * 0.7); }
      g.closePath(); g.fill();
    }
    g.fillStyle = T.texto;
    g.fillText(texto, lx + 38, ly);
    lx += 38 + g.measureText(texto).width + 30;
  }

  dibujarRegistro(g, { x: 30, y: 125, w: W - 60, h: H - 125 - 52 }, datos, { tema: 'claro', fuente: 17 });

  g.fillStyle = T.tenue;
  g.font = `14px ${sans}`;
  g.textAlign = 'left';
  g.textBaseline = 'bottom';
  // el método es largo: se parte en líneas que quepan en el ancho de la figura
  const maxAncho = W - 80;
  const lineas = [];
  let actual = '';
  for (const palabra of meta.metodo.split(' ')) {
    const prueba = actual ? `${actual} ${palabra}` : palabra;
    if (actual && g.measureText(prueba).width > maxAncho) { lineas.push(actual); actual = palabra; }
    else actual = prueba;
  }
  if (actual) lineas.push(actual);
  lineas.forEach((l, i) => g.fillText(l, 40, H - 14 - (lineas.length - 1 - i) * 18));

  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
