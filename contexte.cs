// Hey Claude : ce que l'utilisateur regardait au moment du raccourci.
// Sort une ligne JSON : fenêtre au premier plan (titre, programme) + texte sélectionné / fichiers sélectionnés.
// La sélection est lue par un Ctrl+C envoyé à la fenêtre, puis le presse-papiers d'origine est remis tel quel.
// Jamais de Ctrl+C dans un terminal (ça interromprait la commande en cours).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;

static class Contexte {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int v);
  [DllImport("user32.dll")] static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);

  static readonly string[] TERMINAUX = { "windowsterminal", "cmd", "powershell", "pwsh", "conhost", "openconsole", "mintty", "wezterm-gui", "alacritty", "putty", "kitty", "wsl", "bash", "ubuntu" };
  // la Calculatrice et les Paramètres copient leur contenu sans que rien n'ait été sélectionné
  static readonly string[] SANS_SELECTION = { "calculatrice", "calculator", "calculatorapp", "paramètres", "settings", "systemsettings" };
  static readonly string[] MOI = { "hey claude", "electron" };

  [STAThread]
  static void Main(string[] args) {
    var r = new Dictionary<string, object>();
    IntPtr h = GetForegroundWindow();
    var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
    var cl = new StringBuilder(256); GetClassName(h, cl, 256);
    string titre = sb.ToString(), classe = cl.ToString(), prog = "";
    try { uint pid; GetWindowThreadProcessId(h, out pid); prog = Process.GetProcessById((int)pid).ProcessName; } catch { }
    // les applications du Store sont hébergées par Windows : leur vrai nom est le titre de la fenêtre
    if (prog == "ApplicationFrameHost" && titre != "") prog = titre;
    string p = prog.ToLowerInvariant();
    bool bureau = classe == "Progman" || classe == "WorkerW" || classe == "Shell_TrayWnd";
    r["titre"] = bureau ? "" : titre; r["programme"] = bureau ? "" : prog;
    bool copier = args.Length > 0 && args[0] == "--selection" && h != IntPtr.Zero && !bureau
      && Array.IndexOf(TERMINAUX, p) < 0 && Array.IndexOf(SANS_SELECTION, p) < 0 && Array.IndexOf(MOI, p) < 0;
    if (copier) try { Selection(r, p); } catch (Exception e) { r["erreur"] = e.Message; }
    // compilé sans console (pas de fenêtre qui clignote) : on écrit les octets UTF-8 directement sur la sortie
    byte[] octets = Encoding.UTF8.GetBytes(new JavaScriptSerializer { MaxJsonLength = 8 << 20 }.Serialize(r) + "\n");
    using (var o = Console.OpenStandardOutput()) o.Write(octets, 0, octets.Length);
  }

  static void Selection(Dictionary<string, object> r, string prog) {
    // les touches du raccourci (Espace, Maj, Alt, Win) doivent être relâchées, sinon l'appli reçoit Ctrl+Espace+C
    for (int i = 0; i < 25 && ((GetAsyncKeyState(0x20) | GetAsyncKeyState(0x10) | GetAsyncKeyState(0x12) | GetAsyncKeyState(0x5B) | GetAsyncKeyState(0x5C)) & 0x8000) != 0; i++) Thread.Sleep(10);
    // copie du presse-papiers actuel, format par format, pour le remettre ensuite
    DataObject ancien = null; bool vide = true;
    try {
      var cur = Clipboard.GetDataObject();
      if (cur != null) {
        ancien = new DataObject();
        foreach (var f in cur.GetFormats(false)) {
          try { var d = cur.GetData(f, false); if (d != null) { ancien.SetData(f, false, d); vide = false; } } catch { }
        }
      }
    } catch { }
    uint avant = GetClipboardSequenceNumber();
    bool ctrlDejaBas = (GetAsyncKeyState(0x11) & 0x8000) != 0;
    if (!ctrlDejaBas) keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x43, 0, 0, UIntPtr.Zero); keybd_event(0x43, 0, 2, UIntPtr.Zero);
    if (!ctrlDejaBas) keybd_event(0x11, 0, 2, UIntPtr.Zero);
    bool change = false;
    for (int i = 0; i < 22 && !change; i++) { Thread.Sleep(10); change = GetClipboardSequenceNumber() != avant; }
    if (!change) return;
    Thread.Sleep(30); // l'appli finit d'écrire tous ses formats
    try {
      var d = Clipboard.GetDataObject();
      bool ligneVide = false;
      // VS Code copie la ligne entière quand rien n'est sélectionné : ce n'est pas une sélection
      if (d != null && d.GetDataPresent("vscode-editor-data")) {
        try {
          object v = d.GetData("vscode-editor-data");
          string js = v is string ? (string)v : v is System.IO.MemoryStream ? Encoding.UTF8.GetString(((System.IO.MemoryStream)v).ToArray()).TrimEnd('\0') : "";
          ligneVide = js.Contains("\"isFromEmptySelection\":true");
        } catch { }
      }
      if (!ligneVide) {
        if (Clipboard.ContainsFileDropList()) { var l = new List<string>(); foreach (var f in Clipboard.GetFileDropList()) l.Add(f); r["fichiers"] = l; }
        else if (Clipboard.ContainsText()) r["texte"] = Clipboard.GetText();
      }
    } catch { }
    // on remet le presse-papiers comme il était
    for (int i = 0; i < 5; i++) {
      try { if (vide || ancien == null) Clipboard.Clear(); else Clipboard.SetDataObject(ancien, true); break; } catch { Thread.Sleep(30); }
    }
  }
}
