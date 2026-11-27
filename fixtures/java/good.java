import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

public class Sample {
    private final SimpleDateFormat format = new SimpleDateFormat("yyyy");

    public int unbox(Map<String, Integer> map) {
        Integer boxed = map.get("k");
        return boxed == null ? 0 : boxed;
    }

    public boolean references(String a, String b) {
        return Objects.equals(a, b);
    }

    public void foreach(List<String> list) {
        List<String> keep = new ArrayList<>();
        for (String s : list) {
            if (!s.isEmpty()) {
                keep.add(s);
            }
        }
        list.clear();
        list.addAll(keep);
    }

    public void iterateKeySet(Map<String, String> map, List<String> keys) {
        for (String k : map.keySet()) {
            keys.add(k);
        }
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof Sample;
    }

    @Override
    public int hashCode() {
        return 31;
    }

    public int parse(String value) {
        try {
            return Integer.parseInt(value);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    public String optional(String value) {
        return Optional.ofNullable(value).orElse("");
    }
}
