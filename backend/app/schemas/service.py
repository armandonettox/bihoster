from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field, field_validator

# Nome de icone do Material Symbols: letras minusculas, numeros e sublinhado
ICON_PATTERN = r"^[a-z0-9_]{1,40}$"


class ServiceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    slug: str = Field(max_length=60)
    upstream_url: str = Field(max_length=300)
    description: Optional[str] = Field(default=None, max_length=300)
    icon: Optional[str] = Field(default=None, pattern=ICON_PATTERN)
    open_in_new_tab: Optional[bool] = None
    enabled: Optional[bool] = None
    # Caminhos que passam sem login (webhooks); cada um vale com o que vem depois dele
    public_paths: Optional[list[str]] = Field(default=None, max_length=10)

    @field_validator("name")
    @classmethod
    def _name_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("O nome nao pode ficar em branco")
        return value


class ServiceUpdate(BaseModel):
    """O `slug` nao muda depois de criado: ele e o endereco, e e nele que ficam o certificado e as sessoes do servico."""

    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    upstream_url: Optional[str] = Field(default=None, max_length=300)
    description: Optional[str] = Field(default=None, max_length=300)
    icon: Optional[str] = Field(default=None, pattern=ICON_PATTERN)
    open_in_new_tab: Optional[bool] = None
    enabled: Optional[bool] = None
    public_paths: Optional[list[str]] = Field(default=None, max_length=10)

    @field_validator("name")
    @classmethod
    def _name_not_blank(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return value
        value = value.strip()
        if not value:
            raise ValueError("O nome nao pode ficar em branco")
        return value


class ServiceOut(BaseModel):
    """Visao do administrador: traz o endereco interno."""

    id: int
    name: str
    slug: str
    upstream_url: str
    description: Optional[str] = None
    icon: Optional[str] = None
    open_in_new_tab: bool
    enabled: bool
    public_paths: list[str] = []
    url: Optional[str] = None
    created_at: Optional[datetime] = None


class ServiceOption(BaseModel):
    """O minimo para escolher um servico numa lista de permissoes: sem endereco interno nem caminhos publicos."""

    id: int
    name: str
    slug: str


class ServiceMineOut(BaseModel):
    """Visao de quem usa o servico: nunca traz o endereco interno."""

    id: int
    name: str
    slug: str
    description: Optional[str] = None
    icon: Optional[str] = None
    open_in_new_tab: bool
    url: Optional[str] = None
