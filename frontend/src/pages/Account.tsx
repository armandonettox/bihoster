import AccountTab from "./settings/AccountTab";
import PageTitle from "../components/PageTitle";

/** Pagina propria da conta da pessoa (nome e senha), separada das configuracoes de administracao. */
export default function Account() {
  return (
    <div className="settings-page">
      <div className="settings-header">
        <PageTitle icon="manage_accounts">Minha conta</PageTitle>
        <p>Gerencie o seu nome e a sua senha.</p>
      </div>
      <AccountTab />
    </div>
  );
}
