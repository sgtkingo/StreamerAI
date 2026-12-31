// Windows setup surfaces. Keep native button and checkbox semantics for keyboard
// navigation and accessibility, and draw the same controls in offline previews.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

internal static class SetupArt {
    internal static readonly Color Canvas = Color.FromArgb(16, 17, 22);
    internal static readonly Color Surface = Color.FromArgb(28, 30, 39);
    internal static readonly Color Edge = Color.FromArgb(53, 56, 70);
    internal static readonly Color Ink = Color.FromArgb(247, 247, 251);
    internal static readonly Color Muted = Color.FromArgb(176, 182, 199);
    internal static readonly Color Red = Color.FromArgb(232, 24, 49);
    internal static readonly Color Mint = Color.FromArgb(103, 226, 186);
    internal static readonly Color Rose = Color.FromArgb(255, 115, 128);

    internal static void Begin(Graphics g, Control control, float scale) {
        // Flat buttons can skip background painting. Clear the full rectangular
        // buffer before drawing the rounded surface, including on state changes.
        g.Clear(control.Parent == null ? Canvas : control.Parent.BackColor);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        g.ScaleTransform(scale, scale);
    }

    internal static void Box(Graphics g, float x, float y, float w, float h, float radius, Color fill, Color border) {
        float d = radius * 2;
        using (var shape = new GraphicsPath()) {
            shape.AddArc(x, y, d, d, 180, 90);
            shape.AddArc(x+w-d, y, d, d, 270, 90);
            shape.AddArc(x+w-d, y+h-d, d, d, 0, 90);
            shape.AddArc(x, y+h-d, d, d, 90, 90);
            shape.CloseFigure();
            using (var brush = new SolidBrush(fill)) g.FillPath(brush, shape);
            using (var pen = new Pen(border)) g.DrawPath(pen, shape);
        }
    }

    internal static void Write(Graphics g, string value, float x, float y, float width, float height, float size,
                               Color color, bool bold = false, StringAlignment align = StringAlignment.Near) {
        using (var font = new Font(bold ? "Segoe UI Semibold" : "Segoe UI", size, FontStyle.Regular, GraphicsUnit.Pixel))
        using (var brush = new SolidBrush(color))
        using (var format = new StringFormat { Alignment = align, LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter }) {
            g.DrawString(value, font, brush, new RectangleF(x,y,width,height), format);
        }
    }

