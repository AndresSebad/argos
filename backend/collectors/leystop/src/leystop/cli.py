"""CLI: `leystop catalogo | backfill | update | build-db | export-d1`."""

import argparse
import asyncio
import logging
import os
import sys
from pathlib import Path

from leystop.catalog import NIVELES, Catalogo, obtener_catalogo, obtener_semanas
from leystop.client import PERFILES, LeyStopClient, create_http_client
from leystop.collect import collect
from leystop.errors import LeyStopError, TooManyNotFoundError, WafBlockedError
from leystop.export_d1 import export_d1
from leystop.normalize import build_db
from leystop.store import RawStore

logger = logging.getLogger("leystop")

EXIT_BLOQUEADO = 3  # 2 lo usa argparse para errores de uso


def _arg_region(p: argparse.ArgumentParser) -> None:
    p.add_argument(
        "--region",
        type=int,
        nargs="+",
        metavar="ID",
        help="Solo unidades dentro de estas regiones (ids de la API; 13 = Metropolitana)",
    )


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="leystop", description=__doc__)
    p.add_argument(
        "--data-dir",
        type=Path,
        default=Path(os.getenv("LEYSTOP_DATA_DIR", "data")),
        help="Carpeta de datos (default: $LEYSTOP_DATA_DIR o ./data)",
    )
    p.add_argument(
        "--perfil",
        choices=PERFILES,
        default=os.getenv("LEYSTOP_PERFIL", "navegador"),
        help="navegador (default): headers de Chrome + sesión con XSRF-TOKEN renovada por "
        "semana, como dashboard-regional-chile. propio: User-Agent del proyecto, sin sesión",
    )
    p.add_argument(
        "--user-agent",
        default=os.getenv("LEYSTOP_USER_AGENT"),
        help="Reemplaza el User-Agent del perfil",
    )
    p.add_argument(
        "--intervalo",
        type=float,
        default=1.5,
        help="Segundos mínimos entre peticiones (default 1.5)",
    )
    p.add_argument(
        "--concurrencia",
        type=int,
        default=1,
        help="Peticiones en paralelo (default 1, como la referencia)",
    )
    p.add_argument(
        "--pausa-semana",
        type=float,
        default=2.0,
        help="Segundos de pausa entre semanas (default 2)",
    )
    sub = p.add_subparsers(dest="comando", required=True)

    sub.add_parser("catalogo", help="Descarga semanas y unidades territoriales (~75 peticiones)")

    b = sub.add_parser("backfill", help="Descarga el histórico de semanas")
    b.add_argument("--desde", type=int, help="Id de semana inicial (incluida)")
    b.add_argument("--hasta", type=int, help="Id de semana final (incluida)")
    b.add_argument(
        "--niveles",
        nargs="+",
        choices=NIVELES,
        default=list(NIVELES),
        help="Niveles a descargar (default: todos)",
    )
    _arg_region(b)
    b.add_argument("--force", action="store_true", help="Vuelve a bajar lo ya guardado")

    u = sub.add_parser("update", help="Baja las semanas nuevas (para el cron semanal)")
    u.add_argument(
        "--refrescar",
        type=int,
        default=0,
        metavar="N",
        help="Además vuelve a bajar las N semanas más recientes",
    )
    u.add_argument("--niveles", nargs="+", choices=NIVELES, default=list(NIVELES))
    u.add_argument(
        "--ultimas",
        type=int,
        metavar="N",
        help="Solo las N semanas más recientes (sin esto, todo lo que falte del histórico)",
    )
    _arg_region(u)

    d = sub.add_parser("build-db", help="Arma la base SQLite desde los JSON crudos")
    d.add_argument(
        "--salida", type=Path, help="Ruta del .sqlite (default: <data-dir>/leystop.sqlite)"
    )
    x = sub.add_parser("export-d1", help="Escribe el .sql para cargar en Cloudflare D1")
    x.add_argument(
        "--origen", type=Path, help="Base de build-db (default: <data-dir>/leystop.sqlite)"
    )
    x.add_argument("--salida", type=Path, help="Archivo .sql (default: <data-dir>/leystop_d1.sql)")
    return p


def _catalogo_path(data_dir: Path) -> Path:
    return data_dir / "catalogo.json"


