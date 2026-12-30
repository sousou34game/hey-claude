// Overlay du plugin pilote (Windows) : compilé en overlay.exe (csc .NET Framework 4, C# 5).
//   overlay.exe <fichier overlay.txt> [repliques.txt]
//   overlay.exe --intro <repliques.txt> [texte du raccourci]   (présentation complète, ~8 s puis quitte)
//   overlay.exe --coucou <repliques.txt> <x> <y>   (ouverture de Hey Claude : sort de la barre en (x,y), dit coucou, ~2,6 s)
// 1) Mini, le petit soleil de Claude, file vers l'endroit où Claude regarde ou clique : un de ses rayons s'étire et
//    touche le point visé, sa bulle dit ce qu'il fait. Caché par pilote.exe pendant ses captures.
// 2) Aide : la pastille « Pour annuler, appuie sur Échap », en haut de l'écran tant que Claude a la souris.
// 3) (panneau de chat désactivé : remplacé par la barre Claude)
// Fenêtres « layered » à alpha par pixel (UpdateLayeredWindow) : elles laissent passer les clics
// et ne prennent jamais le focus.
// Fichier lu toutes les 200 ms, écrit par register.ts :
//   VIE <ms> | QUI <conversation> <0 personne | 1 a la souris | 2 tâche entière> | ACTIF <ms> | PILOTE 0|1 | ETAT <texte> | OPT <chat 0|1> <cadre 0|1> | M <type> <texte>…
//   VISE <t> <x> <y> <clic|bouger|molette|glisser|tape|voit|zoom|lit> <x2> <y2> | BULLE <t> <texte> | FIN
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class Overlay {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  public static string Fichier;
  public static long Vie, Actif;
  public static bool Pilote, AvecChat = true, AvecCadre = true, Travail;
  public static long Fin;
  public static string Etat = "";
  public static string Vise = "", Bulle = "", Sons = ""; public static int Tenue;
  public static bool PersoVisible; public static long StopA; public static string StopFichier = "";
  // Échap (vraie touche, pas une touche simulée par le pilote) pendant que le personnage pilote = on arrête
  delegate IntPtr ProcClavier(int n, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, ProcClavier fn, IntPtr mod, uint tid);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int n, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string nom);
  static ProcClavier procClavier; static IntPtr crochet;
  static IntPtr Clavier(int n, IntPtr w, IntPtr l) {
    try {
      if (n >= 0 && ((int)w == 0x100 || (int)w == 0x104) && Marshal.ReadInt32(l) == 0x1B && (Marshal.ReadInt32(l, 8) & 0x10) == 0 && PersoVisible) {
        StopA = Maintenant();
        if (StopFichier.Length > 0) File.WriteAllText(StopFichier, StopA.ToString());
      }
    } catch { }
    return CallNextHookEx(crochet, n, w, l);
  }
  public static bool Intro, Court; public static float BarreX = -1, BarreY = -1; public static string Touche = "Ctrl+Espace";
  public static float E = 1f;   // échelle DPI
  public static List<KeyValuePair<string, string>> Messages = new List<KeyValuePair<string, string>>();
  static DateTime dernier = DateTime.MinValue;

  // comme la page de Hey Claude : sur un grand écran tout grandit
  static float Echelle() { using (var g = Graphics.FromHwnd(IntPtr.Zero)) { float e = Math.Max(1f, g.DpiX / 96f), l = Screen.PrimaryScreen.Bounds.Width / e; return e * (l >= 3000 ? 1.5f : l >= 2200 ? 1.25f : 1f); } }
  public static long Maintenant() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }
  public static bool Travaille() { return Etat.StartsWith("réfléchit") || Etat.Contains("agent"); }

  [STAThread]
  public static int Main(string[] a) {
    if (a.Length < 1) return 1;
    if (a[0] == "--intro" || a[0] == "--coucou") return LancerIntro(a);
    Fichier = a[0];
    if (a.Length > 1) Sons = a[1];   // repliques.txt : ce que Mini dit pour saluer (le son vient du relais)
    try { StopFichier = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(Fichier)), "stop.txt"); } catch { }
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
    Remplacer();
    var verrou = new Mutex(false, "Local\\ClaudePiloteOverlay");
    try { if (!verrou.WaitOne(4000)) return 0; } catch (AbandonedMutexException) { }
    E = Echelle();

    Application.EnableVisualStyles();
    procClavier = Clavier;
    crochet = SetWindowsHookEx(13, procClavier, GetModuleHandle(null), 0);   // WH_KEYBOARD_LL
    var perso = new Perso();
    var chat = new Chat();
    var aide = new Aide(); DateTime stopLu = Date(StopFichier);
    var viseurs = new Viseurs(Path.Combine(Path.GetDirectoryName(Path.GetFullPath(Fichier)), "viseurs.txt"));
    var minuterie = new System.Windows.Forms.Timer();
    minuterie.Interval = 50;
    minuterie.Tick += delegate {
      bool change = Lire();
      long t = Maintenant();
      if (Vie > 0 && t - Vie > 120000) { Application.Exit(); return; }   // session disparue
      perso.Montrer(AvecCadre && (Pilote || (Actif > 0 && t - Actif < 15000)));
      if (change) perso.Lire();
      // Échap : écrit par le pilote qui a la souris (ou par le crochet ci-dessus)
      var d = Date(StopFichier); if (d != stopLu) { stopLu = d; StopA = t; aide.Annuler(t); }
      aide.Montrer(Tenue > 0 && t - Vie < 45000 && (Tenue == 2 || t - Actif < 20000) && t - StopA > 1500, t);
      // chat visible seulement quand Claude PILOTE le PC (pas quand il réfléchit ou code seul), + 10 s pour lire la fin
      // chat retiré : la barre Claude affiche déjà ce que Claude dit, fait et voit
      bool voirChat = false;
      if (voirChat != chat.Visible) { if (voirChat) chat.Rendre(); chat.Visible = voirChat; }
      else if (change && chat.Visible) chat.Rendre();
    };
    minuterie.Start();
    // animations : halo qui respire, logo qui tourne pendant que Claude travaille
    var anim = new System.Windows.Forms.Timer();
    anim.Interval = 16;
    anim.Tick += delegate {
      perso.Pas(); viseurs.Pas(); aide.Pas();
      if (chat.Visible && Travaille()) chat.Rendre();
    };
    anim.Start();
    Application.Run();
    GC.KeepAlive(verrou);
    return 0;
  }

  // une seule couche d'affichage pour toutes les conversations : une version plus récente (date dans le nom : overlay-<taille>-<date>.exe) remplace l'ancienne
  static long Version(string nom) { var p = nom.Split('-'); long v; return p.Length == 3 && p[0] == "overlay" && long.TryParse(p[2], out v) ? v : 0; }
  static void Remplacer() {
    long moi = Version(System.Diagnostics.Process.GetCurrentProcess().ProcessName); if (moi == 0) return;
    foreach (var pr in System.Diagnostics.Process.GetProcesses()) { long v = Version(pr.ProcessName); if (v > 0 && v < moi) try { pr.Kill(); } catch { } }
  }

  // intro de Hey Claude : le personnage arrive, salue, montre le raccourci, puis plonge vers la barre
  static int LancerIntro(string[] a) {
    Intro = true; Court = a[0] == "--coucou";
    if (a.Length > 1) Sons = a[1];
    if (Court) { if (a.Length > 3) { float.TryParse(a[2], out BarreX); float.TryParse(a[3], out BarreY); } }
    else if (a.Length > 2 && a[2].Trim().Length > 0) Touche = a[2].Trim();
    // une seule animation à la fois : la nouvelle remplace l'ancienne
    foreach (var pr in System.Diagnostics.Process.GetProcessesByName(System.Diagnostics.Process.GetCurrentProcess().ProcessName))
      if (pr.Id != System.Diagnostics.Process.GetCurrentProcess().Id) try { pr.Kill(); } catch { }
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
    E = Echelle();
    Application.EnableVisualStyles();
    var perso = new Perso();
    perso.DemarrerIntro();
    var anim = new System.Windows.Forms.Timer();
    anim.Interval = 16;
    anim.Tick += delegate { if (!perso.Pas()) Application.Exit(); };
    anim.Start();
    Application.Run();
    return 0;
  }

  static DateTime Date(string f) { try { return File.GetLastWriteTimeUtc(f); } catch { return DateTime.MinValue; } }
  static bool Lire() {
    try {
      var fi = new FileInfo(Fichier);
      if (!fi.Exists || fi.LastWriteTimeUtc == dernier) return false;
      string txt;
      using (var fs = new FileStream(Fichier, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
      using (var sr = new StreamReader(fs, Encoding.UTF8)) txt = sr.ReadToEnd();
      txt = txt.Replace("\r", "").TrimEnd();
      if (!txt.EndsWith("\nFIN")) return false;          // écriture en cours : on réessaie au prochain tour
      dernier = fi.LastWriteTimeUtc;
      var msgs = new List<KeyValuePair<string, string>>(); int tenue = 0;
      foreach (string l in txt.Split('\n')) {
        if (l.StartsWith("VIE ")) long.TryParse(l.Substring(4), out Vie);
        else if (l.StartsWith("QUI ")) { var p = l.Split(' '); if (p.Length > 2) int.TryParse(p[2], out tenue); }
        else if (l.StartsWith("ACTIF ")) long.TryParse(l.Substring(6), out Actif);
        else if (l.StartsWith("PILOTE ")) Pilote = l.Substring(7).Trim() == "1";
        else if (l.StartsWith("ETAT ")) Etat = l.Substring(5);
        else if (l.StartsWith("OPT ")) { var p = l.Split(' '); AvecChat = p.Length > 1 && p[1] == "1"; AvecCadre = p.Length > 2 && p[2] == "1"; }
        else if (l.StartsWith("TRAVAIL ")) { var p = l.Split(' '); Travail = p.Length > 1 && p[1] == "1"; if (p.Length > 2) long.TryParse(p[2], out Fin); }
        else if (l.StartsWith("VISE ")) Vise = l.Substring(5);
        else if (l.StartsWith("BULLE ")) Bulle = l.Substring(6);
        else if (l.StartsWith("M ") && l.Length > 4) msgs.Add(new KeyValuePair<string, string>(l.Substring(2, 1), l.Substring(4)));
      }
      Messages = msgs; Tenue = tenue;
      return true;
    } catch { return false; }
  }
}

static class Natif {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; public POINT(int a, int b) { x = a; y = b; } }
  [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx, cy; public SIZE(int a, int b) { cx = a; cy = b; } }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct BLEND { public byte Op, Flags, Alpha, Format; }
  [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLEND pblend, int dwFlags);
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
}

// Palette Claude
static class Teinte {
  public static readonly Color Orange = Color.FromArgb(226, 104, 60), Encre = Color.FromArgb(20, 21, 26);   // le soleil et l'encre de Hey Claude
  public static readonly Color OrangeClair = Color.FromArgb(236, 152, 118);
  public static readonly Color Creme = Color.FromArgb(240, 236, 228);
  public static readonly Color Sable = Color.FromArgb(206, 186, 168);
  public static readonly Color Gris = Color.FromArgb(152, 145, 136);
  public static readonly Color FondHaut = Color.FromArgb(40, 38, 35);
  public static readonly Color FondBas = Color.FromArgb(28, 27, 25);
  public static Color A(int a, Color c) { return Color.FromArgb(Math.Max(0, Math.Min(255, a)), c); }

