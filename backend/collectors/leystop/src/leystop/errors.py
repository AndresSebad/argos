class LeyStopError(Exception):
    """Error base del recolector."""


class WafBlockedError(LeyStopError):
    """El WAF del sitio respondió con un CAPTCHA: hay que detener todo y esperar."""


class TooManyNotFoundError(LeyStopError):
    """Demasiados 404 en una corrida. El WAF castiga los 404 con un CAPTCHA, así que paramos."""


class NotFoundError(LeyStopError):
    """La API respondió 404 para una ruta."""


class UnexpectedResponseError(LeyStopError):
    """La API respondió algo que no es el JSON esperado."""
