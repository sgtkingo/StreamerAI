// Build with scripts/distribution/setup-windows.mjs. No services are changed until Install is clicked.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.IO.Pipes;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Principal;
using ServiceController = System.ServiceProcess.ServiceController;
using ServiceControllerStatus = System.ServiceProcess.ServiceControllerStatus;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Xml;
using Microsoft.Win32;

internal sealed class SetupConfiguration {
    public string version { get; set; }
    public bool reviewOnly { get; set; }
    public bool preview { get; set; }
    public string payloadSha256 { get; set; }
    public long payloadBytes { get; set; }
    public long payloadUnpackedBytes { get; set; }
    public string ollamaUrl { get; set; }
    public string ollamaSha256 { get; set; }
    public long ollamaBytes { get; set; }
    public string clientSha256 { get; set; }
    public long clientBytes { get; set; }
    public string clientVersion { get; set; }
}

internal sealed class SetupFailure : Exception {
    internal readonly string Code;
    internal SetupFailure(string code, string message) : base(message) { Code = code; }
}

internal static class Program {
    internal const string Model = "qwen3.5:4b";
    internal const string ServerUrl = "https://localhost:8443";
    // The first preview's Caddyfile omitted quotes around paths under Program Files.
    private const string BrokenGatewaySha256 = "f9049eabb41ccb266f2da9fc34ca70b7f324dc2ff45648bbbe7903a70eed9d06";
    private const string RepairedGatewaySha256 = "63e03e52e23de7cde4037b770ca4355177c3670524270c9ad432d784779464a0";
    internal static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
    internal static SetupConfiguration Configuration;
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetNamedPipeServerProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe, out uint serverProcessId);

    [STAThread]
    private static int Main(string[] args) {
        try {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("setup-config.json"))
            using (StreamReader reader = new StreamReader(resource)) Configuration = Json.Deserialize<SetupConfiguration>(reader.ReadToEnd());
            if (args.Contains("--self-test")) {
                VerifyPayload();
                VerifyGatewayRepair();
                VerifyClientPayload();
                if (CompareVersions("0.10.0", "0.9.9") <= 0 || CompareVersions("1.0.0-beta.1", "1.0.0") >= 0 || CompareVersions("1.2.3", "1.2.3") != 0) throw new InvalidDataException("Version ordering check failed.");
                var exact = Json.Deserialize<Dictionary<string, object>>("{\"models\":[{\"name\":\"qwen3.5:4b\"}]}");
                var other = Json.Deserialize<Dictionary<string, object>>("{\"models\":[{\"name\":\"qwen3.5:4b-other\",\"description\":\"qwen3.5:4b\"}]}");
                if (!HasModel(exact) || HasModel(other)) throw new InvalidDataException("Exact model matching check failed.");
                foreach (bool directory in new[] { false, true }) foreach (bool privateState in new[] { false, true }) {
                    FileSystemSecurity security = ManagedSecurity(directory, privateState);
                    if (!security.AreAccessRulesProtected || security.GetOwner(typeof(SecurityIdentifier)).Value != "S-1-5-32-544") throw new InvalidDataException("Protected creation ACL check failed.");
                    foreach (FileSystemAccessRule rule in security.GetAccessRules(true, true, typeof(SecurityIdentifier))) {
                        if (rule.IdentityReference.Value == "S-1-5-32-545" && (privateState || rule.FileSystemRights != (FileSystemRights.ReadAndExecute | FileSystemRights.Synchronize))) throw new InvalidDataException("Public program access must be read-only.");
                    }
                }
                if (!NeedsInitialAdministration(Json.Deserialize<Dictionary<string, object>>("{\"enabled\":true,\"claimed\":false}")) || NeedsInitialAdministration(Json.Deserialize<Dictionary<string, object>>("{\"enabled\":true,\"claimed\":true}")) || NeedsInitialAdministration(Json.Deserialize<Dictionary<string, object>>("{\"enabled\":false,\"claimed\":false}"))) throw new InvalidDataException("Owner handoff policy check failed.");
                try { NeedsInitialAdministration(Json.Deserialize<Dictionary<string, object>>("{\"enabled\":\"false\",\"claimed\":false}")); throw new InvalidOperationException("Malformed owner status was accepted."); } catch (InvalidDataException) { }
                var entry = UninstallEntry("1.2.3", @"C:\Program Files\StreamerAI\setup\StreamerAI-Setup.exe", @"C:\Program Files\StreamerAI", 2048);
                if ((string)entry["UninstallString"] != "\"C:\\Program Files\\StreamerAI\\setup\\StreamerAI-Setup.exe\" --uninstall" || (string)entry["QuietUninstallString"] != (string)entry["UninstallString"] + " --quiet" || !(entry["EstimatedSize"] is int) || (string)entry["DisplayVersion"] != "1.2.3") throw new InvalidDataException("Installed apps entry check failed.");
                Console.WriteLine(Json.Serialize(new { format = "streamerai-setup/v1", version = Configuration.version, reviewOnly = Configuration.reviewOnly, preview = Configuration.preview, payloadVerified = true, gatewayRepairVerified = true, exactModelMatchVerified = true, protectedCreationVerified = true, ownerHandoffVerified = true, versionOrderingVerified = true, uninstallEntryVerified = true, clientIncluded = ClientAvailable, clientVersion = Configuration.clientVersion ?? "", serverUrl = ServerUrl, recommendedModel = Model }));
                return 0;
            }
            if (args.Contains("--render-preview") || args.Contains("--preview-image")) {
                Application.EnableVisualStyles();
                using (SetupWindow window = new SetupWindow(false))
                using (Bitmap bitmap = new Bitmap(window.Width, window.Height)) {
                    if (args.Contains("--preview-state")) window.ShowPreviewResult(Argument(args, "--preview-state"));
                    PreparePreviewHandles(window);
                    window.DrawToBitmap(bitmap, new Rectangle(Point.Empty, bitmap.Size));
                    bitmap.Save(Argument(args, args.Contains("--preview-image") ? "--preview-image" : "--render-preview"), System.Drawing.Imaging.ImageFormat.Png);
                }
                return 0;
            }
            if (args.Contains("--uninstall-preview")) {
                // Renders the uninstall window without removing anything.
                Application.EnableVisualStyles();
                using (UninstallWindow window = new UninstallWindow())
                using (Bitmap bitmap = new Bitmap(window.Width, window.Height)) {
                    PreparePreviewHandles(window);
                    window.DrawToBitmap(bitmap, new Rectangle(Point.Empty, bitmap.Size));
                    bitmap.Save(Argument(args, "--uninstall-preview"), System.Drawing.Imaging.ImageFormat.Png);
                }
                return 0;
            }
            if (args.Contains("--check-managed-state")) {
                AssertManagedState(Argument(args, "--check-managed-state"));
                Console.WriteLine("Managed state access checks passed.");
                return 0;
            }
            if (args.Contains("--uninstall-elevated")) return UninstallElevated(args);
            if (args.Contains("--uninstall")) return StartUninstall(args);
            if (args.Contains("--elevated")) return Elevated(args);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupWindow(args.Contains("--configure-ai")));
            return 0;
        } catch (Exception exception) {
            if (args.Contains("--self-test") || args.Contains("--check-managed-state")) Console.Error.WriteLine(exception.GetType().Name + ": " + exception.Message);
            else MessageBox.Show("Setup could not continue. " + exception.Message, "StreamerAI Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    /// <summary>
    /// Registers the per-user streamerai-agent: link. The server service cannot
    /// see the signed-in person's agent hosts (Claude Code, Codex…); this link
    /// lets StreamerAI Settings start the installed connector as that person.
    /// It runs in the normal user process, never with administrator rights.
    /// </summary>
    internal static void RegisterAgentConnector() {
        // After automatic updates the active release differs from this setup's version.
        string release = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI", "releases", InstalledServerVersion() ?? Configuration.version);
        string node = Path.Combine(release, "runtime", "node.exe");
        string connector = Path.Combine(release, "app", "dist", "mcp", "connect.js");
        if (!File.Exists(node) || !File.Exists(connector)) return;
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\streamerai-agent")) {
            key.SetValue("", "URL:StreamerAI Agent Connector");
            key.SetValue("URL Protocol", "");
            using (RegistryKey command = key.CreateSubKey(@"shell\open\command"))
                command.SetValue("", Quote(node) + " " + Quote(connector) + " \"%1\"");
        }
    }

    internal static string Quote(string value) {
        // Windows process argument quoting; no shell interpolation.
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }
    internal static bool ClientAvailable { get { return Configuration.clientBytes > 0 && !String.IsNullOrEmpty(Configuration.clientSha256); } }
    internal static string ClientExecutable() {
        // electron-builder's per-user NSIS default location for productName "StreamerAI Client".
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "StreamerAI Client", "StreamerAI Client.exe");
    }
    internal static void VerifyClientPayload() {
        if (!ClientAvailable) return;
        using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("client-setup.exe")) {
            if (payload == null || payload.Length != Configuration.clientBytes || Hash(payload) != Configuration.clientSha256)
                throw new InvalidDataException("The embedded StreamerAI app installer is damaged.");
        }
    }
    /// <summary>Numeric MAJOR.MINOR.PATCH ordering; a prerelease sorts before its release.</summary>
    internal static int CompareVersions(string left, string right) {
        System.Text.RegularExpressions.Regex pattern = new System.Text.RegularExpressions.Regex(@"^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$");
        System.Text.RegularExpressions.Match a = pattern.Match(left ?? ""), b = pattern.Match(right ?? "");
        if (!a.Success || !b.Success) throw new InvalidDataException("Invalid version.");
        for (int index = 1; index <= 3; index++) {
            int difference = Int64.Parse(a.Groups[index].Value).CompareTo(Int64.Parse(b.Groups[index].Value));
            if (difference != 0) return difference;
        }
        string pa = a.Groups[4].Value, pb = b.Groups[4].Value;
        if (pa == pb) return 0;
        if (pa.Length == 0) return 1;
        if (pb.Length == 0) return -1;
        return String.CompareOrdinal(pa, pb) < 0 ? -1 : 1;
    }
    /// <summary>The active installed server version (current.json, or the 0.1.x service definition); null when none.</summary>
    internal static string InstalledServerVersion() {
        try {
            string program = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI");
            string current = Path.Combine(program, "current.json");
            if (File.Exists(current)) {
                var saved = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(current));
                object version;
                if (saved != null && saved.TryGetValue("version", out version) && version is string) { CompareVersions((string)version, "0.0.0"); return (string)version; }
            }
            string serviceFile = Path.Combine(program, "services", "Server", "StreamerAIServer.xml");
            if (!File.Exists(serviceFile)) return null;
            XmlDocument xml = new XmlDocument { XmlResolver = null };
            using (XmlReader reader = XmlReader.Create(serviceFile, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null })) xml.Load(reader);
            string release = NodeText(xml, "/service/env[@name='STREAMERAI_RELEASE_ROOT']/@value");
            var manifest = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(release, "bundle.json")));
            object installed;
            if (manifest != null && manifest.TryGetValue("version", out installed) && installed is string) { CompareVersions((string)installed, "0.0.0"); return (string)installed; }
        } catch (Exception) { }
        return null;
    }
    internal static string FailureCode(Exception error) {
        SetupFailure known = error as SetupFailure;
        if (known != null) return known.Code;
        if (error is UnauthorizedAccessException) return "ACCESS_DENIED";
        if (error is TimeoutException) return "SETUP_TIMEOUT";
        if (error is InvalidDataException) return "INVALID_INSTALLATION_DATA";
        return "SERVER_SETUP_FAILED";
    }
    private static void PreparePreviewHandles(Control control) {
        // Hidden Forms do not create child native handles via CreateControl alone.
        // Accessing Handle creates them without Show/Shown, so no probe or installation runs.
        IntPtr handle = control.Handle;
        control.PerformLayout();
        foreach (Control child in control.Controls) PreparePreviewHandles(child);
        control.PerformLayout();
    }
    private static readonly string[] ManagedStateAccounts = { "S-1-5-18", "S-1-5-32-544", "S-1-5-19" };
    private static FileSystemSecurity ManagedSecurity(bool directory, bool privateState) {
        FileSystemSecurity security = directory ? (FileSystemSecurity)new DirectorySecurity() : new FileSecurity();
        security.SetAccessRuleProtection(true, false);
        security.SetOwner(new SecurityIdentifier("S-1-5-32-544"));
        foreach (string sid in new[] { "S-1-5-18", "S-1-5-32-544", "S-1-5-19", "S-1-5-32-545" }) {
            if (privateState && sid == "S-1-5-32-545") continue;
            FileSystemRights rights = sid == "S-1-5-18" || sid == "S-1-5-32-544" ? FileSystemRights.FullControl : privateState ? FileSystemRights.Modify : FileSystemRights.ReadAndExecute;
            security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid), rights, directory ? InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit : InheritanceFlags.None, PropagationFlags.None, AccessControlType.Allow));
        }
        return security;
    }
    private static void CreateManagedDirectory(string directory, bool privateState) {
        // Pass the protected ACL at creation, before a filtered administrator token
        // could inherit an individual-owner WRITE_DAC grant from a parent directory.
        Directory.CreateDirectory(directory, (DirectorySecurity)ManagedSecurity(true, privateState));
        AssertManagedPath(directory, privateState);
    }
    private static void CreatePayloadDirectories(string root, string directory) {
        string relative = Path.GetFullPath(directory).Substring(Path.GetFullPath(root).Length).TrimStart(Path.DirectorySeparatorChar);
        string current = root;
        foreach (string part in relative.Split(new[] { Path.DirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries)) {
            current = Path.Combine(current, part); CreateManagedDirectory(current, false);
        }
    }
    private static FileStream CreateManagedFile(string filename, bool privateState, FileMode mode) {
        return new FileStream(filename, mode, FileSystemRights.Write, FileShare.None, 65536, FileOptions.None, (FileSecurity)ManagedSecurity(false, privateState));
    }
    private static void WriteManagedText(string filename, string contents) {
        AssertManagedPath(filename, true);
        using (FileStream file = CreateManagedFile(filename, true, FileMode.Create))
        using (StreamWriter writer = new StreamWriter(file, new UTF8Encoding(false))) writer.Write(contents);
    }
    private static void AssertManagedPath(string filename, bool privateState) {
        FileAttributes attributes;
        try { attributes = File.GetAttributes(filename); }
        catch (FileNotFoundException) { return; }
        catch (DirectoryNotFoundException) { return; }
        if ((attributes & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException("Managed server paths must not contain reparse points.");
        AccessControlSections sections = AccessControlSections.Access | AccessControlSections.Owner;
        FileSystemSecurity security = (attributes & FileAttributes.Directory) != 0
            ? (FileSystemSecurity)Directory.GetAccessControl(filename, sections)
            : File.GetAccessControl(filename, sections);
        string owner = security.GetOwner(typeof(SecurityIdentifier)).Value;
        string[] trusted = privateState ? ManagedStateAccounts : new[] { "S-1-5-18", "S-1-5-32-544" };
        if (!trusted.Contains(owner)) throw new InvalidDataException("Managed server paths are not owned by trusted managed accounts.");
        FileSystemRights writes = FileSystemRights.WriteData | FileSystemRights.AppendData | FileSystemRights.WriteExtendedAttributes | FileSystemRights.WriteAttributes | FileSystemRights.Delete | FileSystemRights.DeleteSubdirectoriesAndFiles | FileSystemRights.ChangePermissions | FileSystemRights.TakeOwnership;
        foreach (FileSystemAccessRule rule in security.GetAccessRules(true, true, typeof(SecurityIdentifier))) {
            if (rule.AccessControlType == AccessControlType.Allow && !trusted.Contains(rule.IdentityReference.Value) && (privateState || (rule.FileSystemRights & writes) != 0))
                throw new InvalidDataException("Managed server paths grant access outside trusted managed accounts.");
        }
    }
    private static void AssertManagedDescendant(string root, string relative, bool privateState) {
        string current = Path.GetFullPath(root);
        AssertManagedPath(current, privateState);
        foreach (string part in relative.Split(new[] { '/', '\\' }, StringSplitOptions.RemoveEmptyEntries)) {
            if (part == "." || part == ".." || part.Contains(":")) throw new InvalidDataException("Invalid managed server path.");
            current = Path.Combine(current, part); AssertManagedPath(current, privateState);
        }
    }
    private static void AssertManagedState(string state) {
        // ProgramData itself uses normal OS ACLs; only this private subtree is scoped here.
        foreach (string relative in new[] { "", "setup-receipt.json", "keys/master.key", "gateway/pki/authorities/local/root.crt" }) AssertManagedDescendant(state, relative, true);
    }
    internal static string Hash(Stream stream) {
        using (SHA256 sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }
    internal static void VerifyPayload() {
        using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("server.zip")) {
            if (payload == null || payload.Length != Configuration.payloadBytes || Hash(payload) != Configuration.payloadSha256)
                throw new InvalidDataException("The embedded server package is damaged.");
        }
    }
    private static void VerifyGatewayRepair() {
        using (Stream template = Assembly.GetExecutingAssembly().GetManifestResourceStream("gateway-repair.caddyfile"))
            if (template == null || Hash(template) != RepairedGatewaySha256) throw new InvalidDataException("The HTTPS gateway repair is damaged.");
    }
    private static string NodeText(XmlDocument document, string xpath) {
        XmlNode node = document.SelectSingleNode(xpath);
        if (node == null) throw new InvalidDataException("The installed HTTPS gateway service definition is incomplete.");
        return node.InnerText;
    }
    private static void RepairPreviousGateway(string program, string state, string release, Action<string> progress) {
        string installedConfig = Path.Combine(release, "service", "Caddyfile");
        AssertManagedDescendant(program, "releases/" + Configuration.version + "/service/Caddyfile", false);
        string installedHash;
        using (FileStream file = File.OpenRead(installedConfig)) installedHash = Hash(file);
        if (installedHash != BrokenGatewaySha256) return;
        VerifyGatewayRepair();
        string serviceRelative = "services/Gateway/StreamerAIGateway.xml";
        AssertManagedDescendant(program, serviceRelative, false);
        string serviceFile = Path.Combine(program, "services", "Gateway", "StreamerAIGateway.xml");
        XmlDocument xml = new XmlDocument { XmlResolver = null };
        using (XmlReader reader = XmlReader.Create(serviceFile, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null })) xml.Load(reader);
        string oldArguments = "run --config " + Quote(installedConfig) + " --adapter caddyfile";
        string repairFile = Path.Combine(state, "gateway", "repair.Caddyfile");
        string repairedArguments = "run --config " + Quote(repairFile) + " --adapter caddyfile";
        string arguments = NodeText(xml, "/service/arguments");
        if (NodeText(xml, "/service/id") != "StreamerAIGateway" ||
            !NodeText(xml, "/service/executable").Equals(Path.Combine(release, "bin", "caddy.exe"), StringComparison.OrdinalIgnoreCase) ||
            NodeText(xml, "/service/serviceaccount/domain") != "NT AUTHORITY" ||
            NodeText(xml, "/service/serviceaccount/user") != "LocalService" ||
            NodeText(xml, "/service/env[@name='STREAMERAI_STATE_ROOT']/@value") != state ||
            NodeText(xml, "/service/env[@name='STREAMERAI_RELEASE_ROOT']/@value") != release ||
            (arguments != oldArguments && arguments != repairedArguments))
            throw new InvalidDataException("The installed HTTPS gateway definition differs from the known preview; automatic repair was not applied.");
        progress("Repairing the previous HTTPS gateway setup…");
        AssertManagedDescendant(state, "gateway/repair.Caddyfile", true);
        if (!File.Exists(repairFile)) {
            using (Stream template = Assembly.GetExecutingAssembly().GetManifestResourceStream("gateway-repair.caddyfile"))
            using (FileStream target = CreateManagedFile(repairFile, true, FileMode.CreateNew)) template.CopyTo(target);
        }
        using (FileStream existing = File.OpenRead(repairFile))
            if (Hash(existing) != RepairedGatewaySha256) throw new InvalidDataException("An existing HTTPS gateway repair file differs from the verified template.");
        if (arguments != repairedArguments) {
            xml.SelectSingleNode("/service/arguments").InnerText = repairedArguments;
            string temporary = serviceFile + ".repair-" + Guid.NewGuid().ToString("N");
            try {
                using (FileStream file = CreateManagedFile(temporary, false, FileMode.CreateNew)) xml.Save(file);
                AssertManagedDescendant(program, serviceRelative, false);
                File.Replace(temporary, serviceFile, null);
            } finally { if (File.Exists(temporary)) File.Delete(temporary); }
        }
        using (ServiceController gateway = new ServiceController("StreamerAIGateway")) {
            gateway.Refresh();
            if (gateway.Status == ServiceControllerStatus.StopPending) gateway.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(30));
            gateway.Refresh();
            if (gateway.Status == ServiceControllerStatus.Stopped) {
                gateway.Start();
                gateway.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(30));
            } else if (gateway.Status != ServiceControllerStatus.Running)
                throw new InvalidOperationException("The HTTPS gateway is in an unexpected service state.");
        }
    }
    private static string ExtractPayload() {
        VerifyPayload();
        // Elevated payloads must not execute from a user-writable TEMP directory.
        string temporary = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI.SetupStaging-" + Guid.NewGuid().ToString("N"));
        CreateManagedDirectory(temporary, false);
        string root = Path.GetFullPath(temporary) + Path.DirectorySeparatorChar;
        try {
        using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("server.zip"))
        using (ZipArchive archive = new ZipArchive(payload, ZipArchiveMode.Read)) {
            if (archive.Entries.Count > 50000) throw new InvalidDataException("Server package has too many entries.");
            long total = 0;
            HashSet<string> names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (ZipArchiveEntry entry in archive.Entries) {
                total += entry.Length;
                string destination = Path.GetFullPath(Path.Combine(temporary, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                if (!destination.StartsWith(root, StringComparison.OrdinalIgnoreCase) || entry.FullName.Contains(":") || !names.Add(destination) || total > 8L * 1024 * 1024 * 1024)
                    throw new InvalidDataException("The server package has unsafe paths or size.");
                if (entry.Name.Length == 0) CreatePayloadDirectories(temporary, destination);
                else {
                    CreatePayloadDirectories(temporary, Path.GetDirectoryName(destination));
                    using (Stream source = entry.Open())
                    using (FileStream target = CreateManagedFile(destination, false, FileMode.CreateNew)) source.CopyTo(target);
                }
            }
        }
        string[] candidates = Directory.GetFiles(temporary, "bundle.json", SearchOption.AllDirectories);
        if (candidates.Length != 1) throw new InvalidDataException("The package must contain exactly one server bundle.");
        return Path.GetDirectoryName(candidates[0]);
        } catch { try { CleanupExtracted(temporary); } catch { } throw; }
    }
    private static void CleanupExtracted(string release) {
        if (release == null) return;
        string root = Path.GetFullPath(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles)) + Path.DirectorySeparatorChar;
        string candidate = Path.GetFullPath(release);
        // Only our per-run extraction root may be removed; never walk arbitrary paths.
        while (candidate.StartsWith(root, StringComparison.OrdinalIgnoreCase) && !Path.GetFileName(candidate).StartsWith("StreamerAI.SetupStaging-", StringComparison.Ordinal)) {
            string parent = Path.GetDirectoryName(candidate);
            if (parent == null || parent == candidate) return;
            candidate = parent;
        }
        if (candidate.StartsWith(root, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(candidate).StartsWith("StreamerAI.SetupStaging-", StringComparison.Ordinal)) Directory.Delete(candidate, true);
    }
    private static string Argument(string[] args, string name) {
        int index = Array.IndexOf(args, name);
        if (index < 0 || index + 1 >= args.Length) throw new ArgumentException("A setup control argument is missing.");
        return args[index + 1];
    }
    /// <summary>Connects an elevated child to the setup window that started it, after verifying that process.</summary>
    private static StreamWriter ConnectToParent(string[] args) {
        string pipeName = Argument(args, "--pipe");
        int parentId;
        Guid parsedPipe;
        if (!Guid.TryParseExact(pipeName, "N", out parsedPipe) || !Int32.TryParse(Argument(args, "--parent"), out parentId)) throw new ArgumentException("Invalid setup process identity.");
        NamedPipeClientStream pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.Out, PipeOptions.None);
        try {
            pipe.Connect(30000);
            uint actualParent;
            if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle, out actualParent) || actualParent != (uint)parentId) throw new InvalidOperationException("Setup process identity could not be verified.");
            return new StreamWriter(pipe, new UTF8Encoding(false)) { AutoFlush = true };
        } catch { pipe.Dispose(); throw; }
    }
    private static int Elevated(string[] args) {
        if (Configuration.reviewOnly) throw new InvalidOperationException("This review build cannot install services.");
        {
            using (StreamWriter writer = ConnectToParent(args)) {
                Action<string> progress = value => writer.WriteLine(Json.Serialize(new { kind = "progress", message = value }));
                string release = null;
                try {
                    using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) if (!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator)) throw new InvalidOperationException("Administrator permission was not granted.");
                    progress("Verifying and preparing the server package…");
                    string state = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "StreamerAI");
                    string receipt = Path.Combine(state, "setup-receipt.json");
                    AssertManagedState(state);
                    bool resume = false;
                    if (File.Exists(receipt)) {
                        var saved = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(receipt));
                        resume = saved.ContainsKey("version") && Convert.ToString(saved["version"]) == Configuration.version && saved.ContainsKey("phase") && Convert.ToString(saved["phase"]) == "services-installed";
                    }
                    string installedRelease = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI", "releases", Configuration.version);
                    string installedVersion = InstalledServerVersion();
                    if (installedVersion != null && CompareVersions(installedVersion, Configuration.version) > 0)
                        throw new SetupFailure("NEWER_SERVER_INSTALLED", "StreamerAI " + installedVersion + " is already installed and is newer than this setup (" + Configuration.version + "). Nothing was changed.");
                    // Same version installed: repair the remaining steps without reinstalling services.
                    if (installedVersion == Configuration.version && Directory.Exists(installedRelease)) resume = true;
                    bool upgrade = installedVersion != null && !resume;
                    if (resume) {
                        string program = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI");
                        foreach (string relative in new[] { "releases/" + Configuration.version + "/runtime/node.exe", "releases/" + Configuration.version + "/service/verify-bundle.mjs", "releases/" + Configuration.version + "/bundle.json", "setup/StreamerAI-Setup.exe" }) AssertManagedDescendant(program, relative, false);
                    }
                    release = resume ? installedRelease : ExtractPayload();
                    string node = Path.Combine(release, "runtime", "node.exe");
                    Run(node, Quote(Path.Combine(release, "service", "verify-bundle.mjs")) + " " + Quote(release) + " --complete", release, 120000);
                    if (upgrade) {
                        progress("Upgrading the StreamerAI server from " + installedVersion + " to " + Configuration.version + ". Your household and settings are kept…");
                        // Place the release first: Windows cannot move a folder whose node.exe is running.
                        string program = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI");
                        AssertManagedDescendant(program, "releases", false);
                        if (Directory.Exists(installedRelease)) { AssertManagedDescendant(program, "releases/" + Configuration.version, false); Directory.Delete(installedRelease, true); }
                        Directory.Move(release, installedRelease);
                        release = installedRelease;
                        node = Path.Combine(release, "runtime", "node.exe");
                        try {
                            Run(node, Quote(Path.Combine(release, "service", "updater.mjs")) + " activate --source " + Quote(release), program, 600000);
                        } catch (InvalidOperationException error) {
                            throw new SetupFailure(error.Message.Contains("restored") ? "UPGRADE_ROLLED_BACK" : "UPGRADE_FAILED", error.Message + " Your previous server and data were kept.");
                        }
                        WriteManagedText(receipt, Json.Serialize(new { version = Configuration.version, phase = "services-installed" }));
                    } else if (!resume) {
                        progress("Installing the StreamerAI services and protected data directory…");
                        string powerShell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "powershell.exe");
                        Run(powerShell, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File " + Quote(Path.Combine(release, "service", "install-windows.ps1")) + " -Apply -AllowPrototype", release, 180000);
                        WriteManagedText(receipt, Json.Serialize(new { version = Configuration.version, phase = "services-installed" }));
                    } else {
                        progress("Completing the previous local server setup…");
                        RepairPreviousGateway(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI"), state, release, progress);
                    }
                    string certificateFile = Path.Combine(state, "gateway", "pki", "authorities", "local", "root.crt");
                    progress("Preparing trusted local HTTPS for this computer…");
                    try { WaitForFile(certificateFile, 60000); }
                    catch (TimeoutException) {
                        using (ServiceController gateway = new ServiceController("StreamerAIGateway")) {
                            gateway.Refresh();
                            throw new SetupFailure("GATEWAY_CERTIFICATE_TIMEOUT", "The HTTPS gateway did not create its certificate (service: " + gateway.Status + "). Check the StreamerAIGateway service log and retry setup. Existing data was preserved.");
                        }
                    }
                    AssertManagedState(state);
                    using (X509Certificate2 certificate = new X509Certificate2(certificateFile)) {
                        bool isCa = certificate.Extensions.OfType<X509BasicConstraintsExtension>().Any(extension => extension.CertificateAuthority);
                        if (!isCa || certificate.HasPrivateKey) throw new InvalidDataException("The local HTTPS certificate is not a public CA certificate.");
                        using (X509Store store = new X509Store(StoreName.Root, StoreLocation.LocalMachine)) { store.Open(OpenFlags.ReadWrite); store.Add(certificate); }
                        progress("Checking the server through its own trusted HTTPS certificate…");
                        WaitForTrustedServer(certificate.Thumbprint);
                        NeedsInitialAdministration(ReadTrustedServerJson("/api/v1/installation/status", certificate.Thumbprint));
                    }
                    progress("Creating Start menu shortcuts…");
                    string setupDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI", "setup");
                    CreateManagedDirectory(setupDirectory, false);
                    string retainedSetup = Path.Combine(setupDirectory, "StreamerAI-Setup.exe");
                    if (!Path.GetFullPath(Assembly.GetExecutingAssembly().Location).Equals(Path.GetFullPath(retainedSetup), StringComparison.OrdinalIgnoreCase)) {
                        AssertManagedPath(retainedSetup, false);
                        using (FileStream source = File.OpenRead(Assembly.GetExecutingAssembly().Location))
                        using (FileStream destination = CreateManagedFile(retainedSetup, false, resume || upgrade ? FileMode.Create : FileMode.CreateNew)) source.CopyTo(destination);
                    }
                    string trayPath = Path.Combine(setupDirectory, "StreamerAI-Server-Tray.exe");
                    StopTray(trayPath);
                    AssertManagedPath(trayPath, false);
                    using (Stream trayResource = Assembly.GetExecutingAssembly().GetManifestResourceStream("server-tray.exe"))
                    using (FileStream trayFile = CreateManagedFile(trayPath, false, FileMode.Create)) trayResource.CopyTo(trayFile);
                    using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
                    using (RegistryKey run = machine.CreateSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Run")) run.SetValue("StreamerAIServerTray", Quote(trayPath));
                    string menu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "StreamerAI");
                    Directory.CreateDirectory(menu);
                    File.WriteAllText(Path.Combine(menu, "Open StreamerAI.url"), "[InternetShortcut]\r\nURL=" + ServerUrl + "\r\n", Encoding.ASCII);
                    Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                    object shell = Activator.CreateInstance(shellType);
                    object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { Path.Combine(menu, "Configure local AI.lnk") });
                    shortcut.GetType().InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { retainedSetup });
                    shortcut.GetType().InvokeMember("Arguments", BindingFlags.SetProperty, null, shortcut, new object[] { "--configure-ai" });
                    shortcut.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, new object[0]);
                    object trayShortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { Path.Combine(menu, "StreamerAI Server Tray.lnk") });
                    trayShortcut.GetType().InvokeMember("TargetPath", BindingFlags.SetProperty, null, trayShortcut, new object[] { trayPath });
                    trayShortcut.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, trayShortcut, new object[0]);
                    progress("Registering StreamerAI in Installed apps…");
                    RegisterUninstallEntry(InstalledServerVersion() ?? Configuration.version, retainedSetup);
                    WriteManagedText(receipt, Json.Serialize(new { version = Configuration.version, phase = "complete" }));
                    writer.WriteLine(Json.Serialize(new { kind = "installed" }));
                    return 0;
                } catch (Exception exception) {
                    writer.WriteLine(Json.Serialize(new { kind = "error", code = FailureCode(exception), message = exception.Message }));
                    return 1;
                } finally {
                    try { CleanupExtracted(release); } catch { /* the OS temp directory may be cleaned later */ }
                }
            }
        }
    }
    // ------------------------------------------------------------------ uninstall
    internal const string UninstallKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\StreamerAIServer";
    internal static string ProgramRoot { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI"); } }
    internal static string StateRoot { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "StreamerAI"); } }
    private static readonly string[] ServiceNames = { "Updater", "Gateway", "Server" };

    /// <summary>The Installed apps entry; uninstalling runs the setup retained in Program Files.</summary>
    internal static Dictionary<string, object> UninstallEntry(string version, string setup, string program, long kilobytes) {
        return new Dictionary<string, object> {
            { "DisplayName", "StreamerAI Server" },
            { "DisplayVersion", version },
            { "Publisher", "StreamerAI" },
            { "DisplayIcon", setup + ",0" },
            { "InstallLocation", program },
            { "UninstallString", Quote(setup) + " --uninstall" },
            { "QuietUninstallString", Quote(setup) + " --uninstall --quiet" },
            { "URLInfoAbout", "https://github.com/sgtkingo/StreamerAI" },
            { "InstallDate", DateTime.Now.ToString("yyyyMMdd") },
            { "NoModify", 1 },
            { "NoRepair", 1 },
            { "EstimatedSize", (int)Math.Min(Int32.MaxValue, Math.Max(0, kilobytes)) },
        };
    }
    private static void RegisterUninstallEntry(string version, string setup) {
        long bytes = 0;
        try { bytes = new DirectoryInfo(ProgramRoot).EnumerateFiles("*", SearchOption.AllDirectories).Sum(file => file.Length); } catch { /* size is informational */ }
        using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
        using (RegistryKey key = machine.CreateSubKey(UninstallKey)) {
            foreach (KeyValuePair<string, object> value in UninstallEntry(version, setup, ProgramRoot, bytes / 1024))
                key.SetValue(value.Key, value.Value, value.Value is int ? RegistryValueKind.DWord : RegistryValueKind.String);
        }
    }

    /// <summary>
    /// Entry point for --uninstall. The retained setup lives inside the folder it
    /// removes, so it first re-runs itself from a temporary copy.
    /// </summary>
    private static int StartUninstall(string[] args) {
        string self = Assembly.GetExecutingAssembly().Location;
        bool quiet = args.Contains("--quiet");
        if (!args.Contains("--relocated")) {
            string temporary = Path.Combine(Path.GetTempPath(), "StreamerAI-Uninstall-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temporary);
            string copy = Path.Combine(temporary, "StreamerAI-Setup.exe");
            File.Copy(self, copy);
            string forwarded = String.Join(" ", args.Where(arg => arg == "--uninstall" || arg == "--quiet" || arg == "--delete-data")) + " --relocated";
            using (Process child = Process.Start(new ProcessStartInfo(copy, forwarded) { UseShellExecute = false })) {
                if (!quiet) return 0;
                child.WaitForExit();
                return child.ExitCode;
            }
        }
        try {
            if (!quiet) {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new UninstallWindow());
                return 0;
            }
            if (!IsAdministrator()) {
                // Quiet removal from a standard account asks for elevation once.
                using (Process child = Process.Start(new ProcessStartInfo(self, String.Join(" ", args)) { UseShellExecute = true, Verb = "runas" })) {
                    child.WaitForExit();
                    return child.ExitCode;
                }
            }
            UninstallServer(args.Contains("--delete-data"), Console.WriteLine);
            return 0;
        } catch (Exception exception) {
            if (quiet) Console.Error.WriteLine(FailureCode(exception) + ": " + exception.Message);
            else MessageBox.Show("StreamerAI could not be removed. " + exception.Message, "Remove StreamerAI", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        } finally {
            ScheduleTemporaryCleanup(self);
        }
    }
    internal static bool IsAdministrator() {
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
    }
    /// <summary>Removes the temporary uninstaller copy after this process exits.</summary>
    private static void ScheduleTemporaryCleanup(string self) {
        try {
            string directory = Path.GetDirectoryName(Path.GetFullPath(self));
            string temporary = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!directory.StartsWith(temporary, StringComparison.OrdinalIgnoreCase) || !Path.GetFileName(directory).StartsWith("StreamerAI-Uninstall-", StringComparison.Ordinal)) return;
            string shell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "cmd.exe");
            Process.Start(new ProcessStartInfo(shell, "/d /c ping -n 6 127.0.0.1 >nul & rd /s /q " + Quote(directory)) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() });
        } catch { /* the OS temp directory is cleaned later */ }
    }
    private static int UninstallElevated(string[] args) {
        using (StreamWriter writer = ConnectToParent(args)) {
            try {
                if (!IsAdministrator()) throw new InvalidOperationException("Administrator permission was not granted.");
                UninstallServer(args.Contains("--delete-data"), message => writer.WriteLine(Json.Serialize(new { kind = "progress", message = message })));
                writer.WriteLine(Json.Serialize(new { kind = "uninstalled" }));
                return 0;
            } catch (Exception exception) {
                writer.WriteLine(Json.Serialize(new { kind = "error", code = FailureCode(exception), message = exception.Message }));
                return 1;
            }
        }
    }

    /// <summary>
    /// Removes the server: services, trusted local HTTPS root, shortcuts, program
    /// files and the Installed apps entry (last, so a failed removal can be retried).
    /// Household data stays unless the owner explicitly asked to delete it.
    /// </summary>
    internal static void UninstallServer(bool deleteData, Action<string> progress) {
        string program = ProgramRoot, state = StateRoot;
        AssertRemovableRoot(program);
        AssertRemovableRoot(state);
        using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
        using (RegistryKey run = machine.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Run", true)) if (run != null) run.DeleteValue("StreamerAIServerTray", false);
        StopTray(Path.Combine(program, "setup", "StreamerAI-Server-Tray.exe"));
        progress("Stopping and removing the StreamerAI services…");
        foreach (string service in ServiceNames) RemoveService(program, service);
        progress("Removing the local HTTPS certificate from this computer…");
        RemoveTrustedRoot(state);
        progress("Removing Start menu shortcuts…");
        string menu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "StreamerAI");
        foreach (string name in new[] { "Open StreamerAI.url", "Configure local AI.lnk", "StreamerAI Server Tray.lnk" }) {
            string shortcut = Path.Combine(menu, name);
            if (File.Exists(shortcut)) File.Delete(shortcut);
        }
        try { if (Directory.Exists(menu) && !Directory.EnumerateFileSystemEntries(menu).Any()) Directory.Delete(menu); } catch (IOException) { }
        progress("Removing the program files…");
        DeleteTree(program);
        if (deleteData) {
            progress("Deleting household data…");
            DeleteTree(state);
        } else {
            // The receipt describes this installation, not the household.
            string receipt = Path.Combine(state, "setup-receipt.json");
            if (File.Exists(receipt)) File.Delete(receipt);
        }
        using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)) machine.DeleteSubKeyTree(UninstallKey, false);
        progress("StreamerAI Server was removed.");
    }
    private static void StopTray(string trayPath) {
        foreach (Process process in Process.GetProcessesByName("StreamerAI-Server-Tray")) using (process) {
            try {
                if (String.Equals(Path.GetFullPath(process.MainModule.FileName), Path.GetFullPath(trayPath), StringComparison.OrdinalIgnoreCase)) {
                    process.Kill();
                    if (!process.WaitForExit(10000)) throw new TimeoutException("The StreamerAI tray did not close.");
                }
            } catch (InvalidOperationException) { }
        }
    }
    private static void AssertRemovableRoot(string root) {
        string expected = Path.GetFullPath(root);
        if (!expected.Equals(Path.GetFullPath(ProgramRoot), StringComparison.OrdinalIgnoreCase) && !expected.Equals(Path.GetFullPath(StateRoot), StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Refusing to remove an unexpected directory.");
        if (Directory.Exists(expected) && (File.GetAttributes(expected) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("Refusing to remove a StreamerAI directory that is a link.");
    }
    private static bool ServiceExists(string name) {
        return ServiceController.GetServices().Any(service => service.ServiceName.Equals(name, StringComparison.OrdinalIgnoreCase));
    }
    private static void RemoveService(string program, string service) {
        string name = "StreamerAI" + service;
        if (!ServiceExists(name)) return;
        string wrapper = Path.Combine(program, "services", service, name + ".exe");
        try {
            using (ServiceController controller = new ServiceController(name)) {
                if (controller.Status != ServiceControllerStatus.Stopped) {
                    controller.Stop();
                    controller.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(90));
                }
            }
        } catch (Exception) { /* removal below still marks it for deletion */ }
        bool removed = false;
        if (File.Exists(wrapper)) {
            try { Run(wrapper, "uninstall", Path.GetDirectoryName(wrapper), 120000); removed = true; } catch (Exception) { }
        }
        if (!removed) Run(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "sc.exe"), "delete " + name, Path.GetTempPath(), 60000);
        // Windows finishes deleting a service once no tool holds it open.
        DateTime until = DateTime.UtcNow.AddSeconds(30);
        while (ServiceExists(name) && DateTime.UtcNow < until) Thread.Sleep(500);
    }
    private static void RemoveTrustedRoot(string state) {
        string file = Path.Combine(state, "gateway", "pki", "authorities", "local", "root.crt");
        if (!File.Exists(file)) return;
        using (X509Certificate2 certificate = new X509Certificate2(file))
        using (X509Store store = new X509Store(StoreName.Root, StoreLocation.LocalMachine)) {
            store.Open(OpenFlags.ReadWrite);
            foreach (X509Certificate2 match in store.Certificates.Find(X509FindType.FindByThumbprint, certificate.Thumbprint, false)) store.Remove(match);
        }
    }
    /// <summary>Deletes a directory tree without following links; retries while stopped services release files.</summary>
    private static void DeleteTree(string root) {
        if (!Directory.Exists(root)) return;
        for (int attempt = 1; ; attempt++) {
            try { DeleteEntries(new DirectoryInfo(root)); return; }
            catch (Exception error) {
                if (!(error is IOException || error is UnauthorizedAccessException)) throw;
                if (attempt >= 20) throw new SetupFailure("FILES_IN_USE", "Some StreamerAI files are still in use (" + root + "). Restart Windows and remove StreamerAI again; nothing else needs to be done first.");
                Thread.Sleep(1000);
            }
        }
    }
    private static void DeleteEntries(DirectoryInfo directory) {
        if ((directory.Attributes & FileAttributes.ReparsePoint) == 0) {
            foreach (FileSystemInfo entry in directory.EnumerateFileSystemInfos()) {
                if (entry is DirectoryInfo) DeleteEntries((DirectoryInfo)entry);
                else { entry.Attributes = FileAttributes.Normal; entry.Delete(); }
            }
        }
        directory.Attributes = FileAttributes.Directory;
        directory.Delete(false);
    }
    /// <summary>The per-user parts: the desktop app (if chosen) and the agent connector link.</summary>
    internal static void UninstallUserParts(bool removeClient) {
        try { Registry.CurrentUser.DeleteSubKeyTree(@"Software\Classes\streamerai-agent", false); } catch (Exception) { }
        if (!removeClient) return;
        string executable = ClientExecutable();
        string uninstaller = Path.Combine(Path.GetDirectoryName(executable), "Uninstall StreamerAI Client.exe");
        if (!File.Exists(uninstaller)) return;
        Run(uninstaller, "/currentuser /S", Path.GetTempPath(), 300000);
        // The NSIS uninstaller continues from a temporary copy after it returns.
        DateTime until = DateTime.UtcNow.AddSeconds(90);
        while (File.Exists(executable) && DateTime.UtcNow < until) Thread.Sleep(500);
        if (File.Exists(executable)) throw new SetupFailure("CLIENT_REMOVAL_FAILED", "The StreamerAI app for this PC is still installed. Close it and remove it in Settings → Apps.");
    }

    internal static void Run(string executable, string arguments, string directory, int timeout) {
        using (Process process = Process.Start(new ProcessStartInfo(executable, arguments) { WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true })) {
            Task<string> output = process.StandardOutput.ReadToEndAsync();
            Task<string> error = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(timeout)) throw new TimeoutException("An installation step did not finish in time. Check the service status before retrying.");
            Task.WaitAll(output, error);
            if (process.ExitCode != 0) throw new InvalidOperationException("An installation step failed. " + Truncate(error.Result.Length > 0 ? error.Result : output.Result, 500));
        }
    }
    internal static string Truncate(string value, int maximum) { return value.Length <= maximum ? value : value.Substring(0, maximum); }
    internal static void WaitForFile(string filename, int milliseconds) {
        DateTime until = DateTime.UtcNow.AddMilliseconds(milliseconds);
        while (!File.Exists(filename) && DateTime.UtcNow < until) Thread.Sleep(500);
        if (!File.Exists(filename)) throw new TimeoutException("The server did not become ready. Your existing data has been preserved.");
    }
    private static void WaitForTrustedServer(string rootThumbprint) {
        DateTime until = DateTime.UtcNow.AddSeconds(60);
        for (;;) {
            try {
                var result = ReadTrustedServerJson("/api/v1/health/ready", rootThumbprint); object status;
                if (result.TryGetValue("status", out status) && Convert.ToString(status) == "ready") return;
            } catch { }
            if (DateTime.UtcNow >= until) throw new SetupFailure("HTTPS_READINESS_FAILED", "The server is not ready through its own HTTPS certificate. Check local port conflicts, then retry setup.");
            Thread.Sleep(1000);
        }
    }
    private static IDictionary<string, object> ReadTrustedServerJson(string path, string rootThumbprint) {
        HttpWebRequest request = (HttpWebRequest)WebRequest.Create(ServerUrl + path);
        request.Proxy = null; request.Timeout = 5000; request.ReadWriteTimeout = 5000; request.AllowAutoRedirect = false;
        request.ServerCertificateValidationCallback = (sender, certificate, chain, errors) => errors == System.Net.Security.SslPolicyErrors.None && chain != null && chain.ChainElements.Count > 0 && chain.ChainElements[chain.ChainElements.Count - 1].Certificate.Thumbprint.Equals(rootThumbprint, StringComparison.OrdinalIgnoreCase);
        using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
        using (StreamReader reader = new StreamReader(response.GetResponseStream())) {
            char[] buffer = new char[65536]; int length = reader.ReadBlock(buffer, 0, buffer.Length);
            if (response.StatusCode != HttpStatusCode.OK || length == buffer.Length || reader.Read() != -1) throw new InvalidDataException("The local server status response is invalid or too large.");
            var result = Json.Deserialize<Dictionary<string, object>>(new string(buffer, 0, length));
            if (result == null) throw new InvalidDataException("The local server status response is invalid.");
            return result;
        }
    }
    private static bool NeedsInitialAdministration(IDictionary<string, object> status) {
        object enabled, claimed;
        if (!status.TryGetValue("enabled", out enabled) || !(enabled is bool) || !status.TryGetValue("claimed", out claimed) || !(claimed is bool)) throw new InvalidDataException("The server owner status must contain valid boolean fields.");
        return (bool)enabled && !(bool)claimed;
    }
    internal static IDictionary<string, object> ReadJson(string url, int timeout) {
        HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
        request.Proxy = null; request.Timeout = timeout; request.ReadWriteTimeout = timeout; request.AllowAutoRedirect = false;
        using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
        using (StreamReader reader = new StreamReader(response.GetResponseStream())) {
            char[] buffer = new char[1024 * 1024]; int length = reader.ReadBlock(buffer, 0, buffer.Length);
            if (length == buffer.Length || reader.Read() != -1) throw new InvalidDataException("The local AI response is too large.");
            return Json.Deserialize<Dictionary<string, object>>(new string(buffer, 0, length));
        }
    }
    internal static bool OllamaReady() {
        var info = ReadJson("http://127.0.0.1:11434/api/version", 3000);
        object version;
        return info.TryGetValue("version", out version) && version is string && System.Text.RegularExpressions.Regex.IsMatch((string)version, "^[0-9]+\\.[0-9]+\\.[0-9]+(?:[a-zA-Z0-9.+-]*)$");
    }
    internal static bool HasModel(IDictionary<string, object> tags) {
        object raw;
        if (!tags.TryGetValue("models", out raw)) return false;
        var models = raw as System.Collections.IEnumerable;
        if (models == null || raw is string) return false;
        foreach (object item in models) {
            var model = item as IDictionary<string, object>; object name, identifier;
            if (model != null && ((model.TryGetValue("name", out name) && Convert.ToString(name) == Model) || (model.TryGetValue("model", out identifier) && Convert.ToString(identifier) == Model))) return true;
        }
        return false;
    }
}

