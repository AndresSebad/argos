// Reemplaza al paquete mapbox-gl en el build (alias en vite.config.ts): el panel carga Mapbox GL
// desde api.mapbox.com con un <script>, que deja `window.mapboxgl`.
const mapboxgl = (window as unknown as { mapboxgl?: unknown }).mapboxgl;
if (!mapboxgl) throw new Error("No cargó Mapbox GL desde api.mapbox.com");
export default mapboxgl;
