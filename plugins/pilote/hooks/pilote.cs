// Mains du plugin pilote : capture d'écran, éléments UI Automation, souris, clavier (Windows).
// Compilé une fois en pilote.exe (csc .NET Framework 4, C# 5). Une commande par appel, une ligne JSON en sortie.
//   capture <sortie.jpg> <maxW> <tous 0|1> <grille 0|1> [zx zy zw zh]   (zone en pixels réels)
//   elements <max>
//   clic <x> <y> <gauche|droit|milieu> <fois> | bouger <x> <y> | glisser <x1> <y1> <x2> <y2>
//   molette <x> <y> <crans> <horizontal 0|1> | texte <base64 utf8> | touches <17,16,27;91,82>
//   tour <ms> <0|1> : prend la souris pour cette conversation (tour.cs) | rendre
//   fenetres (titres des fenêtres visibles) | focus <base64 utf8 : morceau du titre>  (premier plan, restaurée si réduite)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

public static class Pilote {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int dx, int dy, int data, UIntPtr extra);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern short GetKeyState(int vk);

  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KEYBDINPUT ki; [FieldOffset(8)] public MOUSEINPUT mi; }

  static readonly CultureInfo IC = CultureInfo.InvariantCulture;

  static string J(string s) {
    if (s == null) return "\"\"";
    var b = new StringBuilder("\"");
    foreach (char c in s) {
      if (c == '"') b.Append("\\\""); else if (c == '\\') b.Append("\\\\");
      else if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4"));
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
  static string N(double d) { return d.ToString("0.#####", IC); }

  static void Dpi() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) { }
    SetProcessDPIAware();
  }
  static bool Urgence() { return false; }   // arrêt : touche Échap (gérée par overlay.exe + register.ts), plus le coin haut-gauche
  static string Titre() { var sb = new StringBuilder(512); GetWindowText(GetForegroundWindow(), sb, 512); return sb.ToString(); }

  public static int Main(string[] a) {
    Console.OutputEncoding = Encoding.UTF8;
    Dpi();
    if (System.IO.Path.GetFileNameWithoutExtension(Process.GetCurrentProcess().MainModule.FileName).StartsWith("guetter")) return Guetter(a);
    if (a.Length > 0 && a[0] == "guetter") { var b = new string[a.Length - 1]; Array.Copy(a, 1, b, 0, b.Length); return Guetter(b); }
    if (a.Length > 0 && a[0] == "serveur") return Serveur();
    Console.WriteLine(Executer(a));
    return 0;
  }

  // ───────── mode serveur : un seul processus pour toute la session (plus de lancement de pilote.exe à chaque action) ─────────
  // HTTP minimal sur 127.0.0.1 (port choisi par Windows, écrit sur stdout « PORT n »). Corps de la requête : les arguments, un par ligne.
  static DateTime derniereRequete = DateTime.Now;
  static int Serveur() {
    Tour.Serveur = true;
    var l = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
    l.Start();
    Console.WriteLine("PORT " + ((System.Net.IPEndPoint)l.LocalEndpoint).Port);
    Console.Out.Flush();
    // sécurité : sans requête pendant 6 h (session oubliée), il s'arrête seul
    var veille = new Thread(() => { for (;;) { Thread.Sleep(60000); if ((DateTime.Now - derniereRequete).TotalHours > 6) Environment.Exit(0); } });
    veille.IsBackground = true; veille.Start();
    var menage = new Thread(() => { for (;;) { Thread.Sleep(5000); try { Cerveau.Menage(); var e = ecran; if (e != null && (DateTime.Now - derniereCalme).TotalSeconds > 20) e.Veiller(false); } catch { } } });
    menage.IsBackground = true; menage.Start();
    var tour = new Thread(() => { for (;;) { Thread.Sleep(250); try { Tour.Menage(); } catch { } } }); tour.IsBackground = true; tour.Start();
    for (;;) {
      System.Net.Sockets.TcpClient c;
      try { c = l.AcceptTcpClient(); } catch { continue; }
      string corps;
      try { c.NoDelay = true; corps = LireRequete(c.GetStream()); } catch { try { c.Close(); } catch { } continue; }
      derniereRequete = DateTime.Now;
      var args = corps.Replace("\r", "").Split('\n');
      var client = c;
      // réfléchir ou attendre ne bloque pas les autres agents ; les gestes et les lectures restent l'un après l'autre
      var fait = new int[1];
      var th = new Thread(() => Repondre(client, args, fait)); th.IsBackground = true; th.Start();
      if (args[0] == "penser" || args[0] == "attendre" || args[0] == "chauffer" || args[0] == "tour" || args[0] == "rendre") continue;
      if (th.Join(Limite(args))) continue;
      // une application qui ne répond plus gèlerait tout le reste : on le dit à Claude, et ce programme laisse la place à un neuf
      if (Interlocked.CompareExchange(ref fait[0], 1, 0) == 0) Envoyer(client, "{\"ok\":false,\"fige\":true,\"erreur\":" + J("la fenêtre « " + Titre() + " » ne répond pas (figée ou en plein chargement). Attends un peu, regarde l'écran, ou passe par une autre fenêtre ; ne refais pas ce geste à l'aveugle.") + "}");
      Environment.Exit(3);
    }
  }
  // temps au-delà duquel une action est figée : largement au-dessus de la plus lente mesurée
  static int Limite(string[] a) {
    try {
      if (a[0] == "attendre-que") return I(a[2]) + 12000;
      if (a[0] == "calme") return I(a[1].Split(':')[0]) + Limite(a.Skip(2).ToArray());
      if (a[0] == "texte" || a[0] == "remplir") return 15000 + a[a.Length - 1].Length / 4;
    } catch { }
    return 15000;
  }
  static Ecran ecran; static DateTime derniereCalme = DateTime.MinValue;
  static void Repondre(System.Net.Sockets.TcpClient c, string[] args, int[] fait) {
    bool compte = args[0] != "tour" && args[0] != "rendre" && args[0] != "chauffer"; string rep;
    if (compte) Tour.Entrer();
    try { rep = Executer(args); } finally { if (compte) Tour.Sortir(); }
    if (Interlocked.CompareExchange(ref fait[0], 1, 0) == 0) Envoyer(c, rep);
  }
  static void Envoyer(System.Net.Sockets.TcpClient c, string rep) {
      try {
        var s = c.GetStream();
        byte[] b = Encoding.UTF8.GetBytes(rep);
        byte[] t = Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + b.Length + "\r\nConnection: close\r\n\r\n");
        s.Write(t, 0, t.Length); s.Write(b, 0, b.Length); s.Flush();
      } catch { }
      finally { try { c.Close(); } catch { } }
  }
  static string U(string b64) { return Encoding.UTF8.GetString(Convert.FromBase64String(b64)); }
  // fait une action puis rend la main dès que l'écran a fini de bouger (au plus `plafond` ms)
  static string Calme(string[] a) {
    if (ecran == null) ecran = new Ecran();
    derniereCalme = DateTime.Now; ecran.Veiller(true);
    string r = null; var reste = a.Skip(2).ToArray();
    var d = a[1].Split(':');   // plafond[:sansEffet:calme] ; les deux derniers raccourcissent l'attente quand le geste ne fait rien charger
    IntPtr vise = IntPtr.Zero; POINT ou;
    if (reste.Length > 2 && (reste[0] == "clic" || reste[0] == "glisser" || reste[0] == "molette" || reste[0] == "remplir")) { ou.X = I(reste[1]); ou.Y = I(reste[2]); vise = GetAncestor(WindowFromPoint(ou), 2); }
    var f = Attente.Attendre(ecran, () => { r = Executer(reste); }, null, I(d[0]), "Claude pilote", d.Length > 2 ? I(d[1]) : 0, d.Length > 2 ? I(d[2]) : 0, vise);
    derniereCalme = DateTime.Now; cacheElts = null;
    if (!r.StartsWith("{\"ok\":true")) return r;
    return "{\"ok\":true,\"titre\":" + J(Titre()) + ",\"urgence\":" + (Urgence() ? "true" : "false") + ",\"verdict\":" + J(f.Verdict.ToString()) + ",\"aire\":" + f.Aire + ",\"ms\":" + f.Ms + "}";
  }
  // ce qui se trouve sous un point : le bouton ou le champ (ou son parent quand le point tombe sur son texte), sa place, et ce qu'il contient
  // mode (facultatif) : 2 = nouvelle série, 1 = retenir ce champ, 3 = série en cours : un champ caché par une liste flottante reste lisible
  static readonly Dictionary<string, AutomationElement> Connus = new Dictionary<string, AutomationElement>();
  // Un seul aller-retour HTTP pour une série de lectures. UI Automation
  // reste séquentiel. Le lot ne peut contenir aucune action.
  internal static string SousLot(string[] a, Func<string[],string> lire, Func<bool> stop) {
    if (a.Length < 6 || a.Length > 30 || a.Length % 2 != 0 || (a[1] != "2" && a[1] != "3"))
      throw new ArgumentException("Liste de champs invalide");
    var reponses = new List<string>();
    for (int i = 2; i < a.Length; i += 2) {
      if (stop()) return ",\"stop\":true";
      string mode = (a[1] == "2" && i > 2) ? "1" : a[1];
      string champ = lire(new [] {"sous",a[i],a[i+1],mode});
      reponses.Add("{\"ok\":true" + champ + "}");
    }
    return stop() ? ",\"stop\":true" : ",\"champs\":[" + String.Join(",",reponses) + "]";
  }
  static string Sous(string[] a) {
    string nom = "", type = "", val = null, coche = "", cle = a[1] + "," + a[2]; bool secret = false; var r = System.Windows.Rect.Empty;
    int mode = a.Length > 3 ? I(a[3]) : 0; AutomationElement connu = null, vu = null;
    if (mode == 2) Connus.Clear();
    bool couvert = Couvert(I(a[1]), I(a[2]));
    if (mode == 3 && couvert) Connus.TryGetValue(cle, out connu);
    var t = System.Threading.Tasks.Task.Run(() => {
      var e = connu ?? AutomationElement.FromPoint(new System.Windows.Point(I(a[1]), I(a[2])));
      if (connu == null && e != null && Derriere(e, I(a[1]), I(a[2]))) return;   // sans nom : l'appelant lira le texte à l'écran
      for (int k = 0; k < 3 && e != null; k++) {
        string n = e.Current.Name ?? "", ty = Court(e.Current.ControlType) ?? "";
        if (nom == "" && n.Length > 0 && n.Length < 120) { nom = n; type = ty; r = e.Current.BoundingRectangle; }
        if (ty == "bouton" || ty == "lien" || ty == "menu" || ty == "case" || ty == "champ" || ty == "onglet" || ty == "liste" || ty == "radio") {
          if (n != "") nom = n;
          type = ty; r = e.Current.BoundingRectangle; object p; vu = e;
          if (ty == "champ" || ty == "liste") {
            secret = e.Current.IsPassword;
            if (!secret && e.TryGetCurrentPattern(ValuePattern.Pattern, out p)) { val = ((ValuePattern)p).Current.Value ?? ""; if (val.Length > 400) val = val.Substring(0, 400); }
          } else if (ty == "case" && e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) coche = ((TogglePattern)p).Current.ToggleState == ToggleState.On ? "oui" : "non";
          else if (ty == "radio" && e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) coche = ((SelectionItemPattern)p).Current.IsSelected ? "oui" : "non";
          break;
        }
        e = TreeWalker.ControlViewWalker.GetParent(e);
      }
    });
    bool fini = false; try { fini = t.Wait(500); } catch { }
    if (!fini) return ",\"nom\":\"\",\"type\":\"\"";
    if ((mode == 1 || mode == 2) && vu != null && !couvert) Connus[cle] = vu;
    return ",\"nom\":" + J(nom) + ",\"type\":" + J(type) + (val != null ? ",\"valeur\":" + J(val) : "") + (coche != "" ? ",\"coche\":\"" + coche + "\"" : "") + (secret ? ",\"secret\":true" : "") + (couvert ? ",\"couvert\":true" : "")
      + (r.IsEmpty ? "" : ",\"rect\":[" + (int)r.X + "," + (int)r.Y + "," + (int)r.Width + "," + (int)r.Height + "]");
  }
  // Windows donne parfois l'élément de la fenêtre du DESSOUS (menu Démarrer ouvert par-dessus une page) : le clic, lui, irait à celle du dessus
  static bool Derriere(AutomationElement e, int x, int y) {
    POINT p; p.X = x; p.Y = y; IntPtr w = WindowFromPoint(p); if (w == IntPtr.Zero) return false;
    uint pid; GetWindowThreadProcessId(w, out pid); if (e.Current.ProcessId == (int)pid) return false;
    for (int k = 0; k < 40 && e != null; k++) {
      int h = e.Current.NativeWindowHandle; if (h != 0) return GetAncestor(new IntPtr(h), 2) != GetAncestor(w, 2);
      e = TreeWalker.RawViewWalker.GetParent(e);
    }
    return false;
  }
  // une petite fenêtre flottante du même programme (suggestions du navigateur, liste ouverte) passe-t-elle devant ce point ?
  static bool Couvert(int x, int y) {
    POINT p; p.X = x; p.Y = y; IntPtr h = GetAncestor(WindowFromPoint(p), 2), f = GetForegroundWindow();
    if (h == IntPtr.Zero || f == IntPtr.Zero || h == f || (GetWindowLong(h, -16).ToInt64() & 0x00C00000L) == 0x00C00000L) return false;   // une vraie fenêtre a une barre de titre
    uint a, b; GetWindowThreadProcessId(h, out a); GetWindowThreadProcessId(f, out b); return a == b;
  }
  // met le curseur dans un champ déjà reconnu, sans souris : comme Tab, ça n'ouvre pas les suggestions et ferme celles du champ d'avant
  static bool Focaliser(int x, int y, out AutomationElement e) {
    if (!Connus.TryGetValue(x + "," + y, out e)) return false;
    var el = e; bool ok = false;
    var t = System.Threading.Tasks.Task.Run(() => {
      uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid);
      if (el.Current.ProcessId != (int)pid) return;               // pas la fenêtre active : le clic s'en charge
      el.SetFocus();
      for (int i = 0; i < 30 && !(ok = el.Current.HasKeyboardFocus); i++) Thread.Sleep(5);
    });
    try { t.Wait(600); } catch { }
    return ok;
  }
  // écarte la liste flottante qui cache ce point : curseur sur l'élément, sinon Échap (seulement si elle est encore là)
  static void Degager(int x, int y) {
    AutomationElement e; if (!Couvert(x, y)) return;
    Focaliser(x, y, out e); for (int i = 0; i < 15 && Couvert(x, y); i++) Thread.Sleep(10);
    if (!Couvert(x, y)) return;
    Combo(new int[] { 0x1B }); for (int i = 0; i < 30 && Couvert(x, y); i++) Thread.Sleep(10);
  }
  // écrit dans un champ : curseur dedans, puis tout le texte d'un bloc
  static void Remplir(int x, int y, bool vider, string s) {
    AutomationElement e; string deja = null;
    if (Focaliser(x, y, out e)) {
      if (Poser(s, vider ? 1 : 2, x, y)) return;
      deja = Valeur(e); bool plein = deja != "";
      if (vider && plein) Combo(new int[] { 0x11, 0x41 }); else if (plein) Combo(new int[] { 0x11, 0x23 });   // tout remplacer, ou continuer à la fin
    } else {
      Degager(x, y); Clic(x, y, "gauche", 1); Thread.Sleep(25);
      if (Poser(s, vider ? 1 : 0, x, y)) return;
      if (vider) Combo(new int[] { 0x11, 0x41 });
    }
    Frappe(s, Web()); Avaler(e, deja, s);
  }
  static string Valeur(AutomationElement e) { object p; try { return e != null && e.TryGetCurrentPattern(ValuePattern.Pattern, out p) ? ((ValuePattern)p).Current.Value ?? "" : null; } catch { return null; } }
  // Le texte part d'un bloc, mais l'application le lit à son rythme : changer de champ trop tôt enverrait la fin ailleurs. On attend que le champ contienne tout.
  static void Avaler(AutomationElement e, string deja, string s) {
    string voulu = Net(s); if (voulu.Length > 60) voulu = voulu.Substring(voulu.Length - 60);
    var t = System.Threading.Tasks.Task.Run(() => {
      if (deja == null || voulu == "" || Net(deja).Contains(voulu)) { Thread.Sleep(Math.Min(400, 40 + 2 * s.Length)); return; }   // illisible, ou déjà le même texte : on ne peut pas comparer
      string avant = deja; var c = Stopwatch.StartNew(); long bouge = -1;
      while (c.ElapsedMilliseconds < 600) {
        string v = Valeur(e); if (v == null || Net(v).Contains(voulu)) return;
        if (v != avant) { avant = v; bouge = c.ElapsedMilliseconds; } else if (bouge >= 0 && c.ElapsedMilliseconds - bouge > 150) return;   // la page a mis le texte à sa façon
        Thread.Sleep(8);
      }
    });
    try { t.Wait(900); } catch { }
  }
  static string Net(string s) { var b = new StringBuilder(); foreach (char c in s) if (char.IsLetterOrDigit(c)) b.Append(char.ToLowerInvariant(c)); return b.ToString(); }
  // liste déroulante : l'ouvre, tape le nom de l'option, valide. Entrée seulement si la liste est vraiment ouverte (fermée, Entrée enverrait le formulaire)
  static void Choisir(int x, int y, string option) {
    AutomationElement e; bool pris = Focaliser(x, y, out e);
    if (e == null) try { e = AutomationElement.FromPoint(new System.Windows.Point(x, y)); } catch { }
    if (pris) Combo(new int[] { 0x12, 0x28 }); else { Degager(x, y); Clic(x, y, "gauche", 1); }
    for (int i = 0; i < 30 && !Ouverte(e); i++) Thread.Sleep(10);
    Frappe(option, Web()); Thread.Sleep(40);
    if (Ouverte(e)) { Combo(new int[] { 0x0D }); for (int i = 0; i < 20 && Ouverte(e); i++) Thread.Sleep(10); }
  }
  static bool Ouverte(AutomationElement e) {
    object p; try { return e != null && e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p) && ((ExpandCollapsePattern)p).Current.ExpandCollapseState == ExpandCollapseState.Expanded; } catch { return false; }
  }
  static string LireRequete(System.Net.Sockets.NetworkStream s) {
    var ms = new System.IO.MemoryStream(); var buf = new byte[65536];
    int fin = -1;
    while (fin < 0) {
      int n = s.Read(buf, 0, buf.Length); if (n <= 0) break;
      ms.Write(buf, 0, n);
      var tout = ms.ToArray();
      for (int i = Math.Max(0, tout.Length - n - 3); i + 3 < tout.Length; i++) if (tout[i] == 13 && tout[i + 1] == 10 && tout[i + 2] == 13 && tout[i + 3] == 10) { fin = i + 4; break; }
    }
    var donnees = ms.ToArray();
    if (fin < 0) return "";
    string tetes = Encoding.ASCII.GetString(donnees, 0, fin).ToLowerInvariant();
    int lg = -1; bool morceaux = tetes.Contains("transfer-encoding: chunked");
    foreach (var ligne in tetes.Split('\n')) if (ligne.StartsWith("content-length:")) lg = int.Parse(ligne.Substring(15).Trim());
    var corps = new System.IO.MemoryStream(); corps.Write(donnees, fin, donnees.Length - fin);
    if (lg >= 0) {
      while (corps.Length < lg) { int n = s.Read(buf, 0, buf.Length); if (n <= 0) break; corps.Write(buf, 0, n); }
      return Encoding.UTF8.GetString(corps.ToArray(), 0, (int)Math.Min(lg, corps.Length));
    }
    if (morceaux) {
      for (;;) { var b = corps.ToArray(); string t = Encoding.ASCII.GetString(b); if (t.EndsWith("0\r\n\r\n")) break; int n = s.Read(buf, 0, buf.Length); if (n <= 0) break; corps.Write(buf, 0, n); }
      var tout = corps.ToArray(); var res = new System.IO.MemoryStream(); int p = 0;
      for (;;) {
        int e = p; while (e + 1 < tout.Length && !(tout[e] == 13 && tout[e + 1] == 10)) e++;
        int taille = Convert.ToInt32(Encoding.ASCII.GetString(tout, p, e - p).Split(';')[0].Trim(), 16);
        if (taille == 0) break;
        res.Write(tout, e + 2, taille); p = e + 2 + taille + 2;
      }
      return Encoding.UTF8.GetString(res.ToArray());
    }
    return Encoding.UTF8.GetString(corps.ToArray());
  }

  // ce qui touche à la souris, au clavier ou à la fenêtre devant : il faut avoir la souris, et l'utilisateur est retenu le temps du geste
  static readonly HashSet<string> Gestes = new HashSet<string> { "focus", "clic", "remplir", "choisir", "adresse", "degager", "bouger", "glisser", "molette", "texte", "touches" };
  static string Executer(string[] a) {
    if (a.Length == 0 || !Gestes.Contains(a[0])) return Faire(a);
    long depuis; if (!Tour.Prendre(0, -1, out depuis)) return "{\"ok\":false,\"occupe\":true,\"erreur\":\"un autre Claude se sert de la souris\"}";
    Tour.Debut();
    try { return Faire(a); } finally { Tour.Fin(); }
  }
  static string Faire(string[] a) {
    try {
      string cmd = a.Length > 0 ? a[0] : "";
      if (cmd == "attendre") { bool plein = Tour.Dormir(Math.Max(0, Math.Min(600000, I(a[1])))); return plein ? "{\"ok\":true}" : "{\"ok\":true,\"stop\":true}"; }
      if (cmd == "tour") {   // tour <attente max> <1 = tâche entière, 0 = quelques gestes> : prend la souris, ou dit qu'elle est prise
        long depuis; bool pris = Tour.Prendre(Math.Max(0, Math.Min(10000, I(a[1]))), I(a[2]), out depuis);
        return "{\"ok\":true,\"pris\":" + (pris ? "true" : "false") + ",\"ms\":" + depuis + "}";
      }
      if (cmd == "rendre") { Tour.Rendre(); return "{\"ok\":true}"; }
      if (cmd == "penser") {   // penser, fil, modèle, effort, consigne, texte, image ou -, temps maximal
        var c = Stopwatch.StartNew(); Cerveau.Mesure m;
        string t = Cerveau.Penser(a[1], a[2], a[3], U(a[4]), U(a[5]), a[6] == "-" ? null : a[6], a.Length > 8 ? a[8] : "", I(a[7]), out m);
        return "{\"ok\":true,\"texte\":" + J(t) + ",\"ms\":" + c.ElapsedMilliseconds + ",\"sortie\":" + m.sortie +
          ",\"entree\":" + m.entree + ",\"lecture\":" + m.lecture + ",\"ecriture\":" + m.ecriture +
          ",\"connue\":" + (m.connue ? "true" : "false") + ",\"identique\":" + (m.identique ? "true" : "false") + "}";
      }
      if (cmd == "chauffer") { Cerveau.Chauffer(a[1], a[2], U(a[3])); return "{\"ok\":true}"; }
      if (cmd == "oublier") { Cerveau.Oublier(a[1]); return "{\"ok\":true}"; }
      if (cmd == "calme") return Calme(a);
      if (cmd == "ping") return "{\"ok\":true,\"pid\":" + Process.GetCurrentProcess().Id + "}";
      bool lecture = cmd == "capture" || cmd == "elements" || cmd == "titre" || cmd == "fenetres" || cmd == "ocr" || cmd == "ocr-repere" || cmd == "present" || cmd == "attendre-que" || cmd == "sous" || cmd == "sous-lot" || cmd == "mot";
      if (!lecture) { cacheElts = null; NomsProc.Clear(); }
      if (!lecture && Urgence()) return "{\"ok\":false,\"urgence\":true}";
      string extra = "";
      switch (cmd) {
        case "titre": break;
        case "sous": extra = Sous(a); break;
        case "sous-lot": {
          long debutLot = Tour.T;
          extra = SousLot(a, Sous, () => Tour.Arrete(debutLot));
          break;
        }
        case "ocr": extra = OcrJson(a); break;
        case "ocr-repere": extra = OcrRepere(a); break;
        case "mot": extra = ",\"nom\":" + J(Mot(I(a[1]), I(a[2]))); break;
        case "present": extra = Present(a); break;
        case "attendre-que": extra = AttendreQue(a); break;
        case "fenetres": {
          var b = new StringBuilder(",\"fenetres\":[");
          bool premier = true;
          foreach (var f in Fenetres()) { if (!premier) b.Append(','); b.Append(J(f.Value)); premier = false; }
          extra = b.Append(']').ToString();
          break;
        }
        case "focus": Focus(Encoding.UTF8.GetString(Convert.FromBase64String(a[1]))); break;
        case "capture": extra = Capture(a); break;
        case "elements": extra = Elements(int.Parse(a[1])); break;
        case "clic": Clic(I(a[1]), I(a[2]), a[3], I(a[4])); break;
        case "remplir": Remplir(I(a[1]), I(a[2]), a[3] == "1", U(a[4])); break;
        case "choisir": Choisir(I(a[1]), I(a[2]), U(a[3])); break;
        case "adresse": Adresse(U(a[1])); break;
        case "degager": Degager(I(a[1]), I(a[2])); break;
        case "bouger": Aller(I(a[1]), I(a[2])); break;
        case "glisser": Glisser(I(a[1]), I(a[2]), I(a[3]), I(a[4])); break;
        case "molette": Molette(I(a[1]), I(a[2]), I(a[3]), a[4] == "1"); break;
        case "texte": Texte(Encoding.UTF8.GetString(Convert.FromBase64String(a[1]))); break;
        case "touches":
          foreach (string combo in a[1].Split(';')) {
            var parts = combo.Split(',');
            var vks = new int[parts.Length];
            for (int i = 0; i < parts.Length; i++) vks[i] = I(parts[i]);
            Combo(vks); Thread.Sleep(vks[0] == 0x5B || vks[0] == 0x12 ? 100 : 10);   // Win et Alt changent de fenêtre : la suite doit tomber dans la bonne
          }
          break;
        default: throw new Exception("commande inconnue : " + cmd);
      }
      if (!lecture) Thread.Sleep(5);
      return "{\"ok\":true,\"titre\":" + J(Titre()) + ",\"urgence\":" + (Urgence() ? "true" : "false") + extra + "}";
    } catch (Exception e) {
      var x = e is AggregateException && e.InnerException != null ? e.InnerException : e;
      return "{\"ok\":false,\"erreur\":" + J(x.GetType().Name + ": " + x.Message) + "}";
    }
  }
  static int I(string s) { return (int)Math.Round(double.Parse(s, IC)); }

  // ───────── fenêtres ─────────
  static string Simple(string s) {
    var d = s.Normalize(NormalizationForm.FormD); var b = new StringBuilder();
    foreach (char c in d) if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) b.Append(c);
    return b.ToString().ToLowerInvariant().Trim();
  }
  // fenêtres principales visibles avec un titre, de la plus en avant à la plus en arrière
  static List<KeyValuePair<IntPtr, string>> Fenetres() {
    var l = new List<KeyValuePair<IntPtr, string>>();
    EnumWindows((h, _) => {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true; // 4 = GW_OWNER : on ignore les fenêtres possédées
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      string t = sb.ToString();
      if (t.Length > 0 && t != "Program Manager") l.Add(new KeyValuePair<IntPtr, string>(h, t));
      return true;
    }, IntPtr.Zero);
    return l;
  }
  static readonly Dictionary<uint, string> NomsProc = new Dictionary<uint, string>();
  static string NomProcessus(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    string n;
    if (NomsProc.TryGetValue(pid, out n)) return n;
    try { n = Process.GetProcessById((int)pid).ProcessName; } catch { n = ""; }
    NomsProc[pid] = n;
    return n;
  }
  // fenêtre principale cachée (appli réduite dans la zone de notification : qBittorrent, Discord…)
  static bool PrincipaleCachee(IntPtr h) {
    if (IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return false;
    long st = GetWindowLong(h, -16).ToInt64(), ex = GetWindowLong(h, -20).ToInt64();
    return (st & 0x00C00000L) == 0x00C00000L && (ex & 0x80L) == 0; // WS_CAPTION, pas WS_EX_TOOLWINDOW
  }
  static List<KeyValuePair<IntPtr, string>> Cachees() {
    var l = new List<KeyValuePair<IntPtr, string>>();
    EnumWindows((h, _) => {
      if (!PrincipaleCachee(h)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      if (sb.Length > 0) l.Add(new KeyValuePair<IntPtr, string>(h, sb.ToString()));
      return true;
    }, IntPtr.Zero);
    return l;
  }
  // cherche, dans l'ordre : titre visible, nom du programme (chrome, discord…), fenêtre cachée (titre puis programme)
  static IntPtr Trouver(string m) {
    var vis = Fenetres();
    foreach (var f in vis) if (Simple(f.Value).Contains(m)) return f.Key;
    foreach (var f in vis) if (Simple(NomProcessus(f.Key)).Contains(m)) return f.Key;
    var cach = Cachees();
    foreach (var f in cach) if (Simple(f.Value).Contains(m)) return f.Key;
    foreach (var f in cach) if (Simple(NomProcessus(f.Key)).Contains(m)) return f.Key;
    return IntPtr.Zero;
  }
  // ouvre une adresse dans le navigateur habituel et le met devant : Windows le laisse souvent derrière la fenêtre active
  static string Navigateur() {
    string id = ""; try { using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice")) id = ((k == null ? null : k.GetValue("ProgId") as string) ?? "").ToLowerInvariant(); } catch { }
    foreach (var n in new[] { "chrome", "msedge", "firefox", "brave", "opera", "vivaldi" }) if (id.StartsWith(n)) return n;
    return "";
  }
  static void Adresse(string u) {
    string nav = u.StartsWith("http", StringComparison.OrdinalIgnoreCase) ? Navigateur() : ""; bool web = nav != "";
    var avant = new Dictionary<IntPtr, string>(); foreach (var f in Fenetres()) avant[f.Key] = f.Value;
    Func<IntPtr, bool> sien = h => web && NomProcessus(h).ToLowerInvariant() == nav;
    bool ouvert = avant.Keys.Any(sien), devant = sien(GetForegroundWindow());
    if (ouvert) Process.Start(new ProcessStartInfo(u) { UseShellExecute = true });          // il est déjà lancé : il prend l'adresse aussitôt
    else Process.Start("explorer.exe", "\"" + u + "\"");                                    // sinon lancé par l'Explorateur, pour qu'il ne dépende pas de pilote
    for (int i = 0; i < (ouvert ? 40 : 160); i++) {
      Thread.Sleep(25); if (!devant && sien(GetForegroundWindow())) return;
      foreach (var f in Fenetres()) { string t; bool neuf = !avant.TryGetValue(f.Key, out t); if (web ? sien(f.Key) && (neuf || t != f.Value) : neuf) { Activer(f.Key, u); return; } }
    }
    if (web && !devant) foreach (var f in Fenetres()) if (sien(f.Key)) { Activer(f.Key, u); return; }
  }
  static void Focus(string morceau) {
    string m = Simple(morceau);
    IntPtr cible = Trouver(m);
    if (cible == IntPtr.Zero) {
      // programme lancé mais sans fenêtre trouvable : le relancer ramène sa fenêtre (applis à instance unique)
      foreach (var p in Process.GetProcesses()) {
        string chemin = null;
        try { if (m.Length >= 4 && Simple(p.ProcessName).StartsWith(m)) chemin = p.MainModule.FileName; } catch { }
        if (chemin == null) continue;
        try { Process.Start(chemin); } catch { break; }
        for (int i = 0; i < 40 && cible == IntPtr.Zero; i++) { Thread.Sleep(150); cible = Trouver(m); }
        break;
      }
    }
    if (cible == IntPtr.Zero) {
      var b = new StringBuilder();
      foreach (var f in Fenetres()) { if (b.Length > 0) b.Append(" | "); b.Append(f.Value.Length > 50 ? f.Value.Substring(0, 50) : f.Value); if (b.Length > 600) break; }
      throw new Exception("aucune fenêtre ni programme ne correspond à « " + morceau + " ». Fenêtres ouvertes : " + b);
    }
    Activer(cible, morceau);
  }
  static void Activer(IntPtr cible, string morceau) {
    if (!IsWindowVisible(cible)) { ShowWindow(cible, 5); Thread.Sleep(150); } // SW_SHOW : sortie de la zone de notification
    if (IsIconic(cible)) ShowWindow(cible, 9); // SW_RESTORE
    if (GetForegroundWindow() == cible) return;
    // Windows refuse le premier plan à un processus qui n'a pas la main : on s'attache au fil d'entrée de la fenêtre active
    uint moi = GetCurrentThreadId(), avant = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
    if (avant != moi) AttachThreadInput(moi, avant, true);
    BringWindowToTop(cible); SetForegroundWindow(cible);
    if (avant != moi) AttachThreadInput(moi, avant, false);
    for (int i = 0; i < 10 && GetForegroundWindow() != cible; i++) Thread.Sleep(25);
    if (GetForegroundWindow() != cible) {
      // dernier recours : Alt maintenu pendant la demande. Une touche virtuelle sans affectation (0xE8) est
      // pressée avant de relâcher Alt, sinon « Alt seul » ouvrirait la barre de menu de la fenêtre.
      keybd_event(0x12, 0, 0, Tour.Extra);
      SetForegroundWindow(cible);
      keybd_event(0xE8, 0, 0, Tour.Extra); keybd_event(0xE8, 0, 2, Tour.Extra);
      keybd_event(0x12, 0, 2, Tour.Extra);
      for (int i = 0; i < 20 && GetForegroundWindow() != cible; i++) Thread.Sleep(25);
    }
    if (GetForegroundWindow() != cible) throw new Exception("Windows a refusé de mettre « " + morceau + " » au premier plan");
  }

  // ───────── capture ─────────
  // Mini, les viseurs et le rappel « Échap » se cachent le temps d'une capture
  static List<IntPtr> Cacher(int ms) {
    var l = new List<IntPtr>();
    EnumWindows((f, _) => { if (IsWindowVisible(f)) { var sb = new StringBuilder(64); GetWindowText(f, sb, 64); string t = sb.ToString(); if (t == "Claude pilote personnage" || t == "Claude pilote viseur" || t == "Claude pilote aide") l.Add(f); } return true; }, IntPtr.Zero);
    foreach (var f in l) ShowWindow(f, 0);
    if (l.Count > 0) Thread.Sleep(ms);
    return l;
  }
  static string Capture(string[] a) {
    string sortie = a[1]; int maxW = I(a[2]); bool tous = a[3] == "1", grille = a[4] == "1";
    int x = 0, y = 0, w = GetSystemMetrics(0), h = GetSystemMetrics(1);
    if (tous) { x = GetSystemMetrics(76); y = GetSystemMetrics(77); w = GetSystemMetrics(78); h = GetSystemMetrics(79); }
    if (a.Length >= 9) { x = I(a[5]); y = I(a[6]); w = Math.Max(8, I(a[7])); h = Math.Max(8, I(a[8])); }
    double echelle = (maxW > 0 && w > maxW) ? (double)w / maxW : 1.0;
    // zoom sur une petite zone : agrandie (jusqu'à 2×) pour que les petits textes soient lisibles
    if (a.Length >= 9 && w < 800) echelle = Math.Max(0.5, w / 800.0);
    int iw = (int)Math.Round(w / echelle), ih = (int)Math.Round(h / echelle);
    using (var brut = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      // le personnage Claude de l'overlay se cache le temps de la capture (Claude voit l'écran tel quel)
      var caches = Cacher(45);
      try { using (var g = Graphics.FromImage(brut)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy); }
      finally { foreach (var fen in caches) ShowWindow(fen, 4); }
      using (var img = new Bitmap(iw, ih, PixelFormat.Format24bppRgb)) {
        using (var g = Graphics.FromImage(img)) {
          // réduction nette : bicubique haute qualité, bords sans halo (l'ancien bilinéaire + JPEG 70 rendait le texte flou)
          g.InterpolationMode = InterpolationMode.HighQualityBicubic;
          g.PixelOffsetMode = PixelOffsetMode.HighQuality;
          g.CompositingQuality = CompositingQuality.HighQuality;
          g.SmoothingMode = SmoothingMode.HighQuality;
          using (var attr = new ImageAttributes()) {
            attr.SetWrapMode(WrapMode.TileFlipXY);
            g.DrawImage(brut, new Rectangle(0, 0, iw, ih), 0, 0, w, h, GraphicsUnit.Pixel, attr);
          }
          if (grille) {
            int pas = iw > 600 ? 100 : 50;
            using (var trait = new Pen(Color.FromArgb(90, 255, 0, 255), 1))
            using (var police = new Font("Consolas", 9))
            using (var fond = new SolidBrush(Color.FromArgb(170, 0, 0, 0)))
            using (var encre = new SolidBrush(Color.Yellow)) {
              for (int gx = pas; gx < iw; gx += pas) { g.DrawLine(trait, gx, 0, gx, ih); g.FillRectangle(fond, gx + 1, 0, 28, 13); g.DrawString(gx.ToString(), police, encre, gx + 1, 0); }
              for (int gy = pas; gy < ih; gy += pas) { g.DrawLine(trait, 0, gy, iw, gy); g.FillRectangle(fond, 0, gy + 1, 28, 13); g.DrawString(gy.ToString(), police, encre, 0, gy + 1); }
            }
          }
          POINT p; GetCursorPos(out p);
          float cx = (float)((p.X - x) / echelle), cy = (float)((p.Y - y) / echelle);
          using (var rouge = new Pen(Color.Red, 2)) {
            g.DrawEllipse(rouge, cx - 7, cy - 7, 14, 14);
            g.DrawLine(rouge, cx - 11, cy, cx + 11, cy);
            g.DrawLine(rouge, cx, cy - 11, cx, cy + 11);
          }
        }
        // PNG : texte net, et le coût en tokens dépend des pixels, pas du poids du fichier
        if (sortie.EndsWith(".jpg")) { using (var f = System.IO.File.Create(sortie)) Cerveau.EcrireJpeg(img, f); }
        else img.Save(sortie, ImageFormat.Png);
      }
    }
    return ",\"ox\":" + x + ",\"oy\":" + y + ",\"w\":" + w + ",\"h\":" + h + ",\"iw\":" + iw + ",\"ih\":" + ih + ",\"echelle\":" + N(echelle);
  }

  // ───────── éléments cliquables de la fenêtre active (UI Automation) ─────────
  static string Court(ControlType t) {
    if (t == ControlType.Button || t == ControlType.SplitButton) return "bouton";
    if (t == ControlType.Hyperlink) return "lien";
    if (t == ControlType.MenuItem) return "menu";
    if (t == ControlType.TabItem) return "onglet";
    if (t == ControlType.Edit) return "champ";
    if (t == ControlType.CheckBox) return "case";
    if (t == ControlType.RadioButton) return "radio";
    if (t == ControlType.ComboBox) return "liste";
    if (t == ControlType.ListItem) return "item";
    if (t == ControlType.Slider) return "curseur";
    if (t == ControlType.TreeItem) return "noeud";
    return t.ProgrammaticName.Replace("ControlType.", "");
  }

  // mémoire de la dernière liste : relue seulement si la fenêtre a changé, après une action, ou au bout de 250 ms
  class Elt { public string Type, Nom, Val; public int X, Y; public bool Actif; }
  static List<Elt> cacheElts; static IntPtr cacheHwnd; static DateTime cacheT; static int cacheTotal;
  static List<Elt> ListeElements(bool frais, out int total) {
    IntPtr h = GetForegroundWindow();
    if (!frais && cacheElts != null && cacheHwnd == h && (DateTime.Now - cacheT).TotalMilliseconds < 250) { total = cacheTotal; return cacheElts; }
    var racine = AutomationElement.FromHandle(h);
    var types = new ControlType[] { ControlType.Button, ControlType.SplitButton, ControlType.Hyperlink, ControlType.MenuItem, ControlType.TabItem,
      ControlType.Edit, ControlType.CheckBox, ControlType.RadioButton, ControlType.ComboBox, ControlType.ListItem, ControlType.Slider, ControlType.TreeItem };
    var conds = new List<Condition>();
    foreach (var t in types) conds.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, t));
    var cond = new AndCondition(new OrCondition(conds.ToArray()), new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    var cache = new CacheRequest();
    cache.Add(AutomationElement.NameProperty); cache.Add(AutomationElement.ControlTypeProperty); cache.Add(AutomationElement.BoundingRectangleProperty);
    cache.Add(AutomationElement.IsEnabledProperty); cache.Add(ValuePattern.ValueProperty); cache.Add(TogglePattern.ToggleStateProperty);
    cache.AutomationElementMode = AutomationElementMode.None;
    AutomationElementCollection tous;
    using (cache.Activate()) tous = racine.FindAll(TreeScope.Descendants, cond);
    int sx = GetSystemMetrics(76), sy = GetSystemMetrics(77), sw = GetSystemMetrics(78), sh = GetSystemMetrics(79);
    var l = new List<Elt>(); var vus = new HashSet<string>();
    total = 0;
    foreach (AutomationElement e in tous) {
      total++;
      var r = (System.Windows.Rect)e.GetCachedPropertyValue(AutomationElement.BoundingRectangleProperty);
      if (r.IsEmpty || r.Width < 3 || r.Height < 3) continue;
      int cx = (int)(r.X + r.Width / 2), cy = (int)(r.Y + r.Height / 2);
      if (cx < sx || cy < sy || cx >= sx + sw || cy >= sy + sh) continue;
      var t = (ControlType)e.GetCachedPropertyValue(AutomationElement.ControlTypeProperty);
      string nom = ((string)e.GetCachedPropertyValue(AutomationElement.NameProperty) ?? "").Trim();
      string val = "";
      object v = e.GetCachedPropertyValue(ValuePattern.ValueProperty, true);
      if (v is string) val = (string)v;
      object ts = e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true);
      if (ts is ToggleState) val = (ToggleState)ts == ToggleState.On ? "coché" : (ToggleState)ts == ToggleState.Off ? "décoché" : val;
      if (nom.Length == 0 && val.Length == 0 && t != ControlType.Edit) continue;
      if (!vus.Add(nom + "|" + cx / 8 + "|" + cy / 8)) continue;
      l.Add(new Elt { Type = Court(t), Nom = nom, Val = val, X = cx, Y = cy, Actif = (bool)e.GetCachedPropertyValue(AutomationElement.IsEnabledProperty) });
    }
    cacheElts = l; cacheHwnd = h; cacheT = DateTime.Now; cacheTotal = total;
    return l;
  }

  static string Elements(int max) {
    var chrono = Stopwatch.StartNew();
    int total; var l = ListeElements(false, out total);
    var b = new StringBuilder(",\"elements\":[");
    int n = 0;
    foreach (var e in l) {
      if (n >= max) break;
      string nom = e.Nom.Length > 70 ? e.Nom.Substring(0, 69) + "…" : e.Nom;
      string val = e.Val.Length > 50 ? e.Val.Substring(0, 49) + "…" : e.Val;
      if (n > 0) b.Append(',');
      b.Append("[").Append(J(e.Type)).Append(',').Append(J(nom)).Append(',').Append(e.X).Append(',').Append(e.Y)
       .Append(',').Append(J(val)).Append(',').Append(e.Actif ? "1" : "0").Append(']');
      n++;
    }
    b.Append("],\"total\":").Append(total).Append(",\"ms\":").Append(chrono.ElapsedMilliseconds);
    return b.ToString();
  }

  // ───────── lecture du texte à l'écran (OCR intégré à Windows, sans image envoyée au modèle) ─────────
  class Ligne { public string Texte; public List<string> Mots = new List<string>(); public List<int[]> Boites = new List<int[]>(); }
  static Windows.Media.Ocr.OcrEngine moteurOcr;
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);

  static int[] ZoneFenetre() {
    RECT r; GetWindowRect(GetForegroundWindow(), out r);
    int sx = GetSystemMetrics(76), sy = GetSystemMetrics(77), sw = GetSystemMetrics(78), sh = GetSystemMetrics(79);
    int x = Math.Max(r.L, sx), y = Math.Max(r.T, sy), x2 = Math.Min(r.R, sx + sw), y2 = Math.Min(r.B, sy + sh);
    if (x2 - x < 20 || y2 - y < 20) return new int[] { 0, 0, GetSystemMetrics(0), GetSystemMetrics(1) };
    return new int[] { x, y, x2 - x, y2 - y };
  }

  static List<Ligne> Ocr(int x, int y, int w, int h) {
    if (moteurOcr == null) {
      moteurOcr = Windows.Media.Ocr.OcrEngine.TryCreateFromUserProfileLanguages();
      if (moteurOcr == null) throw new Exception("OCR Windows indisponible (aucune langue OCR installée)");
    }
    // petit texte : agrandi ×2 (l'OCR lit mieux), dans la limite de l'OCR
    double f = Math.Max(w, h) < 1400 ? Math.Min(2.0, 2800.0 / Math.Max(w, h)) : 1.0;
    f = Math.Min(f, (double)Windows.Media.Ocr.OcrEngine.MaxImageDimension / Math.Max(w, h));
    int iw = Math.Max(1, (int)(w * f)), ih = Math.Max(1, (int)(h * f));
    byte[] png;
    using (var brut = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
      var caches = Cacher(30);
      try { using (var g = Graphics.FromImage(brut)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy); }
      finally { foreach (var fen in caches) ShowWindow(fen, 4); }
      using (var img = new Bitmap(iw, ih, PixelFormat.Format32bppArgb)) {
        using (var g = Graphics.FromImage(img)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(brut, 0, 0, iw, ih); }
        using (var ms = new System.IO.MemoryStream()) { img.Save(ms, ImageFormat.Bmp); png = ms.ToArray(); }
      }
    }
    var flux = new Windows.Storage.Streams.InMemoryRandomAccessStream();
    var w2 = new Windows.Storage.Streams.DataWriter(flux);
    w2.WriteBytes(png);
    Fin(w2.StoreAsync()); Fin(w2.FlushAsync());
    w2.DetachStream();
    flux.Seek(0);
    var dec = Fin(Windows.Graphics.Imaging.BitmapDecoder.CreateAsync(flux));
    var sb = Fin(dec.GetSoftwareBitmapAsync());
    var res = Fin(moteurOcr.RecognizeAsync(sb));
    var lignes = new List<Ligne>();
    foreach (var l in res.Lines) {
      var li = new Ligne { Texte = l.Text };
      foreach (var m in l.Words) {
        var r = m.BoundingRect;
        li.Mots.Add(m.Text);
        li.Boites.Add(new int[] { x + (int)(r.X / f), y + (int)(r.Y / f), (int)(r.Width / f), (int)(r.Height / f) });
      }
      lignes.Add(li);
    }
    return lignes;
  }

  // attend une opération WinRT sans System.Runtime.WindowsRuntime (pas de SDK Windows requis)
  static T Fin<T>(Windows.Foundation.IAsyncOperation<T> op) {
    while (op.Status == Windows.Foundation.AsyncStatus.Started) Thread.Sleep(2);
    if (op.Status != Windows.Foundation.AsyncStatus.Completed) throw new Exception("OCR : " + (op.ErrorCode != null ? op.ErrorCode.Message : op.Status.ToString()));
    return op.GetResults();
  }

  // Ce qui est écrit au point visé, ou juste dessous pour une icône : seulement ces mots-là, pas ceux des boutons d'à côté.
  static string Mot(int x, int y) {
    string mieux = ""; double court = 1e9;
    foreach (var l in Ocr(Math.Max(0, x - 280), Math.Max(0, y - 32), 560, 96)) for (int i = 0, k; i < l.Mots.Count; i = k) {
      int[] b = l.Boites[i]; int g = b[0], h = b[1], d = b[0] + b[2], bas = b[1] + b[3]; string t = l.Mots[i];
      for (k = i + 1; k < l.Mots.Count && l.Boites[k][0] - d < Math.Max(12, (bas - h) * 0.9); k++) { b = l.Boites[k]; t += " " + l.Mots[k]; d = b[0] + b[2]; h = Math.Min(h, b[1]); bas = Math.Max(bas, b[1] + b[3]); }
      double dx = x < g ? g - x : x > d ? x - d : 0, dy = y < h ? h - y : y > bas ? (y - bas) * 1.8 : 0;
      if (dx > 130 || dx + dy >= court) continue;
      court = dx + dy; mieux = t;
    }
    return System.Text.RegularExpressions.Regex.Replace(mieux, @"^(?:[QOPp0©®•·] )+(?=\p{Lu}\p{Ll})", "");   // la loupe et les petites icônes lues comme des lettres
  }

  // Réutiliser uniquement la hauteur du libellé. La bande reste dans la
  // fenêtre active et s'étend sur toute sa largeur pour lire la valeur.
  internal static int[] Bande(int[] z, int ligne, int hauteur) {
    if (hauteur < 1 || hauteur > 160 || ligne < z[1] || ligne >= z[1] + z[3]) return z;
    int marge = Math.Max(48, 2 * hauteur);
    int haut = Math.Max(z[1], ligne - marge);
    int bas = Math.Min(z[1] + z[3], ligne + hauteur + marge);
    if ((bas - haut) * 2 >= z[3]) return z;
    return new [] { z[0], haut, z[2], bas - haut };
  }

  static string CadreLecture(int[] zone) {
    var fenetre = GetForegroundWindow();
    uint pid; GetWindowThreadProcessId(fenetre, out pid);
    RECT r;
    if (fenetre == IntPtr.Zero || !GetWindowRect(fenetre, out r) || r.R - r.L < 20 || r.B - r.T < 20 ||
        zone[0] < r.L || zone[1] < r.T || zone[0]+zone[2] > r.R || zone[1]+zone[3] > r.B)
      throw new Exception("Fenêtre active illisible");
    return Convert.ToBase64String(Encoding.UTF8.GetBytes(fenetre + "|" + pid + "|" + String.Join(",", zone) + "|" + Titre()));
  }

  static string OcrRepere(string[] a) {
    var z = ZoneFenetre();
    var cle = CadreLecture(z);
    if (a.Length == 3 && a[1] == "verifier" && a[2] != cle)
      throw new Exception("Fenêtre différente pendant la relecture");
    var cible = a.Length == 4 && a[1] == cle ? Bande(z,I(a[2]),I(a[3])) : z;
    var lu = OcrJson(new [] { "ocr", cible[0].ToString(), cible[1].ToString(), cible[2].ToString(), cible[3].ToString() });
    if (cle != CadreLecture(ZoneFenetre())) throw new Exception("La fenêtre a changé pendant la lecture");
    return lu + ",\"cadreLecture\":" + J(cle) + ",\"bande\":" + (Object.ReferenceEquals(z,cible) ? "false" : "true");
  }

  static string OcrJson(string[] a) {
    int[] z = a.Length >= 5 ? new int[] { I(a[1]), I(a[2]), Math.Max(8, I(a[3])), Math.Max(8, I(a[4])) } : ZoneFenetre();
    var chrono = Stopwatch.StartNew();
    var lignes = Ocr(z[0], z[1], z[2], z[3]);
    var b = new StringBuilder(",\"lignes\":[");
    for (int i = 0; i < lignes.Count; i++) {
      var l = lignes[i]; var p = l.Boites[0]; var d = l.Boites[l.Boites.Count - 1];
      if (i > 0) b.Append(',');
      b.Append('[').Append(J(l.Texte)).Append(',').Append(p[0]).Append(',').Append(p[1]).Append(',').Append(d[0] + d[2] - p[0]).Append(',').Append(Math.Max(p[3], d[3])).Append(']');
    }
    return b.Append("],\"zone\":[").Append(z[0]).Append(',').Append(z[1]).Append(',').Append(z[2]).Append(',').Append(z[3]).Append("],\"ms\":").Append(chrono.ElapsedMilliseconds).ToString();
  }

  // cherche un texte : titre de la fenêtre active, éléments UI Automation, puis texte lu à l'écran (ocr : 0 jamais, 1 toujours, auto si peu d'éléments)
  class Trouve { public string Ou = "", Nom = "", Type = ""; public int X = -1, Y = -1; }
  static Trouve Chercher(string texte, string ocr, bool frais, bool toutesFenetres, bool avecTitre = true) {
    string q = Simple(texte);
    if (q.Length == 0) return null;
    if (avecTitre && Simple(Titre()).Contains(q)) return new Trouve { Ou = "titre", Nom = Titre() };
    if (toutesFenetres) foreach (var f in Fenetres()) if (Simple(f.Value).Contains(q)) return new Trouve { Ou = "fenetre", Nom = f.Value };
    int total; List<Elt> l;
    try { l = ListeElements(frais, out total); } catch { l = new List<Elt>(); }
    Elt meilleur = null; int score = 0;
    foreach (var e in l) {
      string n = Simple(e.Nom);
      int s = n == q ? 4 : n.StartsWith(q) ? 3 : n.Contains(q) ? 2 : Simple(e.Val).Contains(q) ? 1 : 0;
      if (s > score) { score = s; meilleur = e; }
    }
    if (meilleur != null) return new Trouve { Ou = "element", Nom = meilleur.Nom, Type = meilleur.Type, X = meilleur.X, Y = meilleur.Y };
    if (ocr == "1" || (ocr == "auto" && l.Count < 8)) {
      var z = ZoneFenetre();
      foreach (var li in Ocr(z[0], z[1], z[2], z[3])) {
        if (!Simple(li.Texte).Contains(q)) continue;
        // mots qui forment le texte cherché : la boîte réunit ces mots
        for (int i = 0; i < li.Mots.Count; i++) {
          string s = "";
          for (int j = i; j < li.Mots.Count; j++) {
            s += (j > i ? " " : "") + Simple(li.Mots[j]);
            if (s.Contains(q)) {
              int x1 = li.Boites[i][0], y1 = li.Boites[i][1], x2 = li.Boites[j][0] + li.Boites[j][2], y2 = y1;
              for (int k = i; k <= j; k++) y2 = Math.Max(y2, li.Boites[k][1] + li.Boites[k][3]);
              return new Trouve { Ou = "texte", Nom = li.Texte, Type = "texte", X = (x1 + x2) / 2, Y = (y1 + y2) / 2 };
            }
            if (s.Length > q.Length + 40) break;
          }
        }
        var b0 = li.Boites[0];
        return new Trouve { Ou = "texte", Nom = li.Texte, Type = "texte", X = b0[0] + b0[2] / 2, Y = b0[1] + b0[3] / 2 };
      }
    }
    return null;
  }
  static string TrouveJson(Trouve t) {
    if (t == null) return ",\"trouve\":false";
    return ",\"trouve\":true,\"ou\":" + J(t.Ou) + ",\"nom\":" + J(t.Nom.Length > 120 ? t.Nom.Substring(0, 119) + "…" : t.Nom) + ",\"type\":" + J(t.Type) + ",\"x\":" + t.X + ",\"y\":" + t.Y;
  }
  // present <b64 texte> [ocr 0|1|auto] [sans-titre 0|1]  (sans-titre : pour cliquer, un titre de fenêtre ne compte pas)
  static string Present(string[] a) {
    return TrouveJson(Chercher(Encoding.UTF8.GetString(Convert.FromBase64String(a[1])), a.Length > 2 ? a[2] : "auto", true, false, !(a.Length > 3 && a[3] == "1")));
  }
  // attendre-que <b64 texte> <maxMs> <absent 0|1> [ocr] : sonde toutes les 120 ms (OCR au plus toutes les 700 ms) ; Échap annule
  static string AttendreQue(string[] a) {
    string texte = Encoding.UTF8.GetString(Convert.FromBase64String(a[1]));
    int max = Math.Min(600000, I(a[2])); bool absent = a.Length > 3 && a[3] == "1"; string ocr = a.Length > 4 ? a[4] : "auto";
    var chrono = Stopwatch.StartNew(); long dernierOcr = -10000;
    GetAsyncKeyState(0x1B); long debut = Tour.T;
    for (;;) {
      bool avecOcr = chrono.ElapsedMilliseconds - dernierOcr >= 700;
      var t = Chercher(texte, avecOcr ? ocr : "0", true, false);
      if (avecOcr && ocr != "0") dernierOcr = chrono.ElapsedMilliseconds;
      if ((t != null) != absent) return TrouveJson(t) + ",\"ms\":" + chrono.ElapsedMilliseconds;
      if (Tour.Arrete(debut) || (!Tour.Tenu && (GetAsyncKeyState(0x1B) & 1) != 0)) throw new Exception("attente annulée : l’utilisateur a appuyé sur Échap");
      if (chrono.ElapsedMilliseconds > max) return (absent ? ",\"trouve\":true" : ",\"trouve\":false") + ",\"expire\":true,\"ms\":" + chrono.ElapsedMilliseconds;
      Thread.Sleep(120);
    }
  }

  // ───────── guetteur : pour Bash run_in_background (Claude est réveillé quand le texte apparaît) ─────────
  //   guetter.exe "texte" [--max 600] [--absent] [--ocr]   cherche dans les titres de TOUTES les fenêtres, les éléments et le texte à l'écran
  static int Guetter(string[] a) {
    string texte = null; int max = 600; bool absent = false; string ocr = "auto";
    for (int i = 0; i < a.Length; i++) {
      if (a[i] == "--max" && i + 1 < a.Length) max = I(a[++i]);
      else if (a[i] == "--absent") absent = true;
      else if (a[i] == "--ocr") ocr = "1";
      else if (a[i] == "--sans-ocr") ocr = "0";
      else if (texte == null) texte = a[i];
    }
    if (string.IsNullOrEmpty(texte)) { Console.WriteLine("usage : guetter.exe \"texte\" [--max s] [--absent] [--ocr|--sans-ocr]"); return 2; }
    var chrono = Stopwatch.StartNew(); long dernierOcr = -10000;
    for (;;) {
      Trouve t = null;
      try {
        bool avecOcr = chrono.ElapsedMilliseconds - dernierOcr >= 2000;
        t = Chercher(texte, avecOcr ? ocr : "0", true, true);
        if (avecOcr) dernierOcr = chrono.ElapsedMilliseconds;
      } catch { }
      if ((t != null) != absent) {
        Console.WriteLine(absent ? "DISPARU « " + texte + " » après " + chrono.ElapsedMilliseconds / 1000 + " s. Fenêtre active : « " + Titre() + " »"
          : "TROUVÉ « " + texte + " » après " + chrono.ElapsedMilliseconds / 1000 + " s (" + t.Ou + " « " + t.Nom + " »). Fenêtre active : « " + Titre() + " »");
        return 0;
      }
      if (chrono.ElapsedMilliseconds > max * 1000L) { Console.WriteLine("ABANDON après " + max + " s : « " + texte + " » " + (absent ? "toujours là" : "jamais vu") + ". Fenêtre active : « " + Titre() + " »"); return 1; }
      Thread.Sleep(500);
    }
  }

  // ───────── souris ─────────
  static void Boutons(string bouton, out uint bas, out uint haut) {
    if (bouton == "droit") { bas = 0x0008; haut = 0x0010; }
    else if (bouton == "milieu") { bas = 0x0020; haut = 0x0040; }
    else { bas = 0x0002; haut = 0x0004; }
  }
  static void Aller(int x, int y) { Tour.VersY = y; Tour.VersX = x; SetCursorPos(x, y); }
  static void Clic(int x, int y, string bouton, int fois) {
    uint bas, haut; Boutons(bouton, out bas, out haut);
    Aller(x, y); Thread.Sleep(10);
    for (int i = 0; i < fois; i++) {
      if (i > 0) Thread.Sleep(40);
      mouse_event(bas, 0, 0, 0, Tour.Extra); Thread.Sleep(10);
      mouse_event(haut, 0, 0, 0, Tour.Extra);
    }
  }
  static void Glisser(int x1, int y1, int x2, int y2) {
    Aller(x1, y1); Thread.Sleep(50);
    mouse_event(0x0002, 0, 0, 0, Tour.Extra); Thread.Sleep(70);
    for (int i = 1; i <= 20; i++) { Aller(x1 + (x2 - x1) * i / 20, y1 + (y2 - y1) * i / 20); Thread.Sleep(12); }
    Thread.Sleep(70);
    mouse_event(0x0004, 0, 0, 0, Tour.Extra);
  }
  static void Molette(int x, int y, int crans, bool horizontal) {
    Aller(x, y); Thread.Sleep(30);
    mouse_event(horizontal ? 0x1000u : 0x0800u, 0, 0, crans * 120, Tour.Extra);
  }

  // ───────── clavier ─────────
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScanW(char c);

  // Tout le texte part d'un bloc, rien n'est étalé lettre par lettre. Dans un champ de texte : caractères Unicode (insensibles à la
  // disposition et à Verr. maj). Ailleurs (Blender, jeux, qui ignorent l'Unicode injecté) : les vraies touches, d'un bloc aussi.
  // Trois façons d'écrire, de la plus sûre à la plus générale : 1. champ Windows classique (Bloc-notes, « Enregistrer sous », Exécuter…) : le texte est posé d'un coup
  // dans le champ ; 2. champ d'un navigateur ou d'une appli Electron : toutes les lettres d'un bloc ; 3. ailleurs (jeux, Blender, WPF…) : vraies touches.
  static void Texte(string s) { if (!Poser(s, 0, -1, -1)) Frappe(s, Web() && DansUnChamp()); }
  static bool DansUnChamp() {
    bool champ = false;
    var t = System.Threading.Tasks.Task.Run(() => { var ty = AutomationElement.FocusedElement.Current.ControlType; champ = ty == ControlType.Edit || ty == ControlType.Document || ty == ControlType.ComboBox; });
    try { t.Wait(150); } catch { }
    return champ;
  }
  static string Classe(IntPtr h) { var sb = new StringBuilder(128); GetClassNameW(h, sb, 128); return sb.ToString(); }
  static bool Web() { string k = Classe(GetForegroundWindow()); return k.StartsWith("Chrome_WidgetWin") || k == "MozillaWindowClass"; }
  [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO { public int cbSize, flags; public IntPtr active, focus, capture, menu, deplace, curseur; public int g, h, d, b; }
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint fil, ref GUITHREADINFO i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, string l, uint f, uint ms, out IntPtr r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint ms, out IntPtr r);
  // sel : 0 = au curseur, 1 = à la place de tout, 2 = à la fin. x,y (ou -1) : le champ visé doit contenir ce point, sinon le clic n'a pas encore pris
  static bool Poser(string s, int sel, int x, int y) {
    var g = new GUITHREADINFO(); g.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO)); IntPtr r;
    if (s == "" || !GetGUIThreadInfo(0, ref g) || g.focus == IntPtr.Zero) return false;
    string k = Classe(g.focus).ToLowerInvariant(); long style = GetWindowLong(g.focus, -16).ToInt64();
    if (!(k == "edit" || k.StartsWith("richedit") || k.Contains(".edit.") || k.Contains(".richedit")) || (style & 0x0800) != 0) return false;   // 0x0800 : lecture seule
    if (x >= 0) { RECT c; if (!GetWindowRect(g.focus, out c) || x < c.L || x >= c.R || y < c.T || y >= c.B) return false; }
    s = s.Replace("\r", ""); bool plusieurs = (style & 0x0004) != 0; string corps, suite;
    if (plusieurs) { corps = s.TrimEnd('\n'); suite = s.Substring(corps.Length); }                                    // retours à la fin = touche Entrée
    else { int n = s.IndexOfAny(new[] { '\n', '\t' }); corps = n < 0 ? s : s.Substring(0, n); suite = n < 0 ? "" : s.Substring(n); }
    if (sel == 1 && SendMessageTimeoutW(g.focus, 0x00B1, IntPtr.Zero, new IntPtr(-1), 2, 2000, out r) == IntPtr.Zero) return false;
    if (sel == 2) { if (SendMessageTimeoutW(g.focus, 0x000E, IntPtr.Zero, IntPtr.Zero, 2, 2000, out r) == IntPtr.Zero) return false; SendMessageTimeoutW(g.focus, 0x00B1, r, r, 2, 2000, out r); }
    if (corps != "" && SendMessageTimeoutW(g.focus, 0x00C2, new IntPtr(1), corps.Replace("\n", "\r\n"), 2, 3000, out r) == IntPtr.Zero) return false;
    for (int i = 0; i < suite.Length; i++) {
      if (suite[i] == '\n' || suite[i] == '\t') { Combo(new int[] { suite[i] == '\n' ? 0x0D : 0x09 }); Thread.Sleep(40); }
      else { Texte(suite.Substring(i)); break; }                                                                       // le curseur a changé de champ
    }
    return true;
  }
  static INPUT Touche(int vk, uint drapeaux) { var i = new INPUT(); i.type = 1; i.ki.wVk = (ushort)vk; i.ki.wScan = (ushort)MapVirtualKey((uint)vk, 0); i.ki.dwFlags = drapeaux; i.ki.dwExtraInfo = Tour.ExtraP; return i; }
  static void Partir(List<INPUT> l) { if (l.Count > 0) SendInput((uint)l.Count, l.ToArray(), Marshal.SizeOf(typeof(INPUT))); l.Clear(); }
  [DllImport("user32.dll")] static extern int ToUnicodeEx(uint vk, uint scan, byte[] etat, [Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int n, uint f, IntPtr disposition);
  [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint fil);
  // touche morte (^ et ¨, mais aussi ~ et ` avec AltGr) : elle attendrait la lettre d'après (« ~a » donnerait « ã », « ~ » suivi d'une espace la perdrait)
  static bool Morte(short k) {
    var e = new byte[256]; int m = (k >> 8) & 0xFF;
    if ((m & 1) != 0) e[0x10] = 0x80; if ((m & 2) != 0) e[0x11] = 0x80; if ((m & 4) != 0) e[0x12] = 0x80;
    uint vk = (uint)(k & 0xFF); return ToUnicodeEx(vk, MapVirtualKey(vk, 0), e, new StringBuilder(8), 8, 4, GetKeyboardLayout(0)) < 0;   // 4 : ne dérange pas l'état du clavier
  }
  static void Frappe(string s, bool unicode) {
    var l = new List<INPUT>(); bool maj = !unicode && (GetKeyState(0x14) & 1) != 0;
    if (maj) Combo(new int[] { 0x14 });                                          // Verr. maj inverserait les lettres : coupé le temps d'écrire
    foreach (char c in s) {
      if (c == '\r') continue;
      if (c == '\n' || c == '\t') { Partir(l); Combo(new int[] { c == '\n' ? 0x0D : 0x09 }); continue; }
      short k = unicode ? (short)-1 : VkKeyScanW(c);
      if (k != -1 && !Morte(k)) {
        int mods = (k >> 8) & 0xFF; var m = new List<int>();
        if ((mods & 2) != 0) m.Add(0x11); if ((mods & 4) != 0) m.Add(0x12); if ((mods & 1) != 0) m.Add(0x10);   // AltGr = Ctrl+Alt
        foreach (int v in m) l.Add(Touche(v, 0));
        l.Add(Touche(k & 0xFF, 0)); l.Add(Touche(k & 0xFF, 2));
        for (int i = m.Count - 1; i >= 0; i--) l.Add(Touche(m[i], 2));
      } else {
        if (!unicode) { Partir(l); Thread.Sleep(8); }                            // hors navigateur, une lettre absente du clavier part seule : en rafale, certaines applis répètent la dernière
        for (int i = 0; i < 2; i++) { var u = new INPUT(); u.type = 1; u.ki.wScan = c; u.ki.dwFlags = i == 0 ? 0x0004u : 0x0006u; u.ki.dwExtraInfo = Tour.ExtraP; l.Add(u); }
        if (!unicode) { Partir(l); Thread.Sleep(12); }
      }
      if (l.Count > 1000) { Partir(l); Thread.Sleep(5); }   // très long texte : la file de Windows a une taille limite
    }
    Partir(l); if (maj) Combo(new int[] { 0x14 });
  }
  static uint Etendue(int vk) { return ((vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x5D) ? 1u : 0u; }
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  static void Combo(int[] vks) {
    foreach (int v in vks) { keybd_event((byte)v, (byte)MapVirtualKey((uint)v, 0), Etendue(v), Tour.Extra); Thread.Sleep(8); }
    for (int i = vks.Length - 1; i >= 0; i--) { keybd_event((byte)vks[i], (byte)MapVirtualKey((uint)vks[i], 0), Etendue(vks[i]) | 2, Tour.Extra); Thread.Sleep(6); }
  }
}