internal sealed partial class SetupWindow : Form {
    private readonly bool configureOnly;
    private readonly Label title = new Label();
    private readonly Label summary = new Label();
    private readonly Label privacy = new Label();
    private readonly Label status = new Label();
    private readonly Label aiStatus = new Label();
    private readonly Label runtimeNotice = new Label();
    private readonly Label modelNotice = new Label();
    private readonly CheckBox installAi = new CheckBox();
    private readonly CheckBox downloadModel = new CheckBox();
    private readonly Button install = new Button();
    private readonly Button cancel = new Button();
    private readonly ProgressBar progress = new ProgressBar();
    private readonly Panel result = new Panel();
    private readonly Label resultSymbol = new Label();
    private readonly Label resultTitle = new Label();
    private readonly Label resultSummary = new Label();
    private readonly Label detailsTitle = new Label();
    private readonly Label nextTitle = new Label();
    private readonly Label nextHint = new Label();
    private readonly Label stageLabel = new Label();
    private readonly TextBox resultDetails = new TextBox();
    private readonly CheckBox installServer = new CheckBox();
    private readonly CheckBox installClient = new CheckBox();
    private readonly string installedServerVersion = Program.InstalledServerVersion();
    private bool working, installed, clientInstalled, aiAvailable, modelAvailable, aiFailed, skipRequested;
    private CancellationTokenSource aiCancellation;
    private bool serverAllowed = true;
    private bool ServerSelected { get { return !configureOnly && serverAllowed && installServer.Checked; } }
    private bool ClientSelected { get { return !configureOnly && Program.ClientAvailable && installClient.Checked; } }

