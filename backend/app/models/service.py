from sqlalchemy import Boolean, CheckConstraint, Column, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func

from app.core.database import Base


class Service(Base):
    """Um servico de fora (n8n, grafana...) que o bihoster protege como portao de entrada. `slug` e o nome do subdominio
    (`slug.app.dominio`); `upstream_url` e o endereco interno para onde o roteador repassa e nunca sai para quem nao e
    administrador. So o administrador da plataforma cadastra, edita e apaga (nao ha permissao delegavel para isso: o
    endereco interno e uma superficie de ataque). `enabled` e `open_in_new_tab` sao nulos nas linhas antigas e valem
    ligado e aba nova. E tabela nova, entao o create_all() cria sozinho."""

    __tablename__ = "services"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    slug = Column(String, nullable=False, unique=True, index=True)
    upstream_url = Column(String, nullable=False)
    description = Column(String, nullable=True)
    icon = Column(String, nullable=True)  # nome de um icone Material Symbols
    open_in_new_tab = Column(Boolean, nullable=True)
    enabled = Column(Boolean, nullable=True)
    # Caminhos que passam sem login (como /webhook do n8n), um por linha. Cada um vale com o que vem depois dele
    # (/webhook libera /webhook/abc). Vazio = nada e publico. Ver core/gateway.py para o rigor com que o caminho e lido.
    public_paths = Column(Text, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ServiceGrant(Base):
    """Uma permissao dada a um grupo ou a uma pessoa num servico so (hoje: acessar). Tabela propria, como connection_grants:
    o motor e o editor de permissoes de hoje nao enxergam estas linhas. Exatamente um entre group_id e user_id. So soma:
    a permissao num servico se junta a geral (quem tem `servico.acessar` geral acessa todos). O grupo Administradores nao
    precisa de linhas. E tabela nova, entao o create_all() cria sozinho."""

    __tablename__ = "service_grants"
    __table_args__ = (
        CheckConstraint(
            "(group_id IS NOT NULL AND user_id IS NULL) OR (group_id IS NULL AND user_id IS NOT NULL)",
            name="ck_service_grant_one_subject",
        ),
        UniqueConstraint("service_id", "group_id", "permission_key", name="uq_service_grant_group"),
        UniqueConstraint("service_id", "user_id", "permission_key", name="uq_service_grant_user"),
        Index("ix_service_grants_group", "group_id"),
        Index("ix_service_grants_user", "user_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    service_id = Column(Integer, ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    permission_key = Column(String, nullable=False)  # ex: "servico.acessar"
