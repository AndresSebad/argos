// Íconos y logo del marco del MCP en React. Los SVG salen de src/argos/iconos.ts (copia sin editar
// de backend/mcp/ui/lib/iconos.ts, Ionicons sharp) y del LOGO de backend/mcp/ui/lib/marco.ts.

import { ICONOS, type Icono as NombreIcono } from "@/argos/iconos";

/** Un ícono en línea, en el color del texto. */
export function Icono({ nombre, className = "icono" }: { nombre: NombreIcono; className?: string }) {
  return <span className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONOS[nombre] }} />;
}

/** La «x» del cierre: 12 px y trazo de 1.2 px, como el chevrón del marco. */
export function Cruz() {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/** Logo de Argos del marco (60 × 40, se dibuja a 30 × 20). */
export function Logo() {
  return (
    <svg className="logo" width="30" height="20" viewBox="0 0 60 40" fill="none" aria-hidden="true">
      <path d="M0 0H60V40H0V0Z" fill="black" />
      <path d="M0.5 0.5H20V20H0.5V0.5Z" fill="black" stroke="white" />
      <path d="M0 20H60V40H0V20Z" fill="black" stroke="white" />
      <path d="M10.0002 5L8.45508 9.75528L10.8327 10.5278" fill="white" />
      <path d="M10.0005 5L11.5456 9.75528L9.16797 10.5278" fill="white" />
      <path d="M14.7559 8.45483L9.75676 8.45666L9.75586 10.9548" fill="white" />
      <path d="M14.7567 8.45386L10.7108 11.3937L9.24219 9.37209" fill="white" />
      <path d="M12.9403 14.0446L11.3959 9.28979L9.01758 10.0628" fill="white" />
      <path d="M12.9391 14.045L8.89453 11.1066L10.3645 9.0835" fill="white" />
      <path d="M7.0625 14.045L11.1071 11.1066L9.63711 9.0835" fill="white" />
      <path d="M7.0625 14.0446L8.60686 9.28979L10.9852 10.0628" fill="white" />
      <path d="M5.24609 8.45386L9.29201 11.3937L10.7606 9.37209" fill="white" />
      <path d="M5.24609 8.45483L10.2452 8.45666L10.2461 10.9548" fill="white" />
      <path d="M0.5 0.5H59.5V39.5H0.5V0.5Z" stroke="white" />
    </svg>
  );
}