  public static Font Police(string famille, float px, FontStyle st) {
    foreach (var f in FontFamily.Families) if (f.Name == famille) return new Font(famille, px, st, GraphicsUnit.Pixel);
    return new Font("Segoe UI", px, st, GraphicsUnit.Pixel);
  }

  // la police de Hey Claude (Inter demi-gras, à côté de ce fichier) ; sans elle, celle de Windows
  static PrivateFontCollection inter; static bool cherche;
  public static Font Inter(float px) {
    if (!cherche) {
      cherche = true;
      try { string f = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(Overlay.Sons.TrimEnd('\\', '/'))), "mini-inter.ttf"); if (File.Exists(f)) { inter = new PrivateFontCollection(); inter.AddFontFile(f); } } catch { inter = null; }
    }
    return inter != null && inter.Families.Length > 0 ? new Font(inter.Families[0], px, FontStyle.Regular, GraphicsUnit.Pixel) : Police("Segoe UI Variable Text Semibold", px, FontStyle.Regular);
  }
  public static GraphicsPath Coins(RectangleF r, float hg, float hd, float bd, float bg) {
    var p = new GraphicsPath();
    p.AddArc(r.X, r.Y, hg * 2, hg * 2, 180, 90); p.AddArc(r.Right - hd * 2, r.Y, hd * 2, hd * 2, 270, 90);
    p.AddArc(r.Right - bd * 2, r.Bottom - bd * 2, bd * 2, bd * 2, 0, 90); p.AddArc(r.X, r.Bottom - bg * 2, bg * 2, bg * 2, 90, 90);
    p.CloseFigure(); return p;
  }

  public static GraphicsPath Arrondi(RectangleF r, float rayon) {
    var p = new GraphicsPath(); float d = rayon * 2;
    p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
    p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
    p.CloseFigure(); return p;
  }

  // ombre douce : couches arrondies de plus en plus larges et légères
  public static void Ombre(Graphics g, RectangleF r, float rayon, float etendue, int force) {
    int n = 10;
    for (int i = n; i >= 1; i--) {
      float k = etendue * i / n;
      var rr = new RectangleF(r.X - k, r.Y - k + etendue * .25f, r.Width + 2 * k, r.Height + 2 * k);
      using (var p = Arrondi(rr, rayon + k)) using (var b = new SolidBrush(Color.FromArgb(force * (n - i + 1) / (n * 3), 0, 0, 0))) g.FillPath(b, p);
    }
  }

  // logo Claude : étoile à rayons arrondis
  static readonly float[] Longueurs = { 1f, .8f, .93f, .74f, 1f, .86f, .95f, .76f, .98f, .82f, .9f, .78f };
  public static void Etincelle(Graphics g, float cx, float cy, float r, float rot, float souffle, Color c) {
    using (var pen = new Pen(c, r * .2f)) {
      pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round;
      for (int i = 0; i < 12; i++) {
        double a = rot + i * Math.PI / 6;
        float l = r * Longueurs[i] * (1f + souffle * (float)Math.Sin(i * 1.7 + rot * 3) * .12f);
        float x0 = cx + (float)Math.Cos(a) * r * .18f, y0 = cy + (float)Math.Sin(a) * r * .18f;
        g.DrawLine(pen, x0, y0, cx + (float)Math.Cos(a) * l, cy + (float)Math.Sin(a) * l);
      }
    }
    using (var b = new SolidBrush(c)) g.FillEllipse(b, cx - r * .24f, cy - r * .24f, r * .48f, r * .48f);
  }
}

// Fenêtre sans bordure, toujours devant, qui laisse passer les clics et ne prend jamais le focus.
public class Calque : Form {
  public Calque() {
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.Manual;
  }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get {
      var cp = base.CreateParams;
      cp.ExStyle |= 0x00080000 | 0x00000020 | 0x00000080 | 0x08000000 | 0x00000008; // LAYERED | TRANSPARENT | TOOLWINDOW | NOACTIVATE | TOPMOST
      return cp;
    }
  }
}

// Calque dont l'image (alpha par pixel) est posée avec UpdateLayeredWindow
public class Couche : Calque {
  IntPtr memDc = IntPtr.Zero, hBmp = IntPtr.Zero, ancien = IntPtr.Zero;
  Size taille;
  byte alpha = 255;
  public Couche(Rectangle r) { Bounds = r; var h = Handle; }
  public void Poser(Bitmap b) {
    Liberer();
    IntPtr ecran = Natif.GetDC(IntPtr.Zero);
    memDc = Natif.CreateCompatibleDC(ecran);
    hBmp = b.GetHbitmap(Color.FromArgb(0));
    ancien = Natif.SelectObject(memDc, hBmp);
    taille = b.Size;
    Natif.ReleaseDC(IntPtr.Zero, ecran);
    Appliquer();
  }
  public void Alpha(byte a) { if (a != alpha) { alpha = a; Appliquer(); } }
  int? posX, posY;
  public void Mettre(int x, int y, byte a) { if (posX == x && posY == y && alpha == a) return; posX = x; posY = y; alpha = a; Appliquer(); }
  void Appliquer() {
    if (memDc == IntPtr.Zero) return;
    IntPtr ecran = Natif.GetDC(IntPtr.Zero);
    var pos = new Natif.POINT(posX ?? Left, posY ?? Top); var src = new Natif.POINT(0, 0);
    var sz = new Natif.SIZE(taille.Width, taille.Height);
    var bl = new Natif.BLEND(); bl.Op = 0; bl.Flags = 0; bl.Alpha = alpha; bl.Format = 1; // AC_SRC_ALPHA
    Natif.UpdateLayeredWindow(Handle, ecran, ref pos, ref sz, memDc, ref src, 0, ref bl, 2); // ULW_ALPHA
    Natif.ReleaseDC(IntPtr.Zero, ecran);
  }
  void Liberer() {
    if (memDc == IntPtr.Zero) return;
    Natif.SelectObject(memDc, ancien); Natif.DeleteObject(hBmp); Natif.DeleteDC(memDc);
    memDc = IntPtr.Zero;
  }
  protected override void Dispose(bool d) { Liberer(); base.Dispose(d); }
}

