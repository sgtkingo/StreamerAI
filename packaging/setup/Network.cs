using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.ServiceProcess;
using System.Windows.Forms;

// Only numeric loopback ports cross the elevation boundary. Never accept a
// hostname, command or configuration path from the interactive user.
internal sealed class NetworkPorts {
    internal readonly int Https, Api, Tunnel;
    internal static readonly string Filename = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StreamerAI", "network.env");
    internal static readonly NetworkPorts Defaults = new NetworkPorts(8443,4400,8444);
    internal string Url { get { return "https://localhost:" + Https; } }
    internal string Values { get { return Https + "," + Api + "," + Tunnel; } }
    internal string Contents {
        get { return "STREAMERAI_HTTPS_PORT=" + Https + "\nSTREAMERAI_PORT=" + Api + "\nSTREAMERAI_TUNNEL_PORT=" + Tunnel + "\nSTREAMERAI_WEB_ORIGIN=" + Url + "\n"; }
    }
    internal NetworkPorts(int https, int api, int tunnel) {
        int[] values = { https, api, tunnel };
        if (values.Distinct().Count() != 3 || values.Any(value => value < 1024 || value > 65535))
            throw new ArgumentException("Choose three different ports between 1024 and 65535.");
        Https = https; Api = api; Tunnel = tunnel;
    }
    internal static NetworkPorts Parse(string value) {
        string[] fields = value.Split(',');
        if (fields.Length != 3) throw new ArgumentException("Expected HTTPS, API and tunnel ports.");
        return new NetworkPorts(Int32.Parse(fields[0]),Int32.Parse(fields[1]),Int32.Parse(fields[2]));
    }
    internal static NetworkPorts Read() {
        if (!File.Exists(Filename)) return Defaults;
        string raw = File.ReadAllText(Filename).Replace("\r","");
        var ports = Parse(String.Join(",",raw.Split('\n').Take(3).Select(line => line.Split('=').Last())));
        if (ports.Contents != raw) throw new InvalidDataException("Invalid StreamerAI network.env.");
        return ports;
    }
    private static bool CanBind(IPAddress address, int port) {
        try {
            using (Socket socket = new Socket(address.AddressFamily,SocketType.Stream,ProtocolType.Tcp)) {
                socket.ExclusiveAddressUse = true;
                socket.Bind(new IPEndPoint(address,port));
                return true;
            }
        } catch (SocketException) { return false; }
    }
    private static bool Available(int port, bool https) {
        return CanBind(IPAddress.Loopback,port) && (!https || !Socket.OSSupportsIPv6 || CanBind(IPAddress.IPv6Loopback,port));
    }
    private static string Owner(int port) {
        try {
            var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"netstat.exe"),"-ano -p TCP") {
                CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true
            };
            using (var process = Process.Start(info)) {
                string output = process.StandardOutput.ReadToEnd();
                foreach (string line in output.Split('\n')) {
                    var fields = line.Split((char[])null,StringSplitOptions.RemoveEmptyEntries);
                    if (fields.Length != 5 || !fields[1].EndsWith(":" + port) || !fields[2].EndsWith(":0")) continue;
                    using (var owner = Process.GetProcessById(Int32.Parse(fields[4]))) return owner.ProcessName + " (PID " + fields[4] + ")";
                }
            }
        } catch { /* A port may also be reserved by Windows. */ }
        return "another application or Windows";
    }
    private static bool Running(string service) {
        try { using (var s = new ServiceController(service)) return s.Status == ServiceControllerStatus.Running; }
        catch (InvalidOperationException) { return false; }
    }
    internal NetworkPorts Suggest(bool installed, out string conflicts) {
        int[] values = { Https, Api, Tunnel }, alternatives = { 9443, 4401, 9444 };
        var saved = installed ? Read() : Defaults;
        int[] previous = { saved.Https,saved.Api,saved.Tunnel };
        var issues = new List<string>();
        for (int i=0; i<3; i++) {
            if (Available(values[i],i==0) || (installed && values[i]==previous[i] && Running(i==1 ? "StreamerAIServer" : "StreamerAIGateway"))) continue;
            issues.Add(values[i] + " is in use by " + Owner(values[i]));
            int candidate = alternatives[i];
            while (values.Contains(candidate) || !Available(candidate,i==0)) {
                if (++candidate >= alternatives[i]+128) throw new InvalidOperationException("No free local port found.");
            }
            values[i] = candidate;
        }
        conflicts = String.Join("\n",issues);
        return new NetworkPorts(values[0],values[1],values[2]);
    }
    internal void ValidateFree(NetworkPorts current) {
        foreach (int port in new[] { Https, Api, Tunnel }) {
            if (current != null && ((port == current.Api && Running("StreamerAIServer")) ||
                ((port == current.Https || port == current.Tunnel) && Running("StreamerAIGateway")))) continue;
            if (!Available(port,port==Https)) throw new InvalidOperationException("Port " + port + " is in use by " + Owner(port) + ". Choose another port.");
        }
    }
    internal static NetworkPorts Edit(IWin32Window parent, NetworkPorts initial, string notice, NetworkPorts current) {
        using (var dialog = new Form { Text="StreamerAI — Network ports", StartPosition=FormStartPosition.CenterParent,
            Font=new Font("Segoe UI",10), FormBorderStyle=FormBorderStyle.FixedDialog, MaximizeBox=false, MinimizeBox=false,
            ClientSize=new Size(500,400) }) {
            dialog.BackColor=Color.FromArgb(16,17,22);
            dialog.ForeColor=Color.White;
            dialog.SuspendLayout();
            dialog.AutoScaleDimensions=new SizeF(96,96);
            dialog.AutoScaleMode=AutoScaleMode.Dpi;
            dialog.Controls.Add(new Label { Text=String.IsNullOrEmpty(notice) ? "Local ports on this PC" : notice, Left=22, Top=14, Width=455, Height=85 });
            string[] names = { "HTTPS · browser and desktop app", "Internal API", "Cloudflare Tunnel · local target" };
            int[] values = { initial.Https, initial.Api, initial.Tunnel };
            var inputs = new NumericUpDown[3];
            for(int i=0;i<3;i++) {
                dialog.Controls.Add(new Label { Text=names[i], Left=22, Top=102+i*42, Width=320, Height=32 });
                inputs[i]=new NumericUpDown { Minimum=1024, Maximum=65535, Value=values[i], Left=355, Top=100+i*42, Width=115 };
                dialog.Controls.Add(inputs[i]);
            }
            dialog.Controls.Add(new Label { Text="Changes restart the local services. Update saved addresses and the tunnel target if needed. Restart the desktop app after changing HTTPS.", Left=22, Top=237, Width=450, Height=90 });
            var apply=new Button { Text="Use these ports", Left=306, Top=340, Width=165, Height=38, DialogResult=DialogResult.OK };
            var cancel=new Button { Text="Cancel", Left=22, Top=340, Width=105, Height=38, DialogResult=DialogResult.Cancel };
            apply.FlatStyle=cancel.FlatStyle=FlatStyle.Flat;
            apply.BackColor=Color.FromArgb(232,24,49);
            apply.FlatAppearance.BorderSize=0;
            dialog.Controls.AddRange(new Control[]{apply,cancel}); dialog.CancelButton=cancel;
            dialog.ResumeLayout(true);
            while(dialog.ShowDialog(parent)==DialogResult.OK) {
                try {
                    var ports=new NetworkPorts((int)inputs[0].Value,(int)inputs[1].Value,(int)inputs[2].Value);
                    ports.ValidateFree(current);
                    return ports;
                } catch(Exception error) { MessageBox.Show(dialog,error.Message,"Network ports"); }
            }
            return null;
        }
    }
}
