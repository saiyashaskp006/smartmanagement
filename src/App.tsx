import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  Clock3,
  Command,
  FileText,
  Fingerprint,
  HeartPulse,
  Home,
  KeyRound,
  LockKeyhole,
  Mail,
  Menu,
  MoreHorizontal,
  Plus,
  Printer,
  QrCode,
  Radio,
  Search,
  ShieldCheck,
  Smartphone,
  Thermometer,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Alert as AlertRecord, Bootstrap, Cage, ComplianceLog, Protocol, Room, Staff } from "./types";

type View = "overview" | "daily-logs" | "cages" | "protocols" | "alerts" | "guidelines";
type QuickLogKind = "Room Environment" | "Cage Observation" | "Mortality / Transfer";
type Session = { token: string; staff: Staff };
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
type ToastState = { message: string; kind: "success" | "error" } | null;

const viewLabels: Record<View, string> = {
  overview: "Overview",
  "daily-logs": "Daily logs",
  cages: "Colony & cages",
  protocols: "Protocols",
  alerts: "Alert outbox",
  guidelines: "Care guidelines",
};

const navItems = [
  { view: "overview" as View, icon: Home, label: "Overview" },
  { view: "daily-logs" as View, icon: ClipboardCheck, label: "Daily logs" },
  { view: "cages" as View, icon: HeartPulse, label: "Colony & cages" },
  { view: "protocols" as View, icon: FileText, label: "Protocols" },
  { view: "alerts" as View, icon: Bell, label: "Alert outbox" },
  { view: "guidelines" as View, icon: ShieldCheck, label: "Care guidelines" },
];

function initialView(): View {
  const search = new URLSearchParams(window.location.search);
  const requested = search.get("view");
  if (requested && requested in viewLabels) return requested as View;
  if (window.location.pathname === "/daily-logs") return "daily-logs";
  return "overview";
}

function formatTime(date: string | Date) {
  return new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" }).format(new Date(date));
}

function formatDate(date: string | Date) {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(new Date(date));
}

