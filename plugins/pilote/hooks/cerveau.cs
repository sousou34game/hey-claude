// Petits Claude à part, gardés ouverts par le serveur du pilote : c'est eux qui décident des gestes de l'outil « faire ».
// Aucun outil, aucun plugin, réponses de quelques mots : ~1 s par tour au lieu de 4 dans la conversation principale.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

public sealed class Cerveau {
  [StructLayout(LayoutKind.Sequential)] struct PBI { public IntPtr a, b, c, d, pid, parent; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int classe, ref PBI i, int taille, out int lu);

  static readonly Dictionary<string, Cerveau> fils = new Dictionary<string, Cerveau>();
  static Cerveau reserve;                                    // déjà lancé, encore vierge : la demande suivante part sans attendre le démarrage
  static readonly JavaScriptSerializer Js = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 200 };

  readonly Process p; readonly string cle; DateTime vu = DateTime.Now; readonly object verrou = new object();

  // le claude.exe qui a lancé ce serveur, sinon les emplacements habituels
  static string exe;
  static string Exe() {
    if (exe != null) return exe;
    try {
      var i = new PBI(); int n;
      if (NtQueryInformationProcess(Process.GetCurrentProcess().Handle, 0, ref i, Marshal.SizeOf(i), out n) == 0) {
        string f = Process.GetProcessById(i.parent.ToInt32()).MainModule.FileName;
        if (Path.GetFileName(f).ToLowerInvariant() == "claude.exe") return exe = f;
      }
    } catch { }
    string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    var l = new List<string> { Path.Combine(home, ".local\\bin\\claude.exe") };
    foreach (string e in new[] { ".vscode\\extensions", ".cursor\\extensions" }) {
      string d = Path.Combine(home, e);
      if (Directory.Exists(d)) l.AddRange(Directory.GetDirectories(d, "anthropic.claude-code-*").Select(x => Path.Combine(x, "resources\\native-binary\\claude.exe")).Where(File.Exists).OrderByDescending(x => File.GetLastWriteTime(x)));
    }
    foreach (string f in l) if (File.Exists(f)) return exe = f;
    throw new Exception("claude.exe introuvable");
  }

  Cerveau(string modele, string effort, string systeme, string cle) {
    this.cle = cle;
    string vide = Path.Combine(Path.GetTempPath(), "claude-pilote-vide"); Directory.CreateDirectory(vide);
    var i = new ProcessStartInfo(Exe(), "-p --input-format stream-json --output-format stream-json --verbose --model " + modele + " --effort " + effort
      + " --system-prompt \"" + systeme.Replace("\\", "/").Replace("\"", "\\\"") + "\" --strict-mcp-config --mcp-config \"{\\\"mcpServers\\\":{}}\" --tools \"\" --setting-sources \"\" --no-session-persistence") {
      UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, WorkingDirectory = vide };
    foreach (string k in i.EnvironmentVariables.Keys.Cast<string>().ToList())   // ce Claude ne doit pas se croire dans la session principale
      if (k.StartsWith("claude", StringComparison.OrdinalIgnoreCase) && k.ToLowerInvariant() != "claude_config_dir" && k.ToLowerInvariant() != "claude_code_oauth_token" && k.ToLowerInvariant() != "claude_code_git_bash_path") i.EnvironmentVariables.Remove(k);
    p = Process.Start(i);
    p.ErrorDataReceived += delegate { }; p.BeginErrorReadLine();
  }
  bool Vivant { get { try { return !p.HasExited; } catch { return false; } } }
  void Fermer() { try { p.Kill(); } catch { } try { p.Dispose(); } catch { } }

  static string Jpeg(string f) {
    if (f.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase)) return Convert.ToBase64String(File.ReadAllBytes(f));
    using (var im = Image.FromFile(f)) using (var ms = new MemoryStream()) { EcrireJpeg(im, ms); return Convert.ToBase64String(ms.ToArray()); }
  }
  public static void EcrireJpeg(Image im, Stream s) {
    var c = ImageCodecInfo.GetImageEncoders().First(x => x.MimeType == "image/jpeg");
    using (var q = new EncoderParameters(1)) { q.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 88L); im.Save(s, c, q); }
  }

  // L'état appartient à un seul processus Claude. Une image omise est
  // toujours suivie d'un renvoi. Rien n'est partagé avec le conseiller.
  internal sealed class DerniereVue {
    string jpeg, cadre; long date;
    public bool Identique(string image, string zone, long maintenant) {
      return !String.IsNullOrEmpty(zone) && !String.IsNullOrEmpty(image) && zone == cadre &&
        maintenant >= date && maintenant - date < 30000 && String.Equals(jpeg, image, StringComparison.Ordinal);
    }
    public void Confirmer(string image, string zone, long maintenant) {
      jpeg = image; cadre = zone; date = maintenant;
    }
  }
  readonly DerniereVue vue = new DerniereVue();
  public sealed class Mesure {
    public long entree, lecture, ecriture, sortie;
    public bool identique, connue;
    public void Lire(Dictionary<string,object> u) {
      if (u == null) return;
      entree = Compte(u,"input_tokens"); lecture = Compte(u,"cache_read_input_tokens");
      ecriture = Compte(u,"cache_creation_input_tokens"); sortie = Compte(u,"output_tokens");
      connue = u.ContainsKey("input_tokens") && u.ContainsKey("output_tokens");
    }
    static long Compte(Dictionary<string,object> u, string k) {
      long v; object x;
      return u.TryGetValue(k,out x) && Int64.TryParse(Convert.ToString(x),out v) && v >= 0 ? v : 0;
    }
  }

  string Dire(string texte, string image, string cadre, int maxMs, out Mesure mesure) {
    lock (verrou) {
      vu = DateTime.Now;
      var blocs = new ArrayList();
      mesure = new Mesure();
      string jpeg = image == null ? null : Jpeg(image);
      long maintenant = Tour.T;
      mesure.identique = vue.Identique(jpeg, cadre, maintenant);
      // En cas d'échec, la tentative suivante doit recevoir l'image entière.
      vue.Confirmer(null, null, maintenant);
      if (mesure.identique) texte = "Image strictement identique au tour précédent. Même repère, réutilise la vue précédente.\n" + texte;
      else if (jpeg != null) blocs.Add(new { type = "image", source = new { type = "base64", media_type = "image/jpeg", data = jpeg } });
      blocs.Add(new { type = "text", text = texte });
      byte[] b = new UTF8Encoding(false).GetBytes(Js.Serialize(new { type = "user", message = new { role = "user", content = blocs } }) + "\n");
      p.StandardInput.BaseStream.Write(b, 0, b.Length); p.StandardInput.BaseStream.Flush();
      var fin = DateTime.Now.AddMilliseconds(maxMs); long debut = Tour.T;
      for (;;) {
        var t = p.StandardOutput.ReadLineAsync();
        while (!t.Wait(60)) {
          if (Tour.Arrete(debut)) { Fermer(); throw new Exception("l'utilisateur a appuyé sur Échap"); }
          if (DateTime.Now > fin) { Fermer(); throw new Exception("pas de réponse en " + maxMs / 1000 + " s"); }
        }
        if (t.Result == null) throw new Exception("Claude s'est arrêté");
        if (!t.Result.Contains("\"type\":\"result\"")) continue;
        var j = Js.Deserialize<Dictionary<string, object>>(t.Result);
        object u; if (j.TryGetValue("usage", out u)) mesure.Lire(u as Dictionary<string,object>);
        object r; string rep = j.TryGetValue("result", out r) ? Convert.ToString(r) : "";
        object er; if (j.TryGetValue("is_error", out er) && er is bool && (bool)er) throw new Exception("Claude : " + (rep.Length > 200 ? rep.Substring(0, 200) : rep));
        if (!mesure.identique && !String.IsNullOrEmpty(rep)) vue.Confirmer(jpeg, cadre, maintenant);
        vu = DateTime.Now; return rep;
      }
    }
  }

  // un fil = une tâche ; le premier appel prend le Claude de réserve s'il convient, puis en prépare un autre
  public static string Penser(string fil, string modele, string effort, string systeme, string texte, string image, string cadre, int maxMs, out Mesure mesure) {
    string cle = modele + "|" + effort + "|" + systeme; Cerveau c;
    lock (fils) {
      if (!fils.TryGetValue(fil, out c) || !c.Vivant) {
        if (reserve != null && reserve.cle == cle && reserve.Vivant) { c = reserve; reserve = null; } else c = new Cerveau(modele, effort, systeme, cle);
        fils[fil] = c;
      }
    }
    return c.Dire(texte, image, cadre, maxMs, out mesure);
  }
  public static void Chauffer(string modele, string effort, string systeme) {
    string cle = modele + "|" + effort + "|" + systeme;
    lock (fils) { if (reserve != null && reserve.cle == cle && reserve.Vivant) { reserve.vu = DateTime.Now; return; } if (reserve != null) reserve.Fermer(); reserve = new Cerveau(modele, effort, systeme, cle); }
  }
  public static void Oublier(string fil) { lock (fils) { Cerveau c; if (fils.TryGetValue(fil, out c)) { fils.Remove(fil); c.Fermer(); } } }
  public static void Menage() {   // rien ne reste ouvert pour rien
    lock (fils) {
      foreach (var k in fils.Where(x => (DateTime.Now - x.Value.vu).TotalMinutes > 5).Select(x => x.Key).ToList()) { fils[k].Fermer(); fils.Remove(k); }
      if (reserve != null && (DateTime.Now - reserve.vu).TotalMinutes > 10) { reserve.Fermer(); reserve = null; }
    }
  }
}
