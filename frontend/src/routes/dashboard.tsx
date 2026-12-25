import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  FileText,
  Users,
  HardHat,
  Package,
  Receipt,
  Bell,
  X,
  LogOut,
  Plus,
  ShieldCheck,
  Menu,
  User as UserIcon,
  Settings,
  AlertCircle,
  Mail,
  Cpu,
  Wrench,
  Building2,
  BookOpen,
} from "lucide-react";
import { fetchServerSession, logoutUser, resendVerificationEmail, UserSession } from "@/lib/auth";
import { toast } from "sonner";
import { ProfileSettings } from "@/components/dashboard/ProfileSettings";
import { CompanySettings } from "@/components/dashboard/CompanySettings";
import { ReportsView } from "@/components/dashboard/ReportsView";
import { DashboardAnalyticsView } from "@/components/dashboard/DashboardAnalyticsView";
import { PdfPreviewModal } from "@/components/dashboard/PdfPreviewModal";
import { ProductTour } from "@/components/dashboard/ProductTour";
import { TeamManagementView } from "@/components/dashboard/TeamManagementView";
import { CustomersView } from "@/components/dashboard/CustomersView";
import { AssetsView } from "@/components/dashboard/AssetsView";
import { InterventionsView } from "@/components/dashboard/InterventionsView";
import { MaterialsView } from "@/components/dashboard/MaterialsView";
import { Intervention } from "@/lib/api/interventions";
import { BaseGridLogo } from "@/components/common/BaseGridLogo";
import { shouldCheckCompanySetup } from "@/lib/dashboard-routing";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const Route = createFileRoute("/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard · BaseGrid" },
      { name: "description", content: "Gestisci rapportini, cantieri e clienti dal tuo studio." },
    ],
  }),
  component: Dashboard,
});

const VIEW_TITLES: Record<string, string> = {
  dashboard: "Dashboard & Analytics",
  reports: "Archivio Rapportini",
  interventions: "Gestione Interventi",
  customers: "Clienti & Cantieri",
  assets: "Impianti & Asset",
  materials: "Materiali",
  team: "Collaboratori & Team",
  company_settings: "Impostazioni Aziendali",
  profile: "Profilo Utente",
};

