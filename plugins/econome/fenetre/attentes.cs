// La fenêtre des attentes d'econome : hors de VS Code, toujours visible, elle dit dans combien de temps chaque travail est fini.
//   attentes.exe <dossier des attentes> [--image sortie.png]     (compilé avec csc du .NET Framework 4 : C# 5, WPF)
// Chaque conversation y écrit son fichier <session>.txt (hooks/attentes.ts) ; une seule fenêtre les montre tous.
//   VIE <ms> | PROJET <nom>
//   T <id>⇥<etat>⇥<titre>⇥<detail>⇥<debut>⇥<fin estimée, 0 = inconnue>⇥<part faite 0..1, -1 = inconnue>⇥<mesure|estime>⇥<vérifié à>⇥<fin réelle>
//   S <id>⇥<besoin|montrer>⇥<titre>⇥<texte>⇥<heure>
//   TOUR <n>   (change à chaque message de l'utilisateur : ce qui était caché à la main peut revenir)
//   I <id>⇥<heure>⇥<titre>⇥<copie>⇥<fichier d'origine>⇥<sa date>   (les images que Claude a regardées, la plus récente d'abord)
//   FIN   (dernière ligne : fichier entier)
// <dossier>/voile : heure (ms) jusqu'à laquelle la fenêtre s'efface, pendant que Claude regarde et utilise le vrai écran.
// <dossier>/ouverte : le nom du programme ouvert, récrit toutes les 10 s.
// Elle ne prend jamais le clavier, se déplace à la souris, se réduit en pastille, et se ferme seule quand il n'y a plus rien.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using System.Windows.Threading;

class Travail {
  public string Cle, Etat, Titre, Detail, Projet, Genre;
  public long Debut, Fin, Verifie, FinReelle;
  public double Part;
  public bool Sonnerie { get { return Genre == "besoin" || Genre == "montrer"; } }
  public bool Fini { get { return Etat == "fini" || Etat == "echec" || Etat == "arrete"; } }
}

class Capture {
  public string Cle, Titre, Copie, Origine, Projet, Source; public long T, Mtime;
  // le fichier d'origine est plus net que la copie, tant que Claude ne l'a pas récrit
  public string Meilleure() {
    try { if (Origine != "" && File.Exists(Origine) && Math.Abs((File.GetLastWriteTimeUtc(Origine) - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds - Mtime) < 3) return Origine; } catch { }
    return Copie;
  }
  public string Quand() { long s = Outil.Maintenant() - T; return s < 10000 ? "à l’instant" : "il y a " + Outil.Duree(s); }
}

// les images sont lues à part et à la taille affichée : la fenêtre reste légère et ne se fige jamais
static class Images {
  static readonly Dictionary<string, BitmapSource> petites = new Dictionary<string, BitmapSource>();
  public static void Charger(string chemin, int l, int h, bool couvrir, Action<BitmapSource> fini) {
    string cle = chemin + "|" + l + "|" + h; BitmapSource la; if (petites.TryGetValue(cle, out la)) { fini(la); return; }
    var d = Dispatcher.CurrentDispatcher;
    ThreadPool.QueueUserWorkItem(delegate {
      BitmapSource b = null;
      for (int essai = 0; essai < 3 && b == null; essai++) { try { b = Lire(chemin, l, h, couvrir); } catch (IOException) { Thread.Sleep(150); } catch { break; } }
      d.BeginInvoke((Action)delegate { if (b != null && l <= 800) { if (petites.Count > 160) petites.Clear(); petites[cle] = b; } fini(b); });
    });
  }
  static BitmapSource Lire(string chemin, int l, int h, bool couvrir) {
    byte[] o; using (var fs = new FileStream(chemin, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) { o = new byte[fs.Length]; int n = 0, k; while (n < o.Length && (k = fs.Read(o, n, o.Length - n)) > 0) n += k; }
    int w, H; using (var ms = new MemoryStream(o)) { var f = BitmapFrame.Create(ms, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None); w = f.PixelWidth; H = f.PixelHeight; }
    double e = couvrir ? Math.Max(l / (double)w, h / (double)H) : Math.Min(l / (double)w, h / (double)H);
    var b = new BitmapImage(); using (var ms = new MemoryStream(o)) { b.BeginInit(); b.CacheOption = BitmapCacheOption.OnLoad; b.CreateOptions = BitmapCreateOptions.IgnoreColorProfile; b.StreamSource = ms; if (e < 1) b.DecodePixelWidth = Math.Max(1, (int)Math.Round(w * e)); b.EndInit(); } b.Freeze(); return b;
  }
  public static ImageBrush Pinceau(BitmapSource b, Stretch s, bool enHaut = false) { var p = new ImageBrush(b) { Stretch = s, AlignmentY = enHaut ? AlignmentY.Top : AlignmentY.Center }; RenderOptions.SetBitmapScalingMode(p, BitmapScalingMode.HighQuality); p.Freeze(); return p; }
}

// une petite image cliquable
class Vignette : Border {
  public Capture C; readonly Border plus; readonly TextBlock nombre; string pose;
  public Vignette(double l, double h, double r) {
    Width = l; Height = h; CornerRadius = new CornerRadius(r); Background = Outil.Piste; Cursor = Cursors.Hand; BorderThickness = new Thickness(0);
    nombre = new TextBlock { FontSize = 13, FontWeight = FontWeights.SemiBold, Foreground = Outil.Blanc, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    plus = new Border { CornerRadius = new CornerRadius(r), Background = Outil.Pinceau("#99000000"), Child = nombre, Visibility = Visibility.Collapsed }; Child = plus;
    MouseEnter += delegate { BeginAnimation(OpacityProperty, new DoubleAnimation(1, TimeSpan.FromMilliseconds(100))); }; MouseLeave += delegate { Repos(); };
  }
  public double AuRepos = .82;
  public void Repos() { BeginAnimation(OpacityProperty, new DoubleAnimation(AuRepos, TimeSpan.FromMilliseconds(160))); }
  public void Montrer(Capture c, int autres) {
    C = c; ToolTip = c.Titre; nombre.Text = "+" + autres; plus.Visibility = autres > 0 ? Visibility.Visible : Visibility.Collapsed;
    if (pose == c.Copie) return; pose = c.Copie; string vise = pose;
    Images.Charger(c.Copie, (int)(Width * 2), (int)(Height * 2), true, b => { if (pose == vise) Background = b == null ? (Brush)Outil.Piste : Images.Pinceau(b, Stretch.UniformToFill); });
  }
}

// la dernière image regardée, en grand ; la suivante arrive en fondu
class Vedette : Grid {
  const double R = 9; public Capture C; readonly Grid couches = new Grid(); readonly TextBlock titre, quand; readonly Border eclat; bool deja;
  public Vedette(double l, double h) {
    Width = l; Height = h; Cursor = Cursors.Hand; var coin = new CornerRadius(R);
    Children.Add(new Border { CornerRadius = coin, Background = Outil.Pinceau("#FF111113") }); Children.Add(couches);
    var voile = new LinearGradientBrush { StartPoint = new Point(0, 0), EndPoint = new Point(0, 1) }; voile.GradientStops.Add(new GradientStop(Color.FromArgb(0, 0, 0, 0), 0)); voile.GradientStops.Add(new GradientStop(Color.FromArgb(120, 0, 0, 0), .45)); voile.GradientStops.Add(new GradientStop(Color.FromArgb(215, 0, 0, 0), 1)); voile.Freeze();
    Children.Add(new Border { Height = 74, VerticalAlignment = VerticalAlignment.Bottom, CornerRadius = new CornerRadius(0, 0, R, R), Background = voile });
    titre = new TextBlock { FontSize = 12.5, FontWeight = FontWeights.SemiBold, Foreground = Outil.Blanc, TextTrimming = TextTrimming.CharacterEllipsis };
    quand = new TextBlock { FontSize = 11, Foreground = Outil.Pinceau("#FFC9C9CF"), TextTrimming = TextTrimming.CharacterEllipsis, Margin = new Thickness(0, 1, 0, 0) };
    var p = new StackPanel { VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(12, 0, 12, 9) }; p.Children.Add(titre); p.Children.Add(quand); Children.Add(p);
    Children.Add(new Border { CornerRadius = coin, BorderBrush = Outil.Pinceau("#1FFFFFFF"), BorderThickness = new Thickness(1) });
    eclat = new Border { CornerRadius = coin, BorderBrush = Outil.Accent, BorderThickness = new Thickness(2), Opacity = 0, IsHitTestVisible = false }; Children.Add(eclat);
    ToolTip = "Clique pour voir en grand";
  }
  public void Montrer(Capture c, bool projet) {
    string t = "Vu " + c.Quand() + (projet && c.Projet != "" ? " · " + c.Projet : ""); if (quand.Text != t) quand.Text = t; if (titre.Text != c.Titre) titre.Text = c.Titre;
    bool meme = C != null && C.Copie == c.Copie; C = c; if (meme) return;
    Images.Charger(c.Copie, (int)(Width * 2), (int)(Height * 2), false, b => {
      if (C.Copie != c.Copie) return; var coin = new CornerRadius(R); var g = new Grid();
      if (b != null) {
        // les bords vides reprennent les couleurs de l'image, très agrandie donc floue
        double e = 14.0 / Math.Max(b.PixelWidth, b.PixelHeight); var mini = new TransformedBitmap(b, new ScaleTransform(Math.Max(e, 1.0 / b.PixelWidth), Math.Max(e, 1.0 / b.PixelHeight))); mini.Freeze();
        g.Children.Add(new Border { CornerRadius = coin, Background = Outil.Pinceau("#FF111113") });
        g.Children.Add(new Border { CornerRadius = coin, Background = Images.Pinceau(mini, Stretch.UniformToFill), Opacity = .45 });
        double ratio = b.PixelWidth / (double)b.PixelHeight, cadre = Width / Height; // presque au format : on remplit, sinon l'image reste entière
        g.Children.Add(new Border { CornerRadius = coin, Background = Images.Pinceau(b, ratio / cadre > .9 && ratio / cadre < 1.1 ? Stretch.UniformToFill : Stretch.Uniform, true) }); // calée en haut : le titre tombe dans le vide
      } else g.Children.Add(new TextBlock { Text = "Image plus disponible", FontSize = 12, Foreground = Outil.Doux, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center });
      couches.Children.Add(g); var fondu = new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(deja ? 320 : 1)); fondu.Completed += delegate { while (couches.Children.Count > 1 && couches.Children[0] != g) couches.Children.RemoveAt(0); }; g.BeginAnimation(OpacityProperty, fondu);
      if (deja) { var a = new DoubleAnimation(.9, 0, TimeSpan.FromMilliseconds(1500)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseIn } }; Timeline.SetDesiredFrameRate(a, 30); eclat.BeginAnimation(OpacityProperty, a); }
      deja = true;
    });
  }
}

static class Outil {
  public static long Maintenant() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }
  public static DateTime Heure(long ms) { return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(ms).ToLocalTime(); }
  public static string HeureTexte(long ms) { var h = Heure(ms); return h.Hour + " h " + h.Minute.ToString("00"); }
  public static SolidColorBrush Pinceau(string c) { var b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(c)); b.Freeze(); return b; }
  public static readonly SolidColorBrush Accent = Pinceau("#E08A6B"), Vert = Pinceau("#4CC38A"), Rouge = Pinceau("#F2726B"), Gris = Pinceau("#8E8E93"),
    Blanc = Pinceau("#F7F7F8"), Doux = Pinceau("#A3A3AA"), Pale = Pinceau("#6F6F77"), Piste = Pinceau("#24FFFFFF"), Trait = Pinceau("#14FFFFFF");
  // un texte fait de morceaux de tailles différentes, récrit seulement s'il change
  public static void Poser(TextBlock t, double corps, Brush couleur, params Run[] l) {
    string cle = corps + "|" + couleur + "|" + string.Join("|", l.Select(x => x.Text)); if ((t.Tag as string) == cle) return;
    t.Tag = cle; t.FontSize = corps; t.Foreground = couleur; t.Inlines.Clear(); t.Inlines.AddRange(l);
  }
  // durée en gros caractères : nombre(s) + unité(s) plus petites
  public static void Ecrire(TextBlock t, long ms, bool precis, double corps) { var l = new List<Run>(); Morceaux(l, ms, precis, corps); Poser(t, corps, Blanc, l.ToArray()); }
  static void Morceaux(List<Run> l, long ms, bool precis, double corps) {
    double s = Math.Max(0, ms / 1000.0);
    Action<string> n = x => l.Add(new Run(x));
    Action<string> u = x => l.Add(new Run(x) { FontSize = corps * .62, Foreground = Doux, FontWeight = FontWeights.Medium });
    if (!precis) l.Add(new Run("~") { FontSize = corps * .8, Foreground = Doux, FontWeight = FontWeights.Normal });
    if (s >= 3570) { int m = (int)Math.Round(s / 60); if (m >= 180) m = (int)Math.Round(m / 5.0) * 5; n((m / 60).ToString()); u(" h"); if (m % 60 > 0) n(" " + (m % 60).ToString("00")); return; }
    if (s >= 570 || (!precis && s >= 90)) { n(((int)Math.Round(s / 60)).ToString()); u(" min"); return; }
    if (s >= 60 && precis) { n(((int)s / 60) + ":" + ((int)s % 60).ToString("00")); return; }
    int sec = precis ? (int)Math.Ceiling(s) : Math.Max(10, (int)Math.Ceiling(s / 10) * 10);
    n(sec.ToString()); u(" s");
  }
  public static string Duree(long ms) {
    double s = Math.Max(0, ms / 1000.0);
    if (s < 60) return (int)Math.Round(s) + " s";
    int m = (int)Math.Round(s / 60);
    return m < 60 ? m + " min" : (m / 60) + " h " + (m % 60).ToString("00");
  }
}