    internal static void Tick(Graphics g, int x, int y, Color color) {
        using (var pen = new Pen(color, 2.2f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
            g.DrawLines(pen, new[] { new Point(x-5,y), new Point(x-1,y+4), new Point(x+5,y-4) });
    }

    internal static void Icon(Graphics g, string kind, int x, int y, Color color) {
        using (var p = new Pen(color, 1.8f) { LineJoin = LineJoin.Round, StartCap = LineCap.Round, EndCap = LineCap.Round }) {
            if (kind == "server") {
                foreach (int top in new[] { y-10, y+1 }) {
                    Box(g,x-11,top,22,8,2,Color.Transparent,color);
                    g.DrawLine(p,x-7,top+4,x-6,top+4);
                    g.DrawLine(p,x+2,top+4,x+7,top+4);
                }
            } else if (kind == "client") {
                Box(g,x-12,y-10,24,16,3,Color.Transparent,color);
                g.DrawLine(p,x,y+6,x,y+10);
                g.DrawLine(p,x-5,y+10,x+5,y+10);
                using (var brush = new SolidBrush(color))
                    g.FillPolygon(brush,new[] { new Point(x-2,y-6),new Point(x+4,y-2),new Point(x-2,y+2) });
            } else if (kind == "runtime") {
                g.DrawRectangle(p,x-7,y-7,14,14);
                g.DrawRectangle(p,x-2,y-2,4,4);
                for (int i = -4; i <= 4; i += 4) {
                    g.DrawLine(p,x+i,y-10,x+i,y-7); g.DrawLine(p,x+i,y+7,x+i,y+10);
                    g.DrawLine(p,x-10,y+i,x-7,y+i); g.DrawLine(p,x+7,y+i,x+10,y+i);
                }
            } else {
                g.DrawPolygon(p,new[] { new Point(x,y-10), new Point(x+9,y-5),new Point(x+9,y+5),
                    new Point(x,y+10),new Point(x-9,y+5),new Point(x-9,y-5) });
                g.DrawLine(p,x,y,x,y+10); g.DrawLine(p,x,y,x-9,y-5); g.DrawLine(p,x,y,x+9,y-5);
            }
        }
    }
}

internal sealed class SetupHeader : Control {
    internal int Step;
    internal bool Failed;
    internal SetupHeader() { DoubleBuffered = true; TabStop = false; AccessibleName = "Setup options"; }
    protected override void OnPaint(PaintEventArgs e) {
        var g = e.Graphics;
        SetupArt.Begin(g, this, Width / 760f);
        SetupArt.Box(g,34,19,32,32,9,SetupArt.Red,SetupArt.Red);
        g.FillPolygon(Brushes.White,new[] { new Point(46,27), new Point(58,35), new Point(46,43) });
        SetupArt.Write(g,"StreamerAI",75,12,123,44,21,SetupArt.Ink,true);
        SetupArt.Write(g,"v" + Program.Configuration.version,200,14,126,44,13,SetupArt.Muted);
        string[] labels = { "Options", "Install", Failed ? "Review" : "Finish" };
        for (int i=0; i<3; i++) {
            int x = 373 + 132*i;
            bool active = i == Step;
            bool error = Failed && i == 1;
            Color color = error ? SetupArt.Rose : i < Step ? SetupArt.Mint : active ? SetupArt.Ink : SetupArt.Muted;
            Color fill = active ? SetupArt.Red : SetupArt.Surface;
            if (i > 0) using (var pen = new Pen(SetupArt.Edge)) g.DrawLine(pen,x-34,35,x-12,35);
            SetupArt.Box(g,x,23,24,24,12,fill,active ? fill : SetupArt.Edge);
            if (error) SetupArt.Write(g,"!",x,22,24,25,15,color,true,StringAlignment.Center);
            else if (i < Step) SetupArt.Tick(g,x+12,35,color);
            else SetupArt.Write(g,(i+1).ToString(),x,22,24,25,13,color,true,StringAlignment.Center);
            SetupArt.Write(g,labels[i],x+31,18,65,33,14,color,true);
        }
        using (var pen = new Pen(SetupArt.Edge)) g.DrawLine(pen,0,69,760,69);
    }
}

internal sealed class SetupOption : CheckBox {
    private readonly string kind;
    private readonly bool card;
    private bool hover;
    private string description, badge;
    internal SetupOption(string kind, bool card) {
        this.kind = kind; this.card = card;
        AutoSize = false; DoubleBuffered = true; FlatStyle = FlatStyle.Flat;
        SetStyle(ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
    }
    internal void Describe(string name, string detail, string state = "") {
        Text = name; description = detail; badge = state;
        AccessibleName = name;
        AccessibleDescription = detail + " " + state;
        Cursor = Enabled ? Cursors.Hand : Cursors.Default;
        Invalidate();
    }
    protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hover = true; Invalidate(); }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover = false; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e) {
        var g = e.Graphics;
        int h = card ? 132 : 58;
        float scale = Height / (float)h;
        float w = Width / scale;
        SetupArt.Begin(g, this, scale);
        bool active = badge == "In progress…";
        bool selected = Checked && Enabled;
        Color accent = kind == "server" ? Color.FromArgb(111,208,255) : Color.FromArgb(184,161,255);
        Color fill = selected ? Color.FromArgb(42,27,36) : SetupArt.Surface;
        Color border = selected || active ? SetupArt.Rose : hover && Enabled ? SetupArt.Muted : SetupArt.Edge;
        SetupArt.Box(g,1,1,w-2,h-2,card ? 14 : 10,fill,Focused && ShowFocusCues ? Color.White : border);
        if (card) {
            SetupArt.Box(g,19,15,38,38,10,Color.FromArgb(28,accent),Color.Transparent);
            SetupArt.Icon(g,kind,38,34,accent);
            SetupArt.Write(g,Text,16,58,w-34,28,19,SetupArt.Ink,true);
            SetupArt.Write(g,description,16,86,w-34,38,14,SetupArt.Muted);
        } else {
            SetupArt.Icon(g,kind,28,29,active ? SetupArt.Rose : SetupArt.Muted);
            SetupArt.Write(g,Text,50,5,w-200,24,15,SetupArt.Ink,true);
            SetupArt.Write(g,description,50,28,w-170,23,13,SetupArt.Muted);
        }
        if (Enabled) {
            int cx = (int)w-30, cy = card ? 30 : 29;
            SetupArt.Box(g,cx-10,cy-10,20,20,6,selected ? SetupArt.Red : SetupArt.Canvas,selected ? SetupArt.Red : SetupArt.Muted);
            if (selected) SetupArt.Tick(g,cx,cy,Color.White);
        }
        if (!String.IsNullOrEmpty(badge)) {
            bool ready = badge == "Ready" || badge == "Done";
            SetupArt.Write(g,badge,w-165,card ? 17 : 12,144,34,14,ready ? SetupArt.Mint : active ? SetupArt.Rose : SetupArt.Muted,true,StringAlignment.Far);
        }
    }
}

internal sealed class SetupAction : Button {
    private readonly bool primary;
    internal SetupAction(bool primary) {
        this.primary = primary; FlatStyle = FlatStyle.Flat; DoubleBuffered = true;
        Cursor = Cursors.Hand; FlatAppearance.BorderSize = 0;
    }
    protected override void OnPaint(PaintEventArgs e) {
        var g = e.Graphics;
        float scale = Height/44f, w = Width/scale;
        SetupArt.Begin(g, this, scale);
        bool hover = Enabled && Visible && ClientRectangle.Contains(PointToClient(MousePosition));
        Color fill = primary && Enabled ? (hover ? Color.FromArgb(255,43,65) : SetupArt.Red)
            : hover ? SetupArt.Edge : SetupArt.Surface;
        SetupArt.Box(g,1,1,w-2,42,10,fill,Focused && ShowFocusCues ? Color.White : primary ? fill : SetupArt.Edge);
        SetupArt.Write(g,Text,5,0,w-10,43,15,Enabled ? SetupArt.Ink : SetupArt.Muted,true,StringAlignment.Center);
    }
}
