// L'écran a-t-il fini de bouger après une action ? Décision locale, sans IA. C# 5, .NET Framework 4 (même csc que pilote).
//   Stabilite : la règle seule (on lui donne des images réduites, elle répond) ; rejouer.cs teste exactement cette classe.
//   Ecran     : images réduites par DXGI Desktop Duplication, repli GDI (BitBlt). Rien n'est écrit sur le disque.
//   Demo      : programme de démonstration (/define:DEMO).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public enum Verdict { Attendre, Pret, Rien, Plafond, Condition }

public sealed class Stabilite {
  public const int C = 8;                       // une case = moyenne de 8x8 pixels réels (2560x1440 → 320x180)
  const int Z = 4;                              // une zone = 4x4 cases (32 px)
  // réglages (ms, px²) ; les valeurs par défaut sont la règle retenue
  public int Seuil = 8;                         // écart d'une case (0-255) qui compte comme un changement
  public int CalmePetit = 250, CalmeGrand = 500, CalmePauvre = 1000, SansEffet = 800, Plafond = 5000;
  public int AireInfime = 20000, AirePetite = 150000;
  public bool Adaptatif = true, IgnorerFond = true, IgnorerPerpetuel = true, GarderChargements = true;

  readonly int w, h, zw, zh;
  readonly byte[] refer;                        // dernière valeur retenue par case : un fondu lent finit par dépasser le seuil
  readonly bool[] touche, bouge, exclu;         // case changée depuis l'action / à cette image / zone ignorée
  readonly bool[] video;                        // zone ignorée parce qu'elle bouge sans arrêt (vidéo, direct)
  readonly long[] debut, dernierZ, vifDebut, vifDernier, clign; readonly int[] nb;
  bool amorce, fondFait; int nbTouche, bx0, bx1, by0, by1; long dernier;
  public long DernierChangement { get { return dernier; } }
  public int AireChangee { get { return nbTouche * C * C; } }                                                   // px² réellement changés
  int Etendue { get { return nbTouche == 0 ? 0 : (bx1 - bx0 + 1) * (by1 - by0 + 1) * C * C; } }                 // px² du rectangle qui les contient

  public Stabilite(int w, int h) {
    this.w = w; this.h = h; zw = (w + Z - 1) / Z; zh = (h + Z - 1) / Z;
    refer = new byte[w * h * 3]; touche = new bool[w * h]; bouge = new bool[w * h]; clign = new long[w * h];
    exclu = new bool[zw * zh]; video = new bool[zw * zh]; debut = new long[zw * zh]; dernierZ = new long[zw * zh]; vifDebut = new long[zw * zh]; vifDernier = new long[zw * zh]; nb = new int[zw * zh];
    for (int i = 0; i < clign.Length; i++) clign[i] = -1000000;
    for (int i = 0; i < dernierZ.Length; i++) dernierZ[i] = vifDernier[i] = -1000000;
  }

  // Zone à ne jamais regarder (personnage de l'overlay, fenêtre de discussion...), en pixels réels.
  public void Exclure(int x, int y, int l, int ht) {
    int p = C * Z;
    for (int j = Math.Max(0, y / p); j <= Math.Min(zh - 1, (y + ht - 1) / p); j++)
      for (int i = Math.Max(0, x / p); i <= Math.Min(zw - 1, (x + l - 1) / p); i++) exclu[j * zw + i] = true;
  }

  // À quelle fenêtre est chaque zone, et lesquelles sont à une fenêtre de derrière : ce qui y bouge n'a rien à voir avec le geste.
  // Une zone qui change de fenêtre compte encore un instant : quelque chose vient de s'ouvrir ou de se fermer à cet endroit.
  int[] maitre; bool[] loin; long[] sursis;
  public int ZonesL { get { return zw; } }
  public void Fenetres(long t, int[] m, bool[] derriere) {
    if (sursis == null) sursis = new long[zw * zh];
    if (maitre != null) for (int z = 0; z < m.Length; z++) if (m[z] != maitre[z]) { sursis[z] = t + 300; if (video[z]) exclu[z] = video[z] = false; }
    maitre = m; loin = derriere;
  }

  // D'un geste à l'autre : une vidéo reconnue le reste tant qu'elle bouge, au lieu d'être redécouverte (et attendue) à chaque clic.
  public int Zones { get { return zw * zh; } }
  public void Reprendre(long[] vu, long maintenant, int age) { for (int z = 0; z < vu.Length; z++) if (vu[z] > 0 && maintenant - vu[z] < age) exclu[z] = video[z] = true; }
  public void Retenir(long[] vu, long maintenant) { for (int z = 0; z < vu.Length; z++) if (video[z] && dernierZ[z] > -1500) vu[z] = maintenant; }

