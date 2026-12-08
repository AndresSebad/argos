// Texto: comparar nombres sin tildes ni mayúsculas. Puro, sin dependencias: lo usan el MCP y argos-voz.

/** "Maipú " -> "MAIPU". Igual que `normalizar_nombre` del recolector. */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}