// l'anneau : part faite, ou un arc qui tourne tant que rien n'est connu
class Anneau : FrameworkElement {
  public static readonly DependencyProperty PartProp = DependencyProperty.Register("Part", typeof(double), typeof(Anneau), new FrameworkPropertyMetadata(0.0, FrameworkPropertyMetadataOptions.AffectsRender));
  public static readonly DependencyProperty TourProp = DependencyProperty.Register("Tour", typeof(double), typeof(Anneau), new FrameworkPropertyMetadata(0.0, FrameworkPropertyMetadataOptions.AffectsRender));
  public Brush Couleur = Outil.Accent; public double Epais = 3.5; public string Signe = ""; public double Corps = 11; bool tourne; double vise = -1; string dessine;
  // ne redessine que ce qui se voit : cette fenêtre reste ouverte pendant des rendus, elle ne doit rien leur prendre
  public void Viser(double p, bool inconnu) {
    string cle = Signe + Couleur; if (cle != dessine) { dessine = cle; InvalidateVisual(); }
    if (inconnu != tourne) {
      tourne = inconnu;
      if (inconnu) { var a = new DoubleAnimation(0, 360, TimeSpan.FromSeconds(3)) { RepeatBehavior = RepeatBehavior.Forever }; Timeline.SetDesiredFrameRate(a, 15); BeginAnimation(TourProp, a); }
      else BeginAnimation(TourProp, null);
    }
    if (inconnu) return;
    p = Math.Max(0, Math.Min(1, p));
    if (vise >= 0 && Math.Abs(p - vise) < .004 && !(p == 1 && vise < 1)) return;
    var b = new DoubleAnimation(p, TimeSpan.FromMilliseconds(vise < 0 ? 700 : 450)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } }; Timeline.SetDesiredFrameRate(b, 30);
    vise = p;
    BeginAnimation(PartProp, b);
  }
  protected override void OnRender(DrawingContext d) {
    double r = (Math.Min(ActualWidth, ActualHeight) - Epais) / 2; var c = new Point(ActualWidth / 2, ActualHeight / 2);
    d.DrawEllipse(null, new Pen(Outil.Piste, Epais), c, r, r);
    double part = tourne ? .26 : (double)GetValue(PartProp), depart = tourne ? (double)GetValue(TourProp) : 0;
    var plume = new Pen(Couleur, Epais) { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round };
    if (part > .999) d.DrawEllipse(null, plume, c, r, r);
    else if (part > .004) {
      Func<double, Point> pt = a => new Point(c.X + r * Math.Sin(a * Math.PI / 180), c.Y - r * Math.Cos(a * Math.PI / 180));
      var g = new StreamGeometry();
      using (var x = g.Open()) { x.BeginFigure(pt(depart), false, false); x.ArcTo(pt(depart + part * 360), new Size(r, r), 0, part > .5, SweepDirection.Clockwise, true, false); }
      d.DrawGeometry(null, plume, g);
    }
    if (Signe == "ok" || Signe == "non" || Signe == "cloche") {
      double k = r / 16; var p2 = new Pen(Couleur, 2.4 * k) { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round, LineJoin = PenLineJoin.Round };
      string f = Signe == "ok" ? "M-5.5,0.5 L-1.8,4.2 L5.8,-4" : Signe == "non" ? "M-4,-4 L4,4 M4,-4 L-4,4" : "M-6,3.2 C-4,1.5 -4.4,-6.4 0,-6.4 C4.4,-6.4 4,1.5 6,3.2 Z M-1.6,6 L1.6,6";
      var g = Geometry.Parse(f).Clone(); g.Transform = new MatrixTransform(k, 0, 0, k, c.X, c.Y);
      d.DrawGeometry(null, p2, g);
    } else if (Signe.Length > 0) {
      var t = new FormattedText(Signe, CultureInfo.InvariantCulture, FlowDirection.LeftToRight, new Typeface(new FontFamily("Segoe UI Variable Text, Segoe UI"), FontStyles.Normal, FontWeights.SemiBold, FontStretches.Normal), Corps, Outil.Blanc);
      d.DrawText(t, new Point(c.X - t.Width / 2, c.Y - t.Height / 2));
    }
  }
}