function downloadLogsCsv(logs: ComplianceLog[]) {
  if (logs.length === 0) throw new Error("There are no logs to export yet.");
  const columns = ["Category", "Target", "Details", "Recorded at", "Staff name", "Staff role", "Staff badge"];
  const quote = (value: string) => {
    const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const rows = logs.map((log) => [
    log.category,
    log.targetLabel,
    log.details,
    new Date(log.recordedAt).toISOString(),
    log.staff?.name ?? "",
    log.staff?.role ?? "",
    log.staff?.badgeId ?? "",
  ]);
  const csv = [columns, ...rows].map((row) => row.map((value) => quote(String(value))).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `vivacomply-logs-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function daysUntil(date: string) {
  return Math.ceil((new Date(date).getTime() - Date.now()) / 86_400_000);
}

function initials(name: string) {
  return name.split(/\s+/).slice(-2).map((part) => part[0]).join("").toUpperCase();
}

async function request<T>(url: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, { ...options, headers });
  const body = await response.json().catch(() => ({})) as { error?: string } & T;
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
  return body;
}

function App() {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [activeView, setActiveView] = useState<View>(initialView);
  const [session, setSession] = useState<Session | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [commandIndex, setCommandIndex] = useState(0);
  const [staffOpen, setStaffOpen] = useState(false);
  const [quickScanOpen, setQuickScanOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const commandInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setData(await request<Bootstrap>("/api/bootstrap"));
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : "Could not load facility data.", kind: "error" });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleKeys = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(true);
      }
      if (event.key === "Escape") {
        setCommandOpen(false);
        setQuickScanOpen(false);
        setStaffOpen(false);
        setQrOpen(false);
        setInstallGuideOpen(false);
      }
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("beforeinstallprompt", handleInstall);
    window.addEventListener("keydown", handleKeys);
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
        console.error("Service worker registration failed:", error);
      });
    }
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("beforeinstallprompt", handleInstall);
      window.removeEventListener("keydown", handleKeys);
    };
  }, []);

  useEffect(() => {
    if (toast === null) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (commandOpen) {
      setCommandQuery("");
      setCommandIndex(0);
      window.setTimeout(() => commandInput.current?.focus(), 0);
    }
  }, [commandOpen]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("room") || params.get("cage")) setActiveView("daily-logs");
    const onPopState = () => setActiveView(initialView());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((view: View, keepDeepLink = false) => {
    setActiveView(view);
    setMobileMenuOpen(false);
    if (!keepDeepLink) {
      const params = new URLSearchParams();
      if (view !== "overview") params.set("view", view);
      const suffix = params.toString();
      window.history.pushState({}, "", suffix ? `/?${suffix}` : "/");
    }
  }, []);

  const showToast = useCallback((message: string, kind: "success" | "error" = "success") => setToast({ message, kind }), []);
  const unreadAlerts = data?.alerts.filter((alert) => !alert.acknowledged).length ?? 0;
  const setStaffSession = (newSession: Session) => {
    setSession(newSession);
    setStaffOpen(false);
    showToast(`Welcome, ${newSession.staff.name.split(" ")[0]}.`);
  };

  const commandItems = useMemo(() => {
    const items: { label: string; hint: string; action: () => void }[] = [
      { label: "Open overview", hint: "Page", action: () => navigate("overview") },
      { label: "Log room environment", hint: "Quick action", action: () => navigate("daily-logs") },
      { label: "Open colony & cages", hint: "Page", action: () => navigate("cages") },
      { label: "Open alert outbox", hint: "Page", action: () => navigate("alerts") },
      { label: "Open care guidelines", hint: "Page", action: () => navigate("guidelines") },
      { label: "Print QR labels", hint: "Quick action", action: () => setQrOpen(true) },
      { label: "Quick scan / code jump", hint: "Quick action", action: () => setQuickScanOpen(true) },
      { label: "Switch staff / lock tablet", hint: "Shared tablet", action: () => setStaffOpen(true) },
      { label: "Open phone alert settings", hint: "Notifications", action: () => navigate("alerts") },
      { label: "Export CCSEA CSV", hint: "Export", action: () => {
        if (!session) {
          setStaffOpen(true);
          showToast("Verify your badge to export the facility audit trail.", "error");
          return;
        }
        void request<{ logs: ComplianceLog[] }>("/api/logs/export", {}, session.token)
          .then(({ logs }) => {
            downloadLogsCsv(logs);
            showToast(`${logs.length} compliance entries exported as CSV.`);
          })
          .catch((error: unknown) => showToast(error instanceof Error ? error.message : "Could not export compliance logs.", "error"));
      } },
      ...((data?.protocols ?? []).map((protocol) => ({
        label: `Inspect ${protocol.code} · ${protocol.title}`,
        hint: "Protocol",
        action: () => navigate("protocols"),
      }))),
      ...((data?.cages ?? []).map((cage) => ({
        label: `Open cage ${cage.code}`,
        hint: "Cage",
        action: () => navigate("cages"),
      }))),
    ];
    const query = commandQuery.trim().toLowerCase();
    return query ? items.filter((item) => item.label.toLowerCase().includes(query) || item.hint.toLowerCase().includes(query)) : items;
  }, [commandQuery, data, navigate, session]);

  const runCommand = (index: number) => {
    const item = commandItems[index];
    if (!item) return;
    setCommandOpen(false);
    item.action();
  };

  const onCommandKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setCommandIndex((index) => Math.min(index + 1, commandItems.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCommandIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      runCommand(commandIndex);
    }
  };

  const openInstall = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
      return;
    }
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIos || !window.matchMedia("(display-mode: standalone)").matches) setInstallGuideOpen(true);
  };

  const acknowledge = async (alert: AlertRecord) => {
    if (!session) {
      setStaffOpen(true);
      showToast("Switch staff before acknowledging an alert.", "error");
      return;
    }
    try {
      await request(`/api/alerts/${alert.id}/acknowledge`, { method: "POST" }, session.token);
      setRefreshKey((key) => key + 1);
      showToast("Alert acknowledged and audit logged.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not acknowledge alert.", "error");
    }
  };

  return (
    <div className="app-shell">
      {!isOnline && <div className="offline-banner"><WifiOff size={15} /> Offline · cached app available; new logs and alerts need a connection.</div>}
      <aside className={`sidebar ${mobileMenuOpen ? "sidebar-open" : ""}`}>
        <div className="brand-lockup">
          <div className="brand-mark"><Activity size={21} strokeWidth={2.5} /></div>
          <div><strong>VivaComply</strong><span>ANIMAL FACILITY</span></div>
          <button className="icon-button mobile-close" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)}><X size={18} /></button>
        </div>
        <div className="facility-switcher">
          <div className="facility-emblem">VC</div>
          <div className="facility-name"><span>Facility workspace</span><strong>North Campus Lab</strong></div>
          <ChevronDown size={15} />
        </div>
        <p className="nav-caption">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          {navItems.map(({ view, icon: Icon, label }) => (
            <button key={view} className={`nav-item ${activeView === view ? "active" : ""}`} onClick={() => navigate(view)}>
              <Icon size={18} strokeWidth={1.9} /><span>{label}</span>
              {view === "alerts" && unreadAlerts > 0 && <span className="nav-count">{unreadAlerts}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="secure-note"><ShieldCheck size={16} /><span>Audit-ready workspace<br /><small>All activity is traceable</small></span></div>
          <button className="sidebar-help" onClick={() => navigate("guidelines")}><CircleHelp size={17} /> Help & guidelines <ArrowUpRight size={14} /></button>
          <div className="sidebar-version">VivaComply <span>v1.0</span></div>
        </div>
      </aside>
      {mobileMenuOpen && <button className="mobile-backdrop" aria-label="Close menu" onClick={() => setMobileMenuOpen(false)} />}

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-leading">
            <button className="icon-button mobile-menu-trigger" aria-label="Open navigation" onClick={() => setMobileMenuOpen(true)}><Menu size={20} /></button>
            <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{viewLabels[activeView]}</strong></div>
          </div>
          <div className="topbar-actions">
            <button className="command-trigger" onClick={() => setCommandOpen(true)} aria-label="Search commands">
              <Search size={16} /><span>Search anything...</span><kbd><Command size={11} /> K</kbd>
            </button>
            <button className="icon-button topbar-bell" aria-label={`Alerts, ${unreadAlerts} unread`} onClick={() => navigate("alerts")}>
              <Bell size={18} />{unreadAlerts > 0 && <i />}
            </button>
            <button className="install-button" onClick={() => void openInstall()}><Smartphone size={16} /><span>Install app</span></button>
            <button className="staff-chip" onClick={() => setStaffOpen(true)} aria-label="Switch staff or lock tablet">
              {session ? <span className="avatar">{initials(session.staff.name)}</span> : <span className="avatar avatar-guest"><Fingerprint size={16} /></span>}
              <span className="staff-chip-text"><strong>{session?.staff.name ?? "Preview mode"}</strong><small>{session?.staff.role ?? "Tap to verify badge"}</small></span>
              <ChevronDown size={14} />
            </button>
          </div>
        </header>

        <div className="page-scroll">
          {activeView === "overview" && <Overview data={data} onNavigate={navigate} onQR={() => setQrOpen(true)} onAcknowledge={acknowledge} />}
          {activeView === "daily-logs" && <DailyLogs data={data} session={session} onLogin={() => setStaffOpen(true)} onSaved={() => setRefreshKey((key) => key + 1)} showToast={showToast} onQR={() => setQrOpen(true)} />}
          {activeView === "cages" && <CagesPage data={data} onQR={() => setQrOpen(true)} onLog={(cage) => { navigate("daily-logs"); window.history.replaceState({}, "", `/daily-logs?cage=${encodeURIComponent(cage.code)}`); setRefreshKey((key) => key + 1); }} />}
          {activeView === "protocols" && <ProtocolsPage data={data} />}
          {activeView === "alerts" && <AlertsPage data={data} session={session} onLogin={() => setStaffOpen(true)} onAcknowledge={acknowledge} onRefresh={() => setRefreshKey((key) => key + 1)} showToast={showToast} />}
          {activeView === "guidelines" && <GuidelinesPage />}
        </div>

        <nav className="mobile-quickbar" aria-label="Quick actions">
          <button className={activeView === "overview" ? "selected" : ""} onClick={() => navigate("overview")}><Home size={19} /><span>Home</span></button>
          <button className={activeView === "daily-logs" ? "selected" : ""} onClick={() => navigate("daily-logs")}><ClipboardCheck size={19} /><span>Logs</span></button>
          <button className={activeView === "cages" ? "selected" : ""} onClick={() => navigate("cages")}><HeartPulse size={19} /><span>Cages</span></button>
          <button onClick={() => setQuickScanOpen(true)}><QrCode size={19} /><span>Scan</span></button>
          <button onClick={() => setStaffOpen(true)}><LockKeyhole size={19} /><span>Lock</span></button>
        </nav>
      </main>

      {commandOpen && (
        <div className="modal-backdrop command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommandOpen(false); }}>
          <section className="command-dialog" role="dialog" aria-modal="true" aria-label="Command palette">
            <div className="command-search"><Search size={19} /><input ref={commandInput} value={commandQuery} onChange={(event) => { setCommandQuery(event.target.value); setCommandIndex(0); }} onKeyDown={onCommandKeyDown} placeholder="Search pages, cages, protocols or actions..." /><kbd>ESC</kbd></div>
            <div className="command-results">
              {commandItems.length === 0 && <div className="empty-search">No matching pages, protocols, cages or actions.</div>}
              {commandItems.slice(0, 9).map((item, index) => (
                <button key={`${item.hint}-${item.label}`} className={`command-result ${index === commandIndex ? "highlighted" : ""}`} onMouseEnter={() => setCommandIndex(index)} onClick={() => runCommand(index)}>
                  <span className="command-result-icon">{item.hint === "Cage" ? <QrCode size={16} /> : item.hint === "Protocol" ? <FileText size={16} /> : <ArrowRight size={16} />}</span>
                  <span>{item.label}</span><small>{item.hint}</small>
                </button>
              ))}
            </div>
            <footer className="command-footer"><span><kbd>↑</kbd><kbd>↓</kbd> to navigate</span><span><kbd>↵</kbd> to open</span><span>VivaComply command</span></footer>
          </section>
        </div>
      )}

      {staffOpen && <StaffModal staff={data?.staff ?? []} session={session} onClose={() => setStaffOpen(false)} onSession={setStaffSession} onLock={() => { setSession(null); setStaffOpen(false); showToast("Tablet locked. Re-verify your badge to continue."); }} showToast={showToast} />}
      {quickScanOpen && <QuickScanModal data={data} onClose={() => setQuickScanOpen(false)} onNavigate={(target, code) => {
        setQuickScanOpen(false);
        const key = target === "room" ? "room" : "cage";
        const url = `/daily-logs?${key}=${encodeURIComponent(code)}`;
        window.history.pushState({}, "", url);
        setActiveView("daily-logs");
      }} />}
      {qrOpen && <QrModal data={data} onClose={() => setQrOpen(false)} />}
      {installGuideOpen && <InstallGuide onClose={() => setInstallGuideOpen(false)} />}
      {toast && <div className={`toast toast-${toast.kind}`} role="status">{toast.kind === "success" ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}{toast.message}</div>}
    </div>
  );
}

function PageHeader({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="page-heading-actions">{actions}</div>}</div>;
}

function Overview({ data, onNavigate, onQR, onAcknowledge }: {
  data: Bootstrap | null;
  onNavigate: (view: View) => void;
  onQR: () => void;
  onAcknowledge: (alert: AlertRecord) => void;
}) {
  const rooms = data?.rooms ?? [];
  const protocols = data?.protocols ?? [];
  const cages = data?.cages ?? [];
  const alerts = (data?.alerts ?? []).filter((alert) => !alert.acknowledged);
  const animalCount = protocols.reduce((sum, protocol) => sum + protocol.animalCount, 0);
  const urgent = alerts.filter((alert) => alert.severity === "critical").length;
  return (
    <>
      <PageHeader eyebrow={new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date()).toUpperCase()} title="Good morning, team" description="Here’s your facility at a glance. Let’s keep every record clear and every animal cared for."
        actions={<><button className="button button-secondary" onClick={onQR}><QrCode size={16} /> Print QR labels</button><button className="button button-primary" onClick={() => onNavigate("daily-logs")}><Plus size={16} /> New daily log</button></>} />
      <section className="welcome-strip">
        <div className="welcome-icon"><ShieldCheck size={21} /></div>
        <div><strong>Today’s care starts with good records.</strong><span>Room checks, cage observations, and protocol reviews all in one place.</span></div>
        <button onClick={() => onNavigate("guidelines")}>Review care guidance <ArrowRight size={15} /></button>
      </section>
      <div className="metric-grid">
        <MetricCard label="Active animals" value={animalCount.toLocaleString("en-IN")} detail={`${cages.length} tracked cages`} icon={HeartPulse} tone="teal" trend="across active protocols" />
        <MetricCard label="Facility rooms" value={`${rooms.length}`} detail="All monitored" icon={Home} tone="blue" trend="environment checks current" />
        <MetricCard label="Active protocols" value={`${protocols.length}`} detail={`${protocols.filter((protocol) => daysUntil(protocol.expiresAt) < 30).length} need attention`} icon={FileText} tone="violet" trend="next review in 18 days" />
        <MetricCard label="Open alerts" value={`${alerts.length}`} detail={urgent ? `${urgent} critical` : "Nothing urgent"} icon={Bell} tone={urgent ? "orange" : "green"} trend={urgent ? "Review and acknowledge" : "You're all caught up"} />
      </div>
      <div className="overview-grid">
        <section className="panel room-panel">
          <div className="panel-heading"><div><h2>Room environment</h2><p>Temperature & humidity · live overview</p></div><button className="text-button" onClick={() => onNavigate("daily-logs")}>Log a reading <ArrowRight size={14} /></button></div>
          <div className="room-grid">
            {rooms.map((room) => <RoomCard key={room.id} room={room} />)}
            {rooms.length === 0 && <LoadingPlaceholder />}
          </div>
          <div className="panel-note"><span className="status-dot status-ok" /> Target range <strong>20–24°C</strong><span className="dot-divider">·</span> Keep an eye on readings outside your facility SOP.</div>
        </section>
        <section className="panel alerts-panel">
          <div className="panel-heading"><div><h2>Needs your attention <span className="heading-count">{alerts.length}</span></h2><p>Open compliance notifications</p></div><button className="icon-button panel-more" aria-label="Open alert outbox" onClick={() => onNavigate("alerts")}><MoreHorizontal size={19} /></button></div>
          <div className="compact-alert-list">
            {alerts.slice(0, 3).map((alert) => <CompactAlert key={alert.id} alert={alert} onAcknowledge={onAcknowledge} />)}
            {alerts.length === 0 && <div className="all-clear"><CheckCircle2 size={22} /><strong>All caught up</strong><span>No open compliance alerts.</span></div>}
          </div>
          <button className="panel-footer-link" onClick={() => onNavigate("alerts")}>View alert outbox <ArrowRight size={14} /></button>
        </section>
      </div>
      <section className="panel protocol-panel">
        <div className="panel-heading"><div><h2>Protocol overview</h2><p>Approvals, animal allocation, and upcoming expiries</p></div><button className="text-button" onClick={() => onNavigate("protocols")}>All protocols <ArrowRight size={14} /></button></div>
        <ProtocolTable protocols={protocols.slice(0, 3)} />
      </section>
      <div className="overview-lower">
        <section className="panel recent-logs-panel">
          <div className="panel-heading"><div><h2>Recent activity</h2><p>A clear trail of care and facility checks</p></div><button className="text-button" onClick={() => onNavigate("daily-logs")}>All logs <ArrowRight size={14} /></button></div>
          <RecentLogs logs={data?.logs ?? []} />
        </section>
        <section className="panel quick-actions-panel">
          <div className="panel-heading"><div><h2>Quick actions</h2><p>Make the next step a little faster</p></div></div>
          <button className="quick-action-row" onClick={() => onNavigate("daily-logs")}><span className="quick-action-icon teal-bg"><Thermometer size={17} /></span><span><strong>Log room environment</strong><small>Temperature and humidity</small></span><ChevronRight size={17} /></button>
          <button className="quick-action-row" onClick={onQR}><span className="quick-action-icon violet-bg"><QrCode size={17} /></span><span><strong>Print QR labels</strong><small>Rooms and individual cages</small></span><ChevronRight size={17} /></button>
          <button className="quick-action-row" onClick={() => onNavigate("alerts")}><span className="quick-action-icon orange-bg"><Bell size={17} /></span><span><strong>Review alerts</strong><small>Protocol, quota, environment</small></span><ChevronRight size={17} /></button>
        </section>
      </div>
      <PageFootnote />
    </>
  );
}

function MetricCard({ label, value, detail, icon: Icon, tone, trend }: { label: string; value: string; detail: string; icon: typeof Home; tone: string; trend: string }) {
  return <article className="metric-card"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${tone}`}><Icon size={18} /></span></div><div className="metric-value">{value}<small>{detail}</small></div><div className="metric-trend"><span className={`trend-mark ${tone}`}><ArrowUpRight size={13} /></span>{trend}</div></article>;
}

function RoomCard({ room }: { room: Room }) {
  const outOfRange = room.temperature < 20 || room.temperature > 24;
  return <article className={`room-card ${outOfRange ? "room-card-alert" : ""}`}>
    <div className="room-card-top"><span className={`room-icon ${outOfRange ? "room-icon-alert" : ""}`}><Home size={17} /></span><span className={`status-pill ${outOfRange ? "status-warning" : "status-safe"}`}><i />{outOfRange ? "Check reading" : "In range"}</span></div>
    <strong>{room.name}</strong><small>{room.species}</small>
    <div className="room-readings"><div><Thermometer size={15} /><strong>{room.temperature.toFixed(1)}°</strong><small>C</small></div><span /><div><Activity size={15} /><strong>{room.humidity}</strong><small>% RH</small></div></div>
  </article>;
}

function CompactAlert({ alert, onAcknowledge }: { alert: AlertRecord; onAcknowledge: (alert: AlertRecord) => void }) {
  const critical = alert.severity === "critical";
  return <div className="compact-alert"><span className={`alert-mini-icon ${critical ? "critical" : ""}`}>{critical ? <AlertTriangle size={15} /> : <AlertCircle size={15} />}</span><div className="compact-alert-copy"><strong>{alert.title}</strong><span>{alert.description}</span><small><Clock3 size={12} /> {formatTime(alert.createdAt)}</small></div><button className="ack-mini" aria-label={`Acknowledge ${alert.title}`} onClick={() => onAcknowledge(alert)}><Check size={15} /></button></div>;
}

function ProtocolTable({ protocols }: { protocols: Protocol[] }) {
  if (protocols.length === 0) return <LoadingPlaceholder />;
  return <div className="table-scroll"><table className="data-table"><thead><tr><th>PROTOCOL</th><th>PRINCIPAL INVESTIGATOR</th><th>ANIMALS ALLOCATED</th><th>REMAINING</th><th>EXPIRY DATE</th><th>STATUS</th></tr></thead><tbody>
    {protocols.map((protocol) => {
      const percent = Math.min(100, Math.round((protocol.animalCount / protocol.quota) * 100));
      const days = daysUntil(protocol.expiresAt);
      return <tr key={protocol.id}><td><div className="protocol-id">{protocol.code}</div><span className="table-subtext">{protocol.title}</span></td><td>{protocol.pi}</td><td><div className="quota-cell"><strong>{protocol.animalCount}</strong><div className="quota-track"><i style={{ width: `${percent}%` }} className={percent > 90 ? "quota-high" : ""} /></div><small>{percent}%</small></div></td><td>{Math.max(0, protocol.quota - protocol.animalCount)} animals</td><td>{formatDate(protocol.expiresAt)}</td><td><span className={`protocol-status ${days < 30 ? "expiring" : "active"}`}><i />{days < 30 ? `Expires in ${days}d` : "Active"}</span></td></tr>;
    })}
  </tbody></table></div>;
}

function RecentLogs({ logs }: { logs: ComplianceLog[] }) {
  if (logs.length === 0) return <LoadingPlaceholder />;
  return <div className="recent-log-list">{logs.slice(0, 4).map((log) => <div className="recent-log-row" key={log.id}><span className={`log-type-icon ${log.category.toLowerCase().includes("room") ? "teal-bg" : "blue-bg"}`}>{log.category.toLowerCase().includes("room") ? <Thermometer size={16} /> : <HeartPulse size={16} />}</span><div className="recent-log-copy"><strong>{log.category}</strong><span>{log.targetLabel} · {log.details}</span></div><div className="recent-log-meta"><strong>{log.staff?.name ?? "Staff"}</strong><span>{formatTime(log.recordedAt)}</span></div></div>)}</div>;
}

function LoadingPlaceholder() {
  return <div className="loading-placeholder"><span /> Loading facility data...</div>;
}

function DailyLogs({ data, session, onLogin, onSaved, showToast, onQR }: {
  data: Bootstrap | null;
  session: Session | null;
  onLogin: () => void;
  onSaved: () => void;
  showToast: (message: string, kind?: "success" | "error") => void;
  onQR: () => void;
}) {
  const params = new URLSearchParams(window.location.search);
  const deepRoom = params.get("room") ?? "";
  const deepCage = params.get("cage") ?? "";
  const [kind, setKind] = useState<QuickLogKind>(deepCage ? "Cage Observation" : "Room Environment");
  const [targetId, setTargetId] = useState(deepCage ? (data?.cages.find((cage) => cage.code === deepCage)?.id ?? "") : deepRoom);
  const [temperature, setTemperature] = useState("");
  const [humidity, setHumidity] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [showCageHistory, setShowCageHistory] = useState(false);
  const [cageHistory, setCageHistory] = useState<ComplianceLog[]>([]);
  const temperatureRef = useRef<HTMLInputElement>(null);
  const targets = kind === "Room Environment" ? data?.rooms ?? [] : data?.cages ?? [];
  const deepCageRecord = data?.cages.find((cage) => cage.code === deepCage);

  useEffect(() => {
    if (!showCageHistory || !deepCageRecord) return;
    void request<{ logs: ComplianceLog[] }>(`/api/cages/${encodeURIComponent(deepCageRecord.id)}/logs`)
      .then(({ logs }) => setCageHistory(logs))
      .catch((error: unknown) => showToast(error instanceof Error ? error.message : "Could not load cage history.", "error"));
  }, [deepCageRecord, showCageHistory, showToast]);

  useEffect(() => {
    if (!deepRoom && !deepCage) return;
    if (deepCage) {
      const cage = data?.cages.find((item) => item.code === deepCage);
      if (cage) { setKind("Cage Observation"); setTargetId(cage.id); setNotes(""); }
    } else if (deepRoom) {
      const room = data?.rooms.find((item) => item.id === deepRoom || item.name.toLowerCase().includes(deepRoom.toLowerCase()));
      if (room) { setKind("Room Environment"); setTargetId(room.id); window.setTimeout(() => temperatureRef.current?.focus(), 150); }
    }
  }, [data, deepRoom, deepCage]);

  useEffect(() => {
    if (!targets.some((item) => item.id === targetId)) setTargetId(targets[0]?.id ?? "");
  }, [targets, targetId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) { onLogin(); return; }
    const target = targets.find((item) => item.id === targetId);
    if (!target) { showToast("Choose a room or cage first.", "error"); return; }
    if (!notes.trim()) { showToast("Add a short observation before saving.", "error"); return; }
    const targetLabel = kind === "Room Environment" ? (target as Room).name : (target as Cage).code;
    const detail = kind === "Room Environment"
      ? `Temperature ${temperature}°C · Humidity ${humidity}% · ${notes.trim()}`
      : notes.trim();
    setSaving(true);
    try {
      await request("/api/logs", {
        method: "POST",
        body: JSON.stringify({ category: kind, targetId, targetLabel, details: detail }),
      }, session.token);
      showToast("Daily log saved with a verified staff audit trail.");
      setNotes("");
      setTemperature("");
      setHumidity("");
      onSaved();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not save this log.", "error");
    } finally {
      setSaving(false);
    }
  };

  return <>
    <PageHeader eyebrow="FACILITY RECORDS" title="Daily logs" description="Fast, accountable observations for rooms, cages, and animal care."
      actions={<button className="button button-secondary" onClick={onQR}><QrCode size={16} /> Print QR labels</button>} />
    <div className="logs-layout">
      <section className="panel log-form-panel">
        <div className="panel-heading"><div><h2>New observation</h2><p>Every entry is stamped with the verified staff badge.</p></div><span className="form-step"><span>01</span> / 01</span></div>
        <div className="log-kind-tabs">{(["Room Environment", "Cage Observation", "Mortality / Transfer"] as QuickLogKind[]).map((item) => <button key={item} className={kind === item ? "selected" : ""} onClick={() => { setKind(item); setTargetId(""); }}>{item}</button>)}</div>
        <form className="log-form" onSubmit={(event) => void submit(event)}>
          <label className="field-label">{kind === "Room Environment" ? "ANIMAL ROOM" : "CAGE / ANIMAL GROUP"}
            <select value={targetId} onChange={(event) => setTargetId(event.target.value)} required>
              {targets.map((target) => <option key={target.id} value={target.id}>{kind === "Room Environment" ? (target as Room).name : `${(target as Cage).code} · ${(target as Cage).species}`}</option>)}
            </select>
          </label>
          {kind === "Room Environment" && <div className="field-row">
            <label className="field-label">TEMPERATURE <span className="field-unit">°C</span><input ref={temperatureRef} type="number" step="0.1" min="-10" max="60" placeholder="e.g. 22.0" value={temperature} onChange={(event) => setTemperature(event.target.value)} required /></label>
            <label className="field-label">HUMIDITY <span className="field-unit">% RH</span><input type="number" step="1" min="0" max="100" placeholder="e.g. 52" value={humidity} onChange={(event) => setHumidity(event.target.value)} required /></label>
          </div>}
          <label className="field-label">{kind === "Room Environment" ? "ENVIRONMENT NOTES" : "OBSERVATION NOTES"}
            <textarea rows={4} maxLength={400} placeholder={kind === "Room Environment" ? "Airflow, equipment, exceptions or follow-up..." : "Animal condition, behaviour, care provided or follow-up..."} value={notes} onChange={(event) => setNotes(event.target.value)} required />
            <small className="field-foot">{notes.length}/400 · Record objective observations and follow your facility SOP.</small>
          </label>
          {!session && <div className="verify-required"><LockKeyhole size={16} /><span><strong>Badge verification needed to save</strong><small>Switch staff or enter a 4-digit PIN to record an auditable log.</small></span><button type="button" className="text-button" onClick={onLogin}>Verify badge <ArrowRight size={14} /></button></div>}
          {session && <div className="verified-by"><span className="verified-check"><Check size={13} /></span> Verified as <strong>{session.staff.name}</strong><span>· {session.staff.badgeId}</span></div>}
          <div className="form-actions"><span><ShieldCheck size={15} /> Saved to audit trail</span><button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving..." : <><Check size={16} /> Save observation</>}</button></div>
        </form>
      </section>
      <aside className="log-aside">
        {deepCageRecord && <section className="panel cage-context-panel"><div className="cage-context-heading"><span className="quick-action-icon violet-bg"><QrCode size={17} /></span><span><strong>{deepCageRecord.code}</strong><small>{deepCageRecord.room.name} · {deepCageRecord.count} animals</small></span></div><div className="cage-context-actions"><button className="button button-secondary" onClick={() => setShowCageHistory((visible) => !visible)}>{showCageHistory ? "Hide history" : "Cage history"} <ChevronRight size={14} /></button><button className="button button-secondary" onClick={() => { setKind("Mortality / Transfer"); setTargetId(deepCageRecord.id); }}>Mortality / transfer <ArrowRight size={14} /></button></div>{showCageHistory && <div className="cage-history-list">{cageHistory.length ? cageHistory.map((log) => <div key={log.id}><strong>{log.category}</strong><small>{formatTime(log.recordedAt)} · {log.details}</small></div>) : <p>No recent entries for this cage.</p>}</div>}</section>}
        <section className="panel log-context-panel"><div className="panel-heading"><div><h3>Quick reference</h3><p>Before you submit</p></div><span className="info-badge"><CircleHelp size={15} /></span></div>
          <div className="context-check"><span className="context-number">1</span><span><strong>Identify the right location</strong><small>Scan a room or cage QR to preselect this form.</small></span></div>
          <div className="context-check"><span className="context-number">2</span><span><strong>Record what you observe</strong><small>Use factual notes and your approved facility terms.</small></span></div>
          <div className="context-check"><span className="context-number">3</span><span><strong>Escalate exceptions</strong><small>Follow your local SOP and notify the responsible staff.</small></span></div>
          <button className="button button-secondary button-full" onClick={onQR}><QrCode size={15} /> Open QR label center</button>
        </section>
        <section className="panel log-recent-panel"><div className="panel-heading"><div><h3>Recent entries</h3><p>Most recent facility activity</p></div><span className="recent-live"><i /> Live</span></div><RecentLogs logs={data?.logs ?? []} /></section>
      </aside>
    </div>
  </>;
}

function CagesPage({ data, onQR, onLog }: { data: Bootstrap | null; onQR: () => void; onLog: (cage: Cage) => void }) {
  return <>
    <PageHeader eyebrow="ANIMALS & HOUSING" title="Colony & cages" description="Quickly find a cage, review its last check, or scan a label to start a log."
      actions={<><button className="button button-secondary" onClick={onQR}><QrCode size={16} /> QR label center</button><button className="button button-primary" onClick={() => data?.cages[0] && onLog(data.cages[0])}><Plus size={16} /> Quick observation</button></>} />
    <section className="panel cage-summary"><div className="cage-summary-metric"><span className="summary-icon teal-bg"><HeartPulse size={18} /></span><span><strong>{data?.cages.length ?? "—"}</strong><small>Tracked cages</small></span></div><div className="summary-divider" /><div className="cage-summary-metric"><span className="summary-icon blue-bg"><Home size={18} /></span><span><strong>{data?.rooms.length ?? "—"}</strong><small>Housing rooms</small></span></div><div className="summary-divider" /><div className="cage-summary-metric"><span className="summary-icon violet-bg"><Activity size={18} /></span><span><strong>{data?.cages.reduce((sum, cage) => sum + cage.count, 0) ?? "—"}</strong><small>Animals in listed cages</small></span></div><div className="cage-summary-end"><span className="status-dot status-ok" /> Daily observations tracked</div></section>
    <section className="panel cage-table-panel"><div className="panel-heading"><div><h2>Registered cages <span className="heading-count">{data?.cages.length ?? 0}</span></h2><p>Scan a cage label to open its preselected observation form.</p></div><button className="text-button" onClick={onQR}><Printer size={15} /> Print labels</button></div>
      <div className="table-scroll"><table className="data-table cage-table"><thead><tr><th>CAGE CODE</th><th>ROOM</th><th>SPECIES</th><th>ANIMAL COUNT</th><th>LAST CHECK</th><th>CARE STATUS</th><th /></tr></thead><tbody>{(data?.cages ?? []).map((cage) => {
        const due = Date.now() - new Date(cage.lastCheck).getTime() > 6 * 60 * 60 * 1000;
        return <tr key={cage.id}><td><span className="code-chip">{cage.code}</span></td><td>{cage.room.name}</td><td>{cage.species}</td><td>{cage.count}</td><td>{formatTime(cage.lastCheck)}</td><td><span className={`protocol-status ${due ? "expiring" : "active"}`}><i />{due ? "Observation due" : "Checked today"}</span></td><td><button className="row-action" onClick={() => onLog(cage)}>Log check <ArrowRight size={14} /></button></td></tr>;
      })}</tbody></table></div>
      {(data?.cages.length ?? 0) === 0 && <LoadingPlaceholder />}
    </section>
    <div className="safety-note"><ShieldCheck size={17} /><span><strong>Good records protect good care.</strong> Follow the approved protocol, facility SOPs, and veterinary direction for every animal group.</span><button className="text-button" onClick={onQR}>Get QR labels <ArrowRight size={14} /></button></div>
  </>;
}

function ProtocolsPage({ data }: { data: Bootstrap | null }) {
  const protocols = data?.protocols ?? [];
  return <>
    <PageHeader eyebrow="APPROVALS & ALLOCATION" title="Active protocols" description="Keep approvals, animal allocation, and expiry timelines visible to the facility team." actions={<span className="read-only-label"><ShieldCheck size={15} /> Read-only overview</span>} />
    <div className="protocol-summary-grid"><MetricCard label="Current protocols" value={`${protocols.length}`} detail="In this workspace" icon={FileText} tone="violet" trend="Approval overview" /><MetricCard label="Renewal window" value={`${protocols.filter((protocol) => daysUntil(protocol.expiresAt) < 30).length}`} detail="Within 30 days" icon={Clock3} tone="orange" trend="Begin review early" /><MetricCard label="Animals allocated" value={`${protocols.reduce((sum, protocol) => sum + protocol.animalCount, 0)}`} detail="Across listed protocols" icon={HeartPulse} tone="teal" trend="Track against approvals" /></div>
    <section className="panel protocol-panel"><div className="panel-heading"><div><h2>Protocol register</h2><p>Only current approved limits should guide animal use.</p></div><span className="read-only-label">Updated from facility register</span></div><ProtocolTable protocols={protocols} /></section>
    <div className="safety-note"><AlertTriangle size={17} /><span>Do not exceed the approved animal count or protocol period. Confirm amendments and renewals with your IAEC and facility coordinator.</span></div>
  </>;
}

function AlertsPage({ data, session, onLogin, onAcknowledge, onRefresh, showToast }: {
  data: Bootstrap | null;
  session: Session | null;
  onLogin: () => void;
  onAcknowledge: (alert: AlertRecord) => void;
  onRefresh: () => void;
  showToast: (message: string, kind?: "success" | "error") => void;
}) {
  const [pushBusy, setPushBusy] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(
    "Notification" in window ? Notification.permission : "unsupported",
  );
  const [pushEnabled, setPushEnabled] = useState(false);
  const alerts = data?.alerts ?? [];
  const openCount = alerts.filter((alert) => !alert.acknowledged).length;

  useEffect(() => {
    let active = true;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    void navigator.serviceWorker.ready.then(async (registration) => {
      const subscription = await registration.pushManager.getSubscription();
      if (active) setPushEnabled(Boolean(subscription));
    }).catch((error: unknown) => console.error("Could not read push subscription:", error));
    return () => { active = false; };
  }, [data?.subscriptions]);

  const togglePush = async () => {
    if (!session) { onLogin(); showToast("Verify your staff badge before enabling device alerts.", "error"); return; }
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      showToast("Push notifications are not supported by this browser.", "error");
      return;
    }
    setPushBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      if (pushEnabled) {
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          await request("/api/push/subscriptions", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) }, session.token);
          await subscription.unsubscribe();
        }
        setPushEnabled(false);
        onRefresh();
        showToast("Phone alerts disabled for this device.");
      } else {
        const result = await Notification.requestPermission();
        setPermission(result);
        if (result !== "granted") throw new Error("Notification permission was not granted.");
        const { publicKey } = await request<{ publicKey: string }>("/api/push/vapid-public-key");
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeBase64Url(publicKey),
        });
        await request("/api/push/subscriptions", {
          method: "POST",
          body: JSON.stringify({ subscription: subscription.toJSON(), deviceLabel: navigator.userAgent.includes("Mobile") ? "Mobile device" : "This browser" }),
        }, session.token);
        setPushEnabled(true);
        onRefresh();
        showToast("Phone alerts enabled on this device.");
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not update push notification settings.", "error");
    } finally {
      setPushBusy(false);
    }
  };

  return <>
    <PageHeader eyebrow="COMPLIANCE NOTIFICATIONS" title="Alert outbox" description="Alerts for approaching expiry, animal allocation, and out-of-range room temperatures." actions={<button className="button button-secondary" onClick={onRefresh}><Radio size={16} /> Refresh alerts</button>} />
    <section className="push-banner"><div className="push-banner-icon"><Bell size={20} /></div><div className="push-banner-copy"><strong>Phone & browser notifications</strong><span>Get a heads-up for protocol renewals (&lt;30 days), animal quota (&gt;90%), and temperature excursions outside 20–24°C.</span><small>{permission === "denied" ? "Notifications are blocked in browser settings." : data?.subscriptions ? `${data.subscriptions} device${data.subscriptions === 1 ? "" : "s"} subscribed` : "Choose the devices where you want alerts."}</small></div><button className={`button ${pushEnabled ? "button-enabled" : "button-primary"}`} onClick={() => void togglePush()} disabled={pushBusy || permission === "unsupported"}>{pushBusy ? "Updating..." : pushEnabled ? <><Check size={16} /> Enabled · Turn off</> : <><Bell size={16} /> Enable phone alerts</>}</button></section>
    <div className="alert-count-strip"><span><i className="status-dot status-warning" /><strong>{openCount}</strong> open</span><span><i className="status-dot status-critical" /><strong>{alerts.filter((alert) => alert.severity === "critical" && !alert.acknowledged).length}</strong> critical</span><span><i className="status-dot status-muted" /><strong>{alerts.filter((alert) => alert.acknowledged).length}</strong> acknowledged</span><span className="alert-count-note"><ShieldCheck size={15} /> Alert acknowledgements are recorded with the verified staff badge.</span></div>
    <section className="panel alert-list-panel"><div className="panel-heading"><div><h2>Recent alerts <span className="heading-count">{alerts.length}</span></h2><p>Alerts are generated from the current facility and protocol register.</p></div></div>
      <div className="alert-list">{alerts.map((alert) => <AlertRow key={alert.id} alert={alert} onAcknowledge={onAcknowledge} session={session} onLogin={onLogin} />)}
        {alerts.length === 0 && <div className="empty-alert-state"><span><CheckCircle2 size={25} /></span><strong>No alerts at this time</strong><p>New alerts will appear here when the configured thresholds are crossed.</p></div>}
      </div>
    </section>
    {(data?.deliveries.length ?? 0) > 0 && <section className="panel delivery-panel"><div className="panel-heading"><div><h2>Push delivery activity</h2><p>Recent device delivery attempts recorded by the server.</p></div></div>
      <div className="delivery-list">{data?.deliveries.map((delivery) => <div className="delivery-row" key={delivery.id}><span className={`delivery-channel ${delivery.channel}`}>{delivery.channel === "email" ? <Mail size={12} /> : <Bell size={12} />}{delivery.channel === "email" ? "Email" : "Web push"}</span><span className={`delivery-state ${delivery.status}`}><i />{delivery.status}</span><span className="delivery-copy"><strong>{delivery.alert.title}</strong><small>{delivery.deviceLabel}{delivery.error ? ` · ${delivery.error}` : ""}</small></span><time>{formatTime(delivery.createdAt)}</time></div>)}</div>
    </section>}
  </>;
}