// ───────── le dessin de Mini : un petit soleil en volume ─────────
// Surface lisse calculée au pixel : pour chaque morceau (le cœur, dix rayons dodus) s = r² − d² ; leur somme adoucie
// donne à la fois le contour, le relief et la lumière. Tout est en unités de rayon, y vers le bas.
public class Pose {
  public float R = 40, Rot = 0;                          // taille (centre → bout d'un rayon), rotation
  public float A = 1, B = 0, C = 0, D = 1;               // déformation (élan, écrasement)
  public float[] Long = { 1, 1, 1, 1, 1, 1, 1, 1, 1, 1 };
  public int Bras = -1; public float BrasA, BrasX, BrasY; // le rayon qui se tend jusqu'au point (relatif au centre, en pixels)
  public float RegardX, RegardY, Ouvert = 1, Joie, Joues = .35f, Opacite = 1, Gris;
  public bool Rayons = true;
}
public static class Soleil {
  public const int N = 10;
  static readonly float[] Longueurs = { 1f, .95f, .99f, .94f, 1f, .95f, .98f, .94f, .99f, .95f };
  const float K = 60f, Coeur = .62f, Plat = .5f, R0 = .43f, R1 = .115f, EA = .115f, EB = .168f, EC = .235f, EY = .04f;
  public static float Angle(int i, float rot) { return (float)(rot + i * Math.PI * 2 / N + Math.Sin(i * 1.7) * .03); }
  static float Entre(float a, float b, float x) { return a + (b - a) * x; }
  static float Borne(float x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  static float Doux(float a, float b, float x) { x = Borne((x - a) / (b - a)); return x * x * (3 - 2 * x); }
  static float[] champ = new float[0], gx = new float[0], gy = new float[0]; static int[] ligne = new int[0];

  public static void Peindre(IntPtr bits, int W, int H, float cx, float cy, Pose p) {
    if (p.Opacite <= .004f || p.R < 1) return;
    float R = p.R, det = p.A * p.D - p.B * p.C, ia = p.D / det, ib = -p.B / det, ic = -p.C / det, id = p.A / det;
    // les rayons
    int n = p.Rayons ? N : 0; var ux = new float[n]; var uy = new float[n]; var lg = new float[n]; var r0 = new float[n]; var r1 = new float[n]; var fin1 = new float[n];
    float minX = -1.4f, maxX = 1.4f, minY = -1.3f, maxY = 1.6f;
    for (int i = 0; i < n; i++) {
      float a = Angle(i, p.Rot), l = Longueurs[i] * p.Long[i] - R1; r0[i] = R0; r1[i] = R1;
      if (i == p.Bras && p.BrasA > .001f) {
        float bx = (ia * p.BrasX + ib * p.BrasY) / R, by = (ic * p.BrasX + id * p.BrasY) / R, k = p.BrasA, d = (float)Math.Sqrt(bx * bx + by * by) + .0001f;
        float da = (float)Math.Atan2(by, bx) - a; while (da > Math.PI) da -= (float)(2 * Math.PI); while (da < -Math.PI) da += (float)(2 * Math.PI);
        a += da * Math.Min(1, k * 1.4f); float fin = Entre(r1[i], .125f, k); fin1[i] = .062f * k; l = Entre(l, d - fin, k); r1[i] = fin; r0[i] = Entre(R0, .17f, k);
        float ex = (float)Math.Cos(a) * (l + fin), ey = (float)Math.Sin(a) * (l + fin), sx = p.A * ex + p.B * ey, sy = p.C * ex + p.D * ey;
        minX = Math.Min(minX, sx - .4f); maxX = Math.Max(maxX, sx + .4f); minY = Math.Min(minY, sy - .3f); maxY = Math.Max(maxY, sy + .6f);
      }
      ux[i] = (float)Math.Cos(a); uy[i] = (float)Math.Sin(a); lg[i] = l;
    }
    int x0 = Math.Max(0, (int)(cx + minX * R)), x1 = Math.Min(W - 1, (int)(cx + maxX * R) + 1), y0 = Math.Max(0, (int)(cy + minY * R)), y1 = Math.Min(H - 1, (int)(cy + maxY * R) + 1);
    int w = x1 - x0 + 1, h = y1 - y0 + 1; if (w <= 0 || h <= 0) return;
    if (champ.Length < w * h) { champ = new float[w * h]; gx = new float[w * h]; gy = new float[w * h]; }
    if (ligne.Length < w) ligne = new int[w];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
      float dx = (x0 + x + .5f - cx) / R, dy = (y0 + y + .5f - cy) / R, qx = ia * dx + ib * dy, qy = ic * dx + id * dy, rr = qx * qx + qy * qy;
      double e = Math.Exp(K * Plat * (Coeur * Coeur - rr)), so = e, sx = e * Plat * qx, sy = e * Plat * qy;
      for (int i = 0; i < n; i++) {
        float u = qx * ux[i] + qy * uy[i]; if (u <= 0) continue;
        float t = u < lg[i] ? u : lg[i], f = t / lg[i], r = r0[i] + (r1[i] - r0[i]) * f - fin1[i] * 4 * f * (1 - f) * (fin1[i] > 0 ? f + .5f : 1), s = r * r - (rr - 2 * u * t + t * t);
        if (K * s < -16f) continue;
        e = Math.Exp(K * s); so += e; sx += e * (qx - t * ux[i]); sy += e * (qy - t * uy[i]);
      }
      int j = y * w + x; champ[j] = (float)(Math.Log(so + 1e-9) / K); gx[j] = (float)(sx / (so + 1e-9)); gy[j] = (float)(sy / (so + 1e-9));
    }
    // les yeux, posés sur le ventre du soleil : ils glissent et s'aplatissent un peu vers le bord quand il regarde de côté
    float ox = p.RegardX * .15f, oy = p.RegardY * .13f + EY, ea = EA, eb = EB * Math.Max(.2f, p.Ouvert), ec = EC;
    
    for (int y = 0; y < h; y++) {
      IntPtr l0 = new IntPtr(bits.ToInt64() + ((long)(y0 + y) * W + x0) * 4); Marshal.Copy(l0, ligne, 0, w);
      for (int x = 0; x < w; x++) {
        int j = y * w + x; float s = champ[j], nx = gx[j], ny = gy[j], g2 = nx * nx + ny * ny;
        float cou = Borne((float)(s / (2 * Math.Sqrt(g2) + .0001f)) * R + .5f), a = 0, r = 0, v = 0, b = 0;
        // ombre portée douce (la silhouette, plus bas)
        if (cou < 1) { float sx = (x0 + x + .5f - cx) / R, sy = (y0 + y + .5f - cy) / R - .2f; a = .26f * (1 - Doux(.45f, 1.18f, (float)Math.Sqrt(sx * sx + sy * sy) / Math.Max(.6f, p.Rayons ? 1 : .8f))); r = .10f * a; v = .09f * a; b = .16f * a; }
        if (cou > 0) {
          float z = (float)Math.Sqrt(Math.Max(0, s)), m = (float)Math.Sqrt(g2 + z * z) + .0001f; nx /= m; ny /= m; float nz = z / m;
          // lumière du haut à gauche, enveloppante : clair abricot, orange de la marque, ombre brique
          float lum = (-.42f * nx - .66f * ny + .62f * nz) * .5f + .5f, bas = Doux(.12f, .60f, lum), haut = Doux(.56f, .98f, lum);
          float cr = Entre(.770f, .935f, bas), cv = Entre(.235f, .415f, bas), cb = Entre(.180f, .215f, bas);
          cr = Entre(cr, 1f, haut); cv = Entre(cv, .665f, haut); cb = Entre(cb, .385f, haut);
          // les deux lueurs de la maison : rose en bas à gauche, cyan à droite
          float bord = 1 - nz; bord = bord * bord;
          float ro = bord * Borne(-.75f * nx + .66f * ny - .1f) * .8f, cy2 = bord * Borne(.93f * nx + .3f * ny - .25f) * .7f;
          cr = Entre(cr, 1f, ro); cv = Entre(cv, .62f, ro); cb = Entre(cb, .72f, ro);
          cr = Entre(cr, .62f, cy2); cv = Entre(cv, .90f, cy2); cb = Entre(cb, .95f, cy2);
          // reflet satiné
          float hz = -.40f * nx - .62f * ny + .68f * nz, ref2 = hz > 0 ? (float)(Math.Pow(hz, 26) * .34) : 0;
          cr += (1 - cr) * ref2; cv += (1 - cv) * ref2; cb += (1 - cb) * ref2;
          if (p.Rayons) {
            float dx = (x0 + x + .5f - cx) / R, dy = (y0 + y + .5f - cy) / R, qx = ia * dx + ib * dy, qy = ic * dx + id * dy;
            for (int c = -1; c <= 1; c += 2) {
              float jx = qx - c * (ec + .135f) - ox * .8f, jy = qy - .15f - oy * .9f, jo = (float)Math.Exp(-(jx * jx * 1f + jy * jy * 1.9f) / .0062f) * p.Joues;   // joues
              cr = Entre(cr, 1f, jo); cv = Entre(cv, .40f, jo); cb = Entre(cb, .46f, jo);
              float ex = qx - c * ec - ox, ey = qy - oy, serre = 1 - .22f * Math.Max(0, c * p.RegardX), la = ea * serre, d;
              if (p.Joie > .5f) {   // yeux heureux : deux arcs
                float ax = ex, ay = ey - .03f, rad = (float)Math.Sqrt(ax * ax + ay * ay); d = ay < 0 ? Math.Abs(rad - .102f) - .042f : (float)Math.Sqrt((Math.Abs(ax) - .102f) * (Math.Abs(ax) - .102f) + ay * ay) - .042f;
              } else {
                float q = (float)Math.Sqrt(ex * ex / (la * la) + ey * ey / (eb * eb)); d = (q - 1) * Math.Min(la, eb);
              }
              float oe = Borne(.5f - d * R);
              if (oe > 0) {
                cr = Entre(cr, .078f, oe); cv = Entre(cv, .082f, oe); cb = Entre(cb, .102f, oe);
                if (p.Joie <= .5f && p.Ouvert > .45f) { float hx = ex + la * .28f, hy = ey + eb * .40f, ho = Borne(.5f - ((float)Math.Sqrt(hx * hx + hy * hy) - .033f) * R) * oe; cr = Entre(cr, 1, ho); cv = Entre(cv, 1, ho); cb = Entre(cb, 1, ho); }
              }
            }
          }
          if (p.Gris > 0) { float mo = cr * .3f + cv * .5f + cb * .2f; cr = Entre(cr, mo * .92f, p.Gris); cv = Entre(cv, mo * .95f, p.Gris); cb = Entre(cb, mo * 1.05f, p.Gris); }
          r = r * (1 - cou) + cr * cou; v = v * (1 - cou) + cv * cou; b = b * (1 - cou) + cb * cou; a = a * (1 - cou) + cou;
        }
        if (a <= .002f) continue;
        float op = p.Opacite, inv = 1 - a * op; int fond = ligne[x];
        int fa = (int)(a * op * 255 + ((fond >> 24) & 255) * inv + .5f), fr = (int)(r * op * 255 + ((fond >> 16) & 255) * inv + .5f), fv = (int)(v * op * 255 + ((fond >> 8) & 255) * inv + .5f), fb = (int)(b * op * 255 + (fond & 255) * inv + .5f);
        ligne[x] = (Math.Min(255, fa) << 24) | (Math.Min(255, fr) << 16) | (Math.Min(255, fv) << 8) | Math.Min(255, fb);
      }
      Marshal.Copy(ligne, 0, l0, w);
    }
  }
}

