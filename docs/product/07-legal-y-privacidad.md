# 7. Legal y privacidad

> Esto no es asesoría legal. Es una lista de criterios de producto para no construir algo que después no se pueda usar.

## Marco

- **Ley 21.719 de Protección de Datos Personales** (vigente desde diciembre de 2026). Aplica apenas el producto trata datos de personas identificables: RUT, nombre, teléfono, patente asociada a una persona, cuentas en redes.
- **Términos de uso de cada fuente.** Que algo sea público no significa que se pueda recopilar y cruzar sin límites.

## Qué cambia según el enfoque

| Enfoque | Riesgo | Por qué |
|---|---|---|
| Territorio (comuna, tipo de hecho, tendencias) | Bajo | Se puede trabajar con datos agregados o sin identificar a nadie |
| Entidad (RUT, nombre, teléfono, cuenta) | Alto | Se arma un perfil de una persona identificable a partir de varias fuentes |

## Criterios mínimos

- **Finalidad clara:** escribir para qué se usan los datos y no usarlos para otra cosa.
- **Minimización:** pedir y guardar solo lo necesario. Si el enfoque es territorial, no exponer RUT ni nombres.
- **Acceso controlado:** si se busca por persona, solo usuarios identificados y con un propósito legítimo.
- **Registro de consultas:** guardar quién buscó qué y cuándo.
- **Sin almacenamiento por defecto:** los resultados se muestran y no se guardan, salvo que haya un motivo.
- **Trazabilidad:** cada dato muestra su fuente original.
- **Sin juicios:** el producto muestra menciones, no acusa a nadie.

## Para la demo

- Usar casos reales y públicos (por ejemplo, una noticia de prensa) o datos de prueba.
- No mostrar en pantalla RUT, teléfonos ni nombres de personas privadas reales.

## Con el foco actual

El producto trabaja sobre el territorio y la coordinación (D2), así que el riesgo base es bajo. Hay dos puntos que sí tocan datos personales:

- **Durante un incidente** se manejan patentes, descripciones de personas y audios de llamadas. Deben usarse solo para ese incidente y borrarse después de un plazo definido.
- **Datos compartidos entre fuerzas:** cada institución sigue siendo responsable de sus datos. Hay que dejar por escrito qué comparte cada una, con qué fin y quién lo puede ver.

## Siguiente paso

Si se agrega cualquier búsqueda por persona, correr la skill `compliance-cl` sobre el repo para generar el registro de actividades de tratamiento (RAT) y la evaluación de impacto (EIPD).
