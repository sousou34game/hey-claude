using System;
using System.Collections.Generic;

// Compiler avec les cinq sources de Pilote et /main:TestVues.
// Ces tests n'ouvrent aucun processus Claude et ne capturent pas le bureau.
static class TestVues {
    static int nombre;
    static void Verifier(bool condition) {
        nombre++;
        if (!condition) throw new Exception("Test " + nombre + " en échec");
    }
    static void Main() {
        var vue = new Cerveau.DerniereVue();
        Verifier(!vue.Identique("a", "1", 0));
        vue.Confirmer("a", "1", 17);
        Verifier(vue.Identique("a", "1", 18));
        Verifier(!vue.Identique("a", "2", 18));
        Verifier(!vue.Identique("b", "1", 18));
        Verifier(!vue.Identique("a", "", 18));
        Verifier(!vue.Identique("a", "1", 16));
        Verifier(!vue.Identique("a", "1", 30017));
        Verifier(!new Cerveau.DerniereVue().Identique("a", "1", 18));
        vue.Confirmer(null, null, 18);
        Verifier(!vue.Identique("a", "1", 19));
        var m = new Cerveau.Mesure();
        m.Lire(null);
        Verifier(!m.connue);
        m.Lire(new Dictionary<string,object>{{"output_tokens", 4}});
        Verifier(!m.connue);
        m.Lire(new Dictionary<string,object>{{"input_tokens", 28}, {"output_tokens", 8},
           {"cache_read_input_tokens", 1234}, {"cache_creation_input_tokens", 12}});
        Verifier(m.connue && m.entree==28 && m.sortie==8 && m.lecture==1234 && m.ecriture==12);
        var modes = new List<string>();
        Func<string[],string> lire = a => { modes.Add(a[3]); return ",\"nom\":\"champ\""; };
        var lot = new [] {"sous-lot","2","10","20","30","40","50","60"};
        string resultat = Pilote.SousLot(lot,lire,()=>false);
        Verifier(String.Join(",",modes)=="2,1,1");
        var js = new System.Web.Script.Serialization.JavaScriptSerializer();
        var objet = js.Deserialize<Dictionary<string,object>>("{\"ok\":true"+resultat+"}");
        Verifier(((System.Collections.ArrayList)objet["champs"]).Count == 3);
        modes.Clear();
        lot[1]="3";
        Pilote.SousLot(lot,lire,()=>false);
        Verifier(String.Join(",",modes)=="3,3,3");
        modes.Clear();
        Verifier(Pilote.SousLot(lot,lire,()=>modes.Count>0)==",\"stop\":true" && modes.Count==1);
        bool refuse=false;
        try { Pilote.SousLot(new [] {"sous-lot","3","10","20","30"},lire,()=>false); }
        catch(ArgumentException) { refuse=true; }
        Verifier(refuse);
        int[] zone = { -100, 50, 1800, 900 };
        var bande = Pilote.Bande(zone,300,20);
        Verifier(bande[0]==-100 && bande[1]==252 && bande[2]==1800 && bande[3]==116);
        Verifier(Pilote.Bande(zone,52,15)[1]==50);
        bande=Pilote.Bande(zone,930,16);
        Verifier(bande[1]+bande[3]==950);
        Verifier(Object.ReferenceEquals(zone,Pilote.Bande(zone,-5,20)));
        Verifier(Object.ReferenceEquals(zone,Pilote.Bande(zone,100,999)));
        Console.WriteLine(nombre + " vérifications réussies.");
    }
}