  // t : ms depuis l'action. t < 0 : images d'avant, qui apprennent ce qui bougeait déjà. img : 3 octets par case ; null = rien n'a changé.
  public Verdict Image(long t, byte[] img) {
    if (!amorce) { if (img == null) return Verdict.Attendre; Buffer.BlockCopy(img, 0, refer, 0, refer.Length); amorce = true; return t < 0 ? Verdict.Attendre : Decider(t); }
    // ce qui bougeait sans arrêt juste avant l'action n'a rien à voir avec elle ; une page qui vient de finir de charger, si
    if (t >= 0 && !fondFait) { fondFait = true; if (IgnorerFond) Ignorer(t, 600, 3, 400, false); }
    if (img != null) Comparer(t, img);
    return t < 0 ? Verdict.Attendre : Decider(t);
  }

  void Comparer(long t, byte[] img) {
    var zones = new bool[zw * zh]; int n = 0, x0 = w, x1 = -1, y0 = h, y1 = -1; bool dejaVu = true;
    for (int y = 0, i = 0; y < h; y++) for (int x = 0; x < w; x++, i++) {
      int k = i * 3; bouge[i] = false;
      if (Math.Abs(img[k] - refer[k]) <= Seuil && Math.Abs(img[k + 1] - refer[k + 1]) <= Seuil && Math.Abs(img[k + 2] - refer[k + 2]) <= Seuil) continue;
      refer[k] = img[k]; refer[k + 1] = img[k + 1]; refer[k + 2] = img[k + 2];
      int z = y / Z * zw + x / Z; zones[z] = true;
      if (exclu[z] || (loin != null && loin[z] && t >= sursis[z])) continue;
      bouge[i] = true; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (t - clign[i] < 350 || t - clign[i] > 1500) dejaVu = false;
      clign[i] = t;
    }
    for (int z = 0; z < zones.Length; z++) if (zones[z]) {
      if (t - dernierZ[z] > 500) { debut[z] = t; nb[z] = 0; }
      dernierZ[z] = t; nb[z]++;
    }
    if (t < 0 || n == 0) return;
    if (IgnorerPerpetuel && Ignorer(t, GarderChargements ? 400 : 700, 4, 250, GarderChargements)) { Recompter(); return; }
    if (Adaptatif && dejaVu && x1 - x0 < 3 && y1 - y0 < 6) return;   // curseur de texte qui clignote
    for (int i = 0; i < bouge.Length; i++) if (bouge[i] && !touche[i]) { touche[i] = true; nbTouche++; }
    if (nbTouche == n && dernier == 0) { bx0 = x0; bx1 = x1; by0 = y0; by1 = y1; }
    bx0 = Math.Min(bx0, x0); bx1 = Math.Max(bx1, x1); by0 = Math.Min(by0, y0); by1 = Math.Max(by1, y1);
    dernier = t;
  }

  // Une vidéo vient d'être reconnue : on refait les comptes comme si elle n'avait jamais été regardée.
  void Recompter() {
    nbTouche = 0; dernier = 0; bx0 = w; bx1 = -1; by0 = h; by1 = -1;
    for (int y = 0, i = 0; y < h; y++) for (int x = 0; x < w; x++, i++) {
      if (clign[i] < 0 || exclu[y / Z * zw + x / Z]) { touche[i] = false; continue; }
      touche[i] = true; nbTouche++; dernier = Math.Max(dernier, clign[i]);
      bx0 = Math.Min(bx0, x); bx1 = Math.Max(bx1, x); by0 = Math.Min(by0, y); by1 = Math.Max(by1, y);
    }
  }

