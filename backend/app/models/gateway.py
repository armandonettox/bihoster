from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, func

from app.core.database import Base


class GatewayCode(Base):
    """Codigo de uso unico que leva a pessoa do bihoster para um servico. Nasce em POST /gateway/authorize (a pessoa ja esta
    logada), vale poucos segundos e so uma vez, e so e aceito no endereco do servico para o qual foi emitido e por quem
    guarda o cookie de `state` daquele navegador (defesa contra login forcado). Guarda so o hash do codigo e do state.
    O caminho de destino fica aqui, e nao na URL, para ninguem poder troca-lo. E tabela nova, entao o create_all() cria."""

    __tablename__ = "gateway_codes"

    id = Column(Integer, primary_key=True, index=True)
    code_hash = Column(String, nullable=False, unique=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    service_id = Column(Integer, ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True)
    state_hash = Column(String, nullable=False)
    next_path = Column(String, nullable=False, default="/")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)


class GatewaySession(Base):
    """Sessao de uma pessoa num servico. O cookie guarda um valor aleatorio e aqui fica so o hash, entao um vazamento do banco
    nao da sessao a ninguem. Vale so naquele servico (o cookie e do subdominio dele) e ate `expires_at`; `revoked_at`
    corta antes (logout, servico desligado ou apagado). `pv` e a impressao da senha na hora da emissao: trocar a senha
    derruba a sessao, como no login do portal. E tabela nova, entao o create_all() cria."""

    __tablename__ = "gateway_sessions"

    id = Column(Integer, primary_key=True, index=True)
    token_hash = Column(String, nullable=False, unique=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    service_id = Column(Integer, ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True)
    pv = Column(String, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)
    revoked_at = Column(DateTime(timezone=True), nullable=True)
