# MycoSonic Web

Sonificación en navegador de la señal de un sustrato micelial. El ESP32 solo reporta el dato crudo; todo el procesamiento, el audio y el gráfico viven en el navegador.

```
ESP32 ──USB 115200──▶ serial.js ──▶ procesamiento.js ──┬─▶ audio.js   ──▶ parlante
                     (Módulo 1)     (Módulo 2)         └─▶ grafico.js ──▶ proyector
                                                           (Módulos 3 y 4)
```

## Estructura

| Archivo | Qué hace |
|---|---|
| `firmware/mycosonic_sensor/mycosonic_sensor.ino` | Firmware del ESP32: un entero 0–4095 por línea, 20 Hz |
| `js/serial.js` | Módulo 1: Web Serial, filtro de basura, descarte del primer segundo, detección de cable |
| `js/procesamiento.js` | Módulo 2: media móvil, línea base, delta, nota (con histéresis) y escalas |
| `js/audio.js` | Módulo 3: voces de 2 osciladores, envolvente ADSR, filtro, reverb y limitador |
| `js/grafico.js` | Módulo 4: canvas con bandas de nota, 30 s de historia |
| `js/simulacion.js` | Señal falsa (caminata aleatoria) para probar sin hardware |
| `js/main.js` | Une los módulos y maneja la interfaz y los estados |

## Correrla en tu compu

Web Serial exige `localhost` o `https`, y los módulos JS no cargan con doble click (`file://`). Desde esta carpeta:

```bash
python -m http.server 8000
```

Abrí **http://localhost:8000** en **Chrome o Edge de escritorio**.

- **Sin hardware:** tocá *Simulación* o abrí `http://localhost:8000/?sim`. Con *Simular mano* agregás una perturbación.
- **Con el ESP32:** cerrá el Monitor Serie del Arduino IDE, tocá *Conectar* y elegí el puerto.

## Subirla a Vercel

Es un sitio estático, sin build. Con la CLI: `npx vercel` desde esta carpeta (framework: *Other*, sin comando de build, directorio de salida `.`). También podés arrastrar la carpeta en vercel.com/new.

## Atajos

`M` silenciar · `H` ocultar controles · `F` pantalla completa · `A` ajustar el zoom a las 11 bandas

## Decisiones que se apartan del PDF o lo completan

1. **Histéresis (20 % de banda):** la nota solo cambia si la señal cruza el borde con margen. Así el ruido no la hace tartamudear sobre una raya.
2. **Re-disparo cada 1.6 s:** si la nota no cambia, se vuelve a tocar y el pad no se apaga.
3. **Eje vertical en unidades ADC con zoom propio:** al mover la sensibilidad se separan o juntan las bandas y la curva queda igual (la fórmula del PDF dejaba las bandas fijas). Cada punto se dibuja respecto a la línea base que tenía en ese momento, así las bandas coinciden con las notas que sonaron.
4. **CSV de la sesión completa** (hasta 2 h), no solo de los 30 s del gráfico. Incluye los parámetros activos en cada muestra, para reproducir el análisis.
5. **Extras:** ganancia de reverb al 70 %, las voces se apagan con margen para evitar chasquidos, máximo de 24 voces, pantalla siempre encendida (Wake Lock), botón de pantalla completa y reconexión sin selector si el puerto ya estaba autorizado.

## Criterios de aceptación (sección 8 del PDF)

La lógica de procesamiento tiene pruebas automáticas. Lo demás hay que probarlo con el hardware:

- [ ] Conecta a la primera con el Monitor Serie cerrado
- [ ] Mensaje claro si el Monitor Serie está abierto
- [ ] Sin lecturas basura al arrancar
- [ ] El contador se mantiene en 20 ± 1 durante 5 min
- [ ] Desconectar y reconectar funciona sin recargar
- [ ] Desenchufar el cable: pasa a rojo, el gráfico se congela y *Reconectar* lo recupera
- [ ] Acercar la mano produce un cambio visible en menos de 3 s
- [ ] Suena al primer click; las notas se superponen sin silencios
- [ ] 20 min sin cortes ni chasquidos
- [ ] Silenciar corta el audio y el gráfico sigue
- [ ] Suena por el parlante Bluetooth
- [ ] Se lee a 3 m y se ve nítido en el proyector
