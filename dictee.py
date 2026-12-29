# Dictée (micro de la barre et téléphone) : serveur Whisper persistant, une requête JSON par ligne sur stdin.
# {"id", "fichier"} → {"id", "texte"} ou {"id", "erreur"}. Le modèle se charge à la 1re dictée ;
# après 60 s sans parole il quitte la carte graphique mais reste prêt en mémoire (il y revient en un instant),
# et le processus s'arrête seul au bout du temps donné par --garde (secondes, 600 par défaut).
import json, os, sys, threading, time

sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")

GARDE = int(sys.argv[sys.argv.index("--garde") + 1]) if "--garde" in sys.argv else 600
AMORCE = "Bonjour Claude, peux-tu m'aider ?"
modele = None
derniere = time.time()
verrou = threading.Lock()
ranger = None  # sort le modèle de la carte graphique


def repondre(d):
    sys.stdout.write(json.dumps(d, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def priorite():
    # une vidéo ou un jeu occupe souvent la carte graphique : ta phrase passe avant (6 s → 1 s constaté)
    try:
        import ctypes
        k, g = ctypes.windll.kernel32, ctypes.windll.gdi32
        k.GetCurrentProcess.restype = ctypes.c_void_p
        g.D3DKMTSetProcessSchedulingPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_int]
        return g.D3DKMTSetProcessSchedulingPriorityClass(k.GetCurrentProcess(), 4)
    except Exception:
        return -1


def ouvrir_whisper(whisper, torch, nom):
    # Le fichier d'OpenAI met 6 à 18 s à s'ouvrir (contrôle du fichier entier, poids tirés au hasard puis remplacés).
    # Une copie allégée, prête à l'emploi, est rangée à côté : ~2 s ensuite, et deux fois moins de mémoire.
    from whisper.model import ModelDimensions, Whisper
    f = os.path.join(os.path.expanduser("~"), ".cache", "whisper", nom + "-hey-claude.pt")
    if not os.path.exists(f):
        m = whisper.load_model(nom, device="cpu")
        etat = {k: v if ".ln" in k or "_ln" in k or "ln_" in k or "positional" in k else v.half() for k, v in m.state_dict().items()}
        d = {"dims": vars(m.dims), "etat": etat, "tetes": m.alignment_heads.to_dense(), "masque": m.decoder.mask}
        torch.save(d, f + ".part")
        os.replace(f + ".part", f)
    d = torch.load(f, map_location="cpu", weights_only=True, mmap=True)
    creux = torch.Tensor.to_sparse  # impossible sur des poids pas encore là : remis juste après
    torch.Tensor.to_sparse = lambda t, *a: t
    try:
        with torch.device("meta"):
            m = Whisper(ModelDimensions(**d["dims"]))
    finally:
        torch.Tensor.to_sparse = creux
    m.load_state_dict(d["etat"], assign=True)
    m.decoder.register_buffer("mask", d["masque"], persistent=False)
    m.register_buffer("alignment_heads", d["tetes"].to_sparse(), persistent=False)
    return m.eval()


def charger():
    # Whisper d'OpenAI (carte graphique) s'il est là, sinon faster-whisper (léger, tourne bien sur le processeur)
    global modele, ranger
    if modele is not None:
        return modele
    try:
        import torch, whisper
        if not torch.cuda.is_available():
            raise ImportError("pas de carte graphique")
    except ImportError as e:
        try:
            from faster_whisper import WhisperModel
        except ImportError:
            if "carte" not in str(e):
                raise
            m = whisper.load_model("small", device="cpu")
            modele = lambda f: m.transcribe(f, language="fr", fp16=False, initial_prompt=AMORCE)["text"]
            return modele
        m = WhisperModel("small", device="auto", compute_type="int8")
        modele = lambda f: "".join(s.text for s in m.transcribe(decoder(f), language="fr", initial_prompt=AMORCE, vad_filter=True)[0])
        return modele
    sys.stderr.write(f"priorité : {priorite()}\n")
    try:
        m = ouvrir_whisper(whisper, torch, "medium").to("cuda")
    except Exception as e:
        sys.stderr.write(f"copie allégée inutilisable : {e}\n")
        m = whisper.load_model("medium", device="cuda")

    def dire(f):
        if m.device.type != "cuda":
            m.to("cuda")
        return m.transcribe(f, language="fr", fp16=True, initial_prompt=AMORCE, condition_on_previous_text=False)["text"]

    def ranger_():
        if m.device.type == "cuda":
            m.to("cpu")
            torch.cuda.empty_cache()

    modele, ranger = dire, ranger_
    return modele


def decoder(f):
    # audio (m4a de l'iPhone, webm…) → 16 kHz mono : fait ici, le décodeur de faster-whisper casse avec les PyAV récents
    import av, numpy as np
    morceaux = []
    with av.open(f) as c:
        rs = av.AudioResampler(format="s16", layout="mono", rate=16000)
        for trame in c.decode(audio=0):
            morceaux += [x.to_ndarray().reshape(-1) for x in rs.resample(trame)]
        morceaux += [x.to_ndarray().reshape(-1) for x in rs.resample(None)]
    return np.concatenate(morceaux).astype(np.float32) / 32768.0


def veille():
    while True:
        time.sleep(5)
        calme = time.time() - derniere
        if calme > GARDE:
            os._exit(0)
        if calme > 60 and ranger and verrou.acquire(blocking=False):
            try:
                ranger()
            finally:
                verrou.release()


if "--prechauffer" in sys.argv:  # télécharge le modèle une fois (après l'installation automatique)
    charger()
    sys.exit(0)
threading.Thread(target=veille, daemon=True).start()
for ligne in sys.stdin:
    try:
        r = json.loads(ligne)
    except ValueError:
        continue
    derniere = time.time()
    with verrou:
        try:
            repondre({"id": r["id"], "texte": charger()(r["fichier"]).strip()})
        except Exception as e:
            repondre({"id": r["id"], "erreur": str(e)[:300]})
    derniere = time.time()
