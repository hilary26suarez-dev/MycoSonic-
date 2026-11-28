/*  MycoSonic - firmware sensor crudo
    Un entero por linea, 20 veces por segundo. Nada mas.
    Todo el procesamiento vive en el navegador (MycoSonic Web). */

const int PIN_SENSOR = 34;

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
}

void loop() {
  Serial.println(analogRead(PIN_SENSOR));
  delay(50);                 // 20 Hz
}
