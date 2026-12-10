package release

// Ported from Sonarr v4.0.20.3014 (cab419ade8ac7fcab5bf80394ee492abd35d5f5a):
// src/NzbDrone.Core/Parser/LanguageParser.cs (ParseLanguages; the subtitle file
// parsers are not part of release name parsing). Sonarr is GPL-3.0, like
// Kestrel.
//
// Sonarr numbers its languages differently from Radarr, past id 25. Kestrel has
// one language table, the one in language.go, so the languages found here are
// the shared values; compare languages by name when checking against Sonarr.

import (
	"math/bits"
	"regexp"

	"github.com/dlclark/regexp2"
)

var (
	cleanSeriesTitleLangRegex = ci(`.*?[_. ](S\d{2}(?:E\d{2,4})*[_. ].*)`).withGuard(hasSeasonPrefixGuard)

	languageRegexSeries = ci(`(?:\W|_)(?<english>\b(?:ing|eng)\b)|(?<italian>\b(?:ita|italian)\b)|(?<german>german\b|videomann|ger[. ]dub)|(?<flemish>flemish)|(?<greek>greek)|(?<french>(?:\W|_)(?:FR|VF|VF2|VFF|VFI|VFQ|TRUEFRENCH|FRENCH)(?:\W|_))|(?<russian>\b(?:rus|ru)\b)|(?<hungarian>\b(?:HUNDUB|HUN)\b)|(?<hebrew>\bHebDub\b)|(?<polish>\b(?:PL\W?DUB|DUB\W?PL|LEK\W?PL|PL\W?LEK)\b)|(?<chinese>\[(?:CH[ST]|BIG5|GB)\]|简|繁|字幕)|(?<bulgarian>\bbgaudio\b)|(?<spanish>\b(?:español|castellano|esp|spa(?!\(Latino\)))\b)|(?<ukrainian>\b(?:\dx?)?(?:ukr))|(?<thai>\b(?:THAI)\b)|(?<romanian>\b(?:RoDubbed|ROMANIAN)\b)|(?<catalan>[-,. ]cat[. ](?:DD|subs)|\b(?:catalan|catalán)\b)|(?<latvian>\b(?:lat|lav|lv)\b)|(?<turkish>\b(?:tur)\b)|(?<original>\b(?:orig|original)\b)`)

	// Pure-ASCII RE2 equivalent of languageRegexSeries (used when input is plain ASCII
	// and does not contain "spa(latino)", so spa(?!\(Latino\)) needs no lookahead).
	languageRegexSeriesASCII = regexp.MustCompile(`(?i)(?:[^a-zA-Z0-9])(?P<english>\b(?:ing|eng)\b)|` +
		`(?P<italian>\b(?:ita|italian)\b)|` +
		`(?P<german>german\b|videomann|ger[. ]dub)|` +
		`(?P<flemish>flemish)|` +
		`(?P<greek>greek)|` +
		`(?P<french>(?:[^a-zA-Z0-9])(?:FR|VF|VF2|VFF|VFI|VFQ|TRUEFRENCH|FRENCH)(?:[^a-zA-Z0-9]))|` +
		`(?P<russian>\b(?:rus|ru)\b)|` +
		`(?P<hungarian>\b(?:HUNDUB|HUN)\b)|` +
		`(?P<hebrew>\bHebDub\b)|` +
		`(?P<polish>\b(?:PL[^a-zA-Z0-9_]?DUB|DUB[^a-zA-Z0-9_]?PL|LEK[^a-zA-Z0-9_]?PL|PL[^a-zA-Z0-9_]?LEK)\b)|` +
		`(?P<chinese>\[(?:CH[ST]|BIG5|GB)\])|` +
		`(?P<bulgarian>\bbgaudio\b)|` +
		`(?P<spanish>\b(?:castellano|esp|spa)\b)|` +
		`(?P<ukrainian>\b(?:\dx?)?(?:ukr))|` +
		`(?P<thai>\b(?:THAI)\b)|` +
		`(?P<romanian>\b(?:RoDubbed|ROMANIAN)\b)|` +
		`(?P<catalan>[-,. ]cat[. ](?:DD|subs)|\bcatalan\b)|` +
		`(?P<latvian>\b(?:lat|lav|lv)\b)|` +
		`(?P<turkish>\b(?:tur)\b)|` +
		`(?P<original>\b(?:orig|original)\b)`)

	caseSensitiveLanguageRegexSeries = mustRx(`(?:(?i)(?<!SUB[\W|_|^]))(?:(?<lithuanian>\bLT\b)|(?<czech>\bCZ\b)|(?<polish>\bPL\b)|(?<bulgarian>\bBG\b)|(?<slovak>\bSK\b))(?:(?i)(?![\W|_|^]SUB))`, regexp2.None)
)

