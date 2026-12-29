// Écoute « Hey Claude » avec la reconnaissance vocale de Windows, sur ce PC. Écrit « APPEL » quand il l'entend,
// « APPEL fichier.wav » quand la demande est dite d'un trait (« Hey Claude, ouvre YouTube ») : le son est gardé pour la suite.
// appel.exe <pid de Hey Claude>          écoute le micro, s'arrête avec Hey Claude
// appel.exe --wav fichier.wav            essai sur un enregistrement
using System; using System.Diagnostics; using System.Globalization; using System.IO; using System.Speech.Recognition; using System.Threading;

static class Appel {
  const float SUR = 0.5f;   // 32 appels sur 32 entendus (quatre voix), aucun faux sur 76 phrases ; « Et Claude… » se dit pareil, il passe
  static readonly string[] Phrases = { "hé claude", "hey claude", "eh claude", "ok claude", "dis claude" };
  // ce qui y ressemble sans l'être : reconnu à part, donc ignoré
  static readonly string[] Leurres = { "claude", "les claude", "c'est claude", "avec claude", "de claude", "est close", "éclaire", "et l'autre", "aide", "et clos", "des clous", "éclore", "exclu", "il est clos", "hé", "ok", "dis donc", "écoute", "et alors", "ah d'accord" };

  static int Main(string[] a) {
    bool essai = a.Length > 1 && a[0] == "--wav";
    var fr = new CultureInfo("fr-FR");
    using (var m = new SpeechRecognitionEngine(fr)) {
      m.LoadGrammar(new Grammar(new GrammarBuilder(new Choices(Phrases)) { Culture = fr }) { Name = "appel" });
      var suite = new GrammarBuilder(new Choices(Phrases)) { Culture = fr }; suite.AppendDictation();
      m.LoadGrammar(new Grammar(suite) { Name = "suite" });
      m.LoadGrammar(new Grammar(new GrammarBuilder(new Choices(Leurres)) { Culture = fr }) { Name = "leurre" });
      m.LoadGrammar(new DictationGrammar { Name = "reste", Weight = 0.6f });
      m.EndSilenceTimeout = TimeSpan.FromMilliseconds(250); m.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(550);
      m.SpeechRecognized += (s, e) => {
        bool suivi = e.Result.Grammar.Name == "suite", oui = (suivi || e.Result.Grammar.Name == "appel") && e.Result.Confidence >= SUR;
        if (oui && !essai) { string f = ""; if (suivi) try { f = Path.Combine(Path.GetTempPath(), "hey-claude-appel-" + DateTime.Now.Ticks + ".wav"); using (var s2 = File.Create(f)) e.Result.Audio.WriteToWaveStream(s2); } catch { f = ""; } Dire(("APPEL " + f).Trim()); }
        else if (essai) Dire((oui ? suivi ? "APPEL+ " : "APPEL " : "non ") + e.Result.Confidence.ToString("0.00", CultureInfo.InvariantCulture) + " " + e.Result.Text);
      };
      if (essai) { m.SetInputToWaveFile(a[1]); while (true) { RecognitionResult r; try { r = m.Recognize(); } catch (InvalidOperationException) { break; } if (r == null) break; } return 0; }
      Process parent = null; try { if (a.Length > 0) parent = Process.GetProcessById(int.Parse(a[0])); } catch { return 0; }
      bool dit = false;
      while (true) {
        try { m.SetInputToDefaultAudioDevice(); break; }
        catch (Exception) { if (!dit) { Dire("pas de micro, j'attends"); dit = true; } }
        if (parent != null && parent.WaitForExit(8000)) return 0;
      }
      m.RecognizeAsync(RecognizeMode.Multiple); Dire("prêt");
      if (parent != null) parent.WaitForExit(); else Thread.Sleep(Timeout.Infinite);
    }
    return 0;
  }
  static void Dire(string t) { var b = new System.Text.UTF8Encoding(false).GetBytes(t + "\n"); var o = Console.OpenStandardOutput(); o.Write(b, 0, b.Length); o.Flush(); }
}
