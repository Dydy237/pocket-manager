"""Le corps d'une requête JSON doit être un objet : une liste, un nombre ou une imbrication extrême sont refusés (400)."""

from rest_framework.exceptions import ParseError
from rest_framework.parsers import JSONParser


class ObjectJSONParser(JSONParser):
    def parse(self, stream, media_type=None, parser_context=None):
        try:
            data = super().parse(stream, media_type, parser_context)
        except RecursionError:
            raise ParseError("Requête mal formée.")
        if not isinstance(data, dict):
            raise ParseError("Le corps de la requête doit être un objet JSON.")
        return data
