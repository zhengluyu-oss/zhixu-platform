package xyz.luyu.diary.ai;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

final class DiaryRetrievalTerms {
    private static final int MAX_TERMS = 12;
    private static final int MAX_PHRASE_LENGTH = 24;
    private static final Pattern SEPARATORS = Pattern.compile(
            "请问|能不能|能否|能帮我|帮我|可以|告诉我|看一[看下]|梳理|总结|回顾|一下|"
                    + "这段时间|这些日子|最近|近期|以前|有哪些|有什么|有没有|怎么样|怎么|怎样|如何|"
                    + "是否|哪些|什么|[的了吗呢嘛]|[^\\p{L}\\p{N}]+");
    private static final Pattern HAN = Pattern.compile("\\p{IsHan}+");
    private static final Set<String> GENERIC = Set.of(
            "关于", "请", "我", "我的", "给我", "帮", "想", "了解", "日记", "记录", "变化", "不同", "情况",
            "方面", "为什么", "原因", "感觉", "事情", "有没有", "具体", "详细", "一直", "什么样",
            "the", "and", "for", "from", "how", "what", "about", "diary", "recent", "changes");

    private DiaryRetrievalTerms() {}

    static List<String> fromQuestion(String question) {
        if (question == null || question.isBlank()) return List.of();
        String[] phrases = SEPARATORS.split(question.toLowerCase(Locale.ROOT));
        Set<String> terms = new LinkedHashSet<>();
        for (String phrase : phrases) {
            if (phrase.length() <= MAX_PHRASE_LENGTH) add(terms, phrase);
        }
        for (String phrase : phrases) {
            if (terms.size() == MAX_TERMS) break;
            if (!HAN.matcher(phrase).matches() || GENERIC.contains(phrase)) continue;
            for (int offset = 0; offset < phrase.length() - 1 && terms.size() < MAX_TERMS; offset++) {
                add(terms, phrase.substring(offset, offset + 2));
            }
        }
        return List.copyOf(terms);
    }

    private static void add(Set<String> terms, String phrase) {
        if (terms.size() < MAX_TERMS && phrase.length() >= 2 && !GENERIC.contains(phrase)
                && phrase.codePoints().anyMatch(Character::isLetter)) {
            terms.add(phrase);
        }
    }
}
