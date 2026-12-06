// Mapbox GL arma su worker como un Blob y lo abre con URL.createObjectURL al cargarse. Guardamos
// ese Blob para poder correr el mismo código en la página si el host no deja crear workers.
// Debe importarse ANTES que mapbox-gl (ver ui/lib/mapbox.ts).
const original = URL.createObjectURL.bind(URL);
URL.createObjectURL = (objeto: Blob | MediaSource): string => {
  if (objeto instanceof Blob && objeto.type === "text/javascript" && !codigoWorker) codigoWorker = objeto;
  return original(objeto);
};
export let codigoWorker: Blob | null = null;
