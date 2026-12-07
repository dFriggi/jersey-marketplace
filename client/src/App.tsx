import { Route, Routes } from "react-router";
import { RequireLogin } from "./auth/RequireLogin";
import { RequireRole } from "./auth/RequireRole";
import { Layout } from "./components/Layout";
import { CollectionPage } from "./pages/CollectionPage";
import { DealPage } from "./pages/DealPage";
import { DealsPage } from "./pages/DealsPage";
import { LoginPage } from "./pages/LoginPage";
import { MediationPage } from "./pages/MediationPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ProfilePage } from "./pages/ProfilePage";
import { ProposalsPage } from "./pages/ProposalsPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ShirtPage } from "./pages/ShirtPage";
import { ShowcasePage } from "./pages/ShowcasePage";
import { TradeShowcasePage } from "./pages/TradeShowcasePage";
import { WalletPage } from "./pages/WalletPage";

// mapa de páginas do site; cada tela fica no próprio arquivo em pages/
export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {/* públicas */}
        <Route index element={<ShowcasePage />} />
        <Route path="trocas" element={<TradeShowcasePage />} />
        <Route path="camisas/:id" element={<ShirtPage />} />
        <Route path="usuarios/:id" element={<ProfilePage />} />
        <Route path="entrar" element={<LoginPage />} />
        <Route path="cadastro" element={<RegisterPage />} />

        {/* com login */}
        <Route
          path="acervo"
          element={
            <RequireLogin>
              <CollectionPage />
            </RequireLogin>
          }
        />
        <Route
          path="carteira"
          element={
            <RequireLogin>
              <WalletPage />
            </RequireLogin>
          }
        />
        <Route
          path="propostas"
          element={
            <RequireLogin>
              <ProposalsPage />
            </RequireLogin>
          }
        />
        <Route
          path="negocios"
          element={
            <RequireLogin>
              <DealsPage />
            </RequireLogin>
          }
        />
        <Route
          path="negocios/:id"
          element={
            <RequireLogin>
              <DealPage />
            </RequireLogin>
          }
        />

        {/* só o mediador */}
        <Route
          path="mediacao"
          element={
            <RequireRole role="MEDIATOR">
              <MediationPage />
            </RequireRole>
          }
        />

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