func hasSeasonPrefixGuard(s string) bool {
	for i := 1; i+3 < len(s); i++ {
		if b := s[i-1]; b != '_' && b != '.' && b != ' ' {
			continue
		}
		if (s[i] == 's' || s[i] == 'S') && s[i+1] >= '0' && s[i+1] <= '9' && s[i+2] >= '0' && s[i+2] <= '9' {
			return true
		}
	}
	return false
}

// languageWordsSeries are the full language names ParseLanguages looks for
// with a plain substring test, in Sonarr's order.
var languageWordsSeries = []struct {
	words []string
	lang  Language
}{
	{[]string{"spanish"}, LangSpanish},
	{[]string{"danish"}, LangDanish},
	{[]string{"dutch"}, LangDutch},
	{[]string{"japanese"}, LangJapanese},
	{[]string{"icelandic"}, LangIcelandic},
	{[]string{"mandarin", "cantonese", "chinese"}, LangChinese},
	{[]string{"korean"}, LangKorean},
	{[]string{"russian"}, LangRussian},
	{[]string{"polish"}, LangPolish},
	{[]string{"vietnamese"}, LangVietnamese},
	{[]string{"swedish"}, LangSwedish},
	{[]string{"norwegian"}, LangNorwegian},
	{[]string{"finnish"}, LangFinnish},
	{[]string{"turkish"}, LangTurkish},
	{[]string{"portuguese"}, LangPortuguese},
	{[]string{"hungarian"}, LangHungarian},
	{[]string{"hebrew"}, LangHebrew},
	{[]string{"arabic"}, LangArabic},
	{[]string{"hindi"}, LangHindi},
	{[]string{"malayalam"}, LangMalayalam},
	{[]string{"ukrainian"}, LangUkrainian},
	{[]string{"bulgarian"}, LangBulgarian},
	{[]string{"slovak"}, LangSlovak},
	{[]string{"brazilian", "dublado"}, LangPortugueseBR},
	{[]string{"latino"}, LangSpanishLatino},
	{[]string{"latvian"}, LangLatvian},
}

var caseSensitiveGroupsSeries = []struct {
	group string
	lang  Language
}{
	{"lithuanian", LangLithuanian},
	{"czech", LangCzech},
	{"polish", LangPolish},
	{"bulgarian", LangBulgarian},
	{"slovak", LangSlovak},
}

// languageGroupsSeries lists the LanguageRegex groups in the order Sonarr adds
// their languages. There is no "dutch" group in the regex; Sonarr checks one
// anyway, so it never matches.
var languageGroupsSeries = []struct {
	group string
	lang  Language
}{
	{"english", LangEnglish},
	{"italian", LangItalian},
	{"german", LangGerman},
	{"flemish", LangFlemish},
	{"greek", LangGreek},
	{"french", LangFrench},
	{"russian", LangRussian},
	{"dutch", LangDutch},
	{"hungarian", LangHungarian},
	{"hebrew", LangHebrew},
	{"polish", LangPolish},
	{"chinese", LangChinese},
	{"bulgarian", LangBulgarian},
	{"ukrainian", LangUkrainian},
	{"spanish", LangSpanish},
	{"thai", LangThai},
	{"romanian", LangRomanian},
	{"catalan", LangCatalan},
	{"latvian", LangLatvian},
	{"turkish", LangTurkish},
	{"original", LangOriginal},
}

const langEnglishBitSeries = 62

var (
	sonarrLangAC        *asciiAC
	sonarrLangGroupIdxs []langGroupIdx
)

