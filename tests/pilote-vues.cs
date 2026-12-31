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
        Console.WriteLine(nombre + " vérifications réussies.");
    }
}