function AlertRow({ alert, onAcknowledge, session, onLogin }: { alert: AlertRecord; onAcknowledge: (alert: AlertRecord) => void; session: Session | null; onLogin: () => void }) {
  const critical = alert.severity === "critical";
  return <article className={`alert-row ${alert.acknowledged ? "alert-acknowledged" : ""}`}><span className={`alert-row-icon ${critical ? "critical" : ""}`}>{alert.type === "temperature" ? <Thermometer size={18} /> : alert.type === "quota" ? <Activity size={18} /> : <Clock3 size={18} />}</span><div className="alert-row-content"><div className="alert-row-title"><strong>{alert.title}</strong><span className={`severity-chip ${critical ? "severity-critical" : "severity-warning"}`}>{critical ? "Critical" : "Needs review"}</span>{alert.acknowledged && <span className="acknowledged-chip"><Check size={12} /> Acknowledged</span>}</div><p>{alert.description}</p><small><Clock3 size={12} /> {formatDate(alert.createdAt)} · {formatTime(alert.createdAt)} <span>·</span> {alert.type}</small></div>{!alert.acknowledged && <button className="button button-secondary alert-ack-button" onClick={() => session ? onAcknowledge(alert) : onLogin()}>{session ? <><Check size={15} /> Acknowledge</> : <><LockKeyhole size={14} /> Verify to action</>}</button>}</article>;
}

