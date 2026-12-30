// Images d'écran réduites (moyennes de 8x8 pixels) et attente « l'écran a fini de bouger ». À compiler avec stabilite.cs.
//   csc -nologo -optimize -platform:x64 -unsafe -codepage:65001 -out:bin\demo.exe ecran.cs stabilite.cs demo.cs
// Le programme appelant doit être « DPI aware » (Pilote.Dpi() le fait déjà). Rien n'est écrit sur le disque.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Écran principal. DXGI Desktop Duplication si possible (≈6 ms, et rien à lire quand rien n'a changé), sinon BitBlt (≈30 ms).
public sealed unsafe class Ecran : IDisposable {
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, int[] bmi, uint usage, out IntPtr bits, IntPtr s, uint o);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr o);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, uint rop);
  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid iid, out IntPtr f);
  [DllImport("d3d11.dll")] static extern int D3D11CreateDevice(IntPtr adapter, int type, IntPtr sw, uint flags, IntPtr niveaux, uint n, uint sdk, out IntPtr dev, out int niveau, out IntPtr ctx);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DEnum(IntPtr t, uint i, out IntPtr o);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DDesc(IntPtr t, int* d);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DDup(IntPtr t, IntPtr dev, out IntPtr dup);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DAcq(IntPtr t, uint ms, out INFO i, out IntPtr res);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DRel(IntPtr t);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DTex(IntPtr t, uint* desc, IntPtr init, out IntPtr tex);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void DCopy(IntPtr t, IntPtr dst, IntPtr src);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DMap(IntPtr t, IntPtr r, uint sub, int type, uint flags, out MAPPED m);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void DUnmap(IntPtr t, IntPtr r, uint sub);
  [StructLayout(LayoutKind.Sequential)] struct INFO { public long Present, Souris; public uint Images; public int Fusion, Protege, X, Y, Visible; public uint Meta, Forme; }
  [StructLayout(LayoutKind.Sequential)] struct MAPPED { public byte* P; public int Ligne, Prof; }

  public readonly int W, H;                     // taille réduite, en cases
  public readonly byte[] Image;                 // dernière image lue
  public bool Dxgi { get { return dup != IntPtr.Zero; } }
  readonly List<KeyValuePair<long, byte[]>> passe = new List<KeyValuePair<long, byte[]>>(); static readonly Stopwatch horloge = Stopwatch.StartNew();
  volatile bool veille;
  readonly int lw, lh; IntPtr dev, ctx, dup, tex; bool premiere;
  DAcq acquerir; DRel rendre; DCopy copier; DMap ouvrir; DUnmap fermer;

  public Ecran(bool sansDxgi = false) {
    lw = GetSystemMetrics(0); lh = GetSystemMetrics(1); W = lw / Stabilite.C; H = lh / Stabilite.C; Image = new byte[W * H * 3];
    if (!sansDxgi) Ouvrir();
  }
  static T V<T>(IntPtr o, int i) { return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(o), i * IntPtr.Size), typeof(T)); }
  static void Lacher(ref IntPtr p) { if (p != IntPtr.Zero) Marshal.Release(p); p = IntPtr.Zero; }

  void Ouvrir() {
    IntPtr usine = IntPtr.Zero, carte = IntPtr.Zero, sortie = IntPtr.Zero, s1 = IntPtr.Zero; int niv; bool ok = false;
    Guid gu = new Guid("770aae78-f26f-4dba-a829-253c83d1b387"), g1 = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
    int* d = stackalloc int[64];
    try {
      if (CreateDXGIFactory1(ref gu, out usine) != 0) return;
      for (uint i = 0; !ok && V<DEnum>(usine, 12)(usine, i, out carte) == 0; i++) {
        for (uint j = 0; !ok && V<DEnum>(carte, 7)(carte, j, out sortie) == 0; j++) {
          V<DDesc>(sortie, 7)(sortie, d);       // DXGI_OUTPUT_DESC : nom (64 octets), rectangle, attachée, rotation
          bool principal = d[16] == 0 && d[17] == 0 && d[18] == lw && d[19] == lh && d[20] != 0 && d[21] <= 1;
          if (principal && D3D11CreateDevice(carte, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, 7, out dev, out niv, out ctx) == 0
              && Marshal.QueryInterface(sortie, ref g1, out s1) == 0 && V<DDup>(s1, 22)(s1, dev, out dup) == 0) {
            V<DDesc>(dup, 7)(dup, d);           // DXGI_OUTDUPL_DESC : largeur, hauteur, fréquence (2), format
            uint* t = stackalloc uint[11]; t[0] = (uint)lw; t[1] = (uint)lh; t[2] = t[3] = 1; t[4] = 87; t[5] = 1; t[6] = 0; t[7] = 3; t[8] = 0; t[9] = 0x20000; t[10] = 0;
            ok = d[4] == 87 && V<DTex>(dev, 5)(dev, t, IntPtr.Zero, out tex) == 0;   // 87 = BGRA 8 bits (un écran HDR passe par GDI)
          }
          Lacher(ref s1); Lacher(ref sortie); if (!ok) Fermer();
        }
        Lacher(ref carte);
      }
      if (!ok) return;
      acquerir = V<DAcq>(dup, 8); rendre = V<DRel>(dup, 14); copier = V<DCopy>(ctx, 47); ouvrir = V<DMap>(ctx, 14); fermer = V<DUnmap>(ctx, 15); premiere = true;
    } finally { Lacher(ref usine); }
  }
  void Fermer() { Lacher(ref tex); Lacher(ref dup); Lacher(ref ctx); Lacher(ref dev); }
  public void Dispose() { veille = false; lock (this) Fermer(); }

  // Regarde l'écran à 20 images/s entre deux actions, pour savoir ce qui bougeait déjà (à couper quand le pilote ne sert plus).
  public void Veiller(bool oui) {
    if (oui == veille) return; veille = oui; if (!oui) return;
    new Thread(delegate() { while (veille) { lock (this) if (veille) Lire(); Thread.Sleep(50); } }) { IsBackground = true, Priority = ThreadPriority.BelowNormal }.Start();
  }
  // Donne à la règle les images des 1,5 dernières secondes, datées avant l'action (t < 0).
  long[] videos; string ou = "";                // les vidéos reconnues au geste d'avant, tant qu'on reste dans la même fenêtre
  public void Rappeler(Stabilite s, string fenetre) {
    long m = horloge.ElapsedMilliseconds;
    if (videos == null || fenetre != ou) { videos = new long[s.Zones]; ou = fenetre; } else s.Reprendre(videos, m, 8000);
    foreach (var i in passe) s.Image(Math.Min(-1, i.Key - m), i.Value);
  }
  public void Retenir(Stabilite s) { s.Retenir(videos, horloge.ElapsedMilliseconds); }

  // Met Image à jour. false : rien n'a changé depuis le dernier appel (DXGI seulement ; GDI ne sait pas, il répond true).
  public bool Lire() {
    if (!LireSource()) return false;
    long m = horloge.ElapsedMilliseconds; passe.Add(new KeyValuePair<long, byte[]>(m, (byte[])Image.Clone()));
    while (passe.Count > 1 && passe[1].Key < m - 1500) passe.RemoveAt(0);
    return true;
  }

  bool LireSource() {
    if (dup == IntPtr.Zero) { LireGdi(); return true; }
    INFO f; IntPtr res;
    int hr = acquerir(dup, premiere ? 100u : 0u, out f, out res);
    if (hr == unchecked((int)0x887A0027)) { if (premiere) { LireGdi(); premiere = false; return true; } return false; }   // écran immobile
    if (hr != 0) { Fermer(); Ouvrir(); LireGdi(); return true; }                                 // accès perdu (UAC, changement de résolution)
    try {
      if (premiere) { premiere = false; LireGdi(); return true; }                                 // la première image DXGI peut être NOIRE (vu ici) : on la jette
      if (f.Present == 0) return false;                                                          // seule la souris a bougé
      IntPtr src; Guid g = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c"); MAPPED m;
      if (Marshal.QueryInterface(res, ref g, out src) != 0) return false;
      copier(ctx, tex, src); Marshal.Release(src);
      if (ouvrir(ctx, tex, 0, 1, 0, out m) != 0) return false;
      Stabilite.Reduire(m.P, m.Ligne, W, H, Image); fermer(ctx, tex, 0);
      return true;
    } finally { Marshal.Release(res); rendre(dup); }
  }

  void LireGdi() {
    IntPtr e = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(e), bits, dib = CreateDIBSection(e, new int[] { 40, lw, -lh, 1 | (32 << 16), 0, 0, 0, 0, 0, 0 }, 0, out bits, IntPtr.Zero, 0), avant = SelectObject(mem, dib);
    try { if (BitBlt(mem, 0, 0, lw, lh, e, 0, 0, 0x00CC0020)) Stabilite.Reduire((byte*)bits, lw * 4, W, H, Image); }
    finally { SelectObject(mem, avant); DeleteObject(dib); DeleteDC(mem); ReleaseDC(IntPtr.Zero, e); }
  }
}

