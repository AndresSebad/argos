"""Punto de entrada del Python Worker. En local se usa Granian con app.main:app."""

import os

from workers import asgi, env

# La configuración se lee de os.environ al importar la app, así que primero se copian
# las vars y secrets del Worker. Agrega aquí cada variable nueva.
for _name in ("APP_ENV", "APP_HOST", "APP_PORT", "HTTP_TIMEOUT"):
    _value = getattr(env, _name, None)
    if _value is not None:
        os.environ[_name] = str(_value)

from app.main import app

Default = asgi.entrypoint(app)
