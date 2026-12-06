// Consumer de la Queue "senales". Dueño: orquestador.
//
// Cada mensaje (MensajeSenales) lleva una Señal nueva de la ingesta, del copiloto o del replay.
// Se entrega al OrquestadorAgent y al VigiaAgent de su comuna (o de cada comuna posible, si la
// ingesta no pudo decidir). Ambos son idempotentes por senal.id: la Queue puede repetir, y si
// falla una parte se reintenta el mensaje entero sin duplicar nada.

import { mensajeSenalesSchema, type MensajeSenales } from "./contrato";
import type { Env } from "./env";
import { comunasDeVigia } from "./orquestador/reparto";
import { orquestador, vigia } from "./stubs";

export { comunasDeVigia };

/** Handler `queue` del Worker. */
export async function procesarLote(lote: MessageBatch<MensajeSenales>, env: Env, _ctx: ExecutionContext): Promise<void> {
  const orq = await orquestador(env);
  for (const mensaje of lote.messages) {
    const valido = mensajeSenalesSchema.safeParse(mensaje.body);
    if (!valido.success) {
      // Un mensaje mal formado no se arregla reintentando.
      console.error("senales: mensaje no válido", valido.error.issues.slice(0, 3));
      mensaje.ack();
      continue;
    }
    const { senal } = valido.data;
    try {
      // En orden: primero el orquestador, para que el vigía ya pueda preguntarle por la señal.
      await orq.recibirSenal(senal);
      await Promise.all(comunasDeVigia(senal).map(async (comuna) => (await vigia(env, comuna)).recibirSenal(senal)));
      mensaje.ack();
    } catch (error) {
      console.error(`senales: falló ${senal.id}`, error);
      mensaje.retry();
    }
  }
}