public struct FinAttente { public Verdict Verdict; public bool Trouve; public long Ms; public int Lectures, Aire; }

public static class Attente {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  struct RECT { public int G, H, D, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);

  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr h, out uint cle, out byte alpha, out uint quoi);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT v, int n);

  // Quelle fenêtre occupe chaque zone de l'écran, de la plus haute à la plus basse. « Derrière » = ni la fenêtre active (ou un menu à elle),
  // ni celle qu'on vient de cliquer, ni une fenêtre apparue depuis le geste : une vidéo qui tourne là ne doit pas retarder la suite.
  static void Carte(Ecran e, Stabilite s, long t, HashSet<IntPtr> deja, IntPtr vise, string ignorees) {
    int p = Stabilite.C * 4, zw = s.ZonesL, zh = s.Zones / zw, lw = e.W * Stabilite.C, lh = e.H * Stabilite.C;
    var m = new int[s.Zones]; bool[] loin = new bool[s.Zones], ferme = new bool[s.Zones];
    IntPtr f = GetForegroundWindow(), rf = GetAncestor(f, 3); uint pf; GetWindowThreadProcessId(f, out pf); bool vuF = false, premiere = deja.Count == 0;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      int cache, ex = GetWindowLong(h, -20); if ((ex & 0x20) != 0) return true;                                   // traversée par la souris : du décor
      if (DwmGetWindowAttribute(h, 14, out cache, 4) == 0 && cache != 0) return true;                               // tenue cachée par Windows
      uint cle, quoi, pid; byte alpha; if ((ex & 0x80000) != 0 && GetLayeredWindowAttributes(h, out cle, out alpha, out quoi) && (quoi & 2) != 0 && alpha == 0) return true;
      var n = new StringBuilder(64); GetWindowText(h, n, 64); if (n.ToString().StartsWith(ignorees)) return true;
      RECT r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0 && !GetWindowRect(h, out r)) return true;
      r.G = Math.Max(0, r.G); r.H = Math.Max(0, r.H); r.D = Math.Min(lw, r.D); r.B = Math.Min(lh, r.B); if (r.D <= r.G || r.B <= r.H) return true;
      GetWindowThreadProcessId(h, out pid); bool cadre = (GetWindowLong(h, -16) & 0x00C00000) == 0x00C00000;
      bool pres = h == f || GetAncestor(h, 3) == rf || (pid == pf && !cadre) || h == vise || (!premiere && !deja.Contains(h));
      if (premiere) deja.Add(h);
      if (h == f) vuF = true; else if (!vuF && !pres && (long)(r.D - r.G) * (r.B - r.H) > (long)lw * lh * 6 / 10) return true;   // presque tout l'écran devant la fenêtre active : invisible
      for (int j = r.H / p; j <= Math.Min(zh - 1, (r.B - 1) / p); j++) for (int i = r.G / p; i <= Math.Min(zw - 1, (r.D - 1) / p); i++) {
        int z = j * zw + i; if (ferme[z]) continue;
        if (m[z] == 0) m[z] = (int)h.ToInt64();
        if (!pres) loin[z] = true;                                                                                  // une zone à cheval sur les deux ne compte pas
        ferme[z] = i * p >= r.G && j * p >= r.H && Math.Min(lw, (i + 1) * p) <= r.D && Math.Min(lh, (j + 1) * p) <= r.B;
      }
      return true;
    }, IntPtr.Zero);
    s.Fenetres(t, m, vuF ? loin : new bool[s.Zones]);                                                               // fenêtre active introuvable : on regarde tout
  }

  // Fait l'action, puis rend la main dès que l'écran a fini de bouger.
  // vise : la fenêtre cliquée, si c'est un geste de souris.
  // condition (facultative, ex. « le bouton Enregistrer est là ») : cherchée à côté toutes les 120 ms ; trouvée → départ dès 100 ms de calme.
  // fenetresIgnorees : débuts de titres des fenêtres de l'overlay à ne pas regarder.
  public static FinAttente Attendre(Ecran e, Action agir, Func<bool> condition, int plafond, string fenetresIgnorees, int sansEffet = 0, int calmeVoulu = 0, IntPtr vise = default(IntPtr)) {
    lock (e) {                                  // la veille se met en pause pendant l'attente
    var s = new Stabilite(e.W, e.H);
    if (sansEffet > 0) { s.SansEffet = sansEffet; s.CalmePetit = s.CalmeGrand = s.CalmePauvre = calmeVoulu; }
    s.Plafond = plafond; long aire = (long)e.W * e.H * Stabilite.C * Stabilite.C;
    var deja = new HashSet<IntPtr>(); long maintenant = -1;
    Action cacher = delegate { Carte(e, s, maintenant, deja, vise, fenetresIgnorees); EnumWindows(delegate(IntPtr h, IntPtr l) {   // Mini et le cadre bougent tout seuls : on ne les regarde pas, où qu'ils aillent
      RECT r; if (!IsWindowVisible(h)) return true;
      var t = new StringBuilder(64); GetWindowText(h, t, 64);
      if (t.ToString().StartsWith(fenetresIgnorees) && GetWindowRect(h, out r) && (long)(r.D - r.G) * (r.B - r.H) < aire / 4) s.Exclure(r.G, r.H, r.D - r.G, r.B - r.H);
      return true;
    }, IntPtr.Zero); };
    cacher();
    var devant = GetForegroundWindow(); var titre = new StringBuilder(256); GetWindowText(devant, titre, 256);
    e.Lire(); e.Rappeler(s, devant + " " + titre); s.Image(-1, e.Image);   // la dernière image d'avant l'action est la référence
    var c = Stopwatch.StartNew(); long vu = -1, depart = Tour.T; bool fini = false; int n = 0;
    agir();
    if (condition != null) ThreadPool.QueueUserWorkItem(delegate {
      while (!Volatile.Read(ref fini)) { bool ok = false; try { ok = condition(); } catch { } if (ok) { Volatile.Write(ref vu, c.ElapsedMilliseconds); return; } Thread.Sleep(120); }
    });
    try {
      for (;;) {
        long debut = c.ElapsedMilliseconds; bool change = e.Lire(); if (change) { n++; maintenant = c.ElapsedMilliseconds; cacher(); }
        long t = c.ElapsedMilliseconds, trouve = Volatile.Read(ref vu); var v = s.Image(t, change ? e.Image : null);
        long calme = t - s.DernierChangement;
        if (trouve >= 0 && (calme >= 100 || t - trouve >= 400)) return new FinAttente { Aire = s.AireChangee, Verdict = Verdict.Condition, Trouve = true, Ms = t, Lectures = n };
        if (Tour.Arrete(depart) || v == Verdict.Plafond || (condition == null ? v != Verdict.Attendre : calme >= 2000))
          return new FinAttente { Aire = s.AireChangee, Verdict = v == Verdict.Attendre ? Verdict.Pret : v, Ms = t, Lectures = n };
        Thread.Sleep((int)Math.Max(5, 50 - (c.ElapsedMilliseconds - debut)));
      }
    } finally { Volatile.Write(ref fini, true); e.Retenir(s); }
    }
  }
}