    internal SetupWindow(bool configureOnly) {
        this.configureOnly = configureOnly;
        Text = configureOnly ? "StreamerAI — Configure local AI" : "StreamerAI Setup" + (Program.Configuration.preview ? " — Preview" : "");
        int offset = configureOnly ? 0 : 75;
        MaximizeBox = false;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        stageLabel.Location = new Point(285, 23); stageLabel.Size = new Size(330, 28);
        stageLabel.TextAlign = ContentAlignment.MiddleRight;
        stageLabel.Font = new Font("Segoe UI", 9, FontStyle.Bold);
        stageLabel.ForeColor = Color.FromArgb(179, 197, 208);
        stageLabel.Text = "SETUP     /     " + Program.Configuration.version;
        ClientSize = new Size(650, 520 + offset); MinimumSize = new Size(666, 559 + offset); StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(20, 21, 29); ForeColor = Color.FromArgb(242, 238, 231); Font = new Font("Segoe UI", 10);
        Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        Label brand = new Label { Text = "STREAMER", Font = new Font("Segoe UI", 13, FontStyle.Bold), ForeColor = Color.FromArgb(229, 9, 20), AutoSize = true, Location = new Point(30, 25) };
        Label brandAi = new Label { Text = "AI", Font = new Font("Segoe UI", 13, FontStyle.Bold), ForeColor = Color.White, AutoSize = true, Location = new Point(127, 25) };
        title.Text = configureOnly ? "Set up local AI" : "Choose what to install"; title.Font = new Font("Segoe UI", 23, FontStyle.Regular); title.AutoSize = true; title.Location = new Point(28, 60);
        summary.Text = configureOnly ? "Existing Ollama installations and models will be reused. Downloads need your choice below." : "Choose the server, the app for this PC, or both. You can add AI later."; summary.Location = new Point(30, 112); summary.Size = new Size(585, 50);
        // Component choice: the server, the app for this PC, or both.
        string version = Program.Configuration.version;
        bool newerServer = installedServerVersion != null && Program.CompareVersions(installedServerVersion, version) > 0;
        installServer.Text = installedServerVersion == null ? "StreamerAI Server — your household's home server (runs in the background)"
            : newerServer ? "StreamerAI Server " + installedServerVersion + " is already installed (newer than this setup)"
            : installedServerVersion == version ? "StreamerAI Server " + version + " — already installed; repair it"
            : "Upgrade StreamerAI Server " + installedServerVersion + " → " + version + " (keeps your household)";
        serverAllowed = !newerServer;
        installServer.Checked = !newerServer && installedServerVersion != version; installServer.Enabled = !newerServer;
        installServer.Location = new Point(30, 150); installServer.Size = new Size(585, 40);
        bool clientPresent = File.Exists(Program.ClientExecutable());
        installClient.Text = (clientPresent ? "Update the StreamerAI app for this PC" : "StreamerAI app for this PC — watch in its own window") + (Program.ClientAvailable && !String.IsNullOrEmpty(Program.Configuration.clientVersion) ? " (" + Program.Configuration.clientVersion + ")" : "");
        installClient.Checked = Program.ClientAvailable; installClient.Visible = Program.ClientAvailable;
        installClient.Location = new Point(30, 194); installClient.Size = new Size(585, 40);
        foreach (CheckBox option in new[] { installServer, installClient }) { option.ForeColor = ForeColor; option.BackColor = Color.FromArgb(34, 37, 47); option.FlatStyle = FlatStyle.Flat; option.FlatAppearance.CheckedBackColor = Color.FromArgb(36, 57, 55); option.Padding = new Padding(12, 0, 4, 0); option.Visible = option.Visible && !configureOnly; option.Font = new Font("Segoe UI", 10, FontStyle.Bold); option.CheckedChanged += (sender, args) => UpdateOptions(); }
        aiStatus.Location = new Point(30, 180 + offset); aiStatus.Size = new Size(585, 35); aiStatus.Text = "Checking local AI…";
        installAi.Text = "Install Ollama if it is missing (optional download, about 1.7 GB)"; installAi.Location = new Point(30, 220 + offset); installAi.Size = new Size(585, 32);
        downloadModel.Text = "Download the recommended Qwen 3.5 4B model if missing (about 3.4 GB)"; downloadModel.Location = new Point(30, 255 + offset); downloadModel.Size = new Size(585, 43);
        foreach (CheckBox option in new[] { installAi, downloadModel }) { option.ForeColor = ForeColor; option.BackColor = BackColor; }
        runtimeNotice.Location = installAi.Location; runtimeNotice.Size = installAi.Size; runtimeNotice.ForeColor = Color.FromArgb(213, 219, 225);
        modelNotice.Location = downloadModel.Location; modelNotice.Size = downloadModel.Size; modelNotice.ForeColor = Color.FromArgb(213, 219, 225);
        privacy.Text = "Ollama runs locally. Downloads are optional. Connect services and choose your AI agent after installation."; privacy.Location = new Point(30, 305 + offset); privacy.Size = new Size(585, 50); privacy.ForeColor = Color.FromArgb(190, 194, 204);
        progress.Location = new Point(30, 370 + offset); progress.Size = new Size(585, 15); progress.Visible = false;
        status.Location = new Point(30, 395 + offset); status.Size = new Size(585, 50);
        install.Location = new Point(380, 460 + offset); install.Size = new Size(235, 35);
        install.BackColor = Color.FromArgb(229, 9, 20); install.ForeColor = Color.White; install.FlatStyle = FlatStyle.Flat;
        cancel.Location = new Point(30, 460 + offset); cancel.Size = new Size(170, 38); cancel.Text = "Close";
        cancel.FlatStyle = FlatStyle.Flat; cancel.FlatAppearance.BorderColor = Color.FromArgb(87, 94, 109);
        install.Height = cancel.Height; install.FlatAppearance.BorderSize = 0;
        install.Font = new Font("Segoe UI", 10, FontStyle.Bold);
        cancel.Click += (sender, args) => { if (working && aiCancellation != null) { skipRequested = true; aiCancellation.Cancel(); } else { if (installed && !finished) OpenStreamerAI(); Close(); } }; install.Click += async (sender, args) => await InstallClicked();
        result.Location = new Point(30, 95); result.Size = new Size(585, 340 + offset); result.BackColor = Color.FromArgb(28, 30, 39); result.Visible = false;
        resultSymbol.Location = new Point(22, 20); resultSymbol.Size = new Size(55, 52); resultSymbol.Font = new Font("Segoe UI Symbol", 29, FontStyle.Bold);
        resultTitle.Location = new Point(83, 25); resultTitle.Size = new Size(475, 48); resultTitle.Font = new Font("Segoe UI", 20, FontStyle.Bold);
        resultSummary.Location = new Point(24, 93); resultSummary.Size = new Size(535, 78); resultSummary.Font = new Font("Segoe UI", 11);
        foreach (Label heading in new[] { detailsTitle, nextTitle }) {
            heading.Size = new Size(535, 22); heading.Font = new Font("Segoe UI", 9, FontStyle.Bold);
            heading.ForeColor = Color.FromArgb(157, 212, 193);
        }
        detailsTitle.Location = new Point(24, 164);
        resultDetails.Location = new Point(24, 192);
        resultDetails.Multiline = true; resultDetails.ReadOnly = true; resultDetails.BorderStyle = BorderStyle.None;
        resultDetails.BackColor = result.BackColor; resultDetails.ForeColor = Color.FromArgb(230, 232, 237); resultDetails.Font = new Font("Consolas", 11);
        nextTitle.Location = new Point(24, 246); nextTitle.Text = "NEXT STEP";
        nextHint.Location = new Point(24, 272); nextHint.Size = new Size(535, 60); nextHint.ForeColor = Color.FromArgb(212, 220, 228);
        result.Controls.AddRange(new Control[] { resultSymbol, resultTitle, resultSummary, detailsTitle, resultDetails, nextTitle, nextHint });
        Controls.AddRange(new Control[] { brand, brandAi, stageLabel, title, summary, installServer, installClient, aiStatus, installAi, runtimeNotice, downloadModel, modelNotice, privacy, progress, status, result, install, cancel });
        installAi.CheckedChanged += (sender, args) => UpdateOptions();
        install.Enabled = false;
        Shown += async (sender, args) => { await DetectAi(); if (!Program.Configuration.reviewOnly && !working) UpdateOptions(); };
        FormClosing += (sender, args) => { if (working) { args.Cancel = true; SetStatus("Please wait for setup to finish before closing this window."); } };
        if (Program.Configuration.reviewOnly) {
            install.Enabled = false; installAi.Enabled = false; downloadModel.Enabled = false; installServer.Enabled = false; installClient.Enabled = false;
            install.BackColor = Color.FromArgb(74, 77, 88);
            status.Text = "Review build: the embedded runtime is incomplete. Installation is disabled; no services or AI components can be installed by this build.";
        }
        UpdateOptions();
    }
    private void SetStatus(string message) { if (IsHandleCreated) BeginInvoke((Action)(() => status.Text = Program.Truncate(message, 350))); }
    /// <summary>Local AI belongs to the server; it is offered with the server choice or an installed server.</summary>
    private bool AiSection { get { return configureOnly || ServerSelected || installedServerVersion != null || installed; } }
    private void UpdateOptions() {
        if (result.Visible) return;
        bool aiSection = AiSection;
        foreach (Control control in new Control[] { aiStatus, privacy }) control.Visible = aiSection;
        bool runtimeChoice = !Program.Configuration.reviewOnly && !aiAvailable && (File.Exists(ExistingOllama()) || !String.IsNullOrEmpty(Program.Configuration.ollamaSha256));
        installAi.Visible = aiSection && runtimeChoice;
        runtimeNotice.Visible = aiSection && !runtimeChoice;
        runtimeNotice.Text = aiAvailable ? "✓ Ollama is already available — the existing installation will be used" : Program.Configuration.reviewOnly ? "Local AI options are unavailable in this review build" : "Automatic Ollama setup is unavailable in this build";
        bool modelChoice = !Program.Configuration.reviewOnly && !modelAvailable && (aiAvailable || installAi.Checked);
        downloadModel.Visible = aiSection && modelChoice;
        modelNotice.Visible = aiSection && !modelChoice;
        modelNotice.Text = modelAvailable ? "✓ Recommended model is already installed — no download needed" : Program.Configuration.reviewOnly ? "Model download is unavailable in this review build" : "Select Ollama above to enable the model download";
        if (!aiSection) { installAi.Checked = false; downloadModel.Checked = false; }
        bool upgrading = ServerSelected && installedServerVersion != null && installedServerVersion != Program.Configuration.version;
        install.Text = configureOnly ? "Prepare local AI"
            : upgrading ? "Upgrade StreamerAI"
            : !ServerSelected && ClientSelected ? "Install the app"
            : Program.Configuration.preview ? "Install StreamerAI preview" : "Install StreamerAI";
        bool anything = configureOnly || ServerSelected || ClientSelected || (aiSection && (installAi.Checked || downloadModel.Checked));
        if (!Program.Configuration.reviewOnly && !working) install.Enabled = anything;
    }
    private static string HumanFailure(string code, bool serverReady) {
        if (serverReady) return "Your server is ready, but local AI setup needs another try. You can still open StreamerAI now; your existing models are safe.";
        if (code == "GATEWAY_CERTIFICATE_TIMEOUT") return "The secure web gateway did not start. Your existing server data and access keys are safe. Retry setup after checking the gateway service.";
        if (code == "HTTPS_READINESS_FAILED") return "The server did not answer over secure HTTPS. Check whether another application uses local port 8443, then retry.";
        if (code == "ACCESS_DENIED") return "Windows did not grant access to finish setup. Retry and approve the administrator prompt.";
        return "The server could not finish setup. Your existing data was preserved. Check the error details and retry.";
    }
    private void ShowResult(bool success, string code, string message, string detail) {
        foreach (Control control in new Control[] { title, summary, installServer, installClient, aiStatus, installAi, runtimeNotice, downloadModel, modelNotice, privacy, progress, status }) control.Visible = false;
        stageLabel.Text = success ? "INSTALLATION COMPLETE" : "INSTALLATION INCOMPLETE";
        resultSymbol.Text = success ? "✓" : "!";
        resultSymbol.ForeColor = success ? Color.FromArgb(110, 226, 166) : Color.FromArgb(249, 119, 125);
        resultTitle.Text = !success ? "Setup needs another try."
            : code == "CLIENT_READY" ? "Your app is ready."
            : code == "AI_READY" ? "Local AI is ready." : "Your server is ready.";
        resultSummary.Text = message;
        detailsTitle.Text = success ? (HasServer ? "LOCAL SERVER" : "APPLICATION") : "ERROR DETAILS";
        resultDetails.Text = success ? (HasServer ? Program.ServerUrl + "/admin" : Program.ClientExecutable())
            : code + "\r\n" + Program.Truncate(detail.Replace('\r', ' ').Replace('\n', ' '), 600);
        resultDetails.Size = new Size(535, success ? 50 : result.Height - 214);
        resultDetails.ScrollBars = !success && detail.Length > 240 ? ScrollBars.Vertical : ScrollBars.None;
        nextTitle.Visible = nextHint.Visible = success;
        nextHint.Text = HasServer
            ? (File.Exists(Program.ClientExecutable()) ? "Continue in StreamerAI Client. You can use Codex or Claude Code from this Windows account in the AI agent settings." : "Continue in your browser. To use a CLI from your Windows account, install StreamerAI Client on this PC.")
            : "Open the app and choose a server on your network. Enter the pairing code in Administration on that server.";
        result.Visible = true;
        install.Text = success ? (HasServer ? (File.Exists(Program.ClientExecutable()) ? "Continue in the app" : "Continue in browser") : "Open the app") : aiFailed ? "Retry local AI setup" : "Retry installation";
        cancel.Text = !success && installed ? "Open StreamerAI" : "Close";
    }
    private void ShowSetup() {
        result.Visible = false;
        stageLabel.Text = "INSTALLING     /     " + Program.Configuration.version;
        title.Text = "Setting up StreamerAI";
        summary.Text = "You can keep using this PC while setup works. Leave this window open until the installation finishes.";
        foreach (Control control in new Control[] { title, summary, aiStatus, privacy, progress, status }) control.Visible = true;
        UpdateOptions();
    }
    internal void ShowPreviewResult(string state) {
        install.Enabled = true;
        install.BackColor = Color.FromArgb(229, 9, 20);
        if (state == "success") { installed = true; finished = true; ShowResult(true, "SERVER_READY", "You can now name your household, connect services and pair your first screen.", "Local address: " + Program.ServerUrl); }
        else if (state == "error") ShowResult(false, "GATEWAY_CERTIFICATE_TIMEOUT", HumanFailure("GATEWAY_CERTIFICATE_TIMEOUT", false), "DETAIL: The HTTPS gateway did not create its certificate. Existing data was preserved.");
        else if (state == "options") {
            installServer.Enabled = serverAllowed;
            aiStatus.Text = "Ollama is not installed. Choose the local AI components you want.";
            installAi.Visible = true; installAi.Enabled = true; runtimeNotice.Visible = false;
            downloadModel.Visible = true; downloadModel.Enabled = true; modelNotice.Visible = false;
            status.Text = "Choose Install to prepare the server. Local AI downloads are optional.";
        }
        else throw new ArgumentException("Unknown setup preview state.");
    }
    private async Task DetectAi() {
        try {
            bool recognized = await Task.Run(() => Program.OllamaReady());
            var tags = await Task.Run(() => Program.ReadJson("http://127.0.0.1:11434/api/tags", 3000));
            aiAvailable = recognized;
            if (!aiAvailable) throw new InvalidDataException("The local endpoint is not a recognized Ollama runtime.");
            bool recommended = Program.HasModel(tags);
            modelAvailable = recommended;
            aiStatus.Text = aiAvailable ? "Ollama is available. Existing models will be reused." : "Local AI is not ready yet.";
            installAi.Checked = false;
        } catch {
            aiAvailable = false; modelAvailable = false;
            aiStatus.Text = "Ollama is not running. Setup will check the installed application before downloading.";
            bool existing = File.Exists(ExistingOllama());
            if (existing) installAi.Text = "Start the existing Ollama application (no reinstall)";
        }
        UpdateOptions();
    }
    private bool finished;
    /// <summary>A server is on this computer after this run (installed now or before).</summary>
    private bool HasServer { get { return installed || installedServerVersion != null; } }
    private async Task InstallClicked() {
        if (Program.Configuration.reviewOnly) return;
        if (finished && !aiFailed) { OpenStreamerAI(); return; }
        if (!CheckSpace()) return;
        bool server = ServerSelected, client = ClientSelected;
        ShowSetup();
        foreach (Control control in new Control[] { installServer, installClient, installAi, runtimeNotice, downloadModel, modelNotice }) control.Visible = false;
        skipRequested = false;
        string stage = "server";
        working = true; install.Enabled = false; cancel.Enabled = false; installAi.Enabled = false; downloadModel.Enabled = false; progress.Visible = true; progress.Style = ProgressBarStyle.Marquee;
        try {
            bool upgrading = server && installedServerVersion != null && installedServerVersion != Program.Configuration.version;
            if (server && !installed) {
                await InstallServer(); installed = true;
            }
            stage = "client";
            if (client && !clientInstalled) {
                await InstallClient(); clientInstalled = true;
            }
            stage = "ai";
            if (HasServer || configureOnly) try { Program.RegisterAgentConnector(); } catch { /* optional: StreamerAI Settings offers a copyable command */ }
            aiCancellation = new CancellationTokenSource(); aiCancellation.CancelAfter(TimeSpan.FromHours(3));
            cancel.Enabled = true; cancel.Text = "Skip AI setup";
            if (installAi.Checked) await PrepareOllama();
            if (downloadModel.Checked) await PullModel();
            aiFailed = false;
            if (configureOnly) installed = true;
            finished = true;
            string appNote = clientInstalled ? " The StreamerAI app is in your Start menu." : "";
            if (configureOnly) ShowResult(true, "AI_READY", "Open the AI agent settings to choose a model and verify it on this computer.", "Local address: " + Program.ServerUrl);
            else if (upgrading) ShowResult(true, "SERVER_UPGRADED", "StreamerAI was upgraded to " + Program.Configuration.version + ". Your household, profiles and settings were kept." + appNote, "Local address: " + Program.ServerUrl);
            else if (server) ShowResult(true, "SERVER_READY", "You can now name your household, connect services and pair your first screen." + appNote, "Local address: " + Program.ServerUrl);
            else ShowResult(true, "CLIENT_READY", "StreamerAI Client is installed. You can also find it in your Start menu.", "App: " + Program.ClientExecutable());
        } catch (Exception exception) {
            if (skipRequested && stage == "ai") {
                aiFailed = false; finished = true;
                if (configureOnly) installed = true;
                ShowResult(true, "AI_SKIPPED", "Local AI setup was skipped. Your server remains available and AI can be prepared later.", "Local address: " + Program.ServerUrl);
            } else {
                aiFailed = stage == "ai";
                string code = aiFailed ? "AI_SETUP_FAILED" : stage == "client" ? "CLIENT_SETUP_FAILED" : Program.FailureCode(exception);
                string message = stage == "client"
                    ? (installed ? "Your server is ready, but the StreamerAI app for this PC could not be installed. Retry to install the app." : "The StreamerAI app could not be installed. Nothing else was changed; you can retry.")
                    : HumanFailure(code, installed || configureOnly);
                ShowResult(false, code, message, "DETAIL: " + exception.Message);
            }
        } finally {
            if (aiCancellation != null) { aiCancellation.Dispose(); aiCancellation = null; }
            working = false; install.Enabled = true; cancel.Enabled = true; progress.Visible = false;
            installAi.Enabled = true; downloadModel.Enabled = true;
        }
    }
    /// <summary>Installs the desktop app for the signed-in Windows user; it never needs administrator rights.</summary>
    private async Task InstallClient() {
        SetStatus("Installing the StreamerAI app for this PC…");
        await Task.Run(() => {
            string temporary = Path.Combine(Path.GetTempPath(), "StreamerAI-App-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temporary);
            string installer = Path.Combine(temporary, "StreamerAI-Client-Setup.exe");
            try {
                using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("client-setup.exe"))
                using (FileStream output = new FileStream(installer, FileMode.CreateNew, FileAccess.Write, FileShare.None)) payload.CopyTo(output);
                using (FileStream file = new FileStream(installer, FileMode.Open, FileAccess.Read, FileShare.Read))
                    if (file.Length != Program.Configuration.clientBytes || Program.Hash(file) != Program.Configuration.clientSha256) throw new InvalidDataException("The embedded StreamerAI app installer is damaged.");
                Program.Run(installer, "/S", temporary, 300000);
                Program.WaitForFile(Program.ClientExecutable(), 30000);
            } finally {
                if (Path.GetFullPath(temporary).StartsWith(Path.GetFullPath(Path.GetTempPath()) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) try { Directory.Delete(temporary, true); } catch { }
            }
        });
    }
    private void OpenStreamerAI() {
        string client = Program.ClientExecutable();
        if (File.Exists(client)) {
            try {
                using (Process process = Process.Start(new ProcessStartInfo(client, HasServer ? "--setup-local" : "") { UseShellExecute = false })) {
                    if (process != null) return;
                }
            } catch (System.ComponentModel.Win32Exception) { /* Browser fallback below. */ }
        }
        if (HasServer) OpenBrowser();
        else MessageBox.Show("Open StreamerAI Client from the Start menu.", "StreamerAI");
    }
    private async Task InstallServer() {
        SetStatus("Requesting permission to install the server services…");
        await ElevatedChild.Run("--elevated", "installed", SetStatus);
        string tray = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI", "setup", "StreamerAI-Server-Tray.exe");
        try { using (Process.Start(new ProcessStartInfo(tray) { UseShellExecute = true })) { } } catch { /* It will start at the next sign-in. */ }
    }
}

internal static class ElevatedChild {
    /// <summary>
    /// Runs this executable elevated with <paramref name="mode"/> and relays its
    /// progress over a pipe that only this user and administrators can open.
    /// </summary>
    internal static async Task Run(string mode, string completionKind, Action<string> status) {
        string pipeName = Guid.NewGuid().ToString("N");
        PipeSecurity security = new PipeSecurity();
        security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.ReadWrite, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.ReadWrite, AccessControlType.Allow));
        using (NamedPipeServerStream pipe = new NamedPipeServerStream(pipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 4096, 4096, security)) {
            bool confirmed = false;
            Process child = Process.Start(new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, mode + " --pipe " + pipeName + " --parent " + Process.GetCurrentProcess().Id) { UseShellExecute = true, Verb = "runas" });
            Task receive = Task.Run(() => {
                pipe.WaitForConnection();
                using (StreamReader reader = new StreamReader(pipe)) {
                    string line;
                    while ((line = reader.ReadLine()) != null) {
                        if (line.Length > 4096) throw new InvalidDataException("Invalid setup control message.");
                        var message = Program.Json.Deserialize<Dictionary<string, object>>(line);
                        string kind = Convert.ToString(message["kind"]);
                        if (kind == "progress") status(Convert.ToString(message["message"]));
                        else if (kind == "error") {
                            object rawCode;
                            string code = message.TryGetValue("code", out rawCode) ? Convert.ToString(rawCode) : "SERVER_SETUP_FAILED";
                            if (!System.Text.RegularExpressions.Regex.IsMatch(code, "^[A-Z][A-Z0-9_]{0,63}$")) code = "SERVER_SETUP_FAILED";
                            throw new SetupFailure(code, Convert.ToString(message["message"]));
                        }
                        else if (kind == completionKind) { confirmed = true; }
                    }
                }
            });
            Task exited = Task.Run(() => child.WaitForExit());
            await Task.WhenAny(receive, exited);
            if (!pipe.IsConnected && !receive.IsCompleted) { pipe.Dispose(); throw new InvalidOperationException("The elevated setup process did not connect."); }
            await receive; await exited;
            if (child.ExitCode != 0 || !confirmed) throw new InvalidOperationException("The elevated step did not confirm completion.");
        }
    }
}

