/*  MycoSonic - firmware sensor crudo (variante con fuente en D32)
    Igual que mycosonic_sensor, pero el pin D32 queda encendido (3.3 V)
    y alimenta al electrodo A en lugar del pin 3V3.
    Un entero por linea, 20 veces por segundo. Nada mas.

    Conexion:
      D32  -> electrodo A (pinza A)
      D34  -> electrodo B (pinza B) + una pata de la resistencia de 1 MOhm
      GND  -> otra pata de la resistencia                                  */

const int PIN_SENSOR = 34;
const int PIN_FUENTE = 32;   // salida fija en alto = 3.3 V

void setup() {
  pinMode(PIN_FUENTE, OUTPUT);
  digitalWrite(PIN_FUENTE, HIGH);
  Serial.begin(115200);
  analogReadResolution(12);
}

void loop() {
  Serial.println(analogRead(PIN_SENSOR));
  delay(50);                 // 20 Hz
}
