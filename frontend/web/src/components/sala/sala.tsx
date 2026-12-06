"use client";

import { useEffect, useRef } from "react";

import "mapbox-gl/dist/mapbox-gl.css";
import "./sala.css";
import { MARCO } from "./marco";

/**
 * Sala común: imagen operativa de Santiago (vista general) y caso INC-2041 (durante).
 * Es un mock con datos simulados (datos.js). React solo monta el marco; motor.js maneja
 * el DOM y el mapa, y se carga en el navegador porque Mapbox necesita `window`.
 */
export function Sala() {
  const raiz = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let desmontar: (() => void) | undefined;
    let cancelado = false;
    import("./motor").then(({ iniciarSala }) => {
      if (cancelado) return;
      desmontar = iniciarSala({ token: process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? "" });
    });
    return () => {
      cancelado = true;
      desmontar?.();
    };
  }, []);

  return <div ref={raiz} className="sala" dangerouslySetInnerHTML={{ __html: MARCO }} />;
}