internal sealed partial class SetupWindow {
    private async Task PrepareOllama() {
        try { if (await Task.Run(() => Program.OllamaReady())) { aiAvailable = true; return; } } catch { }
        aiCancellation.Token.ThrowIfCancellationRequested();
        string existing = ExistingOllama();
        if (File.Exists(existing)) {
            SetStatus("Starting your existing Ollama installation…");
            Process.Start(new ProcessStartInfo(existing, Path.GetFileName(existing).Equals("ollama.exe", StringComparison.OrdinalIgnoreCase) ? "serve" : "") { UseShellExecute = false, CreateNoWindow = true });
        } else {
            if (String.IsNullOrEmpty(Program.Configuration.ollamaSha256)) throw new InvalidOperationException("This build has no verified Ollama installer.");
            Uri source = new Uri(Program.Configuration.ollamaUrl);
            if (source.Scheme != "https" || source.Host != "github.com" || !System.Text.RegularExpressions.Regex.IsMatch(source.AbsolutePath, "^/ollama/ollama/releases/download/v[0-9]+\\.[0-9]+\\.[0-9]+/OllamaSetup\\.exe$")) throw new InvalidDataException("Invalid official Ollama installer source.");
            string temporary = Path.Combine(Path.GetTempPath(), "StreamerAI-Ollama-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temporary);
            string installer = Path.Combine(temporary, "OllamaSetup.exe");
            try {
                SetStatus("Downloading the verified Ollama installer (about 1.7 GB)…");
                await DownloadInstaller(source, installer);
                using (FileStream file = File.OpenRead(installer)) if (file.Length != Program.Configuration.ollamaBytes || Program.Hash(file) != Program.Configuration.ollamaSha256) throw new InvalidDataException("Ollama download verification failed; nothing was installed.");
                SetStatus("Verifying the Ollama publisher…");
                await Task.Run(() => {
                    string powerShell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "powershell.exe");
                    ProcessStartInfo check = new ProcessStartInfo(powerShell, "-NoProfile -NonInteractive -Command \"$s=Get-AuthenticodeSignature -LiteralPath $env:STREAMERAI_OLLAMA_INSTALLER; if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'Ollama'){exit 1}\"") { UseShellExecute = false, CreateNoWindow = true };
                    check.EnvironmentVariables["STREAMERAI_OLLAMA_INSTALLER"] = installer;
                    using (Process process = Process.Start(check)) { if (!process.WaitForExit(60000) || process.ExitCode != 0) throw new InvalidDataException("The Ollama publisher could not be verified."); }
                    aiCancellation.Token.ThrowIfCancellationRequested();
                    BeginInvoke((Action)(() => { cancel.Enabled = false; status.Text = "Installing Ollama for your Windows account…"; }));
                    Program.Run(installer, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART", temporary, 600000);
                });
            } finally {
                if (Path.GetFullPath(temporary).StartsWith(Path.GetFullPath(Path.GetTempPath()) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) try { Directory.Delete(temporary, true); } catch { }
            }
        }
        SetStatus("Waiting for Ollama to start…");
        for (int attempt = 0; attempt < 60; attempt++) {
            aiCancellation.Token.ThrowIfCancellationRequested();
            try { if (await Task.Run(() => Program.OllamaReady())) { aiAvailable = true; cancel.Enabled = true; return; } } catch { }
            await Task.Delay(1000);
        }
        throw new InvalidOperationException("Ollama was prepared but is not responding yet. Open it from the Start menu and retry local AI setup.");
    }
    private async Task PullModel() {
        SetStatus("Checking whether the recommended model is already available…");
        await Task.Run(() => {
            var tags = Program.ReadJson("http://127.0.0.1:11434/api/tags", 5000);
            if (Program.HasModel(tags)) return;
            SetStatus("Downloading Qwen 3.5 4B (about 3.4 GB)…");
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:11434/api/pull");
            request.Proxy = null; request.AllowAutoRedirect = false; request.Method = "POST"; request.ContentType = "application/json"; request.Timeout = 120000; request.ReadWriteTimeout = 120000;
            byte[] body = Encoding.UTF8.GetBytes("{\"model\":\"" + Program.Model + "\",\"stream\":true}");
            request.ContentLength = body.Length;
            using (CancellationTokenRegistration cancelled = aiCancellation.Token.Register(() => request.Abort())) {
            using (Stream stream = request.GetRequestStream()) stream.Write(body, 0, body.Length);
            bool success = false;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (StreamReader reader = new StreamReader(response.GetResponseStream())) {
                string line;
                while ((line = ReadBoundedLine(reader)) != null) {
                    aiCancellation.Token.ThrowIfCancellationRequested();
                    var message = Program.Json.Deserialize<Dictionary<string, object>>(line);
                    if (message.ContainsKey("error")) throw new InvalidOperationException("Ollama could not finish downloading the model.");
                    if (message.ContainsKey("status") && Convert.ToString(message["status"]) == "success") success = true;
                    if (message.ContainsKey("total") && message.ContainsKey("completed")) {
                        double total = Convert.ToDouble(message["total"]), completed = Convert.ToDouble(message["completed"]);
                        if (total > 0) SetStatus("Downloading Qwen 3.5 4B… " + Math.Min(100, Math.Max(0, (int)(completed / total * 100))) + "%");
                    }
                }
            }
            if (!success) throw new InvalidOperationException("Ollama did not confirm that the model download completed.");
            if (!Program.HasModel(Program.ReadJson("http://127.0.0.1:11434/api/tags", 5000))) throw new InvalidOperationException("Ollama has not made the downloaded model available yet.");
            }
        });
    }
    private static string ReadBoundedLine(TextReader reader) {
        StringBuilder line = new StringBuilder();
        for (;;) {
            int character = reader.Read();
            if (character == -1) return line.Length == 0 ? null : line.ToString();
            if (character == '\n') return line.ToString().TrimEnd('\r');
            if (line.Length >= 65536) throw new InvalidDataException("The model download response is too large.");
            line.Append((char)character);
        }
    }
    private async Task DownloadInstaller(Uri initial, string filename) {
        CancellationToken token = aiCancellation.Token;
        await Task.Run(() => {
            Uri source = initial;
            for (int redirect = 0; redirect < 6; redirect++) {
                token.ThrowIfCancellationRequested();
                if (source.Scheme != "https" || !new[] { "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com" }.Contains(source.Host)) throw new InvalidDataException("The Ollama download redirected to an unapproved source.");
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(source);
                request.AllowAutoRedirect = false; request.Timeout = 30000; request.ReadWriteTimeout = 60000; request.UserAgent = "StreamerAI-Setup/" + Program.Configuration.version;
                using (CancellationTokenRegistration cancelled = token.Register(() => request.Abort()))
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse()) {
                    int statusCode = (int)response.StatusCode;
                    if (statusCode >= 300 && statusCode < 400) {
                        string location = response.Headers["Location"];
                        if (String.IsNullOrEmpty(location)) throw new InvalidDataException("The Ollama download has no redirect destination.");
                        source = new Uri(source, location); continue;
                    }
                    if (statusCode != 200 || (response.ContentLength >= 0 && response.ContentLength != Program.Configuration.ollamaBytes)) throw new InvalidDataException("The Ollama installer download has an unexpected size.");
                    using (Stream input = response.GetResponseStream())
                    using (FileStream output = new FileStream(filename, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                        byte[] buffer = new byte[65536]; long received = 0; int read; int lastPercent = -1;
                        while ((read = input.Read(buffer, 0, buffer.Length)) > 0) {
                            token.ThrowIfCancellationRequested(); received += read;
                            if (received > Program.Configuration.ollamaBytes) throw new InvalidDataException("The Ollama download exceeded its pinned size.");
                            output.Write(buffer, 0, read);
                            int percent = (int)(received * 100 / Program.Configuration.ollamaBytes);
                            if (percent != lastPercent) { lastPercent = percent; SetStatus("Downloading Ollama… " + percent + "%"); }
                        }
                        output.Flush(true);
                        if (received != Program.Configuration.ollamaBytes) throw new InvalidDataException("The Ollama download was incomplete.");
                    }
                    return;
                }
            }
            throw new InvalidDataException("The Ollama download redirected too many times.");
        }, token);
    }
    private bool CheckSpace() {
        Dictionary<string, long> needed = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        Action<string, long> add = (directory, bytes) => {
            string absolute = Path.GetFullPath(directory);
            string root = Path.GetPathRoot(absolute);
            if (String.IsNullOrEmpty(root) || root.StartsWith("\\\\", StringComparison.Ordinal)) throw new IOException("A local disk is required for automatic AI setup.");
            long previous; needed.TryGetValue(root, out previous); needed[root] = previous + bytes;
        };
        try {
            if (ServerSelected && !installed) add(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Math.Max(1024L * 1024 * 1024, Program.Configuration.payloadUnpackedBytes * 2));
            if (ClientSelected && !clientInstalled) add(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), 600L * 1024 * 1024);
            if (installAi.Checked && !aiAvailable && !File.Exists(ExistingOllama())) {
                add(Path.GetTempPath(), Program.Configuration.ollamaBytes + 100L * 1024 * 1024);
                add(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), 4L * 1024 * 1024 * 1024);
            }
            if (downloadModel.Checked) {
                string custom = Environment.GetEnvironmentVariable("OLLAMA_MODELS");
                if (!String.IsNullOrWhiteSpace(custom) && !Path.IsPathRooted(custom)) throw new IOException("OLLAMA_MODELS must name an absolute local folder for automatic model setup.");
                string models = String.IsNullOrWhiteSpace(custom) ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".ollama", "models") : custom;
                add(models, 4L * 1024 * 1024 * 1024);
            }
            foreach (KeyValuePair<string, long> item in needed) {
                DriveInfo drive = new DriveInfo(item.Key);
                if (!drive.IsReady || drive.DriveType == DriveType.Network) throw new IOException("The free space on an installation disk could not be checked.");
                if (drive.AvailableFreeSpace < item.Value) {
                    status.Text = "Not enough free space on " + item.Key + ". This selection needs approximately " + Math.Ceiling(item.Value / (1024d * 1024 * 1024)) + " GB free. Change the selection or free disk space first.";
                    return false;
                }
            }
            return true;
        } catch (Exception exception) {
            return MessageBox.Show("Setup could not verify all required disk space: " + exception.Message + "\nContinue with this selection?", "Check disk space", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes;
        }
    }
    private void OpenBrowser() {
        string url = Program.ServerUrl + "/admin";
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    }
    private static string ExistingOllama() {
        string[] roots = { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Ollama"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Ollama") };
        foreach (string root in roots) foreach (string name in new[] { "ollama app.exe", "ollama.exe" }) { string filename = Path.Combine(root, name); if (File.Exists(filename)) return filename; }
        foreach (string directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator)) {
            try {
                string expanded = Environment.ExpandEnvironmentVariables(directory.Trim().Trim('"'));
                if (!Path.IsPathRooted(expanded) || expanded.StartsWith("\\\\", StringComparison.Ordinal)) continue;
                string filename = Path.GetFullPath(Path.Combine(expanded, "ollama.exe"));
                if (File.Exists(filename)) return filename;
            } catch (ArgumentException) { } catch (NotSupportedException) { }
        }
        return Path.Combine(roots[0], "ollama app.exe");
    }
}

