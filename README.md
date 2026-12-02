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
| `js/espigas.js` | Binning de 1 s, detección de espigas (mediana ± 3·MAD escalado) y métricas |
| `js/registro.js` | Gráfico "Registro" de toda la grabación y figura PNG para el póster |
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

`G` grabar/detener · `E` evento · `M` silenciar · `H` ocultar controles · `F` pantalla completa · `A` ajustar el zoom a las 11 bandas

## Grabación y análisis de espigas

**● Grabar** abre una sesión. Mientras grabás quedan bloqueados la sensibilidad, el suavizado (N), alfa y la escala, para que la traza sea comparable entre sesiones. Volumen, silencio y zoom siguen libres porque no tocan los datos. Si se cae el cable, la grabación sigue abierta y continúa al reconectar, con un hueco. Si desconectás vos o detenés la simulación, la grabación se cierra.

**Método** (todo sobre el delta promediado en bins de 1 s, es decir 20 muestras):

- Umbral = mediana ± 3 × 1.4826 × MAD de los últimos 600 bins (10 min). El MAD escalado equivale a σ en ruido normal y, a diferencia de la desviación estándar, una espiga grande no lo infla.
- Se cuentan las dos polaridades. Durante el primer minuto no se detecta nada: se está calibrando el umbral.
- Refractario de 30 s desde el inicio de cada espiga. La espiga dura mientras el bin siga del mismo lado y por encima del umbral que tenía al empezar.
- Por espiga se guarda: inicio, amplitud pico con signo (respecto a la mediana), momento del pico y duración.
- Con ruido gaussiano puro se esperan unos 0.2 falsos positivos por minuto (3σ, dos colas).

**Métricas:** espigas/min (ventana de 10 min), amplitud media |pico| (ADC), intervalo medio entre inicios (s) y total de la sesión.

**Evento (`E`):** marca el instante en que lo tocás (no cuando terminás de escribir) y abre un cuadro para la etiqueta. Aparece como línea violeta en los dos gráficos y en la columna `evento` del CSV. Sin grabar, queda solo en el gráfico en vivo.

**Exportar:**

| Archivo | Contenido |
|---|---|
| `…_figura.png` | 3000 × 1500 px, fondo blanco: traza binada, umbral, espigas numeradas con su duración, eventos, ejes, leyenda y método. Si los datos son simulados, lo dice en el subtítulo. |
| `…_muestras.csv` | Una fila por muestra a 20 Hz, con columnas `espiga` (±1 en el inicio) y `evento` (etiqueta) |
| `…_espigas.csv` | Una fila por espiga: inicio, signo, amplitud pico, momento del pico, duración, mediana y umbral de referencia |

Los dos CSV empiezan con un encabezado de sesión en líneas `#`: inicio, fin, fuente, sensibilidad, N, alfa, escala, muestras/s medidas, conteos y método. En pandas: `pd.read_csv(archivo, comment='#')`.

Si empezás una grabación nueva sin haber exportado el CSV de muestras de la anterior, el botón pide un segundo click para confirmar.

## Sonido: interpretación estética

El sonido es una interpretación estética de la señal. Ninguna de estas opciones cambia el crudo, el delta, las espigas ni las figuras.

- **Sonido → Armonioso** (predeterminado): cada nota suena con su quinta, con un timbre más suave y una cola más larga, sobre una **nota grave de fondo** (la tónica de la escala, una octava abajo) que suena mientras llegan datos. **Clásico** vuelve a una sola nota.
- **Sensibilidad automática** (predeterminada): cada segundo mira cuánto varió el delta en los últimos 2 minutos y ajusta la sensibilidad para que esa variación (percentil 90) recorra las notas hasta la banda ±4, centrada en la mediana del delta. El gráfico la sigue solo. Mientras está activa, el control de sensibilidad manual queda desactivado. Se bloquea al grabar y el encabezado del CSV dice `sensibilidad: automatica`; en ese caso las columnas `banda` y `nota` del CSV reflejan el sonido, no una unidad física.

## Montaje alternativo: fuente en D32

Si el pin 3V3 da problemas de contacto, `firmware/mycosonic_sensor_D32/` deja el pin **D32** en alto (3.3 V) para alimentar al electrodo A. Lo demás no cambia: D34 lee y la resistencia de 1 MΩ va a GND. El 2 de diciembre de 2026 la placa quedó con este firmware.

## Decisiones que se apartan del PDF o lo completan

1. **Histéresis (20 % de banda):** la nota solo cambia si la señal cruza el borde con margen. Así el ruido no la hace tartamudear sobre una raya.
2. **Re-disparo cada 1.6 s:** si la nota no cambia, se vuelve a tocar y el pad no se apaga.
3. **Eje vertical en unidades ADC con zoom propio:** al mover la sensibilidad se separan o juntan las bandas y la curva queda igual (la fórmula del PDF dejaba las bandas fijas). Cada punto se dibuja respecto a la línea base que tenía en ese momento, así las bandas coinciden con las notas que sonaron.
4. **CSV de la grabación completa** (hasta 2 h), no solo de los 30 s del gráfico, con los parámetros en el encabezado.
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