class Ligne : Grid {
  public Travail T; public Anneau Rond = new Anneau { Width = 38, Height = 38 };
  TextBlock titre, detail, temps; public Border Separateur;
  public Ligne() {
    Margin = new Thickness(16, 0, 18, 0); Height = 66; Background = Brushes.Transparent;
    ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(52) });
    ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
    ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
    Rond.HorizontalAlignment = HorizontalAlignment.Left; Rond.VerticalAlignment = VerticalAlignment.Center; Children.Add(Rond);
    titre = new TextBlock { FontSize = 13.5, FontWeight = FontWeights.SemiBold, Foreground = Outil.Blanc, TextTrimming = TextTrimming.CharacterEllipsis };
    detail = new TextBlock { FontSize = 11.5, Foreground = Outil.Doux, TextTrimming = TextTrimming.CharacterEllipsis, Margin = new Thickness(0, 2, 0, 0) };
    var pile = new StackPanel { VerticalAlignment = VerticalAlignment.Center }; pile.Children.Add(titre); pile.Children.Add(detail); SetColumn(pile, 1); Children.Add(pile);
    temps = new TextBlock { FontSize = 23, FontWeight = FontWeights.SemiBold, Foreground = Outil.Blanc, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(14, 0, 0, 2), FontFamily = new FontFamily("Segoe UI Variable Display, Segoe UI") };
    Typography.SetNumeralAlignment(temps, FontNumeralAlignment.Tabular); SetColumn(temps, 2); Children.Add(temps);
    Separateur = new Border { Height = 1, Background = Outil.Trait, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(52, 0, 0, 0) }; SetColumnSpan(Separateur, 3); Children.Add(Separateur);
  }
  public static bool Depasse(Travail t, long m) { return t.Fin > 0 && m >= t.Fin - 1500; }
  public static double Part(Travail t, long m) { return t.Part >= 0 ? t.Part : t.Fin > t.Debut ? Math.Min(.97, (m - t.Debut) / (double)(t.Fin - t.Debut)) : -1; }
  public void Dessiner(Travail t, bool projet) {
    T = t; long m = Outil.Maintenant();
    string qui = projet && !string.IsNullOrEmpty(t.Projet) ? " · " + t.Projet : ""; // à la fin : c'est ce qui peut être coupé
    titre.Text = t.Titre; detail.TextWrapping = TextWrapping.NoWrap; Height = 66;
    if (t.Sonnerie) {
      Rond.Couleur = t.Genre == "besoin" ? Outil.Accent : Outil.Vert; Rond.Signe = t.Genre == "besoin" ? "cloche" : "ok"; Rond.Viser(1, false);
      detail.Text = t.Detail + qui; detail.TextWrapping = TextWrapping.Wrap; detail.MaxHeight = 32; Outil.Poser(temps, 13, Outil.Doux); Height = 70; return;
    }
    if (t.Fini) {
      bool ok = t.Etat == "fini"; Rond.Couleur = ok ? Outil.Vert : t.Etat == "echec" ? Outil.Rouge : Outil.Gris; Rond.Signe = ok ? "ok" : "non"; Rond.Viser(1, false);
      detail.Text = (ok ? "terminé" : t.Etat == "echec" ? "arrêté sur une erreur" : "arrêté") + " à " + Outil.HeureTexte(t.FinReelle) + qui;
      Outil.Poser(temps, 13, Outil.Doux, new Run("en " + Outil.Duree(t.FinReelle - t.Debut))); return;
    }
    double p = Part(t, m); Rond.Couleur = Outil.Accent; Rond.Signe = p >= 0 ? Math.Floor(p * 100 + .001).ToString("0") : ""; Rond.Viser(p, p < 0);
    string d = string.IsNullOrEmpty(t.Detail) ? "" : t.Detail;
    if (t.Fin <= 0) { // durée inconnue : on dit depuis quand, jamais une fausse promesse
      detail.Text = (d != "" ? d : "durée inconnue") + qui;
      Outil.Poser(temps, 14, Outil.Doux, new Run("depuis ") { FontSize = 11.5, FontWeight = FontWeights.Normal }, new Run(Outil.Duree(m - t.Debut))); return;
    }
    if (Depasse(t, m)) {
      detail.Text = "déjà " + Outil.Duree(m - t.Debut) + (d != "" ? " · " + d : "") + qui;
      Outil.Poser(temps, 15, Outil.Blanc, new Run("bientôt")); return;
    }
    Outil.Ecrire(temps, t.Fin - m, t.Genre == "mesure", 23);
    detail.Text = "fin vers " + Outil.HeureTexte(t.Fin) + (d != "" ? " · " + d : "") + qui;
  }
  public string Bulle() {
    if (T == null || T.Sonnerie) return null;
    long m = Outil.Maintenant(); var s = new StringBuilder(T.Titre);
    if (!string.IsNullOrEmpty(T.Projet)) s.Append("\nProjet : " + T.Projet);
    s.Append("\nCommencé à " + Outil.HeureTexte(T.Debut) + ", il y a " + Outil.Duree(m - T.Debut));
    if (!T.Fini) s.Append(T.Genre == "mesure" ? "\nTemps mesuré sur l’avancement réel" : T.Fin > 0 ? "\nTemps estimé" : "");
    if (T.Verifie > 0 && !T.Fini) s.Append("\nVérifié il y a " + Outil.Duree(m - T.Verifie));
    return s.ToString();
  }
}

// la visionneuse : l'image en grand, dans une vraie fenêtre ; elle suit en direct tant qu'on n'a pas choisi une image d'avant
class Visionneuse : Window {
  readonly List<Capture> toutes = new List<Capture>(); Capture ici; bool direct = true; readonly Action<Visionneuse> garder;
  readonly Image image = new Image { Stretch = Stretch.Uniform }; readonly Grid scene = new Grid { ClipToBounds = true, Background = Brushes.Transparent };
  readonly TextBlock titre, sous, motDirect; readonly Border badge, avant, apres; readonly System.Windows.Shapes.Ellipse point;
  readonly StackPanel film = new StackPanel { Orientation = Orientation.Horizontal }; readonly ScrollViewer defile; readonly Dictionary<string, Vignette> petites = new Dictionary<string, Vignette>();
  readonly ScaleTransform echelle = new ScaleTransform(1, 1); readonly TranslateTransform decale = new TranslateTransform(); Point prise; bool tire; string dims = "";
  static readonly SolidColorBrush Fond = Outil.Pinceau("#FF161618"), Creux = Outil.Pinceau("#FF0E0E10"), Bouton = Outil.Pinceau("#14FFFFFF"), BoutonVif = Outil.Pinceau("#2BFFFFFF"), Teinte = Outil.Pinceau("#33E08A6B");

