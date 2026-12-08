from sqlalchemy import Boolean, CheckConstraint, Column, DateTime, ForeignKey, Integer, String, func
from sqlalchemy.orm import relationship

from app.core.database import Base


class Tv(Base):
    """Uma TV cadastrada no Modo TV: tem a propria lista de itens, o link secreto e o codigo de acesso.

    `link_secret` era a URL que a TV abria; desde a pagina fixa /painel ela nao e mais usada nem mostrada (a coluna
    fica so porque tirar coluna do SQLite e arriscado). `code_secret` nunca sai do servidor: dele sai o codigo de 6 digitos que
    muda com o tempo e que a TV precisa digitar ao conectar (ver core/tv.py). A conexao da TV e um token assinado;
    `sessions_revoked_at` corta todos os tokens emitidos antes dele (desconectar a TV ou trocar o link).
    `session_hours` vazio = a TV fica conectada para sempre. E tabela nova, entao o create_all() cria sozinho."""

    __tablename__ = "tvs"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    link_secret = Column(String, nullable=False, unique=True, index=True)
    code_secret = Column(String, nullable=False)
    session_hours = Column(Integer, nullable=True)
    # De quantos em quantos minutos a TV atualiza os dados dos relatorios (vazio = nao atualiza sozinha)
    refresh_minutes = Column(Integer, nullable=True)
    sessions_revoked_at = Column(DateTime(timezone=True), nullable=True)
    last_seen_at = Column(DateTime(timezone=True), nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    items = relationship("TvItem", order_by="TvItem.position", cascade="all, delete-orphan", back_populates="tv")
    devices = relationship("TvDevice", order_by="TvDevice.connected_at", cascade="all, delete-orphan", back_populates="tv")


class TvDevice(Base):
    """Um aparelho conectado a uma TV (cada vez que alguem digita o codigo em /painel nasce um). O token do aparelho
    leva o `device_id`; apagar a linha desconecta so esse aparelho. `last_seen_at` vem do sinal que o aparelho manda
    a cada minuto: e dele que sai "em exibicao agora". Tabela nova, entao o create_all() cria sozinho."""

    __tablename__ = "tv_devices"

    id = Column(Integer, primary_key=True, index=True)
    tv_id = Column(Integer, ForeignKey("tvs.id", ondelete="CASCADE"), nullable=False, index=True)
    device_id = Column(String, nullable=False, unique=True, index=True)
    label = Column(String, nullable=False, default="")
    connected_at = Column(DateTime(timezone=True), server_default=func.now())
    last_seen_at = Column(DateTime(timezone=True), nullable=True)
    # O item que o aparelho mostrava no ultimo sinal (sem chave estrangeira: o item pode ser apagado ao editar a lista).
    # Coluna nova e nullable: o ensure_schema_up_to_date() a cria em instalacao que ja roda.
    current_item_id = Column(Integer, nullable=True)
    # Se o video que mantem a TV acordada esta tocando no aparelho: "playing" ou "blocked" (a TV recusou). Nulo = o aparelho
    # nao informou (versao antiga do painel). Coluna nova e nullable (regra 1 do projeto).
    keep_awake = Column(String, nullable=True)

    tv = relationship("Tv", back_populates="devices")


class TvItem(Base):
    """Um item da lista da TV: uma pagina de um relatorio, uma imagem ou um video do YouTube, cada um com o seu tempo."""

    __tablename__ = "tv_items"

    id = Column(Integer, primary_key=True, index=True)
    tv_id = Column(Integer, ForeignKey("tvs.id", ondelete="CASCADE"), nullable=False, index=True)
    position = Column(Integer, nullable=False, default=0)
    kind = Column(String, nullable=False)  # "report_page", "image" ou "youtube"
    seconds = Column(Integer, nullable=False, default=15)
    report_id = Column(Integer, ForeignKey("reports.id", ondelete="CASCADE"), nullable=True)
    page_name = Column(String, nullable=True)
    image_url = Column(String, nullable=True)
    video_id = Column(String, nullable=True)
    sound = Column(Boolean, nullable=False, default=False)
    # Relatorio com RLS na TV (v1.55.0): a funcao de seguranca escolhida por quem montou a lista e quem a escolheu. A pessoa
    # precisa ter a funcao e e conferida de novo na hora de passar. Nulos = relatorio sem RLS (o caminho de sempre).
    rls_role = Column(String, nullable=True)
    rls_role_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Como a pagina de relatorio aparece na TV (v1.57.1): "image" = a ultima imagem baixada do Power BI, "live" = o relatorio
    # ao vivo. Nulo = "live" (itens de antes da v1.57.1 nao mudam sozinhos). Os campos `image_*` so valem no modo "image":
    # `image_file` e o nome do PNG em DATA_DIR/tv-shots (nunca em /static, a imagem pode ter dado de beneficiario),
    # `image_source_refresh` e o fim da atualizacao do modelo no Power BI de onde a imagem saiu (para saber se ha uma nova),
    # `image_error` e o ultimo motivo de falha (a imagem anterior continua valendo) e `image_checked_at` a ultima tentativa.
    display_mode = Column(String, nullable=True)
    image_file = Column(String, nullable=True)
    image_updated_at = Column(DateTime(timezone=True), nullable=True)
    image_source_refresh = Column(String, nullable=True)
    image_error = Column(String, nullable=True)
    image_checked_at = Column(DateTime(timezone=True), nullable=True)

    tv = relationship("Tv", back_populates="items")


class TvGrant(Base):
    """Quem pode ver (e utilizar) ou modificar uma TV: uma pessoa ou um grupo, nunca os dois. "modificar" inclui "ver"."""

    __tablename__ = "tv_grants"
    __table_args__ = (
        CheckConstraint(
            "(group_id IS NOT NULL AND user_id IS NULL) OR (group_id IS NULL AND user_id IS NOT NULL)",
            name="ck_tv_grant_one_subject",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    tv_id = Column(Integer, ForeignKey("tvs.id", ondelete="CASCADE"), nullable=False, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    level = Column(String, nullable=False)  # "ver" ou "modificar"