function Dashboard() {
  const [activeView, setActiveView] = useState("dashboard");
  const [previewPdfId, setPreviewPdfId] = useState<string | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [currentUser, setUser] = useState<UserSession | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [selectedInterventionForReport, setSelectedInterventionForReport] =
    useState<Intervention | null>(null);
  const navigate = useNavigate();

  const handleCreateReportFromIntervention = (intervention: Intervention) => {
    setSelectedInterventionForReport(intervention);
    setActiveView("reports");
  };

  useEffect(() => {
    async function initSession() {
      const sessionUser = await fetchServerSession();
      if (sessionUser) {
        if (shouldCheckCompanySetup(sessionUser.platformRole)) {
          try {
            const settingsResponse = await fetch("/api/v1/company/settings?include_logo=false", {
              credentials: "include",
              headers: { Accept: "application/json" },
            });
            if (settingsResponse.ok) {
              const companySettings = await settingsResponse.json();
              // Keep the guided setup active until every required onboarding
              // field is complete, not merely the company name and address.
              if (companySettings.setup_complete !== true) {
                navigate({ to: "/onboarding" });
                return;
              }
            }
          } catch {
            // The API guard remains authoritative; a transient read failure must not mark setup complete.
          }
        }
        setUser(sessionUser);
      } else {
        toast.error("Sessione non valida o scaduta. Effettua l'accesso.");
        navigate({ to: "/" });
      }
      setLoadingUser(false);
    }
    initSession();
  }, [navigate]);

  const currentUserId = currentUser?.id;

  useEffect(() => {
    if (!currentUserId) return;
    const storageKey = `basegrid:product-tour:${currentUserId}`;
    try {
      const launchRequested = sessionStorage.getItem("basegrid:launch-tour") === currentUserId;
      if (launchRequested) sessionStorage.removeItem("basegrid:launch-tour");
      if (launchRequested && localStorage.getItem(storageKey) !== "completed") {
        setTourOpen(true);
      }
    } catch {
      // The tour remains available from the header if browser storage is disabled.
    }
  }, [currentUserId]);

  const handleCloseTour = () => {
    if (currentUserId) {
      try {
        localStorage.setItem(`basegrid:product-tour:${currentUserId}`, "completed");
      } catch {
        // The guide can still be dismissed when browser storage is unavailable.
      }
    }
    setTourOpen(false);
  };

  const handleSessionInvalidated = () => {
    setUser(null);
    navigate({ to: "/" });
  };

  const handleLogout = async () => {
    const loggedOut = await logoutUser();
    if (!loggedOut) {
      toast.error(
        "Il server non ha confermato il logout. La sessione potrebbe essere ancora attiva.",
      );
      return;
    }
    toast.info("Sessione terminata. Arrivederci!");
    navigate({ to: "/" });
  };

  const handleResendEmail = async () => {
    if (!currentUser?.email) return;
    setResendingVerification(true);
    try {
      const res = await resendVerificationEmail(currentUser.email);
      if (res.success) {
        toast.success(res.message);
      } else {
        toast.error(res.error || "Impossibile inviare l'email di verifica.");
      }
    } finally {
      setResendingVerification(false);
    }
  };

  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[#090D16] flex items-center justify-center text-white">
        <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-primary" />
      </div>
    );
  }

  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase();
  };

  const NavContent = () => (
    <>
      <div className="h-16 flex items-center gap-2 px-5 border-b border-white/5 shrink-0">
        <BaseGridLogo textClassName="text-sm font-semibold text-white tracking-tight" />
        <button
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden ml-auto text-white/70 hover:text-white p-1"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="p-3">
        <div className="w-full rounded-lg px-3 py-2.5 bg-white/5 border border-white/10">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-white">
              {getInitials(currentUser.fullName)}
            </span>
            <div className="text-left min-w-0 flex-1">
              <div className="text-xs font-medium text-white truncate flex items-center gap-1">
                {currentUser.fullName}
                {(currentUser.role === "superadmin" || currentUser.role === "admin") && (
                  <ShieldCheck className="h-3 w-3 text-emerald-400 shrink-0" />
                )}
              </div>
              <div className="text-[10px] text-white/60 truncate">{currentUser.email}</div>
            </div>
          </div>
        </div>
      </div>
      <nav className="flex-1 px-3 space-y-1 text-sm overflow-y-auto">
        {/* SEZIONE 1: DASHBOARD */}
        <button
          onClick={() => {
            setActiveView("dashboard");
            setSidebarOpen(false);
          }}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all ${
            activeView === "dashboard"
              ? "bg-primary text-white shadow-lg shadow-primary/25 font-semibold"
              : "text-white/70 hover:text-white hover:bg-white/5"
          }`}
        >
          <LayoutDashboard className="h-4 w-4" />
          <span>Dashboard</span>
        </button>

        {currentUser.role !== "cliente" && (
          <>
            {/* SEZIONE 2: RAPPORTINI (Diretta senza sottocategorie) */}
            <button
              onClick={() => {
                setActiveView("reports");
                setSidebarOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all ${
                activeView === "reports"
                  ? "bg-primary text-white shadow-lg shadow-primary/25 font-semibold"
                  : "text-white/70 hover:text-white hover:bg-white/5"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <FileText className="h-4 w-4" />
                <span>Rapportini</span>
              </div>
            </button>
            <button
              onClick={() => {
                setActiveView("interventions");
                setSidebarOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all ${
                activeView === "interventions"
                  ? "bg-primary text-white shadow-lg shadow-primary/25 font-semibold"
                  : "text-white/70 hover:text-white hover:bg-white/5"
              }`}
            >
              <Wrench className="h-4 w-4" />
              <span>Interventi</span>
            </button>

            <button
              onClick={() => {
                setActiveView("customers");
                setSidebarOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all ${
                activeView === "customers"
                  ? "bg-primary text-white shadow-lg shadow-primary/25 font-semibold"
                  : "text-white/70 hover:text-white hover:bg-white/5"
              }`}
            >
              <Building2 className="h-4 w-4" />
              <span>Clienti & Sedi</span>
            </button>

            <button
              onClick={() => {
                setActiveView("assets");
                setSidebarOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all ${
                activeView === "assets"
                  ? "bg-primary text-white shadow-lg shadow-primary/25 font-semibold"
                  : "text-white/70 hover:text-white hover:bg-white/5"
              }`}
            >
              <Cpu className="h-4 w-4" />
              <span>Impianti & Asset</span>
            </button>
          </>
        )}

        {(currentUser.role === "admin" ||
          currentUser.role === "superadmin" ||
          currentUser.role === "owner") && (
          <button
            onClick={() => {
              setActiveView("team");
              setSidebarOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all ${
              activeView === "team"
                ? "bg-primary text-white shadow-lg shadow-primary/25 font-semibold"
                : "text-white/70 hover:text-white hover:bg-white/5"
            }`}
          >
            <Users className="h-4 w-4" />
            <span>Collaboratori</span>
          </button>
        )}

        {currentUser.role !== "cliente" && (
          <button
            onClick={() => {
              setActiveView("materials");
              setSidebarOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all ${
              activeView === "materials"
                ? "bg-primary text-white shadow-lg shadow-primary/25 font-semibold"
                : "text-white/70 hover:text-white hover:bg-white/5"
            }`}
          >
            <Package className="h-4 w-4" />
            <span>Materiali</span>
          </button>
        )}

        {(currentUser.role === "admin" ||
          currentUser.role === "superadmin" ||
          currentUser.role === "owner") && (
          <button
            onClick={() => {
              setActiveView("company_settings");
              setSidebarOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all ${
              activeView === "company_settings"
                ? "bg-white/10 text-white font-semibold"
                : "text-white/70 hover:text-white hover:bg-white/5"
            }`}
          >
            <Settings className="h-4 w-4" />
            <span>Impostazioni Aziendali</span>
          </button>
        )}

        <Link
          to="/billing"
          onClick={() => setSidebarOpen(false)}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-white/70 hover:text-white hover:bg-white/5 transition-colors"
        >
          <Receipt className="h-4 w-4" />
          <span>Fatturazione & Abbonamento</span>
        </Link>

        {currentUser.platformRole === "ceo" && (
          <div className="pt-3 mt-3 border-t border-white/10 space-y-1">
            <div className="px-3 text-[10px] uppercase font-bold text-emerald-400 tracking-wider">
              Platform CEO
            </div>
            <Link
              to="/admin/super-dashboard"
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-emerald-300 hover:bg-emerald-500/10 transition"
            >
              <ShieldCheck className="h-4 w-4 text-emerald-400" /> Control Panel
            </Link>
          </div>
        )}
      </nav>
      <div className="p-3 border-t border-white/5 shrink-0">
        <button
          onClick={handleLogout}
          className="w-full flex items-center gap-2 text-xs text-white/60 hover:text-white px-3 py-2 rounded-lg hover:bg-white/5 transition"
        >
          <LogOut className="h-3.5 w-3.5" /> Esci
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#090D16] text-white flex">
      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-[#090D16] transition-transform duration-300 ease-in-out lg:w-64 lg:static lg:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}
      >
        <NavContent />
      </aside>

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Topbar */}
        <header className="h-16 border-b border-white/10 bg-[#090D16]/90 backdrop-blur-md flex items-center px-4 sm:px-8 gap-3 sticky top-0 z-30 shrink-0 text-white">
          <button
            onClick={() => setSidebarOpen(true)}
            className="lg:hidden grid h-9 w-9 place-items-center rounded-lg hover:bg-white/10 text-white/70 hover:text-white transition shrink-0"
            title="Apri menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <span className="font-semibold text-sm text-white">
              {VIEW_TITLES[activeView] || "Dashboard"}
            </span>
          </div>

          <div className="ml-auto flex items-center gap-2 shrink-0">
            <button
              type="button"
              aria-label="Apri guida BaseGrid"
              title="Apri guida BaseGrid"
              onClick={() => setTourOpen(true)}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/10 px-2.5 text-xs font-medium text-white/70 transition hover:bg-white/10 hover:text-white sm:px-3"
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Guida</span>
            </button>
            <Link
              to="/guida"
              aria-label="Apri il manuale operativo completo"
              title="Manuale operativo completo"
              className="inline-flex h-9 items-center justify-center rounded-lg border border-white/10 px-2.5 text-xs font-medium text-white/70 transition hover:bg-white/10 hover:text-white sm:px-3"
            >
              Manuale
            </Link>
            <button
              aria-label="Notifiche"
              onClick={() => toast.info("Nessuna nuova notifica.")}
              className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/10 text-white/70 hover:text-white transition"
            >
              <Bell className="h-4 w-4" />
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-2 hover:bg-white/10 p-1 rounded-full outline-none transition">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-primary/20 text-xs font-bold text-primary border border-primary/30">
                    {getInitials(currentUser.fullName)}
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-56 bg-[#0f172a] border-white/10 text-white"
              >
                <DropdownMenuLabel>
                  <div className="flex flex-col space-y-1">
                    <p className="text-sm font-medium leading-none text-white">
                      {currentUser.fullName}
                    </p>
                    <p className="text-xs leading-none text-white/50">{currentUser.email}</p>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator className="bg-white/10" />
                <DropdownMenuItem
                  className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white/80 focus:text-white"
                  onClick={() => setActiveView("profile")}
                >
                  <UserIcon className="mr-2 h-4 w-4" />
                  <span>Profilo</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white/80 focus:text-white"
                  onClick={() => setActiveView("profile")}
                >
                  <Settings className="mr-2 h-4 w-4" />
                  <span>Impostazioni</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-white/10" />
                <DropdownMenuItem
                  className="cursor-pointer text-rose-400 hover:bg-rose-500/10 focus:bg-rose-500/10 focus:text-rose-300"
                  onClick={handleLogout}
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>Esci</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {currentUser.role !== "technician" && currentUser.role !== "cliente" && (
              <Link
                to="/wizard"
                aria-label="Nuovo rapportino"
                className="h-9 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary/90 active:scale-95 transition btn-glow inline-flex items-center justify-center gap-1.5 w-9 sm:w-auto sm:px-4"
              >
                <Plus className="h-4 w-4 sm:hidden" />
                <span className="hidden sm:inline">Nuovo rapportino</span>
              </Link>
            )}
          </div>
        </header>

        <main
          className={`flex-1 p-4 sm:p-8 space-y-6 overflow-x-hidden ${activeView === "dashboard" ? "bg-[#090D16]" : "bg-[#090D16]"}`}
        >
          {currentUser.emailConfirmed === false && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-in fade-in duration-300">
              <div className="flex items-center gap-3">
                <AlertCircle className="h-5 w-5 text-amber-400 shrink-0" />
                <div>
                  <p className="text-sm font-medium text-amber-200">
                    Il tuo indirizzo email non è ancora stato verificato.
                  </p>
                  <p className="text-xs text-amber-300/70">
                    Controlla la tua casella di posta ({currentUser.email}) e clicca sul link di
                    conferma.
                  </p>
                </div>
              </div>
              <button
                onClick={handleResendEmail}
                disabled={resendingVerification}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-medium transition disabled:opacity-50 shrink-0"
              >
                <Mail className="h-3.5 w-3.5" />
                {resendingVerification ? "Invio in corso..." : "Invia di nuovo email"}
              </button>
            </div>
          )}

          {activeView === "dashboard" && (
            <DashboardAnalyticsView
              currentUser={currentUser}
              onNavigateToWizard={() => navigate({ to: "/wizard" })}
              onNavigateToReports={() => setActiveView("reports")}
              onOpenPdf={(reportId) => setPreviewPdfId(reportId)}
            />
          )}
          {activeView === "profile" && (
            <ProfileSettings
              currentUser={currentUser}
              onUpdate={setUser}
              onSessionInvalidated={handleSessionInvalidated}
              onClose={() => setActiveView("dashboard")}
            />
          )}
          {activeView === "company_settings" && <CompanySettings />}
          {activeView === "reports" && (
            <ReportsView
              currentUser={currentUser}
              initialIntervention={selectedInterventionForReport}
              onClearInitialIntervention={() => setSelectedInterventionForReport(null)}
            />
          )}
          {activeView === "team" && <TeamManagementView currentUser={currentUser} />}
          {activeView === "customers" && <CustomersView />}
          {activeView === "assets" && <AssetsView currentUser={currentUser} />}
          {activeView === "materials" && (
            <MaterialsView
              currentUser={currentUser}
              onOpenReports={() => setActiveView("reports")}
            />
          )}
          {activeView === "interventions" && (
            <InterventionsView
              currentUser={currentUser}
              onCreateReport={handleCreateReportFromIntervention}
            />
          )}
        </main>
      </div>

      <ProductTour open={tourOpen} onClose={handleCloseTour} onNavigate={setActiveView} />
      {previewPdfId && (
        <PdfPreviewModal reportId={previewPdfId} onClose={() => setPreviewPdfId(null)} />
      )}
    </div>
  );
}