  public Visionneuse(Action<Visionneuse> g) {
    garder = g; Title = "Ce que Claude regarde"; Background = Fond; FontFamily = new FontFamily("Segoe UI Variable Text, Segoe UI"); UseLayoutRounding = true; MinWidth = 460; MinHeight = 340; WindowStyle = WindowStyle.None; Icon = Rond();
    TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);
    WindowChrome.SetWindowChrome(this, new WindowChrome { CaptionHeight = 52, ResizeBorderThickness = new Thickness(6), GlassFrameThickness = new Thickness(0, 0, 0, 1), CornerRadius = new CornerRadius(0), UseAeroCaptionButtons = false });
    titre = new TextBlock { FontSize = 13.5, FontWeight = FontWeights.SemiBold, Foreground = Outil.Blanc, TextTrimming = TextTrimming.CharacterEllipsis };
    sous = new TextBlock { FontSize = 11.5, Foreground = Outil.Doux, TextTrimming = TextTrimming.CharacterEllipsis, Margin = new Thickness(0, 1, 0, 0) };
    var noms = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(18, 0, 16, 0) }; noms.Children.Add(titre); noms.Children.Add(sous);
    point = new System.Windows.Shapes.Ellipse { Width = 7, Height = 7, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 1, 7, 0) };
    motDirect = new TextBlock { FontSize = 12, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
    var bd = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(11, 0, 12, 0) }; bd.Children.Add(point); bd.Children.Add(motDirect);
    badge = new Border { Height = 28, CornerRadius = new CornerRadius(14), Child = bd, Cursor = Cursors.Hand, Margin = new Thickness(0, 0, 10, 0), ToolTip = "Montre chaque nouvelle image dès que Claude la regarde" }; Cliquer(badge, delegate { direct = true; Aller(toutes.LastOrDefault()); });
    var droite = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 10, 0) }; droite.Children.Add(badge);
    droite.Children.Add(Rondelle("M-1,-4.5 L-4.5,-4.5 L-4.5,4.5 L4.5,4.5 L4.5,1 M1.5,-4.5 L4.5,-4.5 L4.5,-1.5 M4.5,-4.5 L-0.5,0.5", "Ouvrir le fichier", 30, delegate { if (ici != null) try { Process.Start(ici.Meilleure()); } catch { } }));
    droite.Children.Add(Rondelle("M-4.5,0 L4.5,0", "Réduire", 30, delegate { WindowState = WindowState.Minimized; }));
    droite.Children.Add(Rondelle("M-4,-4 L4,-4 L4,4 L-4,4 Z", "Agrandir", 30, delegate { WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized; }));
    droite.Children.Add(Rondelle("M-4,-4 L4,4 M4,-4 L-4,4", "Fermer (Échap)", 30, Close));
    WindowChrome.SetIsHitTestVisibleInChrome(droite, true);
    var haut = new Grid { Height = 56 }; haut.ColumnDefinitions.Add(new ColumnDefinition()); haut.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); haut.Children.Add(noms); Grid.SetColumn(droite, 1); haut.Children.Add(droite);

    RenderOptions.SetBitmapScalingMode(image, BitmapScalingMode.HighQuality); image.Margin = new Thickness(14); var tr = new TransformGroup(); tr.Children.Add(echelle); tr.Children.Add(decale); image.RenderTransform = tr;
    avant = Rondelle("M2.5,-6 L-3.5,0 L2.5,6", "Image d’avant (←)", 40, delegate { Pas(-1); }); apres = Rondelle("M-2.5,-6 L3.5,0 L-2.5,6", "Image suivante (→)", 40, delegate { Pas(1); });
    foreach (var b in new[] { avant, apres }) { b.VerticalAlignment = VerticalAlignment.Center; b.Margin = new Thickness(16); b.Tag = Outil.Pinceau("#B3252528"); b.Background = (Brush)b.Tag; } avant.HorizontalAlignment = HorizontalAlignment.Left; apres.HorizontalAlignment = HorizontalAlignment.Right;
    scene.Children.Add(image); var milieu = new Grid { Background = Creux }; milieu.Children.Add(scene); milieu.Children.Add(avant); milieu.Children.Add(apres);
    defile = new ScrollViewer { Content = film, HorizontalScrollBarVisibility = ScrollBarVisibility.Hidden, VerticalScrollBarVisibility = ScrollBarVisibility.Disabled, Height = 76, Focusable = false }; film.Margin = new Thickness(14, 0, 8, 0); film.VerticalAlignment = VerticalAlignment.Center; film.HorizontalAlignment = HorizontalAlignment.Center;
    defile.PreviewMouseWheel += (s, e) => { defile.ScrollToHorizontalOffset(defile.HorizontalOffset - e.Delta); e.Handled = true; };
    var tout = new DockPanel(); DockPanel.SetDock(haut, Dock.Top); DockPanel.SetDock(defile, Dock.Bottom); tout.Children.Add(haut); tout.Children.Add(defile); tout.Children.Add(milieu); Content = tout;

    scene.MouseWheel += (s, e) => Zoomer(e.Delta > 0 ? 1.25 : .8, e.GetPosition(scene));
    scene.MouseLeftButtonDown += (s, e) => { if (e.ClickCount == 2) { if (echelle.ScaleX > 1.01) Zoomer(0, new Point()); else Zoomer(2.5, e.GetPosition(scene)); return; } prise = e.GetPosition(scene); tire = echelle.ScaleX > 1.01 && scene.CaptureMouse(); };
    scene.MouseMove += (s, e) => { if (!tire) return; var p = e.GetPosition(scene); decale.X += p.X - prise.X; decale.Y += p.Y - prise.Y; prise = p; Retenir(); };
    scene.MouseLeftButtonUp += delegate { tire = false; scene.ReleaseMouseCapture(); }; scene.SizeChanged += delegate { Zoomer(0, new Point()); };
    KeyDown += (s, e) => { if (e.Key == Key.Escape) Close(); else if (e.Key == Key.Left) Pas(-1); else if (e.Key == Key.Right) Pas(1); else if (e.Key == Key.End || e.Key == Key.Space) { direct = true; Aller(toutes.LastOrDefault()); } else if (e.Key == Key.Home) Choisir(toutes.FirstOrDefault()); };
    StateChanged += delegate { tout.Margin = new Thickness(WindowState == WindowState.Maximized ? 7 : 0); };
    SourceInitialized += delegate { int rond = 2; try { DwmSetWindowAttribute(new WindowInteropHelper(this).Handle, 33, ref rond, 4); } catch { } };
    Closing += delegate { garder(this); };
    var m = new DispatcherTimer { Interval = TimeSpan.FromSeconds(5) }; m.Tick += delegate { Dire(); }; m.Start(); Closed += delegate { m.Stop(); };
  }
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int t);
  static ImageSource Rond() { var v = new DrawingVisual(); using (var d = v.RenderOpen()) { d.DrawRoundedRectangle(Outil.Accent, null, new Rect(2, 2, 60, 60), 16, 16); d.DrawEllipse(null, new Pen(Outil.Blanc, 6), new Point(32, 32), 14, 14); d.DrawEllipse(Outil.Blanc, null, new Point(32, 32), 5, 5); } var b = new RenderTargetBitmap(64, 64, 96, 96, PixelFormats.Pbgra32); b.Render(v); b.Freeze(); return b; }
  static void Cliquer(Border b, Action fait) { b.MouseLeftButtonDown += (s, e) => { e.Handled = true; fait(); }; }
  static Border Rondelle(string trace, string aide, double cote, Action fait) {
    var p = new System.Windows.Shapes.Path { Data = Geometry.Parse(trace), Stroke = Outil.Doux, StrokeThickness = 1.5, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, StrokeLineJoin = PenLineJoin.Round };
    var c = new Canvas { Width = 0, Height = 0, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }; c.Children.Add(p);
    var b = new Border { Width = cote, Height = cote, CornerRadius = new CornerRadius(cote / 2), Background = Brushes.Transparent, Tag = Brushes.Transparent, Margin = new Thickness(2, 0, 0, 0), Child = c, ToolTip = aide, Cursor = Cursors.Hand };
    b.MouseEnter += delegate { p.Stroke = Outil.Blanc; b.Background = cote > 35 ? Outil.Pinceau("#E63A3A3F") : BoutonVif; }; b.MouseLeave += delegate { p.Stroke = Outil.Doux; b.Background = (Brush)b.Tag; }; Cliquer(b, fait); return b;
  }
  void Zoomer(double k, Point p) {
    double a = echelle.ScaleX, n = k == 0 ? 1 : Math.Max(1, Math.Min(10, a * k)); p = new Point(p.X - image.Margin.Left, p.Y - image.Margin.Top);
    if (image.ActualWidth > 0) { var o = image.TranslatePoint(new Point(0, 0), scene); double bx = o.X - decale.X - image.Margin.Left, by = o.Y - decale.Y - image.Margin.Top; p = new Point(p.X - bx, p.Y - by); }
    decale.X = p.X - (p.X - decale.X) * n / a; decale.Y = p.Y - (p.Y - decale.Y) * n / a; echelle.ScaleX = echelle.ScaleY = n; if (n <= 1.001) { decale.X = decale.Y = 0; } Retenir(); scene.Cursor = n > 1.01 ? Cursors.SizeAll : null;
  }
  void Retenir() { // l'image agrandie ne sort jamais complètement de la vue
    double n = echelle.ScaleX, l = image.ActualWidth, h = image.ActualHeight; if (n <= 1.001) return;
    decale.X = Math.Min(l * .3, Math.Max(-l * n + l * .7, decale.X)); decale.Y = Math.Min(h * .3, Math.Max(-h * n + h * .7, decale.Y));
  }
  void Pas(int d) { int i = toutes.IndexOf(ici) + d; if (i >= 0 && i < toutes.Count) Choisir(toutes[i]); }
  public void Choisir(Capture c) { if (c == null) return; direct = c == toutes.LastOrDefault(); Aller(toutes.FirstOrDefault(x => x.Cle == c.Cle) ?? c); }
  // les images connues, à chaque battement de la petite fenêtre
  public void Recevoir(List<Capture> l) {
    bool neuf = false;
    foreach (var c in l) { var a = toutes.FirstOrDefault(x => x.Cle == c.Cle); if (a == null) { toutes.Add(c); neuf = true; } else if (a.T != c.T || a.Copie != c.Copie) { a.T = c.T; a.Copie = c.Copie; a.Origine = c.Origine; a.Mtime = c.Mtime; neuf = true; } }
    if (!neuf) return;
    foreach (var c in toutes.Where(x => l.All(y => y.Cle != x.Cle) && x != ici && !File.Exists(x.Copie)).ToList()) { toutes.Remove(c); if (petites.ContainsKey(c.Cle)) { film.Children.Remove(petites[c.Cle]); petites.Remove(c.Cle); } }
    toutes.Sort((x, y) => x.T.CompareTo(y.T));
    for (int i = 0; i < toutes.Count; i++) {
      var c = toutes[i]; Vignette v; if (!petites.TryGetValue(c.Cle, out v)) { v = new Vignette(84, 48, 7) { Margin = new Thickness(0, 0, 6, 0), AuRepos = .55, Opacity = .55 }; petites[c.Cle] = v; var vv = v; v.MouseLeftButtonDown += (s, e) => { e.Handled = true; Choisir(vv.C); }; }
      v.Montrer(c, 0); int ou = film.Children.IndexOf(v); if (ou != i) { if (ou >= 0) film.Children.RemoveAt(ou); film.Children.Insert(i, v); }
    }
    if (direct || ici == null) Aller(toutes.LastOrDefault()); else Dire();
  }
  void Aller(Capture c) {
    if (c == null) return; bool meme = ici == c; ici = c; Dire();
    foreach (var p in petites) { bool la = p.Key == c.Cle; p.Value.AuRepos = la ? 1 : .55; p.Value.Repos(); p.Value.BorderBrush = Outil.Accent; p.Value.BorderThickness = new Thickness(la ? 2 : 0); if (la) { var v = p.Value; Dispatcher.BeginInvoke((Action)delegate { v.BringIntoView(); }, DispatcherPriority.Background); } }
    if (meme && image.Source != null && (string)image.Tag == c.Copie) return; image.Tag = c.Copie;
    Images.Charger(c.Meilleure(), 3840, 2160, false, b => { if (ici != c) return; image.Source = b; dims = b == null ? "image plus disponible" : ""; if (b != null) { try { using (var fs = new FileStream(c.Meilleure(), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) { var f = BitmapFrame.Create(fs, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None); dims = f.PixelWidth + " × " + f.PixelHeight; } } catch { } } Zoomer(0, new Point()); image.BeginAnimation(OpacityProperty, new DoubleAnimation(.25, 1, TimeSpan.FromMilliseconds(180))); Dire(); });
  }
  void Dire() {
    if (ici == null) return; titre.Text = ici.Titre; sous.Text = "Vu " + ici.Quand() + (ici.Projet != "" ? " · " + ici.Projet : "") + (dims != "" ? " · " + dims : ""); Title = ici.Titre + " — ce que Claude regarde";
    motDirect.Text = direct ? "En direct" : "Revenir au direct"; motDirect.Foreground = direct ? Outil.Accent : Outil.Doux; point.Fill = direct ? Outil.Accent : Outil.Pale; badge.Background = direct ? Teinte : Bouton;
    int i = toutes.IndexOf(ici); avant.Visibility = i > 0 ? Visibility.Visible : Visibility.Collapsed; apres.Visibility = i >= 0 && i < toutes.Count - 1 ? Visibility.Visible : Visibility.Collapsed; defile.Visibility = toutes.Count > 1 ? Visibility.Visible : Visibility.Collapsed;
  }
}

