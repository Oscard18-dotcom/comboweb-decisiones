import weka.classifiers.Classifier;
import weka.classifiers.Evaluation;
import weka.classifiers.bayes.NaiveBayes;
import weka.classifiers.functions.LinearRegression;
import weka.classifiers.rules.ZeroR;
import weka.classifiers.trees.J48;
import weka.classifiers.trees.REPTree;
import weka.core.Instances;
import weka.core.converters.ConverterUtils.DataSource;
import weka.filters.Filter;
import weka.filters.unsupervised.attribute.Remove;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * Analisis con Weka (libreria Java) de los conjuntos ARFF de EN COMBO.
 * Uso:  java -cp 'lib/*:clases' AnalisisWeka archivo.arff [atributo1,atributo2]
 *   El segundo argumento (opcional) lista atributos que se EXCLUYEN del analisis (por ejemplo, los que
 *   definen directamente la clase y darian un resultado enganoso).
 * Escribe UN objeto JSON en la salida estandar. La clase es el ultimo atributo.
 *   - Clase nominal  -> ZeroR (linea base), J48 (arbol de decision) y Naive Bayes.
 *   - Clase numerica -> ZeroR (linea base), Regresion lineal y REPTree (arbol de regresion).
 * Todos se evaluan con validacion cruzada de 10 particiones (semilla 1).
 */
public class AnalisisWeka {
    static String esc(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': break;
                case '\t': b.append("\\t"); break;
                default: if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        return b.append('"').toString();
    }
    static String num(double d) { return Double.isNaN(d) || Double.isInfinite(d) ? "null" : String.format(java.util.Locale.ROOT, "%.4f", d); }

    static void fallo(String m) { System.out.println("{\"error\":" + esc(m) + "}"); System.exit(1); }

    public static void main(String[] args) {
        if (args.length < 1 || args.length > 2) { fallo("Uso: AnalisisWeka archivo.arff [atributos_a_excluir]"); return; }
        try {
            Instances datos = new DataSource(args[0]).getDataSet();
            List<String> excluidos = new ArrayList<>();
            if (args.length == 2 && !args[1].isEmpty()) {
                StringBuilder idx = new StringBuilder();
                for (String nombre : args[1].split(",")) {
                    weka.core.Attribute a = datos.attribute(nombre.trim());
                    if (a == null || a.index() == datos.numAttributes() - 1) continue;
                    if (idx.length() > 0) idx.append(',');
                    idx.append(a.index() + 1); excluidos.add(a.name());
                }
                if (idx.length() > 0) {
                    Remove r = new Remove(); r.setAttributeIndices(idx.toString()); r.setInputFormat(datos);
                    datos = Filter.useFilter(datos, r);
                }
            }
            if (datos.numInstances() < 10) { fallo("Hay muy pocas filas (" + datos.numInstances() + ") para analizar; se necesitan al menos 10."); return; }
            datos.setClassIndex(datos.numAttributes() - 1);
            boolean numerica = datos.classAttribute().isNumeric();
            int folds = Math.min(10, datos.numInstances());

            List<Classifier> modelos = new ArrayList<>();
            List<String> nombres = new ArrayList<>();
            modelos.add(new ZeroR()); nombres.add("ZeroR (linea base: siempre lo mas comun)");
            if (numerica) {
                modelos.add(new LinearRegression()); nombres.add("Regresion lineal");
                modelos.add(new REPTree()); nombres.add("REPTree (arbol de regresion)");
            } else {
                J48 j48 = new J48(); j48.setMinNumObj(5);
                modelos.add(j48); nombres.add("J48 (arbol de decision)");
                modelos.add(new NaiveBayes()); nombres.add("Naive Bayes");
            }

            StringBuilder out = new StringBuilder("{");
            out.append("\"instancias\":").append(datos.numInstances());
            out.append(",\"atributos\":").append(datos.numAttributes() - 1);
            out.append(",\"excluidos\":[");
            for (int i = 0; i < excluidos.size(); i++) { if (i > 0) out.append(','); out.append(esc(excluidos.get(i))); }
            out.append(']');
            out.append(",\"clase\":").append(esc(datos.classAttribute().name()));
            out.append(",\"tipo\":").append(esc(numerica ? "numerica" : "nominal"));
            out.append(",\"validacion\":").append(esc(folds + " particiones (validacion cruzada)"));
            out.append(",\"resultados\":[");
            String mejorTexto = ""; String mejorNombre = ""; double mejorPuntaje = Double.NEGATIVE_INFINITY;
            for (int i = 0; i < modelos.size(); i++) {
                Evaluation ev = new Evaluation(datos);
                ev.crossValidateModel(modelos.get(i), datos, folds, new Random(1));
                if (i > 0) out.append(',');
                out.append("{\"algoritmo\":").append(esc(nombres.get(i)));
                double puntaje;
                if (numerica) {
                    double corr = ev.correlationCoefficient();
                    out.append(",\"correlacion\":").append(num(corr)).append(",\"mae\":").append(num(ev.meanAbsoluteError())).append(",\"rmse\":").append(num(ev.rootMeanSquaredError()));
                    puntaje = Double.isNaN(corr) ? -1 : corr;
                } else {
                    out.append(",\"exactitud\":").append(num(ev.pctCorrect() / 100.0)).append(",\"kappa\":").append(num(ev.kappa()));
                    puntaje = ev.pctCorrect();
                }
                out.append('}');
                if (i > 0 && puntaje > mejorPuntaje) { mejorPuntaje = puntaje; mejorNombre = nombres.get(i); mejorTexto = null; mejorIdx = i; }
            }
            out.append("]");
            // Modelo final entrenado con TODOS los datos (el mejor de la validacion cruzada).
            Classifier m = modelos.get(mejorIdx);
            m.buildClassifier(datos);
            String texto = m.toString();
            if (texto.length() > 6000) texto = texto.substring(0, 6000) + "\n... (se recorto; abre el ARFF en Weka para verlo completo)";
            out.append(",\"mejor\":").append(esc(mejorNombre));
            out.append(",\"modelo\":").append(esc(texto));
            out.append(",\"weka\":").append(esc(weka.core.Version.VERSION));
            out.append('}');
            System.out.println(out);
        } catch (Throwable e) {
            fallo("No se pudo analizar el archivo: " + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
        }
    }
    static int mejorIdx = 1;
}
