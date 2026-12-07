// Las pruebas miden la lógica en tiempo real: la persecución acelerada de la demo
// (CONFIG.criminal.ritmo) se prueba aparte, en test/ritmo.test.ts.
import { CONFIG } from "../src/config";

(CONFIG.criminal as { ritmo: number }).ritmo = 1;