class Fenetre : Window {
  const int LARGEUR = 372, MARGE = 18, LIGNES_MAX = 4;
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr apres, int x, int y, int l, int H, uint f);
  readonly string dossier, reglages;
  readonly Dictionary<string, List<Travail>> lus = new Dictionary<string, List<Travail>>();
  readonly Dictionary<string, long> vies = new Dictionary<string, long>();
  readonly Dictionary<string, DateTime> dates = new Dictionary<string, DateTime>();
  readonly Dictionary<string, Ligne> lignes = new Dictionary<string, Ligne>();
  readonly HashSet<string> caches = new HashSet<string>();
  readonly StackPanel pile = new StackPanel(); readonly TextBlock reste = new TextBlock(), petitTemps = new TextBlock(), petitNombre = new TextBlock();
  readonly Grid carte, pastille; readonly StackPanel boutons; readonly Anneau petitRond = new Anneau { Width = 24, Height = 24, Epais = 3 };
  readonly Dictionary<string, List<Capture>> vues = new Dictionary<string, List<Capture>>(); readonly Dictionary<string, string> toursLus = new Dictionary<string, string>(), toursCaches = new Dictionary<string, string>();
  readonly Vedette vedette = new Vedette(LARGEUR - 16, 200); readonly StackPanel bande = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 6, 0, 0) }, regards = new StackPanel { Margin = new Thickness(8, 5, 8, 5), Visibility = Visibility.Collapsed };
  readonly Vignette petiteVue = new Vignette(40, 25, 6) { Margin = new Thickness(0, 0, 9, 0), AuRepos = 1 }; Visionneuse grande; Capture vise; long voileJusqua; DateTime voileLu; FileSystemWatcher guet; string moi; double[] placeGrande;
  bool reduit, place, visible, bas = true; double ancreX = double.NaN, ancreY = double.NaN; long videDepuis; int tic; string image;

  static readonly long VIE_MAX = 90000, FINI_MS = 45000, FINI_COURT_MS = 6000, RIEN_MS = 25000;

  public Fenetre(string d, string img, string nom) {
    dossier = d; image = img; moi = nom; reglages = Path.Combine(d, "fenetre.cfg");
    Title = "Claude attentes"; WindowStyle = WindowStyle.None; AllowsTransparency = true; Background = Brushes.Transparent; Topmost = true; ShowInTaskbar = false; ShowActivated = false; Focusable = false;
    ResizeMode = ResizeMode.NoResize; SizeToContent = SizeToContent.WidthAndHeight; FontFamily = new FontFamily("Segoe UI Variable Text, Segoe UI"); UseLayoutRounding = true; Opacity = 0;
    TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal); TextOptions.SetTextRenderingMode(this, TextRenderingMode.Grayscale);
    var fond = new LinearGradientBrush((Color)ColorConverter.ConvertFromString("#F72B2B2F"), (Color)ColorConverter.ConvertFromString("#F71D1D20"), 90); fond.Freeze();
    Func<double, UIElement, Grid> boite = (r, dedans) => { // l'ombre est à part et gardée en image : ce qui change dessus ne la fait pas recalculer
      var x = new Grid { Margin = new Thickness(MARGE) };
      x.Children.Add(new Border { CornerRadius = new CornerRadius(r), Background = fond, CacheMode = new BitmapCache(), Effect = new DropShadowEffect { BlurRadius = 22, ShadowDepth = 5, Direction = 270, Opacity = .42, Color = Colors.Black } });
      x.Children.Add(new Border { CornerRadius = new CornerRadius(r), BorderBrush = Outil.Pinceau("#26FFFFFF"), BorderThickness = new Thickness(1), Child = dedans }); return x;
    };
    reste.FontSize = 11.5; reste.Foreground = Outil.Doux; reste.Margin = new Thickness(68, 0, 18, 12); reste.Visibility = Visibility.Collapsed;
    for (int i = 0; i < 4; i++) { var v = new Vignette((LARGEUR - 16 - 18) / 4.0, 48, 7) { Margin = new Thickness(i == 0 ? 0 : 6, 0, 0, 0), Opacity = .82 }; v.MouseLeftButtonDown += delegate { vise = v.C; }; bande.Children.Add(v); }
    vedette.MouseLeftButtonDown += delegate { vise = vedette.C; }; regards.Children.Add(vedette); regards.Children.Add(bande);
    var tout = new StackPanel { Margin = new Thickness(0, 3, 0, 3) }; tout.Children.Add(regards); tout.Children.Add(pile); tout.Children.Add(reste);
    boutons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 14, 14, 0), Opacity = 0 };
    boutons.Children.Add(Bouton("M-3.6,0 L3.6,0", "Réduire", () => Reduire(true))); boutons.Children.Add(Bouton("M-3,-3 L3,3 M3,-3 L-3,3", "Cacher pour l’instant", Cacher));
    var g = new Grid { Width = LARGEUR, Background = Brushes.Transparent }; g.Children.Add(tout); g.Children.Add(boutons);
    carte = boite(16, g);
    petitTemps.FontSize = 15; petitTemps.FontWeight = FontWeights.SemiBold; petitTemps.Foreground = Outil.Blanc; petitTemps.VerticalAlignment = VerticalAlignment.Center; petitTemps.Margin = new Thickness(9, 0, 0, 1); Typography.SetNumeralAlignment(petitTemps, FontNumeralAlignment.Tabular);
    petitNombre.FontSize = 11.5; petitNombre.Foreground = Outil.Doux; petitNombre.VerticalAlignment = VerticalAlignment.Center; petitNombre.Margin = new Thickness(8, 0, 0, 0);
    var pp = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(9, 7, 14, 7), Background = Brushes.Transparent }; pp.Children.Add(petiteVue); pp.Children.Add(petitRond); pp.Children.Add(petitTemps); pp.Children.Add(petitNombre);
    pastille = boite(20, pp); pastille.Visibility = Visibility.Collapsed; pastille.ToolTip = "Clique pour tout voir";
    var racine = new Grid(); racine.Children.Add(carte); racine.Children.Add(pastille); Content = racine;
    MouseEnter += delegate { Fondre(boutons, 1, 120); }; MouseLeave += delegate { Fondre(boutons, 0, 200); };
    MouseLeftButtonDown += Prendre;
    SizeChanged += delegate { Placer(); };
    SourceInitialized += delegate { var h = new WindowInteropHelper(this).Handle; SetWindowLong(h, -20, GetWindowLong(h, -20) | 0x08000000 | 0x80); }; // NOACTIVATE + TOOLWINDOW
    Lire_reglages();
    if (image == null) try { guet = new FileSystemWatcher(dossier, "voile"); FileSystemEventHandler vu = delegate { Dispatcher.BeginInvoke((Action)delegate { if (LireVoile()) Battre(); }, DispatcherPriority.Send); }; guet.Changed += vu; guet.Created += vu; guet.EnableRaisingEvents = true; } catch { }
    var m = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) }; m.Tick += delegate { Battre(); }; m.Start();
    Loaded += delegate { Battre(); };
  }

  Border Bouton(string trace, string aide, Action fait) {
    var p = new System.Windows.Shapes.Path { Data = Geometry.Parse(trace), Stroke = Outil.Doux, StrokeThickness = 1.5, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round };
    var c = new Canvas { Width = 0, Height = 0, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }; c.Children.Add(p);
    var b = new Border { Width = 20, Height = 20, CornerRadius = new CornerRadius(10), Background = Outil.Pinceau("#FF3A3A3F"), Margin = new Thickness(4, 0, 0, 0), Child = c, ToolTip = aide, Cursor = Cursors.Hand };
    b.MouseEnter += delegate { p.Stroke = Outil.Blanc; }; b.MouseLeave += delegate { p.Stroke = Outil.Doux; };
    b.MouseLeftButtonDown += (s, e) => { e.Handled = true; fait(); };
    return b;
  }
  static void Fondre(UIElement e, double v, int ms) { e.BeginAnimation(OpacityProperty, new DoubleAnimation(v, TimeSpan.FromMilliseconds(ms))); }

  // ───────── place à l'écran : retenue d'une fois sur l'autre, toujours dans l'écran ─────────
  void Lire_reglages() {
    try { foreach (var l in File.ReadAllLines(reglages)) { var p = l.Split(' '); if (p[0] == "X") ancreX = double.Parse(p[1], CultureInfo.InvariantCulture); if (p[0] == "Y") ancreY = double.Parse(p[1], CultureInfo.InvariantCulture); if (p[0] == "BAS") bas = p[1] == "1"; if (p[0] == "REDUIT") reduit = p[1] == "1"; if (p[0] == "VUE") placeGrande = p.Skip(1).Select(x => double.Parse(x, CultureInfo.InvariantCulture)).ToArray(); } } catch { }
  }
  void Garder() { if (image != null) return; try { File.WriteAllText(reglages, string.Format(CultureInfo.InvariantCulture, "X {0:0}\nY {1:0}\nBAS {2}\nREDUIT {3}\n", ancreX, ancreY, bas ? 1 : 0, reduit ? 1 : 0) + (placeGrande != null ? "VUE " + string.Join(" ", placeGrande.Select(x => x.ToString("0", CultureInfo.InvariantCulture))) + "\n" : "")); } catch { } }
  void Placer() { // l'ancre est le bord droit, et le bas (ou le haut si on l'a posée en haut de l'écran)
    var z = SystemParameters.WorkArea; double vx = SystemParameters.VirtualScreenLeft, vy = SystemParameters.VirtualScreenTop, vl = SystemParameters.VirtualScreenWidth, vh = SystemParameters.VirtualScreenHeight;
    double x = double.IsNaN(ancreX) ? z.Right + 4 : ancreX, y = double.IsNaN(ancreY) ? z.Bottom + 4 : ancreY;
    place = true;
    Left = Math.Max(vx - MARGE, Math.Min(vx + vl + MARGE, x) - ActualWidth);
    Top = Math.Max(vy - MARGE, Math.Min(vy + vh + MARGE - (bas ? 0 : ActualHeight), y) - (bas ? ActualHeight : 0));
  }
  void Prendre(object s, MouseButtonEventArgs e) {
    double x = Left, y = Top; var c = vise; vise = null;
    try { DragMove(); } catch { }
    if (Math.Abs(Left - x) + Math.Abs(Top - y) < 4) { if (reduit) Reduire(false); else if (c != null) Agrandir(c); return; }
    var z = SystemParameters.WorkArea; bas = Top + ActualHeight / 2 > z.Top + z.Height / 2;
    ancreX = Left + ActualWidth; ancreY = bas ? Top + ActualHeight : Top; Garder(); Placer();
  }
  void Reduire(bool r) { reduit = r; Garder(); Battre(); }
  void Cacher() { foreach (var t in lus.Values.SelectMany(x => x)) caches.Add(t.Cle); foreach (var f in vues.Keys) toursCaches[f] = toursLus[f]; Battre(); } // les images reviennent au prochain message
  public Visionneuse Agrandir(Capture c) {
    if (grande == null) {
      grande = new Visionneuse(v => { var r = v.WindowState == WindowState.Normal ? new Rect(v.Left, v.Top, v.ActualWidth, v.ActualHeight) : v.RestoreBounds; if (!r.IsEmpty) placeGrande = new[] { r.X, r.Y, r.Width, r.Height }; Garder(); });
      var z = SystemParameters.WorkArea; var p = placeGrande; bool bon = p != null && p.Length == 4 && p[0] + p[2] > SystemParameters.VirtualScreenLeft + 80 && p[0] < SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - 80 && p[1] >= SystemParameters.VirtualScreenTop - 10 && p[1] < SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - 80;
      if (!bon) { double l = Math.Min(1200, z.Width * .7), h = Math.Min(820, z.Height * .78); p = new[] { z.Left + (z.Width - l) / 2, z.Top + (z.Height - h) / 2, l, h }; }
      grande.WindowStartupLocation = WindowStartupLocation.Manual; grande.Left = p[0]; grande.Top = p[1]; grande.Width = p[2]; grande.Height = p[3]; grande.Closed += delegate { grande = null; }; grande.Recevoir(Regards()); if (image != null) { grande.Left = -9000; grande.ShowActivated = false; grande.ShowInTaskbar = false; } grande.Show();
    }
    if (grande.WindowState == WindowState.Minimized) grande.WindowState = WindowState.Normal; grande.Choisir(c); if (image == null) grande.Activate(); return grande;
  }
  List<Capture> Regards() { return vues.Values.SelectMany(x => x).OrderByDescending(x => x.T).ToList(); }
  // Claude regarde ou utilise le vrai écran : la fenêtre s'efface d'un coup
  bool LireVoile() {
    try { var f = Path.Combine(dossier, "voile"); var d = File.GetLastWriteTimeUtc(f); if (d == voileLu) return false; string t; using (var fs = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) using (var sr = new StreamReader(fs)) t = sr.ReadToEnd(); if (t.Trim() == "") return false; voileLu = d; voileJusqua = L(t.Trim()); return true; } catch { return false; }
  }

  // ───────── lecture des conversations ─────────
  void Relire() {
    long m = Outil.Maintenant(); var ici = new HashSet<string>();
    foreach (var f in Directory.GetFiles(dossier, "*.txt")) {
      ici.Add(f);
      try {
        var d = File.GetLastWriteTimeUtc(f); DateTime a; if (dates.TryGetValue(f, out a) && a == d) continue;
        string txt; using (var fs = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) using (var sr = new StreamReader(fs, Encoding.UTF8)) txt = sr.ReadToEnd();
        if (!txt.TrimEnd().EndsWith("\nFIN")) continue; // écriture en cours : au prochain battement
        dates[f] = d; var l = new List<Travail>(); var im = new List<Capture>(); string projet = "", tour = "", n = Path.GetFileNameWithoutExtension(f); long vie = 0;
        foreach (var brut in txt.Split('\n')) {
          var li = brut.TrimEnd('\r');
          if (li.StartsWith("VIE ")) long.TryParse(li.Substring(4), out vie);
          else if (li.StartsWith("PROJET ")) projet = li.Substring(7);
          else if (li.StartsWith("TOUR ")) tour = li.Substring(5);
          else if (li.StartsWith("I ")) { var c = li.Substring(2).Split('\t'); if (c.Length > 5) im.Add(new Capture { Cle = n + "/" + c[0], T = L(c[1]), Titre = c[2], Copie = c[3].Replace('/', '\\'), Origine = c[4].Replace('/', '\\'), Mtime = L(c[5]), Projet = projet, Source = f }); }
          else if (li.StartsWith("T ")) { var c = li.Substring(2).Split('\t'); if (c.Length > 9) l.Add(new Travail { Cle = n + "/" + c[0], Etat = c[1], Titre = c[2], Detail = c[3], Debut = L(c[4]), Fin = L(c[5]), Part = R(c[6]), Genre = c[7], Verifie = L(c[8]), FinReelle = L(c[9]), Projet = projet }); }
          else if (li.StartsWith("S ")) { var c = li.Substring(2).Split('\t'); if (c.Length > 4) l.Add(new Travail { Cle = n + "/" + c[0], Etat = "", Genre = c[1], Titre = c[2], Detail = c[3], Debut = L(c[4]), Projet = projet, Part = 1 }); }
        }
        lus[f] = l; vies[f] = vie; vues[f] = im; toursLus[f] = tour;
      } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
    foreach (var f in lus.Keys.Where(x => !ici.Contains(x) || m - vies[x] > VIE_MAX).ToList()) { if (!ici.Contains(f)) dates.Remove(f); lus.Remove(f); vies.Remove(f); vues.Remove(f); toursLus.Remove(f); }
    // (un fichier trop vieux reste noté dans « dates » : il ne revient que si sa conversation le réécrit)
  }
  static long L(string s) { long v; return long.TryParse(s, out v) ? v : 0; }
  static double R(string s) { double v; return double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out v) ? v : -1; }

  void Battre() {
    try { Relire(); } catch (DirectoryNotFoundException) { }
    LireVoile();
    long m = Outil.Maintenant();
    var tous = lus.Values.SelectMany(x => x).Where(t => !caches.Contains(t.Cle) && (!t.Fini || m - t.FinReelle < (t.FinReelle - t.Debut < 90000 ? FINI_COURT_MS : FINI_MS))).ToList();
    // ce qui demande l'utilisateur, puis ce qui finit le plus tôt, puis l'inconnu, puis le terminé
    tous = tous.OrderBy(t => t.Sonnerie ? 0 : t.Fini ? 3 : t.Fin > 0 ? 1 : 2).ThenBy(t => t.Fini ? -t.FinReelle : t.Fin > 0 ? t.Fin : t.Debut).ToList();
    bool projets = tous.Select(t => t.Projet).Distinct().Count() > 1;
    var montres = tous.Take(LIGNES_MAX).ToList();
    foreach (var c in lignes.Keys.Where(k => montres.All(t => t.Cle != k)).ToList()) { pile.Children.Remove(lignes[c]); lignes.Remove(c); }
    for (int i = 0; i < montres.Count; i++) {
      Ligne l; if (!lignes.TryGetValue(montres[i].Cle, out l)) { l = new Ligne(); lignes[montres[i].Cle] = l; if (visible) { l.Opacity = 0; Fondre(l, 1, 260); } }
      int ou = pile.Children.IndexOf(l); if (ou != i) { if (ou >= 0) pile.Children.RemoveAt(ou); pile.Children.Insert(i, l); }
      l.Separateur.Visibility = i == 0 ? Visibility.Collapsed : Visibility.Visible;
      l.Dessiner(montres[i], projets); if (tic % 10 == 0) l.ToolTip = l.Bulle();
    }
    int autres = tous.Count - montres.Count; reste.Text = "et " + autres + (autres > 1 ? " autres travaux" : " autre travail"); reste.Visibility = autres > 0 ? Visibility.Visible : Visibility.Collapsed;
    string v0; var regardees = Regards(); var im = regardees.Where(c => !(toursCaches.TryGetValue(c.Source, out v0) && v0 == toursLus[c.Source])).ToList();
    if (grande != null) grande.Recevoir(regardees);
    regards.Visibility = im.Count > 0 ? Visibility.Visible : Visibility.Collapsed; regards.Margin = new Thickness(8, 5, 8, tous.Count > 0 ? 2 : 5);
    if (im.Count > 0) {
      vedette.Montrer(im[0], projets || im.Select(c => c.Projet).Concat(tous.Select(t => t.Projet)).Distinct().Count() > 1); bande.Visibility = im.Count > 1 ? Visibility.Visible : Visibility.Collapsed; petiteVue.Montrer(im[0], 0);
      for (int i = 0; i < 4; i++) { var v = (Vignette)bande.Children[i]; v.Visibility = im.Count > i + 1 ? Visibility.Visible : Visibility.Hidden; if (im.Count > i + 1) v.Montrer(im[i + 1], i == 3 ? im.Count - 5 : 0); }
    }
    petiteVue.Visibility = im.Count > 0 ? Visibility.Visible : Visibility.Collapsed; petitRond.Visibility = tous.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
    if (tous.Count > 0) Petit(tous, m); else if (im.Count > 0) { petitNombre.Visibility = Visibility.Collapsed; Outil.Poser(petitTemps, 13, Outil.Doux, new Run(im[0].Quand())); }
    petitTemps.Margin = new Thickness(tous.Count > 0 ? 9 : 0, 0, 0, 1);
    carte.Visibility = reduit ? Visibility.Collapsed : Visibility.Visible; pastille.Visibility = reduit ? Visibility.Visible : Visibility.Collapsed;
    bool plein = tous.Count > 0 || im.Count > 0, voile = m < voileJusqua, voir = plein && !voile;
    if (voile && visible) { visible = false; BeginAnimation(OpacityProperty, null); Opacity = 0; Visibility = Visibility.Hidden; }
    if (voir != visible) { visible = voir; if (voir) { Visibility = Visibility.Visible; UpdateLayout(); Placer(); } Fondre(this, voir ? 1 : 0, voir ? 240 : 300); if (!voir) { var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(320) }; t.Tick += delegate { t.Stop(); if (!visible) Visibility = Visibility.Hidden; }; t.Start(); } }
    if (!place) Placer();
    // rien à suivre depuis un moment (ce qui est caché à la main compte comme du suivi) : la fenêtre se ferme
    bool vivant = lus.Values.SelectMany(x => x).Any(t => !t.Fini && !(t.Sonnerie && caches.Contains(t.Cle))) || plein || vues.Values.Any(x => x.Count > 0) || grande != null;
    if (vivant) videDepuis = 0; else if (videDepuis == 0) videDepuis = m; else if (m - videDepuis > RIEN_MS) { Ouverte(false); Application.Current.Shutdown(); }
    if (tic % 20 == 0) Ouverte(true);
    if (tic++ % 10 == 0 && visible) SetWindowPos(new WindowInteropHelper(this).Handle, new IntPtr(-1), 0, 0, 0, 0, 0x13); // reste devant sans prendre la main
    if (image != null && tic == 5 && VueAussi != null) Agrandir(VueAussi == "0" || im.Count == 0 ? im[0] : im[Math.Min(im.Count - 1, int.Parse(VueAussi))]);
    if (image != null && tic == (VueAussi != null ? 9 : 5)) Photo();
  }
  void Ouverte(bool oui) { if (image != null || moi == null) return; try { var f = Path.Combine(dossier, "ouverte"); if (oui) File.WriteAllText(f, moi); else File.Delete(f); } catch { } }
  void Petit(List<Travail> tous, long m) {
    var t = tous[0]; petitRond.Signe = "";
    if (t.Sonnerie || t.Fini) { petitRond.Couleur = t.Genre == "besoin" ? Outil.Accent : t.Etat == "echec" ? Outil.Rouge : Outil.Vert; petitRond.Signe = t.Genre == "besoin" ? "cloche" : t.Etat == "echec" || t.Etat == "arrete" ? "non" : "ok"; petitRond.Viser(1, false); Outil.Poser(petitTemps, 13, Outil.Blanc, new Run(t.Genre == "besoin" ? "Claude a besoin de toi" : t.Etat == "echec" ? "erreur" : "terminé")); }
    else {
      double p = Ligne.Part(t, m); petitRond.Couleur = Outil.Accent; petitRond.Viser(p, p < 0);
      if (t.Fin <= 0) Outil.Poser(petitTemps, 15, Outil.Doux, new Run(Outil.Duree(m - t.Debut))); else if (Ligne.Depasse(t, m)) Outil.Poser(petitTemps, 15, Outil.Blanc, new Run("bientôt")); else Outil.Ecrire(petitTemps, t.Fin - m, t.Genre == "mesure", 15);
    }
    int n = tous.Count(x => !x.Fini && !x.Sonnerie) - (t.Fini || t.Sonnerie ? 0 : 1); petitNombre.Text = n > 0 ? "+" + n : ""; petitNombre.Visibility = n > 0 ? Visibility.Visible : Visibility.Collapsed;
  }
  public string VueAussi;
  void Photo() { // pour vérifier le dessin sans regarder l'écran
    if (grande != null) { var c = (FrameworkElement)grande.Content; var b = new RenderTargetBitmap((int)(c.ActualWidth * 1.5), (int)(c.ActualHeight * 1.5), 144, 144, PixelFormats.Pbgra32); var dv = new DrawingVisual(); using (var d = dv.RenderOpen()) { d.DrawRectangle(grande.Background, null, new Rect(0, 0, c.ActualWidth, c.ActualHeight)); d.DrawRectangle(new VisualBrush(c), null, new Rect(0, 0, c.ActualWidth, c.ActualHeight)); } b.Render(dv); var pe = new PngBitmapEncoder(); pe.Frames.Add(BitmapFrame.Create(b)); using (var s = File.Create(image)) pe.Save(s); Application.Current.Shutdown(); return; }
    var r = new RenderTargetBitmap((int)(ActualWidth * 2), (int)(ActualHeight * 2), 192, 192, PixelFormats.Pbgra32); var v = new DrawingVisual();
    using (var d = v.RenderOpen()) { d.DrawRectangle(Outil.Pinceau("#FF3F5A73"), null, new Rect(0, 0, ActualWidth, ActualHeight)); d.DrawRectangle(new VisualBrush((Visual)Content), null, new Rect(0, 0, ActualWidth, ActualHeight)); }
    r.Render(v); var e = new PngBitmapEncoder(); e.Frames.Add(BitmapFrame.Create(r)); using (var s = File.Create(image)) e.Save(s); Application.Current.Shutdown();
  }
}

