// MÓDULO 1 · Conexión Web Serial
// Abre el puerto, arma líneas completas, descarta basura y emite enteros 0–4095.

export const serialSoportado = () => 'serial' in navigator;

const BAUDIOS = 115200;
const DESCARTE_MS = 1000;           // arranque del bootloader + línea cortada
const LINEA_VALIDA = /^\d{1,4}$/;
const MAX_COLA = 256;               // si llega basura sin saltos de línea, no crecer sin límite

/**
 * Estados emitidos por onEstado:
 *  'conectando'  — puerto abierto, descartando el primer segundo
 *  'ocupado'     — otro programa tiene el puerto (Monitor Serie del Arduino IDE)
 *  'cancelado'   — el usuario cerró el selector sin elegir puerto
 *  'error'       — otro fallo al abrir (detalle en el 2º argumento)
 *  'cable'       — el dispositivo se perdió con el puerto abierto
 *  'desconectado'— cierre ordenado pedido por el usuario
 */
export function crearSerial({ onMuestra, onEstado, onDescarte }) {
  let port = null;
  let reader = null;
  let cerrado = null;
  let cerrandoPorUsuario = false;
  let perdiendo = false;
  let ultimoPuerto = null;          // para reconectar sin volver a mostrar el selector

  if (serialSoportado()) {
    navigator.serial.addEventListener('disconnect', (e) => {
      if (port && e.target === port) perdida();
    });
  }

  /** Debe llamarse desde el handler de un click (requestPort necesita gesto). */
  async function conectar({ reusar = false } = {}) {
    let candidato = null;
    try {
      if (reusar) {
        const previos = await navigator.serial.getPorts();
        candidato = previos.find((p) => p === ultimoPuerto) || (previos.length === 1 ? previos[0] : null);
      }
      if (!candidato) candidato = await navigator.serial.requestPort();
    } catch (e) {
      onEstado(e.name === 'NotFoundError' ? 'cancelado' : 'error', e);
      return false;
    }

    try {
      await candidato.open({ baudRate: BAUDIOS });
    } catch (e) {
      // NetworkError = "Failed to open serial port": otro programa lo tiene tomado
      onEstado(e.name === 'NetworkError' ? 'ocupado' : 'error', e);
      return false;
    }

    port = candidato;
    ultimoPuerto = candidato;
    cerrandoPorUsuario = false;
    perdiendo = false;

    const decoder = new TextDecoderStream();
    cerrado = port.readable.pipeTo(decoder.writable);
    cerrado.catch(() => {});          // se maneja en bucle/perdida
    reader = decoder.readable.getReader();

    onEstado('conectando');
    bucle(reader, performance.now());
    return true;
  }

  async function bucle(r, t0) {
    let buffer = '';
    let descartando = true;
    try {
      while (true) {
        const { value, done } = await r.read();
        if (done) break;

        buffer += value;
        const lineas = buffer.split('\n');
        buffer = lineas.pop();                         // cola incompleta, se guarda
        if (buffer.length > MAX_COLA) buffer = '';

        if (performance.now() - t0 < DESCARTE_MS) continue;   // descartar arranque
        if (descartando) { descartando = false; onDescarte && onDescarte(); }

        for (const linea of lineas) {
          const t = linea.trim();
          if (!LINEA_VALIDA.test(t)) continue;         // filtrar basura
          const v = parseInt(t, 10);
          if (v >= 0 && v <= 4095) onMuestra(v);
        }
      }
    } catch (_) {
      // el dispositivo se perdió (cable) o el stream se canceló
    }
    if (!cerrandoPorUsuario) perdida();
  }

  async function liberar() {
    const r = reader, c = cerrado, p = port;
    reader = null; cerrado = null; port = null;
    try { if (r) await r.cancel(); } catch (_) {}
    try { if (c) await c; } catch (_) {}            // el pipeTo rechaza al cancelar: es esperado
    try { if (r) r.releaseLock(); } catch (_) {}
    try { if (p) await p.close(); } catch (_) {}
  }

  async function perdida() {
    if (perdiendo || cerrandoPorUsuario || !port) return;
    perdiendo = true;
    await liberar();
    onEstado('cable');
  }

  async function desconectar() {
    if (!port) return;
    cerrandoPorUsuario = true;
    await liberar();
    onEstado('desconectado');
  }

  return { conectar, desconectar, abierto: () => port !== null };
}