// ───────── Mini ─────────
// Fenêtre layered dessinée directement dans une section DIB (pas d'allocation par image), déplacée par
// UpdateLayeredWindow. Ressort amorti vers la cible, yeux qui regardent où il va, clignements, bulles.
public partial class Perso : Calque {
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFO bi, uint u, out IntPtr bits, IntPtr s, uint o);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Natif.POINT p);
  [StructLayout(LayoutKind.Sequential)] struct BITMAPINFO {
    public int biSize, biWidth, biHeight; public short biPlanes, biBitCount; public int biCompression, biSizeImage, biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant, bmiColors;
  }
  readonly float E = Overlay.E;
  readonly int W, H;
  readonly float cxL, cyL;        // position du personnage dans la fenêtre
  IntPtr memDc, hBmp, bits;
  Bitmap toile;
  // état
  float px, py, vx, vy, tx, ty;   // position, vitesse, cible (écran)
  float alpha, alphaCible;        // fondu d'apparition
  float ecrase;                   // « squash » au clic
  string vise = "", bulle = "", type = "";
  long tVise, tBulle, tApparu, tClic, tClign;
  float ox2 = -1, oy2 = -1;       // fin d'un glisser
  float rx = -1, ry = -1;         // point visé (onde de clic)
  string texteBulle = ""; float bulleA; long tsBulle;
  readonly Random hasard = new Random();
  public new bool Visible { get; private set; }

  public Perso() {
    W = (int)(860 * E); H = (int)(250 * E);
    cxL = W / 2f; cyL = H / 2f;
    // pas de WDA_EXCLUDEFROMCAPTURE : Shadow (PC cloud) prend la fenêtre pour une vidéo protégée et coupe l'image.
    // C'est pilote.exe qui cache ce personnage (trouvé par ce titre) pendant ses captures.
    Text = "Claude pilote personnage";
    var h = Handle;
    IntPtr ecran = Natif.GetDC(IntPtr.Zero);
    memDc = Natif.CreateCompatibleDC(ecran);
    var bi = new BITMAPINFO(); bi.biSize = 40; bi.biWidth = W; bi.biHeight = -H; bi.biPlanes = 1; bi.biBitCount = 32;
    hBmp = CreateDIBSection(ecran, ref bi, 0, out bits, IntPtr.Zero, 0);
    Natif.SelectObject(memDc, hBmp);
    Natif.ReleaseDC(IntPtr.Zero, ecran);
    toile = new Bitmap(W, H, W * 4, PixelFormat.Format32bppPArgb, bits);
    Natif.POINT c; GetCursorPos(out c);
    px = tx = c.x + 40 * E; py = ty = c.y + 40 * E;
    tClign = Overlay.Maintenant() + 2500;
  }

  public void Montrer(bool v) {
    if (v && !Visible) {
      Visible = true; tApparu = Overlay.Maintenant();
      Natif.POINT c; GetCursorPos(out c);
      if (alpha < .05f) { px = tx = c.x + 40 * E; py = ty = c.y + 40 * E; vx = vy = 0; Cote(px, py); }
      base.Visible = true;
    } else if (!v && Visible) Visible = false;
    alphaCible = Visible ? 1f : 0f;
    Overlay.PersoVisible = Visible;
  }

  public void Lire() {
    if (Overlay.Vise != vise) {
      vise = Overlay.Vise;
      var p = vise.Split(' ');
      long t; float x, y, x2, y2;
      if (p.Length >= 6 && long.TryParse(p[0], out t) && float.TryParse(p[1], out x) && float.TryParse(p[2], out y)) {
        type = p[3]; float.TryParse(p[4], out x2); float.TryParse(p[5], out y2);
        tVise = Overlay.Maintenant();
        if (x >= 0 && y >= 0 && type != "tape" && type != "voit" && type != "lit") {
          rx = x; ry = y;
          Poser(x, y);
          if (type == "clic") tClic = tVise + 260;
        }
        ox2 = type == "glisser" ? x2 : -1; oy2 = type == "glisser" ? y2 : -1;
      }
    }
    if (Overlay.Bulle != bulle) {
      bulle = Overlay.Bulle;
      int i = bulle.IndexOf(' ');
      // plusieurs sessions Claude écrivent ce fichier tour à tour : une bulle n'est prise (et dite) qu'une fois,
      // si elle est plus récente que la dernière et date de moins de 4 s
      long ts, now = Overlay.Maintenant();
      if (i > 0 && bulle.Length > i + 1 && long.TryParse(bulle.Substring(0, i), out ts) && ts > tsBulle) {
        tsBulle = ts;
        if (now - ts < 4000) { texteBulle = bulle.Substring(i + 1).Trim(); tBulle = now; if (!Overlay.Intro) Parler(texteBulle); }
      }
    }
  }

  // il se pose à côté du point visé sans le cacher, du côté où sa bulle a la place
  void Poser(float x, float y) {
    var ec = Screen.FromPoint(new Point((int)x, (int)y)).WorkingArea; Cote(x, y);
    tx = x + 52 * E * cote; ty = y + (y + 118 * E > ec.Bottom ? -54 : 54) * E;
  }
  void Cote(float x, float y) { var ec = Screen.FromPoint(new Point((int)x, (int)y)).WorkingArea; cote = x + 430 * E <= ec.Right || ec.Right - x >= x - ec.Left ? 1 : -1; }

  string travailAvant = "";
  // ── duo avec la voix de Claude (Hey Claude) : jamais en même temps, et elle lui répond ──
  // %TEMP%\claude-duo-claude.txt = « 1 <ms> » quand Claude parle ; elle écrit claude-duo-perso.txt = fin de sa réplique (ms)
  static readonly string DuoClaude = Path.Combine(Path.GetTempPath(), "claude-duo-claude.txt"), DuoPerso = Path.Combine(Path.GetTempPath(), "claude-duo-perso.txt");
  bool claudeParle; long tLuClaude;
  void LireClaude(long t) {
    if (t - tLuClaude < 120) return;
    tLuClaude = t;
    try {
      var x = File.Exists(DuoClaude) ? File.ReadAllText(DuoClaude).Trim().Split(' ') : new string[0];
      long ts = 0;
      claudeParle = x.Length > 1 && x[0] == "1" && long.TryParse(x[1], out ts) && t - ts < 90000;
    } catch { }
  }
  // Conversation à la voix (Hey Claude) : Mini se tait, sinon le micro l'entend et croit qu'on lui parle. Le fichier porte le numéro du programme qui écoute.
  static readonly string DuoMicro = Path.Combine(Path.GetTempPath(), "claude-duo-micro.txt");
  static bool AuMicro() {
    try { return File.Exists(DuoMicro) && System.Diagnostics.Process.GetProcessById(int.Parse(File.ReadAllText(DuoMicro).Trim())).ProcessName.StartsWith("hey-claude"); } catch { return false; }
  }
  // ── la parole de Mini : aucun son sur le PC, le relais de Hey Claude les fabrique ou les garde ──
  [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern int mciSendString(string cmd, StringBuilder ret, int len, IntPtr cb);
  const string Relais = "https://hey-claude-relais-production.up.railway.app/voix";
  string paroleSuivante; long tSuivante;
  int paroleId, paroleAttendu; long tDemande, tParle;
  static string FichierParole(int id) { return Path.Combine(Path.GetTempPath(), (Overlay.Intro ? "claude-perso-intro-" : "claude-perso-parole-") + (id % 4) + ".mp3"); }
  static string Json(string x) {
    var b = new StringBuilder("\"");
    foreach (char c in x) { if (c == '"' || c == '\\') b.Append('\\').Append(c); else if (c < ' ') b.Append(' '); else b.Append(c); }
    return b.Append('"').ToString();
  }
  // texte : à dire ; sinon enregistrement : nom d'une phrase gardée sur le relais
  void Demander(string texte, string enregistrement) {
    int id = ++paroleId;
    paroleAttendu = id; tDemande = Overlay.Maintenant();
    string fichier = FichierParole(id);
    ThreadPool.QueueUserWorkItem(delegate {
      bool ok = false;
      try {
        ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;   // TLS 1.2
        var q = (HttpWebRequest)WebRequest.Create(enregistrement != null ? Relais + "/mini/" + enregistrement + ".mp3" : Relais);
        q.Timeout = 4000; q.ReadWriteTimeout = 4000;
        if (enregistrement == null) {
          var corps = Encoding.UTF8.GetBytes("{\"t\":" + Json(texte) + ",\"voix\":\"fr-FR-EloiseNeural\",\"debit\":\"+8%\"}");
          q.Method = "POST"; q.ContentType = "application/json"; q.ServicePoint.Expect100Continue = false;
          using (var e = q.GetRequestStream()) e.Write(corps, 0, corps.Length);
        }
        using (var r = q.GetResponse()) using (var l = r.GetResponseStream()) using (var m = new MemoryStream()) { l.CopyTo(m); File.WriteAllBytes(fichier, m.ToArray()); }
        ok = true;
      } catch { }   // pas de réseau : la bulle suffit
      try { BeginInvoke((Action)(() => { if (ok) JouerParole(id); else if (id == paroleAttendu) paroleAttendu = 0; })); } catch { }
    });
  }
  void Parler(string texte) {
    if (AuMicro()) return;
    try {
      if (Overlay.Sons.Length == 0) return;
      long t = Overlay.Maintenant();
      LireClaude(t);
      if (claudeParle) return;                                         // Claude parle : elle se tait
      if (t - tParle < 250 || (paroleAttendu != 0 && t - tDemande < 3000)) { paroleSuivante = texte; tSuivante = t; return; }   // une à la fois : la plus récente attend son tour
      string propre = texte.Replace("«", "").Replace("»", "").Replace("…", "").Replace("\t", " ").Replace("\r", " ").Replace("\n", " ").Trim();
      if (propre.Length > 0) Demander(propre, null);
    } catch { }
  }
  void JouerParole(int id) {
    if (id != paroleAttendu) return;
    paroleAttendu = 0;
    long t = Overlay.Maintenant();
    LireClaude(t);
    if (claudeParle || t - tDemande > (Overlay.Court ? 1600 : 4000)) return;   // trop tard : l'action est déjà passée
    mciSendString("close persoparole", null, 0, IntPtr.Zero);
    if (mciSendString("open \"" + FichierParole(id) + "\" type mpegvideo alias persoparole", null, 0, IntPtr.Zero) != 0) return;
    mciSendString("set persoparole time format milliseconds", null, 0, IntPtr.Zero);
    var sb = new StringBuilder(32);
    mciSendString("status persoparole length", sb, 32, IntPtr.Zero);
    long duree; if (!long.TryParse(sb.ToString().Trim(), out duree) || duree <= 0) duree = 1500;
    mciSendString("play persoparole", null, 0, IntPtr.Zero);
    tParle = t + duree;
    try { File.WriteAllText(DuoPerso, (t + duree + 150).ToString()); } catch { }
  }
  // une phrase au hasard pour saluer : son texte est ici (repliques.txt : clé-numéro, tabulation, texte), son enregistrement sur le relais
  string Replique(string cle, string defaut) {
    try {
      var l = Array.FindAll(File.ReadAllLines(Overlay.Sons, Encoding.UTF8), x => x.StartsWith(cle + "-") && x.IndexOf('\t') > 0);
      if (l.Length == 0) return defaut;
      var p = l[hasard.Next(l.Length)].Split('\t');
      LireClaude(Overlay.Maintenant());
      if (!claudeParle && !AuMicro()) Demander(null, p[0]);
      return p[1].Trim();
    } catch { return defaut; }
  }

  string Dire(long t) {
    if (Overlay.Intro) return texteIntro;
    // bulles = uniquement les vrais mots de l'action en cours (bouton visé, texte tapé, touches, note de Claude)
    if (texteBulle.Length > 0 && t - tBulle < 4500) return texteBulle;
    return "";
  }

  public bool Pas() {
    long t = Overlay.Maintenant();
    if (Overlay.Intro) { if (!PasIntro(t)) return false; }
    LireClaude(t);
    // vraie parole en attente (elle finissait sa phrase précédente) : dite dès que possible, sinon oubliée
    if (paroleSuivante != null) {
      if (t - tSuivante > 2500) paroleSuivante = null;
      else if (t - tParle >= 250 && paroleAttendu == 0) { var s = paroleSuivante; paroleSuivante = null; Parler(s); }
    }
    if (Overlay.StopA > stopVu) { stopVu = Overlay.StopA; if (Visible) { tVise = t; type = "stop"; } }
    if (!Visible && alpha <= 0.01f) { if (base.Visible) base.Visible = false; return true; }
    float dt = 1f / 60f;
    alpha += (alphaCible - alpha) * .12f;
    // glisser : après l'arrivée au départ, il suit le geste jusqu'au point d'arrivée
    if (ox2 >= 0 && t - tVise > 450) { Poser(ox2, oy2); rx = ox2; ry = oy2; ox2 = -1; }
    // Claude a fini pendant qu'il est là : « Et voilà ! »
    string tr = Overlay.Travail ? "1" : "0";
    if (travailAvant == "1" && tr == "0" && Visible) { tVise = t; type = "fin"; }
    travailAvant = tr;
    // ressort amorti (vif mais sans rebond excessif)
    float k = 70f, d = 13f;
    vx += ((tx - px) * k - vx * d) * dt; vy += ((ty - py) * k - vy * d) * dt;
    px += vx * dt; py += vy * dt;
    if (t >= tClic && t - tClic < 60) ecrase = 1f;
    ecrase *= .86f;
    if (t > tClign + 160) tClign = t + 2200 + hasard.Next(2600);
    Dessiner(t);
    return true;
  }

  // ───── intro (Hey Claude au démarrage) ─────
  long stopVu;
  long tIntro; int etapeIntro = -1; string texteIntro = "";
  float baseX, baseY;
  public void DemarrerIntro() {
    var ec = Screen.PrimaryScreen.WorkingArea;
    baseX = ec.Left + ec.Width / 2f; baseY = ec.Bottom - 290 * E;
    px = tx = baseX; py = baseY + 380 * E; ty = baseY; vx = vy = 0;   // il surgit du bas de l'écran
    if (Overlay.Court && Overlay.BarreX >= 0) {   // il sort de la barre (son bord haut) et se pose juste au-dessus, à droite du logo
      baseX = Overlay.BarreX; baseY = Overlay.BarreY - 62 * E;
      px = tx = baseX; py = Overlay.BarreY + 30 * E; ty = baseY; alpha = 0f;
    }
    Cote(px, baseY);
    tIntro = Overlay.Maintenant(); tVise = tIntro - 99999; type = "intro";
    Visible = true; alpha = 1f; alphaCible = 1f; base.Visible = true;
    if (Overlay.Court) salut = Replique("ouvre", "Hey !");   // demandé dès maintenant : le son arrive quand il a fini de sortir
  }
  string salut = "";
  bool PasIntro(long t) {
    long a = t - tIntro;
    if (Overlay.Court) {   // version courte : sort, coucou + « Hey ! », replonge
      int e = a < 300 ? 0 : a < 2000 ? 1 : a < 2700 ? 4 : 5;
      if (e != etapeIntro) {
        etapeIntro = e;
        if (e == 1) { tClic = t; texteIntro = salut; }
        else if (e == 4) { texteIntro = ""; ty = Overlay.BarreY + 40 * E; alphaCible = 0f; }
        else if (e == 5) return false;
      }
      if (e == 1) ty = baseY - (float)Math.Abs(Math.Sin(a / 1000.0 * 5.2)) * 9 * E;
      return true;
    }
    int etape = a < 420 ? 0 : a < 2900 ? 1 : a < 5900 ? 2 : a < 7300 ? 3 : a < 8300 ? 4 : 5;
    if (etape != etapeIntro) {
      etapeIntro = etape;
      if (etape == 1) { tClic = t; texteIntro = Replique("intro", "Hey ! Moi c'est Claude !"); }
      else if (etape == 2) { texteIntro = Replique("raccourci", "Appuie sur Ctrl Espace pour me parler !"); if (Overlay.Touche != "Ctrl+Espace") texteIntro = "Appuie sur " + Overlay.Touche + " pour me parler !"; else texteIntro = "Appuie sur Ctrl + Espace pour me parler !"; }
      else if (etape == 3) { texteIntro = Replique("bientot", "À tout de suite !"); tClic = t; }
      else if (etape == 4) { texteIntro = ""; ty = Screen.PrimaryScreen.WorkingArea.Bottom - 30 * E; alphaCible = 0f; }   // plonge vers la barre
      else if (etape == 5) return false;
    }
    // petits sauts de joie pendant le salut
    if (etape == 1) ty = baseY - (float)Math.Abs(Math.Sin(a / 1000.0 * 5.2)) * 14 * E;
    else if (etape == 2 || etape == 3) ty = baseY;
    return true;
  }
  // ───── dessin ─────
  float rot, regX, regY, ouvert = 1, joie, brasA, brasV, brasX, brasY, brasRx = -1, brasRy = -1; int bras = -1, cote = 1;
  readonly float[] longs = { 1, 1, 1, 1, 1, 1, 1, 1, 1, 1 };
  float touchesA;
  bool Salue(long t) { long a = t - tIntro; return Overlay.Intro && (Overlay.Court ? a > 300 && a < 1900 : (a > 420 && a < 2900) || (a > 5900 && a < 7300)); }

  void Dessiner(long t) {
    double s = t / 1000.0; const float dt = 1f / 60f;
    long av = t - tVise;
    float vit = (float)Math.Sqrt(vx * vx + vy * vy) / E, loin = (float)Math.Sqrt((tx - px) * (tx - px) + (ty - py) * (ty - py)) / E;
    bool salue = Salue(t), content = salue || type == "fin" && av < 2200, frappe = type == "tape" && av < 2500, observe = type == "voit" || type == "lit" || Overlay.Travaille();
    joie += ((content ? 1f : 0f) - joie) * .25f;
    float saut = type == "fin" && av < 900 ? (float)Math.Abs(Math.Sin(av / 900.0 * Math.PI * 2)) * 11 * E : 0;
    float cx = cxL, cy = cyL + (float)Math.Sin(s * 2.1) * 2.6f * E - saut, R = 40 * E;

    // le rayon tourné vers la cible s'étire jusqu'à elle ; il se range avant d'en viser une autre
    bool vers = rx >= 0 && loin < 70 && av < 4000 && (type == "clic" || type == "bouger" || type == "molette" || type == "glisser" || type == "zoom"), pointe = vers && rx == brasRx && ry == brasRy;
    if (brasA < .12f && (vers && !pointe || salue)) {
      brasRx = vers ? rx : -1; brasRy = vers ? ry : -1; pointe = vers;
      double an = salue ? -2.15 : Math.Atan2(ry - py, rx - px), mieux = 9;
      for (int i = 0; i < Soleil.N; i++) { double d = Math.Abs(Math.IEEERemainder(Soleil.Angle(i, rot) - an, 2 * Math.PI)); if (d < mieux) { mieux = d; bras = i; } }
    }
    if (pointe) {
      float appui = t >= tClic && t - tClic < 130 && type == "clic" ? 6 * E : 2.5f * E, bx = rx - px, by = ry - py - (cy - cyL), n = (float)Math.Sqrt(bx * bx + by * by) + .01f;
      brasX = bx + bx / n * appui; brasY = by + by / n * appui;
    } else if (salue) { double an = -2.15 + Math.Sin(s * 11) * .3; brasX = (float)Math.Cos(an) * R * 1.45f; brasY = (float)Math.Sin(an) * R * 1.45f; }
    brasV = (brasV + ((pointe || salue ? 1f : 0f) - brasA) * .26f) * .64f; brasA = Math.Max(0, Math.Min(1.05f, brasA + brasV));
    if (brasA < .1f) rot += (.12f + vit / 900f * 1.5f) * dt;

    // onde de clic, sur le point visé
    var g = Graphics.FromImage(toile);
    g.Clear(Color.Transparent); g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
    if (rx >= 0 && t >= tClic && t - tClic < 520) {
      float f = (t - tClic) / 520f, q = (8 + 26 * (1 - (1 - f) * (1 - f))) * E, ox = cxL + (rx - px), oy = cyL + (ry - py);
      using (var pen = new Pen(Color.FromArgb((int)(150 * (1 - f)), 255, 255, 255), 6f * E)) g.DrawEllipse(pen, ox - q, oy - q, 2 * q, 2 * q);
      using (var pen = new Pen(Teinte.A((int)(255 * (1 - f)), Teinte.Orange), 3f * E)) g.DrawEllipse(pen, ox - q, oy - q, 2 * q, 2 * q);
    }
    // sa bulle, du côté où il ne montre rien
    string txt = Dire(t); bool parle = txt.Length > 0;
    if (parle && txt != bulleTxt) { if (bulleImg != null && bulleA > .5f) bulleA = .5f; bulleTxt = txt; if (bulleImg != null) bulleImg.Dispose(); bulleImg = null; }
    bulleA += ((parle ? 1f : 0f) - bulleA) * (parle ? .24f : .16f);
    if (bulleA > .02f && bulleTxt.Length > 0) {
      if (bulleImg == null || bulleCote != cote) { if (bulleImg != null) bulleImg.Dispose(); bulleCote = cote; bulleImg = FaireBulle(bulleTxt, cote); }
      float w = bulleImg.Width, h = bulleImg.Height, m = MARGE * E, dx = R + 9 * E - (1 - bulleA) * 10 * E;
      float x = cote > 0 ? cx + dx - m : cx - dx - w + m, y = cyL + 13 * E - h + m;
      var ou = bulleOu = new Rectangle((int)Math.Round(x), (int)Math.Round(y), bulleImg.Width, bulleImg.Height);
      using (var at = new ImageAttributes()) { var cm = new ColorMatrix(); cm.Matrix33 = Math.Min(1f, bulleA); at.SetColorMatrix(cm); g.DrawImage(bulleImg, ou, 0, 0, w, h, GraphicsUnit.Pixel, at); }
    }
    if (Overlay.Intro && !Overlay.Court) DessinerTouches(g, t - tIntro, cx + R + 9 * E, cyL + 24 * E);
    g.Flush(FlushIntention.Sync); g.Dispose();

    // où il regarde
    float lx = 0, ly = 0;
    if (loin > 30 && !Overlay.Intro) { lx = tx - px; ly = ty - py; }
    else if (rx >= 0 && av < 4000 && (vers || frappe)) { lx = rx - px; ly = ry - py; }
    else if (observe) { lx = (float)Math.Sin(s * 1.9); ly = (float)Math.Sin(s * 1.2) * .45f; }
    else if (!Overlay.Intro) { lx = (float)Math.Sin(s * .7) * .35f; ly = .1f; }
    float nl = (float)Math.Sqrt(lx * lx + ly * ly); if (nl > 1) { lx /= nl; ly /= nl; }
    regX += (lx - regX) * .2f; regY += (ly - regY) * .2f;
    float o = 1;
    if (type == "clic") o = t < tClic ? .8f : t - tClic < 480 ? 1.12f : 1; else if (type == "zoom" && av < 1200 || type == "stop" && av < 900) o = 1.18f;
    ouvert += (o - ouvert) * .3f;
    float clin = t > tClign && t < tClign + 160 ? 1 - (float)Math.Sin((t - tClign) / 160.0 * Math.PI) : 1;

    var p = new Pose();
    p.R = R; p.Rot = rot; p.RegardX = regX; p.RegardY = regY; p.Ouvert = ouvert * clin; p.Joie = joie; p.Joues = .3f + .5f * joie;
    p.Bras = bras; p.BrasA = brasA; p.BrasX = brasX; p.BrasY = brasY;
    for (int i = 0; i < Soleil.N; i++) {
      double v = 1 + .035 * Math.Sin(s * 2.2 + i * .8);                                                        // il respire
      if (frappe) v += .17 * Math.Max(0, Math.Sin(s * 17 - i * 1.9));                                          // il tape au clavier
      else if (observe) v += .13 * Math.Pow(Math.Max(0, Math.Cos(Soleil.Angle(i, rot) - s * 4.2)), 3);         // une vague fait le tour : il lit
      else if (t < tParle) v += .06 * Math.Sin(s * 19 + i * 2.3);                                              // il parle
      longs[i] += ((float)v + .06f * joie - longs[i]) * .35f; p.Long[i] = longs[i];
    }
    // il s'étire dans l'élan, s'écrase au clic
    float el = 1 + Math.Min(.15f, vit / 9000f), iel = 1 / el, c = vit > 1 ? vx / E / vit : 1, z = vit > 1 ? vy / E / vit : 0;
    float a0 = c * c * el + z * z * iel, b0 = c * z * (el - iel), d0 = z * z * el + c * c * iel, sq = 1 + .11f * ecrase, sr = 1 - .13f * ecrase;
    p.A = a0 * sq; p.B = b0 * sq; p.C = b0 * sr; p.D = d0 * sr;
    Soleil.Peindre(bits, W, H, cx, cy, p);

    // pose l'image (alpha global = fondu). La fenêtre épouse le dessin : le pilote surveille tout l'écran sauf ce rectangle.
    float mi = R * 1.35f; var vu = RectangleF.FromLTRB(cx - mi, cy - mi, cx + mi, cy + mi * 1.1f);
    if (brasA > .02f) vu = RectangleF.Union(vu, RectangleF.FromLTRB(cx + brasX - 8 * E, cy + brasY - 8 * E, cx + brasX + 8 * E, cy + brasY + 8 * E));
    if (rx >= 0 && t >= tClic && t - tClic < 520) vu = RectangleF.Union(vu, new RectangleF(cxL + rx - px - 38 * E, cyL + ry - py - 38 * E, 76 * E, 76 * E));
    if (bulleA > .02f && bulleImg != null) vu = RectangleF.Union(vu, bulleOu);
    if (Overlay.Intro) vu = new RectangleF(0, 0, W, H);
    var zone = Rectangle.Intersect(Rectangle.Ceiling(vu), new Rectangle(0, 0, W, H)); if (zone.Width < 1 || zone.Height < 1) return;
    IntPtr ecran = Natif.GetDC(IntPtr.Zero);
    var pos = new Natif.POINT((int)Math.Round(px - cxL) + zone.X, (int)Math.Round(py - cyL) + zone.Y); var src = new Natif.POINT(zone.X, zone.Y);
    var sz = new Natif.SIZE(zone.Width, zone.Height);
    var bl = new Natif.BLEND(); bl.Op = 0; bl.Flags = 0; bl.Alpha = (byte)Math.Max(0, Math.Min(255, alpha * 255)); bl.Format = 1;
    Natif.UpdateLayeredWindow(Handle, ecran, ref pos, ref sz, memDc, ref src, 0, ref bl, 2);
    Natif.ReleaseDC(IntPtr.Zero, ecran);
  }

  // la même bulle que dans Hey Claude : blanche, ronde, le petit coin du côté de celui qui parle. Dessinée une fois par phrase.
  const float MARGE = 26; Bitmap bulleImg; Rectangle bulleOu; string bulleTxt = ""; int bulleCote;
  Bitmap FaireBulle(string txt, int cote) {
    if (txt.Length > 90) txt = txt.Substring(0, 89).TrimEnd() + "…";
    txt = txt.Replace("« ", "«\u00a0").Replace(" »", "\u00a0»").Replace(" !", "\u00a0!").Replace(" ?", "\u00a0?").Replace(" + ", "\u00a0+\u00a0");
    using (var f = Teinte.Inter(15.5f * E)) using (var fmt = new StringFormat(StringFormat.GenericTypographic)) {
      fmt.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces;
      SizeF sz; float large = 280 * E;
      using (var b0 = new Bitmap(1, 1)) using (var g0 = Graphics.FromImage(b0)) {
        g0.TextRenderingHint = TextRenderingHint.AntiAlias;
        sz = g0.MeasureString(txt, f, new SizeF(large, 9999), fmt);
        // deux lignes de longueur proche plutôt qu'un mot seul dessous
        for (float l = sz.Width - 6 * E; sz.Height > f.Height * 1.5f && l > 90 * E; l -= 6 * E) { var q = g0.MeasureString(txt, f, new SizeF(l, 9999), fmt); if (q.Height > sz.Height + 1 || q.Width > l + 9 * E) break; large = l; sz = new SizeF(q.Width, sz.Height); }
      }
      float px0 = 17 * E, py0 = 10.5f * E, m = MARGE * E, w = (float)Math.Ceiling(sz.Width + 2 * px0 + 1), h = (float)Math.Ceiling(sz.Height + 2 * py0);
      var b = new Bitmap((int)(w + 2 * m), (int)(h + 2 * m), PixelFormat.Format32bppPArgb);
      Ombre(b, (int)m, (int)m + 5 * E, w, h, Math.Min(20 * E, h / 2));
      using (var g = Graphics.FromImage(b)) {
        g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.TextRenderingHint = TextRenderingHint.AntiAlias;
        var r = new RectangleF((int)m, (int)m, w, h); float gr = Math.Min(20 * E, h / 2), pt = 6 * E;
        using (var p = Teinte.Coins(new RectangleF(r.X - .75f, r.Y - .75f, r.Width + 1.5f, r.Height + 1.5f), gr, gr, cote > 0 ? gr : pt, cote > 0 ? pt : gr)) using (var br = new SolidBrush(Color.FromArgb(26, 20, 25, 45))) g.FillPath(br, p);
        using (var p = Teinte.Coins(r, gr, gr, cote > 0 ? gr : pt, cote > 0 ? pt : gr)) g.FillPath(Brushes.White, p);
        using (var br = new SolidBrush(Teinte.Encre)) g.DrawString(txt, f, br, new RectangleF(r.X + px0, r.Y + py0, large + 2, sz.Height + 4), fmt);
      }
      return b;
    }
  }

  // ombre douce calculée au pixel (un vrai flou, sans anneaux)
  public static void Ombre(Bitmap b, float x, float y, float w, float h, float rayon) {
    float E = Overlay.E;
    var d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppPArgb); var l = new int[b.Width];
    for (int j = 0; j < b.Height; j++) {
      for (int i = 0; i < b.Width; i++) {
        float ax = Math.Abs(i + .5f - x - w / 2) - w / 2 + rayon, ay = Math.Abs(j + .5f - y - h / 2) - h / 2 + rayon, ux = Math.Max(0, ax), uy = Math.Max(0, ay);
        float e = ((float)Math.Sqrt(ux * ux + uy * uy) + Math.Min(0, Math.Max(ax, ay)) - rayon) / E, f = Math.Max(0, Math.Min(1, (20 - e) / 34)), a = .19f * f * f * (3 - 2 * f) * 255;
        l[i] = ((int)(a + .5f) << 24) | ((int)(a * .08f + .5f) << 16) | ((int)(a * .1f + .5f) << 8) | (int)(a * .16f + .5f);
      }
      Marshal.Copy(l, 0, new IntPtr(d.Scan0.ToInt64() + (long)j * d.Stride), b.Width);
    }
    b.UnlockBits(d);
  }

  // présentation complète : les touches du raccourci, sous la bulle, qui s'enfoncent en rythme
  void DessinerTouches(Graphics g, long a, float x, float y) {
    touchesA = Math.Max(0f, Math.Min(1f, Math.Min((a - 2900) / 300f, (6100 - a) / 200f)));
    if (touchesA <= .02f) return;
    int A = (int)(touchesA * 255); bool appui = (a - 2900) % 1100 > 700 && (a - 2900) % 1100 < 900;
    g.TextRenderingHint = TextRenderingHint.AntiAlias;
    using (var f = Teinte.Inter(14f * E)) using (var fmt = new StringFormat(StringFormat.GenericTypographic)) {
      fmt.Alignment = StringAlignment.Center; fmt.LineAlignment = StringAlignment.Center;
      foreach (string brut in Overlay.Touche.Split('+')) {
        string k = brut.Trim(); if (k == "Space") k = "Espace";
        float h = 34 * E, w = Math.Max(h, g.MeasureString(k, f, 9999, StringFormat.GenericTypographic).Width + 24 * E), enf = appui ? 3 * E : 0;
        using (var p = Teinte.Arrondi(new RectangleF(x, y + 4 * E, w, h), 11 * E)) using (var b = new SolidBrush(Color.FromArgb(A, 196, 201, 212))) g.FillPath(b, p);
        var r = new RectangleF(x, y + enf, w, h);
        using (var p = Teinte.Arrondi(r, 11 * E)) using (var b = new SolidBrush(Color.FromArgb(A, 255, 255, 255))) g.FillPath(b, p);
        using (var b = new SolidBrush(Teinte.A(A, Teinte.Encre))) g.DrawString(k, f, b, r, fmt);
        x += w + 8 * E;
      }
    }
  }
}