function decodeBase64Url(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function GuidelinesPage() {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const checklist = [
    { id: "approval", title: "Confirm current institutional approval", detail: "Work only within the active IAEC-approved protocol and its authorised scope, duration, and animal numbers." },
    { id: "three-rs", title: "Apply the 3Rs in research planning and care", detail: "Consider Replacement, Reduction, and Refinement to support humane, scientifically sound use of animals." },
    { id: "welfare", title: "Prioritise animal welfare and veterinary oversight", detail: "Follow approved care procedures and promptly escalate health, distress, or welfare concerns to the responsible veterinarian." },
    { id: "housing", title: "Maintain suitable housing and daily records", detail: "Check housing conditions and animal observations against your facility’s approved SOPs; document findings accurately." },
    { id: "records", title: "Keep accountable, traceable records", detail: "Use your verified staff badge for logs and preserve a timely, objective record for review by authorised facility staff." },
  ];
  return <>
    <PageHeader eyebrow="WELFARE & COMPLIANCE" title="Care guidelines" description="A practical daily reminder based on the CCSEA laboratory-animal-facility guidance you provided." actions={<span className="read-only-label"><ShieldCheck size={15} /> Team reference</span>} />
    <section className="guideline-hero"><div className="guideline-hero-mark"><ShieldCheck size={25} /></div><div><span className="eyebrow">CCSEA · IAEC · ANIMAL WELFARE</span><h2>Ethical care is part of every record.</h2><p>The provided article describes the CCSEA framework for oversight of laboratory-animal facilities and highlights the 3Rs—Replacement, Reduction, and Refinement. Use this short checklist alongside current regulations and your institution’s approved protocol and SOPs.</p><div className="guideline-source"><FileText size={14} /> Source: “CCSEA Guidelines for Laboratory Animal Facility” (provided PDF) <span>·</span> Quick-reference summary, not a substitute for official rules</div></div></section>
    <div className="guideline-layout"><section className="panel guideline-checklist"><div className="panel-heading"><div><h2>Before & during animal work</h2><p>Use this as a prompt; it does not replace required approvals or facility procedures.</p></div><span className="checklist-progress">{Object.values(checked).filter(Boolean).length}/{checklist.length} reviewed</span></div>
      {checklist.map((item, index) => <label key={item.id} className={`guideline-check ${checked[item.id] ? "checked" : ""}`}><input type="checkbox" checked={Boolean(checked[item.id])} onChange={(event) => setChecked((previous) => ({ ...previous, [item.id]: event.target.checked }))} /><span className="guideline-check-box">{checked[item.id] && <Check size={14} />}</span><span className="guideline-check-number">{String(index + 1).padStart(2, "0")}</span><span className="guideline-check-copy"><strong>{item.title}</strong><small>{item.detail}</small></span><ChevronRight size={17} /></label>)}
    </section><aside className="guideline-aside"><section className="panel principle-card"><div className="panel-heading"><div><h3>The 3Rs</h3><p>Core ethical principles</p></div><span className="principle-icon"><HeartPulse size={17} /></span></div><div className="principle-row"><span>R1</span><div><strong>Replacement</strong><small>Use non-animal alternatives when scientifically suitable.</small></div></div><div className="principle-row"><span>R2</span><div><strong>Reduction</strong><small>Use the minimum number needed for valid research.</small></div></div><div className="principle-row"><span>R3</span><div><strong>Refinement</strong><small>Improve procedures and care to minimise pain or distress.</small></div></div></section><section className="guideline-escalate"><AlertTriangle size={18} /><div><strong>When in doubt, pause and ask.</strong><p>Contact the facility veterinarian, IAEC coordinator, or your supervisor before proceeding outside approved guidance.</p></div></section></aside></div>
    <div className="guideline-disclaimer"><CircleHelp size={16} /><span>Always follow the latest applicable CCSEA rules, your IAEC-approved protocol, veterinarian direction, and institutional SOPs. This app’s checklist is informational and does not determine legal compliance.</span></div>
  </>;
}

function StaffModal({ staff, session, onClose, onSession, onLock, showToast }: {
  staff: Staff[];
  session: Session | null;
  onClose: () => void;
  onSession: (session: Session) => void;
  onLock: () => void;
  showToast: (message: string, kind?: "success" | "error") => void;
}) {
  const [selected, setSelected] = useState(staff.find((person) => person.id === session?.staff.id)?.badgeId ?? staff[0]?.badgeId ?? "");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPinChange, setShowPinChange] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const chosen = staff.find((person) => person.badgeId === selected);

  const enterDigit = (digit: string) => setPin((value) => value.length < 4 ? value + digit : value);
  const switchStaff = async (event: FormEvent) => {
    event.preventDefault();
    if (pin.length !== 4) return;
    setBusy(true);
    try {
      const result = await request<{ token: string; staff: Staff }>("/api/auth/switch", { method: "POST", body: JSON.stringify({ badgeId: selected, pin }) });
      onSession(result);
    } catch (error) {
      setPin("");
      showToast(error instanceof Error ? error.message : "Could not verify this badge.", "error");
    } finally {
      setBusy(false);
    }
  };
  const updatePin = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    if (newPin !== confirmPin) { showToast("The new PINs do not match.", "error"); return; }
    setBusy(true);
    try {
      await request("/api/auth/pin", { method: "POST", body: JSON.stringify({ currentPin, newPin }) }, session.token);
      setCurrentPin(""); setNewPin(""); setConfirmPin(""); setShowPinChange(false);
      showToast("Your PIN was updated.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not update PIN.", "error");
    } finally {
      setBusy(false);
    }
  };

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="staff-dialog modal-card" role="dialog" aria-modal="true" aria-labelledby="staff-dialog-title">
    <button className="modal-close" aria-label="Close" onClick={onClose}><X size={18} /></button>
    <div className="staff-dialog-icon"><Fingerprint size={23} /></div>
    <div className="eyebrow">SHARED TABLET ACCESS</div><h2 id="staff-dialog-title">{showPinChange ? "Update your PIN" : session ? "Switch staff" : "Verify your staff badge"}</h2>
    <p>{showPinChange ? "Choose a personal four-digit PIN. It is securely hashed on the server." : "Select your staff badge and enter your PIN to sign and save facility records."}</p>
    {showPinChange ? <form className="pin-change-form" onSubmit={(event) => void updatePin(event)}>
      <label className="field-label">CURRENT PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="current-password" value={currentPin} onChange={(event) => setCurrentPin(event.target.value.replace(/\D/g, "").slice(0, 4))} required /></label>
      <label className="field-label">NEW FOUR-DIGIT PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="new-password" value={newPin} onChange={(event) => setNewPin(event.target.value.replace(/\D/g, "").slice(0, 4))} required /></label>
      <label className="field-label">CONFIRM NEW PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="new-password" value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 4))} required /></label>
      <button className="button button-primary button-full" type="submit" disabled={busy || newPin.length !== 4 || confirmPin.length !== 4}>{busy ? "Updating..." : "Update PIN"}</button>
      <button className="text-button centered-text" type="button" onClick={() => setShowPinChange(false)}>Back to staff switching</button>
    </form> : <>
      <label className="field-label badge-select-label">STAFF BADGE<select value={selected} onChange={(event) => { setSelected(event.target.value); setPin(""); }}>{staff.map((person) => <option key={person.id} value={person.badgeId}>{person.name} · {person.role} · {person.badgeId}</option>)}</select></label>
      {chosen && <div className="selected-staff-card"><span className="avatar">{initials(chosen.name)}</span><span><strong>{chosen.name}</strong><small>{chosen.role} · Badge {chosen.badgeId}</small></span><ShieldCheck size={17} /></div>}
      <form onSubmit={(event) => void switchStaff(event)}>
        <div className="pin-label-row"><span>ENTER 4-DIGIT PIN</span><span className="pin-privacy"><LockKeyhole size={12} /> Never stored on this device</span></div>
        <div className="pin-indicators" aria-label={`${pin.length} of 4 digits entered`}>{[0, 1, 2, 3].map((index) => <span key={index} className={index < pin.length ? "filled" : ""} />)}</div>
        <div className="pin-pad">{["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "delete"].map((key) => <button key={key} type="button" className={`pin-key ${key === "clear" || key === "delete" ? "pin-key-small" : ""}`} onClick={() => key === "clear" ? setPin("") : key === "delete" ? setPin((value) => value.slice(0, -1)) : enterDigit(key)}>{key === "clear" ? "Clear" : key === "delete" ? <ArrowLeft size={17} /> : key}</button>)}</div>
        <button className="button button-primary button-full verify-button" type="submit" disabled={busy || pin.length !== 4}><Fingerprint size={16} />{busy ? "Verifying..." : "Verify & continue"}</button>
      </form>
      <div className="staff-dialog-bottom">{session && <button className="text-button" onClick={() => setShowPinChange(true)}><KeyRound size={14} /> Update my PIN</button>}{session && <button className="text-button lock-link" onClick={onLock}><LockKeyhole size={14} /> Lock tablet</button>}</div>
      <div className="pin-help"><ShieldCheck size={14} /> Session token stays in memory and expires after 8 hours.</div>
    </>}
  </section></div>;
}