func init() {
	var pairs []acPair
	for i, w := range languageWordsSeries {
		for _, word := range w.words {
			pairs = append(pairs, acPair{lit: word, id: uint16(i)})
		}
	}
	pairs = append(pairs, acPair{lit: "english", id: langEnglishBitSeries})
	for _, w := range []string{
		"ing", "eng", "ita", "italian", "rus", "ru", "hundub", "hun", "hebdub",
		"bgaudio", "castellano", "esp", "spa", "thai", "rodubbed", "romanian",
		"catalan", "lat", "lav", "lv", "tur", "orig", "original",
	} {
		pairs = append(pairs, acPair{lit: w, id: langRegexBit, wordOnly: true})
	}
	// Note: french in Sonarr uses (?:\W|_) which allows '_' around FR/VF/... so
	// check those via non-wordOnly only if rare or include wordOnly:false for longer ones;
	// for short 2-3 char french codes, check with wordOnly:false only with sep or wait:
	// _FR_ has '_' which IS a word char, so include "_fr_", "_vf_" etc. or keep wordOnly:true + "_fr_"!
	for _, f := range []string{"fr", "vf", "vf2", "vff", "vfi", "vfq", "truefrench", "french"} {
		pairs = append(pairs, acPair{lit: f, id: langRegexBit, wordOnly: true})
		pairs = append(pairs, acPair{lit: "_" + f, id: langRegexBit})
		pairs = append(pairs, acPair{lit: f + "_", id: langRegexBit})
	}
	for _, stem := range []string{
		"german", "videomann", "ger.dub", "ger dub", "flemish", "greek",
		"dub", "lek", "[chs]", "[cht]", "[big5]", "[gb]", "ukr",
		"cat.", "cat ",
	} {
		pairs = append(pairs, acPair{lit: stem, id: langRegexBit})
	}
	sonarrLangAC = buildASCIIAC(pairs)

	for _, g := range languageGroupsSeries {
		if idx := languageRegexSeriesASCII.SubexpIndex(g.group); idx > 0 {
			sonarrLangGroupIdxs = append(sonarrLangGroupIdxs, langGroupIdx{idx: idx, lang: g.lang})
		}
	}
}

func hasUpperLangCodeSonarr(s string) bool {
	n := len(s)
	for i := 0; i+1 < n; i++ {
		a, b := s[i], s[i+1]
		if a < 'A' || a > 'Z' || b < 'A' || b > 'Z' {
			continue
		}
		if (i > 0 && isASCIIWord(s[i-1])) || (i+2 < n && isASCIIWord(s[i+2])) {
			continue
		}
		if (a == 'L' && b == 'T') ||
			(a == 'C' && b == 'Z') ||
			(a == 'P' && b == 'L') ||
			(a == 'B' && b == 'G') ||
			(a == 'S' && b == 'K') {
			return true
		}
	}
	return false
}

// parseLanguagesSeries ports Sonarr's LanguageParser.ParseLanguages.
func parseLanguagesSeries(title string) []Language {
	title = cleanSeriesTitleLangRegex.replace(title, "$1")

	mask, nonASCII := sonarrLangAC.scanBitmask(title)
	var languages []Language

	wordMask := mask &^ ((uint64(1) << langRegexBit) | (uint64(1) << langEnglishBitSeries))
	for w := wordMask; w != 0; {
		i := bits.TrailingZeros64(w)
		w &= w - 1
		languages = append(languages, languageWordsSeries[i].lang)
	}

	if hasUpperLangCodeSonarr(title) || mask&(uint64(1)<<langRegexBit) != 0 || nonASCII {
		languages = append(languages, regexLanguagesSeriesFast(title, mask&(uint64(1)<<langRegexBit) != 0, nonASCII)...)
	}

	if mask&(uint64(1)<<langEnglishBitSeries) != 0 {
		languages = append(languages, LangEnglish)
	}

	if len(languages) == 0 {
		return []Language{LangUnknown}
	}

	if len(languages) == 1 && languages[0] == LangGerman {
		if germanDualLanguageRegex.isMatch(title) {
			languages = append(languages, LangOriginal)
		} else if germanMultiLanguageRegex.isMatch(title) {
			languages = append(languages, LangOriginal, LangEnglish)
		}
	}

	return distinctLanguages(languages)
}

func regexLanguagesSeriesFast(title string, hasStem, nonASCII bool) []Language {
	var languages []Language

	// Case sensitive: Sonarr reads the first match only.
	if hasUpperLangCodeSonarr(title) {
		if m := caseSensitiveLanguageRegexSeries.match(title); m != nil {
			for _, g := range caseSensitiveGroupsSeries {
				if hasGroup(m, g.group) {
					languages = append(languages, g.lang)
				}
			}
		}
	}

	// Case insensitive
	if hasStem || nonASCII {
		if !nonASCII && isPlainASCII(title) && !hasCI(title, "spa(latino)") {
			for _, sub := range languageRegexSeriesASCII.FindAllStringSubmatchIndex(title, -1) {
				for _, g := range sonarrLangGroupIdxs {
					if sub[2*g.idx] >= 0 {
						languages = append(languages, g.lang)
					}
				}
			}
		} else {
			for _, m := range languageRegexSeries.matchAll(title) {
				for _, g := range languageGroupsSeries {
					if hasGroup(m, g.group) {
						languages = append(languages, g.lang)
					}
				}
			}
		}
	}

	return languages
}