  // Ignore les groupes de zones qui bougent sans arrêt depuis ageMin ms. videoSeulement : garde tout ce qui ressemble à un
  // chargement (petit, fin ou pâle) et n'ignore que le grand et contrasté (vidéo, publicité).
  bool Ignorer(long t, int ageMin, int nbMin, int trou, bool videoSeulement) {
    var vu = new bool[zw * zh]; var pile = new Stack<int>(); bool fait = false;
    for (int z0 = 0; z0 < vu.Length; z0++) {
      if (vu[z0] || exclu[z0] || !Perpetuel(z0, t, ageMin, nbMin, trou)) continue;
      int x0 = zw, x1 = 0, y0 = zh, y1 = 0, nz = 0; vu[z0] = true; pile.Push(z0);
      while (pile.Count > 0) {
        int z = pile.Pop(), x = z % zw, y = z / zw; nz++;
        x0 = Math.Min(x0, x); x1 = Math.Max(x1, x); y0 = Math.Min(y0, y); y1 = Math.Max(y1, y);
        for (int j = Math.Max(0, y - 1); j <= Math.Min(zh - 1, y + 1); j++) for (int i = Math.Max(0, x - 1); i <= Math.Min(zw - 1, x + 1); i++) {
          int v = j * zw + i; if (!vu[v] && Perpetuel(v, t, ageMin, nbMin, trou)) { vu[v] = true; pile.Push(v); }
        }
      }
      if (videoSeulement && !(x1 - x0 >= 5 && y1 - y0 >= 3 && nz * 2 >= (x1 - x0 + 1) * (y1 - y0 + 1) && Contraste(x0, y0, x1, y1) > 60 && VifDepuis(t, x0, y0, x1, y1) >= 300)) continue;
      for (int j = Math.Max(0, y0 - 1); j <= Math.Min(zh - 1, y1 + 1); j++) for (int i = Math.Max(0, x0 - 1); i <= Math.Min(zw - 1, x1 + 1); i++) exclu[j * zw + i] = video[j * zw + i] = true;
      fait = true;
    }
    return fait;
  }
  bool Perpetuel(int z, long t, int ageMin, int nbMin, int trou) { return t - dernierZ[z] <= trou && t - debut[z] >= ageMin && nb[z] >= nbMin; }

  // Depuis combien de temps le groupe est contrasté ET en mouvement : le contenu qui remplace un squelette ne l'est qu'un instant.
  long VifDepuis(long t, int x0, int y0, int x1, int y1) {
    long max = 0;
    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) {
      int z = y * zw + x; if (t - vifDernier[z] > 250) vifDebut[z] = t;
      vifDernier[z] = t; max = Math.Max(max, t - vifDebut[z]);
    }
    return max;
  }

  int Contraste(int x0, int y0, int x1, int y1) {   // écart entre les cases claires et sombres (5 % - 95 %), ou couleur vive
    var hist = new int[256]; int n = 0;
    for (int y = y0 * Z; y < Math.Min(h, (y1 + 1) * Z); y++) for (int x = x0 * Z; x < Math.Min(w, (x1 + 1) * Z); x++) {
      int k = (y * w + x) * 3; int a = Math.Max(refer[k], Math.Max(refer[k + 1], refer[k + 2])), b = Math.Min(refer[k], Math.Min(refer[k + 1], refer[k + 2]));
      hist[b]++; hist[a]++; n += 2;
    }
    int bas = 0, haut = 255, s = 0; while (bas < 255 && (s += hist[bas]) < n / 20) bas++;
    s = 0; while (haut > 0 && (s += hist[haut]) < n / 20) haut--;
    return haut - bas;
  }

  // Page blanche ou squelette : presque aucun détail contrasté (texte, image) là où l'écran a changé.
  bool EstPauvre() {
    int n = 0;
    for (int y = 1; y < h; y++) for (int x = 1; x < w; x++) {
      int i = y * w + x; if (!touche[i]) continue;
      int g = i * 3 + 1; if (Math.Abs(refer[g] - refer[g - 3]) > 30 || Math.Abs(refer[g] - refer[g - 3 * w]) > 30) n++;
    }
    return n * 100 < nbTouche * 5;
  }

  Verdict Decider(long t) {
    long calme = t - dernier;
    if (t >= Plafond) return Verdict.Plafond;
    if (!Adaptatif) return calme >= CalmePetit ? Verdict.Pret : Verdict.Attendre;
    if (calme < CalmePetit) return Verdict.Attendre;
    if (Etendue < AireInfime) return t >= SansEffet && (nbTouche == 0 || calme >= CalmeGrand) ? (nbTouche == 0 ? Verdict.Rien : Verdict.Pret) : Verdict.Attendre;
    if (calme >= CalmePauvre) return Verdict.Pret;
    if (EstPauvre()) return Verdict.Attendre;
    return calme >= (Etendue < AirePetite ? CalmePetit : CalmeGrand) ? Verdict.Pret : Verdict.Attendre;
  }

  // Réduit une image BGRA : moyenne de 16 points par case (un point sur deux dans chaque sens, un curseur de 2 px est vu).
  public static unsafe void Reduire(byte* p, int ligne, int w, int h, byte[] s) {
    fixed (byte* d0 = s) { byte* d = d0;
      for (int y = 0; y < h; y++) for (int x = 0; x < w; x++, d += 3) {
        int b = 0, g = 0, r = 0;
        for (int j = 0; j < C; j += 2) { byte* q = p + (long)(y * C + j) * ligne + x * C * 4; for (int i = 0; i < 4; i++, q += 8) { b += q[0]; g += q[1]; r += q[2]; } }
        d[0] = (byte)(b >> 4); d[1] = (byte)(g >> 4); d[2] = (byte)(r >> 4);
      } }
  }
}