async def _cargar_o_bajar_catalogo(client: LeyStopClient, data_dir: Path) -> Catalogo:
    path = _catalogo_path(data_dir)
    if path.exists():
        return Catalogo.cargar(path)
    catalogo = await obtener_catalogo(client)
    catalogo.guardar(path)
    return catalogo


async def _run(args: argparse.Namespace) -> int:
    data_dir: Path = args.data_dir
    store = RawStore(data_dir)

    if args.comando == "build-db":
        path = _catalogo_path(data_dir)
        if not path.exists():
            logger.error("Falta %s: corre `leystop catalogo` primero", path)
            return 1
        salida = args.salida or data_dir / "leystop.sqlite"
        conteo = build_db(Catalogo.cargar(path), store, salida)
        logger.info("Base escrita en %s: %s", salida, conteo)
        return 0

    if args.comando == "export-d1":
        origen = args.origen or data_dir / "leystop.sqlite"
        if not origen.exists():
            logger.error("Falta %s: corre `leystop build-db` primero", origen)
            return 1
        salida = args.salida or data_dir / "leystop_d1.sql"
        conteo = export_d1(origen, salida)
        logger.info("SQL para D1 escrito en %s: %s", salida, conteo)
        return 0

    async with create_http_client(args.perfil, args.user_agent) as http:
        client = LeyStopClient(http, min_interval=args.intervalo, sesion=args.perfil == "navegador")
        try:
            await client.iniciar_sesion()
            if args.comando == "catalogo":
                catalogo = await obtener_catalogo(client)
                catalogo.guardar(_catalogo_path(data_dir))
                logger.info("Catálogo guardado en %s", _catalogo_path(data_dir))
                return 0

            catalogo = await _cargar_o_bajar_catalogo(client, data_dir)
            regiones = tuple(args.region) if args.region else None
            unidades = catalogo.unidades_de(tuple(args.niveles), regiones)
            if regiones:
                logger.info("Regiones %s: %d unidades", list(regiones), len(unidades))

            if args.comando == "backfill":
                ids = [
                    i
                    for i in catalogo.semana_ids()
                    if (args.desde is None or i >= args.desde)
                    and (args.hasta is None or i <= args.hasta)
                ]
                resumen = await collect(
                    client,
                    store,
                    ids,
                    unidades,
                    concurrency=args.concurrencia,
                    force=args.force,
                    pausa_semana=args.pausa_semana,
                )
            else:  # update
                catalogo.semanas = await obtener_semanas(client)
                catalogo.guardar(_catalogo_path(data_dir))
                ids = catalogo.semana_ids()
                if args.ultimas:
                    ids = sorted(ids)[-args.ultimas :]
                recientes = sorted(ids, reverse=True)[: args.refrescar]
                resumen = await collect(
                    client,
                    store,
                    ids,
                    unidades,
                    concurrency=args.concurrencia,
                    pausa_semana=args.pausa_semana,
                )
                if recientes:
                    r2 = await collect(
                        client,
                        store,
                        recientes,
                        unidades,
                        concurrency=args.concurrencia,
                        force=True,
                        pausa_semana=args.pausa_semana,
                    )
                    resumen.descargados += r2.descargados
                    resumen.no_encontrados += r2.no_encontrados

            logger.info(
                "Listo: %d descargados, %d ya estaban, %d 404 (%d peticiones, %d sesiones)",
                resumen.descargados,
                resumen.omitidos,
                len(resumen.no_encontrados),
                client.requests,
                client.sesiones,
            )
            return 0
        except (WafBlockedError, TooManyNotFoundError) as exc:
            logger.error("%s", exc)
            logger.error(
                "Corrida detenida. Lo descargado quedó guardado; vuelve a correr el mismo "
                "comando más tarde (horas, no minutos) y retoma donde quedó."
            )
            return EXIT_BLOQUEADO


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    args = _parser().parse_args(argv)
    try:
        return asyncio.run(_run(args))
    except LeyStopError as exc:
        logger.error("%s", exc)
        return 1
    except KeyboardInterrupt:
        logger.warning("Interrumpido; lo descargado quedó guardado")
        return 130


if __name__ == "__main__":
    sys.exit(main())
