package xyz.luyu.diary.ai;

import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/** Recognizes explicit qualifiers on the same action in diary evidence. */
final class DiaryFactConsistency {
    private static final Pattern SENTENCE = Pattern.compile("[。！？!?；;\\n]");
    private static final Pattern CLAUSE = Pattern.compile("[，,、]|但(?:是)?|不过|后来|随后|最后|结果|而是");
    private static final Pattern QUALIFIER = Pattern.compile(
            "没有|并未|未曾|不曾|尚未|还没|从未|未能|没(?:有)?|计划|打算|准备|想要|预计|拟于");
    private static final Pattern CONDITION = Pattern.compile("如果|假如|倘若|若要|只要|只有|前提是");
    private static final Pattern CONSEQUENCE = Pattern.compile("[，,]|那么|就|才|则");
    private static final Pattern UNCERTAIN = Pattern.compile("可能|也许|或许|或可|疑似|不确定|尚不清楚");
    private static final Pattern DONE = Pattern.compile("已经|确实|实际|完成(?:了)?|进行了|曾经|(?<!未)已");
    private static final Pattern PERFECTIVE = Pattern.compile("([\\p{IsHan}]{2,24})了(?=$|[0-9一二三四五六七八九十半])");
    private static final Pattern PREFIX = Pattern.compile(
            "^(?:\\s|记录显示|记录表明|日记记录|用户|作者|本人|我|今天|昨天|今日|昨日|周末|明天|当时|"
                    + "当天|已经|确实|实际|完成(?:了)?|进行了|曾经|已|去)+");
    private static final int CONTEXT_CHARS = 64;
    private static final int MAX_QUOTE_OCCURRENCES = 8;

    private DiaryFactConsistency() {}

    static Set<String> completedActions(String statement) {
        Set<String> actions = new HashSet<>();
        for (String sentence : SENTENCE.split(statement)) {
            if (CONDITION.matcher(sentence).find()) continue;
            for (String clause : CLAUSE.split(sentence)) {
                if (QUALIFIER.matcher(clause).find() || UNCERTAIN.matcher(clause).find()) continue;
                var marker = DONE.matcher(clause);
                if (marker.find()) addAction(actions, clause.substring(marker.end()));
                else {
                    var perfective = PERFECTIVE.matcher(clause);
                    if (perfective.find()) addAction(actions, perfective.group(1));
                }
            }
        }
        return actions;
    }

    static boolean contradicts(Set<String> actions, String quote, String source) {
        if (actions.isEmpty()) return false;
        int position = source.indexOf(quote);
        for (int i = 0; position >= 0 && i < MAX_QUOTE_OCCURRENCES; i++) {
            String surroundings = quoteContext(quote, source, position);
            Set<String> recordedActions = completedActions(surroundings);
            for (String action : actions) {
                if (recordedActions.stream().anyMatch(recorded -> matches(action, recorded))) continue;
                if (matchesQualifiedAction(action, surroundings)) return true;
            }
            position = source.indexOf(quote, position + quote.length());
        }
        return false;
    }

    private static String quoteContext(String quote, String source, int position) {
        String before = source.substring(Math.max(0, position - CONTEXT_CHARS), position);
        var boundary = SENTENCE.matcher(before);
        int afterLastBoundary = 0;
        while (boundary.find()) afterLastBoundary = boundary.end();
        int end = position + quote.length();
        if (SENTENCE.matcher(quote.substring(quote.length() - 1)).matches()) {
            return before.substring(afterLastBoundary) + quote;
        }
        String after = source.substring(end, Math.min(source.length(), end + CONTEXT_CHARS));
        boundary = SENTENCE.matcher(after);
        return before.substring(afterLastBoundary) + quote + (boundary.find() ? after.substring(0, boundary.start()) : after);
    }

    private static boolean matchesQualifiedAction(String action, String source) {
        for (String sentence : SENTENCE.split(source)) {
            var condition = CONDITION.matcher(sentence);
            if (condition.find()) {
                var consequence = CONSEQUENCE.matcher(sentence.substring(condition.end()));
                if (consequence.find() && matches(action, clauseStart(sentence.substring(condition.end() + consequence.end())))) {
                    return true;
                }
            }
            for (String clause : CLAUSE.split(sentence)) {
                var qualifier = QUALIFIER.matcher(clause);
                if (qualifier.find() && matches(action, clause.substring(qualifier.end()))) return true;
            }
        }
        return false;
    }

    private static String clauseStart(String text) {
        var boundary = CLAUSE.matcher(text);
        return boundary.find() ? text.substring(0, boundary.start()) : text;
    }

    private static boolean matches(String action, String recorded) {
        String text = PREFIX.matcher(recorded.strip()).replaceFirst("");
        return text.contains(action) || text.length() >= 2 && action.startsWith(text);
    }

    private static void addAction(Set<String> actions, String text) {
        String action = PREFIX.matcher(text.strip()).replaceFirst("").replaceFirst("了$", "").strip();
        if (action.length() >= 2 && action.length() <= 24) actions.add(action);
    }
}