/// <summary>Removes StreamerAI Server (and optionally its data and the app for this PC).</summary>
internal sealed class UninstallWindow : Form {
    private readonly Label title = new Label();
    private readonly Label summary = new Label();
    private readonly CheckBox deleteData = new CheckBox();
    private readonly Label dataWarning = new Label();
    private readonly CheckBox removeClient = new CheckBox();
    private readonly ProgressBar progress = new ProgressBar();
    private readonly Label status = new Label();
    private readonly Button remove = new Button();
    private readonly Button close = new Button();
    private bool working, done;

    internal UninstallWindow() {
        Text = "Remove StreamerAI";
        ClientSize = new Size(650, 470); MinimumSize = new Size(666, 509); StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(20, 21, 29); ForeColor = Color.FromArgb(242, 238, 231); Font = new Font("Segoe UI", 10);
        Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        Label brand = new Label { Text = "STREAMER", Font = new Font("Segoe UI", 13, FontStyle.Bold), ForeColor = Color.FromArgb(229, 9, 20), AutoSize = true, Location = new Point(30, 25) };
        Label brandAi = new Label { Text = "AI", Font = new Font("Segoe UI", 13, FontStyle.Bold), ForeColor = Color.White, AutoSize = true, Location = new Point(127, 25) };
        string version = Program.InstalledServerVersion();
        title.Text = "Remove StreamerAI Server."; title.Font = new Font("Segoe UI", 23); title.AutoSize = true; title.Location = new Point(28, 60);
        summary.Text = (version != null ? "StreamerAI Server " + version + " will be stopped and removed from this computer." : "StreamerAI Server will be removed from this computer.")
            + " Paired TVs, phones and computers will no longer reach it. Your household data is kept unless you choose otherwise.";
        summary.Location = new Point(30, 112); summary.Size = new Size(585, 70);
        deleteData.Text = "Also delete household data (profiles, viewing history, service connections, keys and backups)";
        deleteData.Location = new Point(30, 190); deleteData.Size = new Size(585, 44); deleteData.Font = new Font("Segoe UI", 10, FontStyle.Bold);
        dataWarning.Text = "Stored in " + Program.StateRoot + ". Without a saved backup file and its Master PIN the household cannot be restored.";
        dataWarning.Location = new Point(48, 236); dataWarning.Size = new Size(567, 40); dataWarning.ForeColor = Color.FromArgb(190, 194, 204);
        removeClient.Text = "Also remove the StreamerAI app for this PC";
        removeClient.Location = new Point(30, 282); removeClient.Size = new Size(585, 30); removeClient.Font = new Font("Segoe UI", 10, FontStyle.Bold);
        removeClient.Visible = File.Exists(Program.ClientExecutable());
        foreach (CheckBox option in new[] { deleteData, removeClient }) { option.ForeColor = ForeColor; option.BackColor = BackColor; }
        deleteData.CheckedChanged += (sender, args) => dataWarning.ForeColor = deleteData.Checked ? Color.FromArgb(249, 119, 125) : Color.FromArgb(190, 194, 204);
        progress.Location = new Point(30, 330); progress.Size = new Size(585, 15); progress.Visible = false; progress.Style = ProgressBarStyle.Marquee;
        status.Location = new Point(30, 352); status.Size = new Size(585, 50);
        remove.Text = "Remove StreamerAI"; remove.Location = new Point(380, 415); remove.Size = new Size(235, 35);
        remove.BackColor = Color.FromArgb(229, 9, 20); remove.ForeColor = Color.White; remove.FlatStyle = FlatStyle.Flat;
        close.Text = "Cancel"; close.Location = new Point(250, 415); close.Size = new Size(115, 35);
        close.Click += (sender, args) => Close();
        remove.Click += async (sender, args) => await RemoveClicked();
        FormClosing += (sender, args) => { if (working) { args.Cancel = true; SetStatus("Please wait until StreamerAI is removed."); } };
        Controls.AddRange(new Control[] { brand, brandAi, title, summary, deleteData, dataWarning, removeClient, progress, status, remove, close });
    }
    private void SetStatus(string message) { if (IsHandleCreated) BeginInvoke((Action)(() => status.Text = Program.Truncate(message, 300))); else status.Text = message; }
    private async Task RemoveClicked() {
        if (done) { Close(); return; }
        if (deleteData.Checked && MessageBox.Show("Delete all household data on this computer? Profiles, viewing history, service connections and backups stored here cannot be recovered.", "Delete household data", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        bool wipe = deleteData.Checked, client = removeClient.Visible && removeClient.Checked;
        working = true; remove.Enabled = false; close.Enabled = false; deleteData.Enabled = false; removeClient.Enabled = false; progress.Visible = true;
        string stage = "server";
        try {
            SetStatus("Requesting permission to remove the server services…");
            await ElevatedChild.Run("--uninstall-elevated" + (wipe ? " --delete-data" : ""), "uninstalled", SetStatus);
            stage = "client";
            if (client) SetStatus("Removing the StreamerAI app for this PC…");
            await Task.Run(() => Program.UninstallUserParts(client));
            done = true;
            title.Text = "StreamerAI was removed.";
            summary.Text = wipe ? "The server and all household data on this computer were deleted." : "The server was removed. Your household data was kept in " + Program.StateRoot + "; installing StreamerAI again restores it.";
            if (client) summary.Text += " The app for this PC was removed too.";
            status.Text = "";
            remove.Text = "Close";
        } catch (Exception exception) {
            title.Text = stage == "client" ? "The server was removed." : "StreamerAI was not removed.";
            status.Text = (stage == "client" ? "" : "Nothing more needs to be done before you retry. ") + exception.Message;
            remove.Text = stage == "client" ? "Close" : "Retry";
            done = stage == "client";
        } finally {
            working = false; remove.Enabled = true; close.Enabled = !done; progress.Visible = false;
            deleteData.Enabled = !done; removeClient.Enabled = !done;
        }
    }
}
