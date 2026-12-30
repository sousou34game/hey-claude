// À qui est la souris ? Un seul Claude à la fois s'en sert, toutes conversations confondues ; les autres attendent leur tour.
// Pendant la durée d'un geste (quelques centièmes de seconde, 2,5 s au plus), la souris et le clavier de l'utilisateur sont retenus :
// un clic de travers ou une lettre tapée au même moment enverrait le geste ailleurs. Échap, lui, passe toujours : il annule tout.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class Tour {
  delegate IntPtr Proc(int n, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Proc fn, IntPtr mod, uint fil);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int n, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m, IntPtr h, uint a, uint b, uint f);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint fil, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string n);
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; }

  // nos gestes portent cette signature : sur un PC à distance, ceux de l'utilisateur arrivent parfois marqués « simulés », comme les nôtres
  const long SIGNE = 0x48434C44; public static readonly UIntPtr Extra = new UIntPtr(SIGNE); public static readonly IntPtr ExtraP = new IntPtr(SIGNE);
  public const int REPOS = 20000, REPOS_TACHE = 120000;      // sans rien faire, la souris est rendue après ce temps-là
  const int RETENUE = 2500;

  static readonly object cle = new object();
  static FileStream verrou; static bool tache; static long pris, vu, retient, stop; static int enCours;
  public static bool Serveur;                                  // un pilote lancé pour une seule action ne reste pas assez longtemps pour écouter le clavier
  public static int VersX = int.MinValue, VersY;

  static readonly Stopwatch montre = Stopwatch.StartNew();
  public static long T { get { return montre.ElapsedMilliseconds + 1; } }
  static string Dossier { get { return Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName); } }

  // le verrou est un fichier ouvert pour soi seul : si ce programme meurt, Windows le libère aussitôt
  public static bool Prendre(int maxMs, int quoi, out long depuis) {
    long debut = T; depuis = 0;
    for (;;) {
      lock (cle) {
        if (verrou == null) {
          try { verrou = new FileStream(Path.Combine(Dossier, "souris.verrou"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); pris = T; tache = false; if (Serveur) Ecouter(); }
          catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
        if (verrou != null) { vu = T; if (quoi >= 0) tache = quoi == 1; depuis = T - pris; return true; }
      }
      if (T - debut >= maxMs) return false;
      Thread.Sleep(60);
    }
  }
  public static void Rendre() { lock (cle) { if (verrou == null) return; try { verrou.Dispose(); } catch { } verrou = null; tache = false; retient = 0; Cesser(); } }
  public static bool Tenu { get { return verrou != null; } }
  // compte les demandes en cours : tant qu'il y en a une, la souris n'est pas rendue
  public static void Entrer() { Interlocked.Increment(ref enCours); Volatile.Write(ref vu, T); }
  public static void Sortir() { Interlocked.Decrement(ref enCours); Volatile.Write(ref vu, T); }
  public static void Menage() {
    if (!Tenu) return;
    long s = Volatile.Read(ref stop);
    if (s > pris && T - s > 700) Rendre();
    else if (Volatile.Read(ref enCours) <= 0 && T - Volatile.Read(ref vu) > (tache ? REPOS_TACHE : REPOS)) Rendre();
  }

  // ───── le temps d'un geste ─────
  public static void Debut() {
    if (!Serveur) return;
    // un bouton ou Ctrl/Maj/Alt encore enfoncé par l'utilisateur changerait le geste : on lui laisse un instant pour lâcher
    for (int i = 0; i < 30 && Enfonce(); i++) Thread.Sleep(10);
    Volatile.Write(ref retient, T + RETENUE);
  }
  public static void Fin() { Volatile.Write(ref retient, 0); VersX = int.MinValue; }
  static bool Enfonce() { foreach (int v in new[] { 1, 2, 0x10, 0x11, 0x12, 0x5B, 0x5C }) if ((GetAsyncKeyState(v) & 0x8000) != 0) return true; return false; }
  static bool Retient { get { return T < Volatile.Read(ref retient); } }

  // ───── Échap ─────
  public static bool Arrete(long depuis) { return Volatile.Read(ref stop) >= depuis; }
  public static bool Dormir(int ms) { long d = T, r; while ((r = d + ms - T) > 0) { if (Arrete(d)) return false; Thread.Sleep((int)Math.Min(40, r)); } return true; }
  static void Stop() {
    long avant = Volatile.Read(ref stop); if (avant > 0 && T - avant < 700) return;      // touche gardée enfoncée
    Volatile.Write(ref stop, T); Volatile.Write(ref retient, 0);
    string t = ((long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds).ToString();
    ThreadPool.QueueUserWorkItem(delegate { for (int i = 0; i < 5; i++) try { File.WriteAllText(Path.Combine(Dossier, "stop.txt"), t); return; } catch { Thread.Sleep(15); } });
  }

  // ───── écoute de la souris et du clavier, seulement tant qu'on a la souris ─────
  sealed class Ecoute { public uint Fil; public readonly ManualResetEvent Prete = new ManualResetEvent(false); }
  static Ecoute ecoute; static readonly Proc procS = Souris, procC = Clavier;
  static void Ecouter() {
    var e = ecoute = new Ecoute();
    var th = new Thread(() => {
      MSG m; PeekMessage(out m, IntPtr.Zero, 0, 0, 0); e.Fil = GetCurrentThreadId();
      IntPtr mod = GetModuleHandle(null), s = SetWindowsHookEx(14, procS, mod, 0), c = SetWindowsHookEx(13, procC, mod, 0);
      e.Prete.Set();
      while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
      if (s != IntPtr.Zero) UnhookWindowsHookEx(s); if (c != IntPtr.Zero) UnhookWindowsHookEx(c);
    });
    th.IsBackground = true; th.Priority = ThreadPriority.Highest; th.Start(); e.Prete.WaitOne(500);
  }
  static void Cesser() { var e = ecoute; ecoute = null; if (e != null && e.Prete.WaitOne(500)) PostThreadMessage(e.Fil, 0x0012, IntPtr.Zero, IntPtr.Zero); }

  static IntPtr Souris(int n, IntPtr w, IntPtr l) {
    if (n >= 0 && Retient && Marshal.ReadInt64(l, 24) != SIGNE) {
      int m = (int)w; bool lache = m == 0x202 || m == 0x205 || m == 0x208 || m == 0x20C;
      if (!lache && !(m == 0x200 && Marshal.ReadInt32(l) == VersX && Marshal.ReadInt32(l, 4) == VersY)) return new IntPtr(1);
    }
    return CallNextHookEx(IntPtr.Zero, n, w, l);
  }
  static IntPtr Clavier(int n, IntPtr w, IntPtr l) {
    if (n >= 0 && ((int)w == 0x100 || (int)w == 0x104) && Marshal.ReadInt64(l, 16) != SIGNE) {
      if (Marshal.ReadInt32(l) == 0x1B) { Stop(); return new IntPtr(1); }                 // il annule Claude, sans fermer en plus ce qui est à l'écran
      if (Retient) return new IntPtr(1);
    }
    return CallNextHookEx(IntPtr.Zero, n, w, l);
  }
}
