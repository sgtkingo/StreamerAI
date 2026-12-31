using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Principal;
using System.ServiceProcess;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class ServerTray {
    private const string Server = "StreamerAIServer", Gateway = "StreamerAIGateway";
    private static readonly string[] Actions = { "start", "stop", "restart", "auto-on", "auto-off" };
    private static string Ui(string en, string cs, string de) {
        switch (System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName) {
            case "cs": return cs;
            case "de": return de;
            default: return en;
        }
    }
    [STAThread]
    private static int Main(string[] args) {
        if (args.Length == 2 && args[0] == "--control") {
            try {
                if (Array.IndexOf(Actions, args[1]) < 0 || !new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator)) return 1;
                Control(args[1]); return 0;
            } catch (Exception error) { MessageBox.Show(error.Message, "StreamerAI Server", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1; }
        }
        if (args.Length != 0) return 1;
        bool created;
        using (Mutex single = new Mutex(true, "Local\\StreamerAI-ServerTray", out created)) {
            if (!created) return 0;
            Application.EnableVisualStyles();
            using (TrayContext tray = new TrayContext()) Application.Run(tray);
        }
        return 0;
    }
    private static void Service(string name, bool start) {
        using (ServiceController service = new ServiceController(name)) {
            service.Refresh();
            if (service.Status == ServiceControllerStatus.StartPending) service.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(60));
            if (service.Status == ServiceControllerStatus.StopPending) service.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(60));
            service.Refresh();
            if (start && service.Status != ServiceControllerStatus.Running) { service.Start(); service.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(60)); }
            if (!start && service.Status != ServiceControllerStatus.Stopped) { service.Stop(); service.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(60)); }
        }
    }
    private static void SetAutomatic(string name, bool enabled) {
        string sc = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "sc.exe");
        using (Process process = Process.Start(new ProcessStartInfo(sc, "config " + name + " start= " + (enabled ? "auto" : "demand")) { UseShellExecute = false, CreateNoWindow = true })) {
            if (!process.WaitForExit(30000) || process.ExitCode != 0) throw new InvalidOperationException(Ui("Could not change server startup settings.", "Nastavení spouštění serveru se nepodařilo změnit.", "Die Starteinstellungen des Servers konnten nicht geändert werden."));
        }
    }
    private static void Control(string action) {
        if (action == "auto-on" || action == "auto-off") { SetAutomatic(Server, action == "auto-on"); SetAutomatic(Gateway, action == "auto-on"); return; }
        if (action == "stop" || action == "restart") { Service(Server, false); Service(Gateway, false); }
        if (action == "start" || action == "restart") { Service(Gateway, true); Service(Server, true); }
    }
    private sealed class TrayContext : ApplicationContext {
        private readonly NotifyIcon icon;
        private readonly ContextMenuStrip menu;
        private readonly ToolStripMenuItem start, stop, restart, startup;
        private readonly System.Windows.Forms.Timer timer;
        private bool busy, disposed, reported;
        internal TrayContext() {
            menu = new ContextMenuStrip();
            menu.Items.Add(Ui("Open", "Otevřít", "Öffnen"), null, (s, e) => Open());
            menu.Items.Add(Ui("Network and repair…","Síť a oprava…","Netzwerk und Reparatur…"),null,(s,e)=>Network());
            start = new ToolStripMenuItem(Ui("Start server", "Spustit server", "Server starten"), null, (s, e) => Invoke("start")); menu.Items.Add(start);
            restart = new ToolStripMenuItem(Ui("Restart server", "Restartovat server", "Server neu starten"), null, (s, e) => Invoke("restart")); menu.Items.Add(restart);
            stop = new ToolStripMenuItem(Ui("Stop server", "Zastavit server", "Server stoppen"), null, (s, e) => Invoke("stop")); menu.Items.Add(stop);
            menu.Items.Add(new ToolStripSeparator());
            startup = new ToolStripMenuItem(Ui("Start server when Windows starts", "Spouštět server při startu Windows", "Server mit Windows starten"), null, (s, e) => Invoke(startup.Checked ? "auto-off" : "auto-on")); menu.Items.Add(startup);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(Ui("Exit tray", "Ukončit ikonu v oznamovací oblasti", "Taskleistensymbol schließen"), null, (s, e) => ExitThread());
            menu.Opening += (s, e) => RefreshStatus();
            icon = new NotifyIcon { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = "StreamerAI Server", ContextMenuStrip = menu, Visible = true };
            icon.DoubleClick += (s, e) => Open();
            timer = new System.Windows.Forms.Timer { Interval = 10000 };
            timer.Tick += (s, e) => RefreshStatus(); timer.Start(); RefreshStatus();
        }
        private void Network() {
            try {
                string setup = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath),"StreamerAI-Setup.exe");
                Process.Start(new ProcessStartInfo(setup,"--network") { UseShellExecute=false });
            } catch (Exception error) { MessageBox.Show(error.Message,"StreamerAI Server"); }
        }
        private void Open() { try {
            if (start.Enabled) { Network(); return; }
            Process.Start(new ProcessStartInfo(NetworkPorts.Read().Url) { UseShellExecute = true }); } catch (Exception error) { MessageBox.Show(error.Message, "StreamerAI Server"); } }
        private async void Invoke(string action) {
            if (busy) return;
            busy = true;
            RefreshStatus();
            try {
                int exitCode = await Task.Run(() => {
                    using (Process child = Process.Start(new ProcessStartInfo(Application.ExecutablePath, "--control " + action) { UseShellExecute = true, Verb = "runas" })) {
                        if (child == null) return 1;
                        child.WaitForExit();
                        return child.ExitCode;
                    }
                });
                if (!disposed && exitCode != 0) MessageBox.Show(Ui("The requested action did not complete.", "Požadovanou akci se nepodařilo dokončit.", "Die Aktion konnte nicht abgeschlossen werden."), "StreamerAI Server");
            } catch (Win32Exception error) { if (error.NativeErrorCode != 1223) MessageBox.Show(error.Message, "StreamerAI Server"); }
            catch (Exception error) { MessageBox.Show(error.Message, "StreamerAI Server"); }
            finally {
                busy = false;
                if (!disposed) RefreshStatus();
            }
        }
        private void RefreshStatus() {
            if (busy) {
                start.Enabled = stop.Enabled = restart.Enabled = startup.Enabled = false;
                icon.Text = Ui("StreamerAI Server: applying changes", "StreamerAI Server: provádí změny", "StreamerAI Server: Änderungen werden übernommen");
                return;
            }
            try {
                using (ServiceController server = new ServiceController(Server))
                using (ServiceController gateway = new ServiceController(Gateway)) {
                    bool serverRunning = server.Status == ServiceControllerStatus.Running;
                    bool gatewayRunning = gateway.Status == ServiceControllerStatus.Running;
                    bool running = serverRunning && gatewayRunning;
                    if (!running && !reported && (serverRunning || gatewayRunning)) {
                        icon.ShowBalloonTip(5000,"StreamerAI Server",Ui("Check Network and repair in the tray menu.","V nabídce ikony zvolte Síť a oprava.","Netzwerk und Reparatur im Menü öffnen."),ToolTipIcon.Warning);
                    }
                    reported = !running;
                    start.Enabled = !running; stop.Enabled = serverRunning || gatewayRunning; restart.Enabled = serverRunning || gatewayRunning;
                    icon.Text = running ? Ui("StreamerAI Server: running", "StreamerAI Server: běží", "StreamerAI Server: läuft") : serverRunning || gatewayRunning ? Ui("StreamerAI Server: partially running", "StreamerAI Server: běží jen částečně", "StreamerAI Server: läuft teilweise") : Ui("StreamerAI Server: stopped", "StreamerAI Server: zastaven", "StreamerAI Server: angehalten");
                }
                using (RegistryKey serverKey = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\StreamerAIServer"))
                using (RegistryKey gatewayKey = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\StreamerAIGateway")) {
                    startup.Enabled = serverKey != null && gatewayKey != null;
                    startup.Checked = serverKey != null && gatewayKey != null && Convert.ToInt32(serverKey.GetValue("Start", 3)) == 2 && Convert.ToInt32(gatewayKey.GetValue("Start", 3)) == 2;
                }
            } catch { start.Enabled = stop.Enabled = restart.Enabled = startup.Enabled = false; icon.Text = Ui("StreamerAI Server: unavailable", "StreamerAI Server: nedostupný", "StreamerAI Server: nicht verfügbar"); }
        }
        protected override void Dispose(bool disposing) {
            if (disposing && !disposed) {
                disposed = true;
                timer.Dispose();
                icon.Visible = false;
                Icon image = icon.Icon;
                icon.Dispose();
                image.Dispose();
                menu.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
