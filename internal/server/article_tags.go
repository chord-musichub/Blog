package server

import (
	"sort"
	"strings"
)

// Only published labels can be suggested to other writers. Punctuation is
// meaningful (C, C++, C#); never try to infer synonyms from substrings.
func tagKey(tag string) string { return strings.ToLower(strings.Join(strings.Fields(tag), "")) }

type tagCatalog struct {
	names   map[string]string
	popular []string
}

func publishedTags(articles []Article) tagCatalog {
	freq := map[string]int{}
	variants := map[string]int{}
	catalog := tagCatalog{names: map[string]string{}}
	for _, a := range articles {
		if a.Status != stPublished {
			continue
		}
		for _, tag := range parseArticleTags(strings.Join(a.Tags, ",")) {
			key := tagKey(tag)
			freq[key]++
			variants[tag]++
			old := catalog.names[key]
			if variants[tag] > variants[old] || (variants[tag] == variants[old] && tag < old) {
				catalog.names[key] = tag
			}
		}
	}
	for _, name := range catalog.names {
		catalog.popular = append(catalog.popular, name)
	}
	sort.Slice(catalog.popular, func(i, j int) bool {
		a, b := catalog.popular[i], catalog.popular[j]
		if freq[tagKey(a)] == freq[tagKey(b)] {
			return a < b
		}
		return freq[tagKey(a)] > freq[tagKey(b)]
	})
	return catalog
}

func parseArticleTags(raw string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, part := range strings.FieldsFunc(raw, func(r rune) bool { return strings.ContainsRune(",，、;；\n\r", r) }) {
		name := strings.Join(strings.Fields(part), " ")
		key := tagKey(name)
		if key == "" || seen[key] || isNoticeTag(key) {
			continue
		}
		seen[key] = true
		out = append(out, name)
	}
	return out
}

func (catalog tagCatalog) normalize(raw string) []string {
	tags := parseArticleTags(raw)
	for i, tag := range tags {
		if name := catalog.names[tagKey(tag)]; name != "" {
			tags[i] = name
		}
	}
	return tags
}

func checkArticleTags(tags []string) string {
	if len(tags) > 10 {
		return "最多添加 10 个标签"
	}
	for _, tag := range tags {
		if len([]rune(tag)) > 32 {
			return "单个标签最多 32 个字"
		}
	}
	return ""
}