// Halo orange sur les bords de l'écran + pastille en haut au centre (ancien visuel, plus utilisé)
public class Cadre {
  readonly List<Couche> bords = new List<Couche>();
  Couche pastille;
  public bool Visible;
  readonly DateTime debut = DateTime.Now;

  public Cadre() {
    var ecran = Screen.PrimaryScreen.Bounds;
    int L = (int)(30 * Overlay.E);
    var zones = new Rectangle[] {
      new Rectangle(ecran.X, ecran.Y, ecran.Width, L),
      new Rectangle(ecran.X, ecran.Bottom - L, ecran.Width, L),
      new Rectangle(ecran.X, ecran.Y + L, L, ecran.Height - 2 * L),
      new Rectangle(ecran.Right - L, ecran.Y + L, L, ecran.Height - 2 * L),
    };
    foreach (var z in zones) { var c = new Couche(z); c.Text = "Claude pilote"; c.Poser(Halo(z, ecran)); bords.Add(c); }
    pastille = FairePastille(ecran);
  }

  static Bitmap Halo(Rectangle z, Rectangle ecran) {
    float E = Overlay.E, net = 2.5f * E, flou = 7f * E;
    var bmp = new Bitmap(z.Width, z.Height, PixelFormat.Format32bppArgb);
    var px = new int[z.Width * z.Height];
    for (int y = 0; y < z.Height; y++)
      for (int x = 0; x < z.Width; x++) {
        int sx = z.X + x - ecran.X, sy = z.Y + y - ecran.Y;
        float d = Math.Min(Math.Min(sx, sy), Math.Min(ecran.Width - 1 - sx, ecran.Height - 1 - sy));
        double a = d < net ? 235 : 150 * Math.Exp(-(d - net) / flou);
        if (a < 1) continue;
        // dégradé orange → corail clair le long du bord
        double t = 0.5 + 0.5 * Math.Sin((sx / (double)ecran.Width + sy / (double)ecran.Height) * Math.PI);
        int r = (int)(217 + (240 - 217) * t * .7), gr = (int)(119 + (165 - 119) * t * .7), b = (int)(87 + (125 - 87) * t * .7);
        px[y * z.Width + x] = ((int)a << 24) | (r << 16) | (gr << 8) | b;
      }
    var data = bmp.LockBits(new Rectangle(0, 0, z.Width, z.Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
    Marshal.Copy(px, 0, data.Scan0, px.Length);
    bmp.UnlockBits(data);
    return bmp;
  }

  static Couche FairePastille(Rectangle ecran) {
    float E = Overlay.E;
    string titre = "Claude pilote le PC", aide = "Échap = stop";
    using (var fT = Teinte.Police("Segoe UI Variable Text Semibold", 14f * E, FontStyle.Regular))
    using (var fA = Teinte.Police("Segoe UI Variable Text", 12.5f * E, FontStyle.Regular)) {
      SizeF sT, sA;
      using (var tmp = new Bitmap(1, 1)) using (var g0 = Graphics.FromImage(tmp)) {
        g0.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        sT = g0.MeasureString(titre, fT); sA = g0.MeasureString(aide, fA);
      }
      float marge = 16 * E, h = 38 * E, icone = 18 * E;
      float w = 14 * E + icone + 10 * E + sT.Width + 18 * E + sA.Width + 12 * E;
      int bw = (int)(w + 2 * marge), bh = (int)(h + 2 * marge);
      var bmp = new Bitmap(bw, bh, PixelFormat.Format32bppArgb);
      using (var g = Graphics.FromImage(bmp)) {
        g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        var r = new RectangleF(marge, marge * .6f, w, h);
        Teinte.Ombre(g, r, h / 2, 12 * E, 120);
        using (var p = Teinte.Arrondi(r, h / 2)) {
          using (var b = new LinearGradientBrush(r, Teinte.A(245, Teinte.FondHaut), Teinte.A(245, Teinte.FondBas), 90f)) g.FillPath(b, p);
          using (var pen = new Pen(Teinte.A(150, Teinte.Orange), 1.2f * E)) g.DrawPath(pen, p);
        }
        float x = r.X + 14 * E, cy = r.Y + h / 2;
        Teinte.Etincelle(g, x + icone / 2, cy, icone / 2, -0.2f, 0, Teinte.Orange);
        x += icone + 10 * E;
        using (var b = new SolidBrush(Teinte.Creme)) g.DrawString(titre, fT, b, x, cy - sT.Height / 2);
        x += sT.Width + 4 * E;
        using (var b = new SolidBrush(Teinte.A(120, Teinte.Gris))) g.FillEllipse(b, x + 3 * E, cy - 1.8f * E, 3.6f * E, 3.6f * E);
        x += 14 * E;
        using (var b = new SolidBrush(Teinte.Gris)) g.DrawString(aide, fA, b, x, cy - sA.Height / 2);
      }
      var c = new Couche(new Rectangle(ecran.X + (ecran.Width - bw) / 2, ecran.Y + (int)(4 * E), bw, bh));
      c.Text = "Claude pilote";
      c.Poser(bmp); bmp.Dispose();
      return c;
    }
  }

  public void Montrer(bool v) {
    if (v == Visible) return;
    Visible = v;
    foreach (var c in bords) c.Visible = v;
    pastille.Visible = v;
  }
  public void Respirer() {
    double t = (DateTime.Now - debut).TotalSeconds;
    byte a = (byte)(165 + 90 * (0.5 + 0.5 * Math.Sin(t * 2 * Math.PI / 2.6)));
    foreach (var c in bords) c.Alpha(a);
  }
}

public class Chat : Couche {
  static readonly float E = Overlay.E;
  static readonly int W = (int)(460 * Overlay.E), H = (int)(480 * Overlay.E), M = (int)(22 * Overlay.E);
  readonly Font police = Teinte.Police("Segoe UI Variable Text", 13.5f * Overlay.E, FontStyle.Regular);
  readonly Font petite = Teinte.Police("Segoe UI Variable Text", 12.5f * Overlay.E, FontStyle.Regular);
  readonly Font italique = Teinte.Police("Segoe UI Variable Text", 12.5f * Overlay.E, FontStyle.Italic);
  readonly Font titre = Teinte.Police("Segoe UI Variable Display Semib", 15f * Overlay.E, FontStyle.Regular);
  readonly Font puce = Teinte.Police("Segoe UI Variable Text Semibold", 11.5f * Overlay.E, FontStyle.Regular);
  readonly DateTime debut = DateTime.Now;

  public Chat() : base(Place()) { Text = "Claude - chat"; }
  static Rectangle Place() {
    var zone = Screen.PrimaryScreen.WorkingArea;
    return new Rectangle(zone.Right - W - (int)(4 * Overlay.E), zone.Bottom - H - (int)(4 * Overlay.E), W, H);
  }

  public void Rendre() {
    using (var bmp = new Bitmap(W, H, PixelFormat.Format32bppArgb)) {
      using (var g = Graphics.FromImage(bmp)) Dessiner(g);
      Poser(bmp);
    }
  }

  void Dessiner(Graphics g) {
    g.SmoothingMode = SmoothingMode.AntiAlias;
    g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
    g.CompositingQuality = CompositingQuality.HighQuality;
    var r = new RectangleF(M, M, W - 2 * M, H - 2 * M);
    float rayon = 20 * E, t = (float)(DateTime.Now - debut).TotalSeconds;
    bool travaille = Overlay.Travaille();

    Teinte.Ombre(g, r, rayon, 16 * E, 150);
    using (var p = Teinte.Arrondi(r, rayon)) {
      using (var b = new LinearGradientBrush(r, Teinte.A(246, Teinte.FondHaut), Teinte.A(246, Teinte.FondBas), 90f)) g.FillPath(b, p);
      using (var pen = new Pen(Color.FromArgb(34, 255, 240, 225), 1f * E)) g.DrawPath(pen, p);
    }

    // en-tête : logo Claude (tourne quand il travaille), nom, état
    float hx = r.X + 20 * E, hy = r.Y + 28 * E;
    Teinte.Etincelle(g, hx + 10 * E, hy, 11 * E, travaille ? t * 1.4f : -0.2f, travaille ? 1f : 0f, Teinte.Orange);
    using (var b = new SolidBrush(Teinte.Creme)) {
      var s = g.MeasureString("Claude", titre);
      g.DrawString("Claude", titre, b, hx + 28 * E, hy - s.Height / 2);
    }
    string etat = Overlay.Etat.Length > 0 ? Overlay.Etat : "en attente";
    var se = g.MeasureString(etat, puce);
    float pw = se.Width + 26 * E, ph = 24 * E, px = r.Right - 18 * E - pw, py = hy - ph / 2;
    Color ton = travaille ? Teinte.OrangeClair : Color.FromArgb(140, 205, 155);
    using (var p = Teinte.Arrondi(new RectangleF(px, py, pw, ph), ph / 2))
    using (var b = new SolidBrush(Teinte.A(34, ton))) g.FillPath(b, p);
    float pouls = travaille ? (float)(0.55 + 0.45 * Math.Sin(t * 5)) : 1f;
    using (var b = new SolidBrush(Teinte.A((int)(255 * pouls), ton))) g.FillEllipse(b, px + 10 * E, hy - 3 * E, 6 * E, 6 * E);
    using (var b = new SolidBrush(ton)) g.DrawString(etat, puce, b, px + 19 * E, hy - se.Height / 2);

    float haut = r.Y + 54 * E;
    using (var b = new LinearGradientBrush(new PointF(r.X, haut), new PointF(r.Right, haut), Color.FromArgb(0, 217, 119, 87), Color.FromArgb(0, 217, 119, 87))) {
      var blend = new ColorBlend(3);
      blend.Colors = new Color[] { Color.FromArgb(0, 217, 119, 87), Color.FromArgb(90, 217, 119, 87), Color.FromArgb(0, 217, 119, 87) };
      blend.Positions = new float[] { 0f, .5f, 1f };
      b.InterpolationColors = blend;
      g.FillRectangle(b, r.X + 16 * E, haut, r.Width - 32 * E, 1f * E);
    }

    // messages, du plus récent (en bas) au plus ancien
    float gauche = r.X + 20 * E, largeur = r.Width - 40 * E, bas = r.Bottom - 16 * E, y = bas;
    var zone = new RectangleF(r.X, haut + 1, r.Width, bas - haut + 8 * E);
    g.SetClip(zone);
    var msgs = Overlay.Messages;
    if (msgs.Count == 0)
      using (var b = new SolidBrush(Teinte.Gris)) {
        var s = g.MeasureString("En attente…", italique);
        g.DrawString("En attente…", italique, b, r.X + (r.Width - s.Width) / 2, haut + (bas - haut - s.Height) / 2);
      }
    for (int i = msgs.Count - 1; i >= 0 && y > haut; i--) {
      string k = msgs[i].Key, txt = msgs[i].Value;
      bool agent = k == "c" || k == "p" || k == "t";
      float x = gauche + (agent ? 14 * E : 0), lw = largeur - (agent ? 14 * E : 0), yAvant = y;
      if (k == "U") {
        // ta demande : bulle à droite
        float max = largeur * .8f;
        var s = g.MeasureString(txt, police, (int)(max - 24 * E));
        float bw = s.Width + 24 * E, bh = s.Height + 14 * E;
        y -= bh;
        var rb = new RectangleF(gauche + largeur - bw, y, bw, bh);
        using (var p = Teinte.Arrondi(rb, Math.Min(14 * E, bh / 2))) using (var b = new SolidBrush(Color.FromArgb(255, 56, 52, 47))) g.FillPath(b, p);
        using (var b = new SolidBrush(Teinte.Creme)) g.DrawString(txt, police, b, new RectangleF(rb.X + 12 * E, rb.Y + 7 * E, s.Width + 2, s.Height + 2));
      } else if (k == "C" || k == "c") {
        var s = g.MeasureString(txt, police, (int)lw);
        y -= s.Height;
        using (var b = new SolidBrush(k == "C" ? Teinte.Creme : Color.FromArgb(205, 200, 192))) g.DrawString(txt, police, b, new RectangleF(x, y, lw, s.Height + 2));
      } else if (k == "P" || k == "p") {
        var s = g.MeasureString(txt, italique, (int)(lw - 12 * E));
        y -= s.Height;
        using (var b = new SolidBrush(Teinte.A(90, Teinte.Gris))) g.FillRectangle(b, x, y + 2 * E, 2f * E, s.Height - 4 * E);
        using (var b = new SolidBrush(Teinte.Gris)) g.DrawString(txt, italique, b, new RectangleF(x + 12 * E, y, lw - 12 * E, s.Height + 2));
      } else {
        // action : point orange + texte sable
        var s = g.MeasureString(txt, petite, (int)(lw - 16 * E));
        y -= s.Height;
        float ligne = petite.GetHeight(g);
        using (var b = new SolidBrush(k == "T" ? Teinte.Orange : Teinte.A(170, Teinte.Orange))) g.FillEllipse(b, x + 1 * E, y + ligne / 2 - 3 * E, 6 * E, 6 * E);
        using (var b = new SolidBrush(k == "T" ? Teinte.Sable : Teinte.A(200, Teinte.Sable))) g.DrawString(txt, petite, b, new RectangleF(x + 16 * E, y, lw - 16 * E, s.Height + 2));
      }
      if (agent) using (var b = new SolidBrush(Teinte.A(60, Teinte.Orange))) g.FillRectangle(b, gauche + 2 * E, y, 2f * E, yAvant - y);
      y -= 10 * E;
    }
    g.ResetClip();
    // fondu en haut de la liste : les anciens messages s'effacent doucement sous l'en-tête
    var fondu = new RectangleF(r.X + 1, haut + 1, r.Width - 2, 34 * E);
    var fondHaut = Color.FromArgb(246, 36, 34, 31);
    using (var b = new LinearGradientBrush(new PointF(0, fondu.Y - 1), new PointF(0, fondu.Bottom), fondHaut, Color.FromArgb(0, fondHaut)))
      g.FillRectangle(b, fondu);
  }
}

// ───────── plusieurs viseurs à la fois : tout ce que Claude a prévu sur l'image, coché au fur et à mesure ─────────
// viseurs.txt (écrit par l'outil « faire ») : "<t> x,y,etat x,y,etat…" ; etat 0 = prévu, 1 = fait, 2 = laissé de côté ; "<t>" seul = fini.
public partial class Viseur : Calque {
  readonly int C; readonly float E = Overlay.E; public int X, Y, Etat; long ne, change, fin; public bool Mort;
  public Viseur(int x, int y, long naissance) {
    C = (int)(76 * E); X = x; Y = y; ne = naissance; Text = "Claude pilote viseur";
    Bounds = new Rectangle(x - C / 2, y - C / 2, C, C); var h = Handle; Visible = true; Pas(ne);
  }
  public void Passer(int etat, long t) { if (etat != Etat) { Etat = etat; change = t; } }
  public void Finir(long t) { if (fin == 0) fin = Etat == 0 ? t : Math.Max(t, change + 420); }
  static float Rebond(float f) { f = Math.Max(0, Math.Min(1, f)); float u = f - 1; return 1 + 2.4f * u * u * u + 1.4f * u * u; }
  public void Pas(long t) {
    if (Mort) return;
    float vie = (t - ne) / 260f, coche = Etat == 0 ? 0 : Math.Min(1f, (t - change) / 200f), sort = fin > 0 && t > fin ? Math.Min(1f, (t - fin) / 260f) : 0;
    if (sort >= 1f) { Mort = true; Visible = false; return; }
    if (vie > 1 && (coche == 0 || coche >= 1) && sort == 0 && peint == Etat + (vie > 1 ? 10 : 0) && Etat != 0) return;   // rien n'a changé : rien à redessiner
    using (var b = new Bitmap(C, C, PixelFormat.Format32bppPArgb)) {
      float k = vie <= 0 ? 0.001f : Rebond(vie), c = C / 2f, clair = Math.Max(0, Math.Min(1f, vie * 2)) * (1 - sort); int V = (int)(255 * clair * (1 - coche));
      if (V > 0) using (var g = Graphics.FromImage(b)) {   // prévu : un anneau cerné de blanc, net sur fond clair comme foncé
        g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.TranslateTransform(c, c); g.ScaleTransform(k, k);
        float q = (14f - 4f * coche + .7f * (float)Math.Sin((t - ne) / 150.0)) * E;
        using (var pen = new Pen(Color.FromArgb(V / 9, 20, 25, 45), 9f * E)) g.DrawEllipse(pen, -q, -q + 1.5f * E, 2 * q, 2 * q);
        using (var pen = new Pen(Color.FromArgb(V, 255, 255, 255), 6.4f * E)) g.DrawEllipse(pen, -q, -q, 2 * q, 2 * q);
        using (var pen = new Pen(Teinte.A(V, Teinte.Orange), 3.2f * E)) g.DrawEllipse(pen, -q, -q, 2 * q, 2 * q);
      }
      if (coche > 0) {   // fait : une petite bille de la même matière que Mini, avec sa coche
        var d = b.LockBits(new Rectangle(0, 0, C, C), ImageLockMode.ReadWrite, PixelFormat.Format32bppPArgb);
        var p = new Pose(); p.Rayons = false; p.R = 20.5f * E * Rebond(coche); p.Opacite = clair; p.Gris = Etat == 2 ? 1 : 0;
        Soleil.Peindre(d.Scan0, C, C, c, c, p); b.UnlockBits(d);
        using (var g = Graphics.FromImage(b)) using (var pen = new Pen(Color.FromArgb((int)(255 * clair * coche), 255, 255, 255), 3f * E)) {
          g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.TranslateTransform(c, c);
          pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round; pen.LineJoin = LineJoin.Round;
          if (Etat == 1) g.DrawLines(pen, new PointF[] { new PointF(-5.4f * E, .4f * E), new PointF(-1.6f * E, 4.2f * E), new PointF(5.6f * E, -4f * E) });
          else g.DrawLine(pen, -4.6f * E, 0, 4.6f * E, 0);
        }
      }
      Peindre(b);
    }
    peint = coche >= 1 ? Etat + 10 : -1;
  }
  int peint = -1;
  void Peindre(Bitmap b) {
    IntPtr ecran = Natif.GetDC(IntPtr.Zero), dc = Natif.CreateCompatibleDC(ecran), h = b.GetHbitmap(Color.FromArgb(0)), avant = Natif.SelectObject(dc, h);
    var pos = new Natif.POINT(Left, Top); var src = new Natif.POINT(0, 0); var sz = new Natif.SIZE(C, C);
    var bl = new Natif.BLEND(); bl.Alpha = 255; bl.Format = 1;
    Natif.UpdateLayeredWindow(Handle, ecran, ref pos, ref sz, dc, ref src, 0, ref bl, 2);
    Natif.SelectObject(dc, avant); Natif.DeleteObject(h); Natif.DeleteDC(dc); Natif.ReleaseDC(IntPtr.Zero, ecran);
  }
}
public class Viseurs {
  readonly string fichier; DateTime lu; long lot; readonly List<Viseur> l = new List<Viseur>(); long regarde;
  public Viseurs(string f) { fichier = f; try { lu = File.GetLastWriteTimeUtc(f); } catch { } }
  public void Pas() {
    long t = Overlay.Maintenant();
    if (t - regarde >= 25) { regarde = t; Lire(t); }
    foreach (var v in l) v.Pas(t);
    for (int i = l.Count - 1; i >= 0; i--) if (l[i].Mort) { l[i].Dispose(); l.RemoveAt(i); }
    if (l.Count > 0 && t - lot > 30000) foreach (var v in l) v.Finir(t);   // conversation coupée en route : rien ne reste à l'écran
  }
  void Lire(long t) {
    try {
      var d = File.GetLastWriteTimeUtc(fichier); if (d == lu) return;
      string s; using (var fs = new FileStream(fichier, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) using (var sr = new StreamReader(fs)) s = sr.ReadToEnd().Trim();
      if (!s.EndsWith(";")) return;   // écriture en cours
      lu = d; var p = s.TrimEnd(';').Trim().Split(' '); long id = long.Parse(p[0]);
      if (id != lot || p.Length == 1) { foreach (var v in l) v.Finir(t); if (p.Length == 1) return; }
      bool neuf = id != lot; lot = id; int deja = l.Count - (p.Length - 1);
      for (int i = 1; i < p.Length; i++) {
        var q = p[i].Split(','); int x = int.Parse(q[0]), y = int.Parse(q[1]), e = int.Parse(q[2]);
        if (neuf) l.Add(new Viseur(x, y, t + (i - 1) * 30));
        else if (deja + i - 1 >= 0 && deja + i - 1 < l.Count) l[deja + i - 1].Passer(e, t);
      }
    } catch { }
  }
}

// ───────── « Pour annuler, appuie sur Échap » ─────────
// En haut au milieu, tant que Claude a la souris. Les clics passent au travers ; elle s'éclaircit après quelques secondes
// et s'efface presque quand la souris s'approche. Cachée par pilote.exe pendant ses captures, comme Mini.
public class Aide {
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Natif.POINT p);
  const float MARGE = 24;
  readonly float E = Overlay.E; readonly Couche c; Bitmap demande, fini; bool affiche, voulu; float a, y; long depuis, annule = -99999;
  public Aide() { c = new Couche(new Rectangle(0, 0, 8, 8)); c.Text = "Claude pilote aide"; }
  public void Montrer(bool v, long t) { if (v && !voulu) { depuis = t; if (t - annule > 1500) { Poser(demande ?? (demande = Dessiner("Pour annuler, appuie sur", "Échap"))); } } voulu = v; }
  public void Annuler(long t) { if (!voulu && a < .05f) return; annule = t; Poser(fini ?? (fini = Dessiner("C’est annulé", null))); }
  Bitmap posee;
  void Poser(Bitmap b) { if (posee == b) return; posee = b; c.Poser(b); }
  public void Pas() {
    long t = Overlay.Maintenant(); bool dit = t - annule < 1400;
    float cible = dit ? 1 : !voulu ? 0 : t - depuis < 6000 ? 1 : .74f;
    if (cible == 0 && a < .01f) { if (affiche) { affiche = false; c.Visible = false; a = 0; } return; }
    var ec = Screen.PrimaryScreen.Bounds; int m = (int)(MARGE * E), x = ec.Left + (ec.Width - posee.Width) / 2, haut = ec.Top + (int)(12 * E) - m;
    Natif.POINT s; GetCursorPos(out s); float loin = 44 * E;
    if (!dit && s.x > x + m - loin && s.x < x + posee.Width - m + loin && s.y > haut + m - loin && s.y < haut + posee.Height - m + loin) cible = Math.Min(cible, .1f);
    if (!affiche) { affiche = true; y = -14 * E; c.Visible = true; }
    a += (cible - a) * (cible > a ? .2f : .16f); y += ((cible == 0 ? -10 * E : 0) - y) * .2f;
    if (Math.Abs(cible - a) < .004f) a = cible;
    c.Mettre(x, haut + (int)Math.Round(y), (byte)Math.Max(0, Math.Min(255, a * 255)));
  }
  Bitmap Dessiner(string phrase, string touche) {
    using (var f = Teinte.Inter(14 * E)) using (var ft = Teinte.Inter(12.5f * E)) using (var fmt = new StringFormat(StringFormat.GenericTypographic)) {
      fmt.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces | StringFormatFlags.NoWrap; SizeF sp, st = SizeF.Empty;
      using (var b0 = new Bitmap(1, 1)) using (var g0 = Graphics.FromImage(b0)) {
        g0.TextRenderingHint = TextRenderingHint.AntiAlias; sp = g0.MeasureString(phrase, f, 9999, fmt); if (touche != null) st = g0.MeasureString(touche, ft, 9999, fmt);
      }
      int m = (int)(MARGE * E); float h = (float)Math.Round(38 * E), kh = (float)Math.Round(24 * E), kw = touche == null ? 0 : (float)Math.Ceiling(st.Width + 18 * E), ecart = touche == null ? 0 : 9 * E;
      float g1 = 17 * E, d1 = touche == null ? 17 * E : 8 * E, w = (float)Math.Ceiling(g1 + sp.Width + ecart + kw + d1);
      var b = new Bitmap((int)w + 2 * m, (int)h + 2 * m, PixelFormat.Format32bppPArgb);
      Perso.Ombre(b, m, m + 4 * E, w, h, h / 2);
      using (var g = Graphics.FromImage(b)) {
        g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.TextRenderingHint = TextRenderingHint.AntiAlias;
        using (var p = Teinte.Arrondi(new RectangleF(m - .75f, m - .75f, w + 1.5f, h + 1.5f), h / 2)) using (var br = new SolidBrush(Color.FromArgb(28, 20, 25, 45))) g.FillPath(br, p);
        using (var p = Teinte.Arrondi(new RectangleF(m, m, w, h), h / 2)) g.FillPath(Brushes.White, p);
        fmt.LineAlignment = StringAlignment.Center;
        using (var br = new SolidBrush(touche == null ? Teinte.Encre : Color.FromArgb(91, 96, 112))) g.DrawString(phrase, f, br, new RectangleF(m + g1, m + .5f * E, sp.Width + 4, h), fmt);
        if (touche != null) {   // une vraie touche : son épaisseur dépasse dessous
          float kx = m + g1 + sp.Width + ecart, ky = m + (h - kh) / 2 - .5f * E;
          using (var p = Teinte.Arrondi(new RectangleF(kx, ky + 2 * E, kw, kh), 7.5f * E)) using (var br = new SolidBrush(Color.FromArgb(196, 201, 212))) g.FillPath(br, p);
          using (var p = Teinte.Arrondi(new RectangleF(kx, ky, kw, kh), 7.5f * E)) { using (var br = new SolidBrush(Color.FromArgb(243, 244, 247))) g.FillPath(br, p); using (var pen = new Pen(Color.FromArgb(221, 225, 233), E)) g.DrawPath(pen, p); }
          fmt.Alignment = StringAlignment.Center;
          using (var br = new SolidBrush(Teinte.Encre)) g.DrawString(touche, ft, br, new RectangleF(kx, ky + .5f * E, kw, kh), fmt);
        }
      }
      return b;
    }
  }
}