function QuickScanModal({ data, onClose, onNavigate }: { data: Bootstrap | null; onClose: () => void; onNavigate: (target: "room" | "cage", code: string) => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const findCode = (event: FormEvent) => {
    event.preventDefault();
    const query = code.trim().toLowerCase();
    const room = data?.rooms.find((item) => item.id.toLowerCase() === query || item.name.toLowerCase().includes(query) || item.id.replace("room-", "").toLowerCase() === query);
    const cage = data?.cages.find((item) => item.code.toLowerCase() === query || item.id.toLowerCase() === query);
    if (room) { onNavigate("room", room.id); return; }
    if (cage) { onNavigate("cage", cage.code); return; }
    setError("No matching room or cage. Check the code and try again.");
  };
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="quickscan-dialog modal-card" role="dialog" aria-modal="true" aria-labelledby="quickscan-title"><button className="modal-close" aria-label="Close" onClick={onClose}><X size={18} /></button><div className="quickscan-graphic"><QrCode size={30} /></div><div className="eyebrow">CODE JUMP</div><h2 id="quickscan-title">Scan or enter a code</h2><p>Use a handheld barcode scanner or type a room or cage code to jump straight to its log.</p>
    <form className="quickscan-form" onSubmit={findCode}><label className="field-label">ROOM OR CAGE CODE<div className="scan-input-wrap"><QrCode size={17} /><input ref={inputRef} value={code} onChange={(event) => { setCode(event.target.value); setError(""); }} placeholder="e.g. RA-R1-C01 or room-a" /><button type="submit"><ArrowRight size={17} /></button></div></label>{error && <span className="field-error">{error}</span>}</form>
    <div className="scan-examples"><span>Try a code</span>{(data?.cages.slice(0, 3) ?? []).map((cage) => <button key={cage.id} onClick={() => setCode(cage.code)}>{cage.code}</button>)}</div>
    <div className="pin-help"><Smartphone size={14} /> For phone cameras, print and scan a QR label.</div></section></div>;
}

function QrModal({ data, onClose }: { data: Bootstrap | null; onClose: () => void }) {
  const rooms = data?.rooms ?? [];
  const cages = data?.cages ?? [];
  const [filter, setFilter] = useState<"all" | "rooms" | "cages">("all");
  const origin = window.location.origin;
  const labels = [
    ...(filter !== "cages" ? rooms.map((room) => ({ type: "Room", code: room.name, sub: "Environment log", url: `${origin}/daily-logs?room=${encodeURIComponent(room.id)}` })) : []),
    ...(filter !== "rooms" ? cages.map((cage) => ({ type: "Cage", code: cage.code, sub: `${cage.room.name} · Cage observation`, url: `${origin}/daily-logs?cage=${encodeURIComponent(cage.code)}` })) : []),
  ];
  return <div className="modal-backdrop qr-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="qr-dialog modal-card" role="dialog" aria-modal="true" aria-labelledby="qr-title"><div className="qr-modal-heading no-print"><div><div className="eyebrow">PHYSICAL QUICK ACCESS</div><h2 id="qr-title">Room & cage QR labels</h2><p>Print locally generated QR cards. Scans open the preselected daily log.</p></div><button className="modal-close inline-close" aria-label="Close" onClick={onClose}><X size={18} /></button></div>
    <div className="qr-toolbar no-print"><div className="qr-filter-tabs">{(["all", "rooms", "cages"] as const).map((item) => <button key={item} className={filter === item ? "selected" : ""} onClick={() => setFilter(item)}>{item === "all" ? "All labels" : item === "rooms" ? "Rooms" : "Cages"}</button>)}</div><button className="button button-primary" onClick={() => window.print()}><Printer size={16} /> Print labels</button></div>
    <div className="qr-print-header print-only"><strong>VivaComply · Facility Quick Logs</strong><span>Scan with your phone camera or facility tablet</span></div>
    <div className="qr-label-grid">{labels.map((label) => <article className="qr-label" key={`${label.type}-${label.code}`}><div className="qr-code"><QRCodeSVG value={label.url} size={116} level="M" includeMargin /></div><span className={`qr-type ${label.type.toLowerCase()}`}>{label.type} quick log</span><strong>{label.code}</strong><small>{label.sub}</small><div className="qr-label-foot"><span>VivaComply</span><span>Scan to log</span></div></article>)}</div>
    {labels.length === 0 && <LoadingPlaceholder />}</section></div>;
}

function InstallGuide({ onClose }: { onClose: () => void }) {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return <div className="modal-backdrop"><section className="install-dialog modal-card" role="dialog" aria-modal="true" aria-labelledby="install-title"><button className="modal-close" aria-label="Close" onClick={onClose}><X size={18} /></button><div className="install-symbol"><Smartphone size={23} /></div><div className="eyebrow">VIVACOMPLY ON YOUR DEVICE</div><h2 id="install-title">Add to your home screen</h2><p>Install this secure workspace for quick access to facility logs and alerts.</p>{isIos ? <ol className="install-steps"><li><span>1</span><div><strong>Tap the Share button</strong><small>At the bottom of Safari.</small></div><ArrowUpRight size={16} /></li><li><span>2</span><div><strong>Choose “Add to Home Screen”</strong><small>Scroll the Share sheet to find it.</small></div><Plus size={16} /></li><li><span>3</span><div><strong>Tap Add</strong><small>VivaComply will appear with your apps.</small></div><Check size={16} /></li></ol> : <div className="install-browser-note"><Smartphone size={18} /> Use your browser’s menu and choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>.</div>}<button className="button button-primary button-full" onClick={onClose}>Got it</button><div className="pin-help"><ShieldCheck size={14} /> Push notifications require HTTPS and your permission.</div></section></div>;
}

function PageFootnote() {
  return <footer className="page-footnote"><span><Wifi size={13} /> Facility workspace</span><span>All times shown in local time</span><span>VivaComply · Audit-ready animal care</span></footer>;
}

export default App;