static class Programme {
  // une fenêtre d'une version plus ancienne est encore ouverte : la nouvelle prend sa place
  static bool Remplacer() {
    bool fait = false; var moi = Process.GetCurrentProcess(); var date = File.GetLastWriteTimeUtc(moi.MainModule.FileName);
    foreach (var p in Process.GetProcesses()) { try { if (p.Id == moi.Id || !p.ProcessName.StartsWith("attentes-") || p.MainModule.FileName == moi.MainModule.FileName || File.GetLastWriteTimeUtc(p.MainModule.FileName) >= date) continue; p.Kill(); p.WaitForExit(2000); fait = true; } catch { } }
    return fait;
  }
  [STAThread]
  static int Main(string[] a) {
    if (a.Length < 1) return 1;
    string image = a.Length > 2 && a[1] == "--image" ? a[2] : null;
    Mutex un = null;
    if (image == null) { // une seule fenêtre pour toutes les conversations
      un = new Mutex(false, "Local\\ClaudeEconomeAttentes" + (a.Length > 1 ? a[1] : ""));
      try { if (!un.WaitOne(1500) && !(Remplacer() && un.WaitOne(3000))) return 0; } catch (AbandonedMutexException) { }
    }
    var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
    app.DispatcherUnhandledException += (s, e) => { try { File.AppendAllText(Path.Combine(a[0], "fenetre.log"), DateTime.Now.ToString("s") + " " + e.Exception + "\n"); } catch { } e.Handled = true; };
    var f = new Fenetre(a[0], image, a.Length == 1 ? Path.GetFileName(Process.GetCurrentProcess().MainModule.FileName) : null) { VueAussi = a.Length > 4 && a[3] == "--vue" ? a[4] : null }; f.Show(); app.Run();
    GC.KeepAlive(un);
    return 0;
  }
}
