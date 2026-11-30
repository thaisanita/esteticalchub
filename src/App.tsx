import { BrowserRouter, Routes, Route, Navigate, Outlet, useSearchParams } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { Euro } from 'lucide-react';
import { Toaster } from 'sonner';
import { supabase } from './supabase';
import { FUNCIONALIDADES_PRO_ATIVAS } from './hooks/usePlano';
import { TRAFEGO_PAGO_ATIVO } from './config/funcionalidades';
import RegistoPagamentoRapido from './components/RegistoPagamentoRapido';
import ConfirmDialogHost from './components/ConfirmDialog';

// Imports das páginas reais dentro da pasta src/pages
import LandingPage from './pages/Landingpage';
import Login from './pages/Login';
import Agenda from './pages/Agenda';
import NovoAgendamento from './pages/NovoAgendamento';
import Procedimentos from './pages/Procedimentos';
import Porcentagem from './pages/Porcentagem';
import Relatorios from './pages/Relatorios';
import Custos from './pages/Custos';
import Clientes from './pages/Clientes';
import Prontuario from './pages/Prontuario';
import Pagamentos from './pages/Pagamentos';
import TrafegoPago from './pages/TrafegoPago';
import Kanban from './pages/Kanban';
import VisaoGeral from './pages/VisaoGeral';
import Planos from './pages/Planos';
import MinhasAgendas from './pages/MinhasAgendas';
import Config from './pages/Config';
import AuthCallback from './pages/AuthCallback';
import ConfirmacaoAtendimento from './pages/ConfirmacaoAtendimento';
import PaginaPublica from './pages/PaginaPublica';
import Termos from './pages/Termos';
import Privacidade from './pages/Privacidade';
import ResetPassword from './pages/ResetPassword';
import OptOut from './pages/OptOut';
import Convite from './pages/Convite';

// Menu lateral das áreas privadas
import NavbarLateral from './components/NavbarLateral';
import TopBar from './components/TopBar';
import BannerInstalarApp from './components/BannerInstalarApp';
import AssistenteIA from './components/AssistenteIA';
import BannerRede from './components/BannerRede';

function RotaLogin({
  autenticado,
  onLogin
}: {
  autenticado: boolean;
  onLogin: () => void
}) {
  const [searchParams] = useSearchParams();
  const modo = searchParams.get('modo');

  if (autenticado && modo !== 'registro') {
    return <Navigate to="/dashboard" replace />;
  }

  return <Login onLogin={onLogin} />;
}

// Layout que envolve todas as páginas privadas com o menu lateral
function LayoutPrivado() {
  const [pagamentoRapidoAberto, setPagamentoRapidoAberto] = useState(false);
  const [menuFixado, setMenuFixado] = useState(
    () => localStorage.getItem('menu_lateral_fixado') === '1'
  );

  const alternarMenuFixado = () => {
    setMenuFixado((prev) => {
      const novo = !prev;
      localStorage.setItem('menu_lateral_fixado', novo ? '1' : '0');
      return novo;
    });
  };

  return (
    <div className="flex min-h-screen bg-background overflow-x-hidden">
      <NavbarLateral fixado={menuFixado} onAlternarFixado={alternarMenuFixado} />
      <main
        className={`min-w-0 flex-1 pb-24 md:pb-8 transition-[margin] duration-200 ${
          menuFixado ? 'md:ml-[260px]' : 'md:ml-[76px]'
        }`}
      >
        <TopBar onPagamentoRapido={() => setPagamentoRapidoAberto(true)} />
        <div className="p-6 sm:p-8">
          <BannerInstalarApp />
          <Outlet />
        </div>
      </main>

      {/* Botão flutuante: registar pagamento rápido de qualquer página (computador).
          No telemóvel fica na barra de cima, para não tapar campos. */}
      <button
        onClick={() => setPagamentoRapidoAberto(true)}
        title="Registar pagamento rápido"
        className="no-print fixed bottom-20 right-5 z-[900] hidden h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary-hover text-primary-foreground shadow-lg shadow-primary/40 transition-transform hover:scale-105 active:scale-95 md:bottom-6 md:right-6 md:flex"
      >
        <Euro size={22} />
      </button>

      <RegistoPagamentoRapido
        open={pagamentoRapidoAberto}
        onOpenChange={setPagamentoRapidoAberto}
        onSuccess={() => setPagamentoRapidoAberto(false)}
      />

      <AssistenteIA />

      <BannerRede />
    </div>
  );
}

export default function App() {
  const [autenticado, setAutenticado] = useState<boolean | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setAutenticado(!!session);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setAutenticado(!!session);
    });

    return () => subscription.unsubscribe();
  }, []);

  if (autenticado === null) return null;

  return (
    <BrowserRouter>
      <Toaster richColors position="top-center" theme="dark" />
      <ConfirmDialogHost />
      <Routes>
        {/* Landing Page na Rota Raiz — redireciona pro dashboard se já estiver logado */}
        <Route
          path="/"
          element={autenticado ? <Navigate to="/dashboard" replace /> : <LandingPage />}
        />

        {/* Rota de Login / Registro */}
        <Route
          path="/login"
          element={
            <RotaLogin
              autenticado={autenticado}
              onLogin={() => setAutenticado(true)}
            />
          }
        />

        {/* Rotas Públicas */}
        <Route path="/confirmacao/:token" element={<ConfirmacaoAtendimento />} />
        <Route path="/p/:slug" element={<PaginaPublica />} />
        <Route path="/termos" element={<Termos />} />
        <Route path="/termos-de-uso" element={<Termos />} />
        <Route path="/privacidade" element={<Privacidade />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/opt-out" element={<OptOut />} />
        <Route path="/convite/:token" element={<Convite />} />
        <Route path="/auth/callback" element={<AuthCallback />} />

        {/* Áreas Privadas do App — todas dentro do LayoutPrivado (menu lateral) */}
        <Route
          element={autenticado ? <LayoutPrivado /> : <Navigate to="/login" replace />}
        >
          {/* Dashboard e Agenda */}
          <Route path="/dashboard" element={<Agenda />} />
          <Route path="/novo-agendamento" element={<NovoAgendamento setAgendamentos={() => {}} />} />

          {/* Páginas do Menu */}
          <Route path="/procedimentos" element={<Procedimentos />} />
          <Route path="/porcentagem" element={<Porcentagem />} />
          <Route path="/relatorios" element={<Relatorios />} />
          <Route path="/custos" element={<Custos />} />
          <Route path="/clientes" element={<Clientes />} />
          <Route path="/prontuario/:clienteId" element={<Prontuario />} />
          <Route path="/pagamentos" element={<Pagamentos />} />
          <Route
            path="/trafego-pago"
            element={TRAFEGO_PAGO_ATIVO ? <TrafegoPago /> : <Navigate to="/dashboard" replace />}
          />
          <Route path="/kanban" element={<Kanban />} />
          <Route path="/visao-geral" element={<VisaoGeral />} />
          <Route
            path="/planos"
            element={FUNCIONALIDADES_PRO_ATIVAS ? <Planos /> : <Navigate to="/dashboard" replace />}
          />
          <Route path="/agendas" element={<MinhasAgendas />} />
          <Route path="/configuracoes" element={<Config />} />
          <Route path="/config" element={<Navigate to="/configuracoes" replace />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}