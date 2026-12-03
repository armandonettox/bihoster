from typing import Optional

from pydantic import BaseModel


class HomeReportEntry(BaseModel):
    """Um relatorio da tela inicial. A colecao devolvida e uma coleção que a pessoa acessa (a do relatorio ou, se ela so ve
    outra coleção em que ele tambem aparece, essa), e por ela que o relatorio se abre."""

    id: int
    name: str
    collection_id: int
    collection_name: str
    collection_icon: Optional[str] = None
    collection_color: Optional[str] = None
    thumbnail_url: Optional[str] = None
    display_type: str
