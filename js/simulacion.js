// Modo simulación: caminata aleatoria lenta a 20 Hz, sin hardware.
// Entra por el mismo camino que el serial, así prueba los módulos 2, 3 y 4 completos.

export function crearSimulador({ onMuestra }) {
  let v = 2000;
  let empuje = 0;          // perturbación tipo "mano cerca del sustrato"
  let id = null;

  function paso() {
    v += (Math.random() - 0.5) * 40;
    empuje *= 0.97;                           // la perturbación decae sola
    v = Math.max(0, Math.min(4095, v));
    const salida = Math.max(0, Math.min(4095, Math.round(v + empuje)));
    onMuestra(salida);
  }

  return {
    iniciar() { if (id === null) id = setInterval(paso, 50); },
    detener() { clearInterval(id); id = null; },
    activo: () => id !== null,
    perturbar(cantidad = 260) { empuje += cantidad; },
  };
}
