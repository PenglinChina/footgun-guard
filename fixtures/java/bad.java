import java.text.SimpleDateFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;

public class Sample {
    private static final SimpleDateFormat FORMAT = new SimpleDateFormat("yyyy");

    public int unbox(Map<String, Integer> map) {
        int value = map.get("k");
        return value;
    }

    public boolean references(String a, String b) {
        return a == b;
    }

    public void foreach(List<String> list) {
        for (String s : list) {
            list.remove(s);
        }
    }

    public void foreachKeySet(Map<String, String> map) {
        for (String k : map.keySet()) {
            map.remove(k);
        }
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof Sample;
    }

    public void swallow() {
        try {
            Integer.parseInt("x");
        } catch (Exception e) {
        }
    }

    public String optional(String value) {
        Optional<String> optional = Optional.of(value);
        return optional.get();
    }
}
