package release

// Ported from Radarr v5.28.0.10274 (54cbbe05d976ac053744012f8b48d44e384e2d41):
// src/NzbDrone.Core/Parser/LanguageParser.cs (ParseLanguages; the subtitle
// file parsers are not part of release name parsing). Radarr is GPL-3.0, like
// Kestrel.

import (
	"math/bits"
	"regexp"

	"github.com/dlclark/regexp2"
)

var (
	languageRegex = cix(`(?:\W|_|^)(?<english>\beng\b)|
                                                                            (?<italian>\b(?:ita|italian)\b)|
                                                                            (?<german>(?:swiss)?german\b|videomann|ger[. ]dub|\bger\b)|
                                                                            (?<flemish>flemish)|
                                                                            (?<bulgarian>bgaudio)|
                                                                            (?<romanian>rodubbed)|
                                                                            (?<brazilian>\b(dublado|pt-BR)\b)|
                                                                            (?<greek>greek)|
                                                                            (?<french>\b(?:FR|VO|VF|VFF|VFQ|VFI|VF2|TRUEFRENCH|FRENCH|FRE|FRA)\b)|
                                                                            (?<russian>\b(?:rus|ru)\b)|
                                                                            (?<hungarian>\b(?:HUNDUB|HUN)\b)|
                                                                            (?<hebrew>\b(?:HebDub|HebDubbed)\b)|
                                                                            (?<polish>\b(?:PL\W?DUB|DUB\W?PL|LEK\W?PL|PL\W?LEK)\b)|
                                                                            (?<chinese>\[(?:CH[ST]|BIG5|GB)\]|简|繁|字幕)|
                                                                            (?<ukrainian>(?:(?:\dx)?UKR))|
                                                                            (?<spanish>\b(?:español|castellano)\b)|
                                                                            (?<catalan>\b(?:catalan?|catalán|català)\b)|
                                                                            (?<latvian>\b(?:lat|lav|lv)\b)|
                                                                            (?<telugu>\btel\b)|
                                                                            (?<vietnamese>\bVIE\b)|
                                                                            (?<japanese>\bJAP\b)|
                                                                            (?<korean>\bKOR\b)|
                                                                            (?<urdu>\burdu\b)|
                                                                            (?<romansh>\b(?:romansh|rumantsch|romansch)\b)|
                                                                            (?<mongolian>\b(?:mongolian|khalkha)\b)|
                                                                            (?<georgian>\b(?:georgian|geo|ka|kat)\b)|
                                                                            (?<original>\b(?:orig|original)\b)`)

	// Pure-ASCII Go RE2 equivalent of languageRegex (used when input is plain ASCII:
	// omits only non-ASCII alternatives 简/繁/字幕/español/catalán/català which cannot match ASCII).
	languageRegexASCII = regexp.MustCompile(`(?i)(?:[^a-zA-Z0-9]|^)(?P<english>\beng\b)|` +
		`(?P<italian>\b(?:ita|italian)\b)|` +
		`(?P<german>(?:swiss)?german\b|videomann|ger[. ]dub|\bger\b)|` +
		`(?P<flemish>flemish)|` +
		`(?P<bulgarian>bgaudio)|` +
		`(?P<romanian>rodubbed)|` +
		`(?P<brazilian>\b(?:dublado|pt-BR)\b)|` +
		`(?P<greek>greek)|` +
		`(?P<french>\b(?:FR|VO|VF|VFF|VFQ|VFI|VF2|TRUEFRENCH|FRENCH|FRE|FRA)\b)|` +
		`(?P<russian>\b(?:rus|ru)\b)|` +
		`(?P<hungarian>\b(?:HUNDUB|HUN)\b)|` +
		`(?P<hebrew>\b(?:HebDub|HebDubbed)\b)|` +
		`(?P<polish>\b(?:PL[^a-zA-Z0-9_]?DUB|DUB[^a-zA-Z0-9_]?PL|LEK[^a-zA-Z0-9_]?PL|PL[^a-zA-Z0-9_]?LEK)\b)|` +
		`(?P<chinese>\[(?:CH[ST]|BIG5|GB)\])|` +
		`(?P<ukrainian>(?:(?:\dx)?UKR))|` +
		`(?P<spanish>\bcastellano\b)|` +
		`(?P<catalan>\bcatalan?\b)|` +
		`(?P<latvian>\b(?:lat|lav|lv)\b)|` +
		`(?P<telugu>\btel\b)|` +
		`(?P<vietnamese>\bVIE\b)|` +
		`(?P<japanese>\bJAP\b)|` +
		`(?P<korean>\bKOR\b)|` +
		`(?P<urdu>\burdu\b)|` +
		`(?P<romansh>\b(?:romansh|rumantsch|romansch)\b)|` +
		`(?P<mongolian>\b(?:mongolian|khalkha)\b)|` +
		`(?P<georgian>\b(?:georgian|geo|ka|kat)\b)|` +
		`(?P<original>\b(?:orig|original)\b)`)

	caseSensitiveLanguageRegex = mustRx(`(?:(?i)(?<!SUB[\W|_|^]))(?:(?<english>\bEN\b)|
                                                                                                          (?<lithuanian>\bLT\b)|
                                                                                                          (?<czech>\bCZ\b)|
                                                                                                          (?<polish>\bPL\b)|
                                                                                                          (?<bulgarian>\bBG\b)|
                                                                                                          (?<slovak>\bSK\b)|
                                                                                                          (?<german>\bDE\b)|
                                                                                                          (?<spanish>\b(?<!DTS[._ -])ES\b))(?:(?i)(?![\W|_|^]SUB))`, regexp2.IgnorePatternWhitespace)

	germanDualLanguageRegex  = ci(`(?<!WEB[-_. ]?)\bDL\b`).withGuard(func(s string) bool { return hasCI(s, "dl") })
	germanMultiLanguageRegex = ci(`\bML\b`).withGuard(func(s string) bool { return hasCI(s, "ml") })
)

// languageWords are the full language names ParseLanguages looks for with a
// plain substring test, in Radarr's order. Several words may share a language.
var languageWords = []struct {
	words []string
	lang  Language
}{
	{[]string{"english"}, LangEnglish},
	{[]string{"spanish"}, LangSpanish},
	{[]string{"danish"}, LangDanish},
	{[]string{"dutch"}, LangDutch},
	{[]string{"japanese"}, LangJapanese},
	{[]string{"icelandic"}, LangIcelandic},
	{[]string{"mandarin", "cantonese", "chinese"}, LangChinese},
	{[]string{"korean"}, LangKorean},
	{[]string{"russian"}, LangRussian},
	{[]string{"romanian"}, LangRomanian},
	{[]string{"hindi"}, LangHindi},
	{[]string{"arabic"}, LangArabic},
	{[]string{"thai"}, LangThai},
	{[]string{"bulgarian"}, LangBulgarian},
	{[]string{"polish"}, LangPolish},
	{[]string{"vietnamese"}, LangVietnamese},
	{[]string{"swedish"}, LangSwedish},
	{[]string{"norwegian"}, LangNorwegian},
	{[]string{"finnish"}, LangFinnish},
	{[]string{"turkish"}, LangTurkish},
	{[]string{"portuguese"}, LangPortuguese},
	{[]string{"brazilian"}, LangPortugueseBR},
	{[]string{"hungarian"}, LangHungarian},
	{[]string{"hebrew"}, LangHebrew},
	{[]string{"ukrainian"}, LangUkrainian},
	{[]string{"persian"}, LangPersian},
	{[]string{"bengali"}, LangBengali},
	{[]string{"slovak"}, LangSlovak},
	{[]string{"latvian"}, LangLatvian},
	{[]string{"latino"}, LangSpanishLatino},
	{[]string{"tamil"}, LangTamil},
	{[]string{"telugu"}, LangTelugu},
	{[]string{"malayalam"}, LangMalayalam},
	{[]string{"kannada"}, LangKannada},
	{[]string{"albanian"}, LangAlbanian},
	{[]string{"afrikaans"}, LangAfrikaans},
	{[]string{"marathi"}, LangMarathi},
	{[]string{"tagalog"}, LangTagalog},
}

// caseSensitiveGroups lists the CaseSensitiveLanguageRegex groups in the order
// Radarr adds their languages.
var caseSensitiveGroups = []struct {
	group string
	lang  Language
}{
	{"english", LangEnglish},
	{"lithuanian", LangLithuanian},
	{"czech", LangCzech},
	{"polish", LangPolish},
	{"bulgarian", LangBulgarian},
	{"slovak", LangSlovak},
	{"spanish", LangSpanish},
	{"german", LangGerman},
}

// languageGroups lists the LanguageRegex groups in the order Radarr adds
// their languages. There is no "dutch" group in the regex; Radarr checks one
// anyway, so it never matches.
var languageGroups = []struct {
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
	{"bulgarian", LangBulgarian},
	{"brazilian", LangPortugueseBR},
	{"dutch", LangDutch},
	{"hungarian", LangHungarian},
	{"hebrew", LangHebrew},
	{"polish", LangPolish},
	{"chinese", LangChinese},
	{"spanish", LangSpanish},
	{"catalan", LangCatalan},
	{"ukrainian", LangUkrainian},
	{"latvian", LangLatvian},
	{"romanian", LangRomanian},
	{"telugu", LangTelugu},
	{"vietnamese", LangVietnamese},
	{"japanese", LangJapanese},
	{"korean", LangKorean},
	{"urdu", LangUrdu},
	{"romansh", LangRomansh},
	{"mongolian", LangMongolian},
	{"georgian", LangGeorgian},
	{"original", LangOriginal},
}

const langRegexBit = 63

type langGroupIdx struct {
	idx  int
	lang Language
}

var (
	radarrLangAC        *asciiAC
	radarrLangGroupIdxs []langGroupIdx
)

func init() {
	var pairs []acPair
	for i, w := range languageWords {
		for _, word := range w.words {
			pairs = append(pairs, acPair{lit: word, id: uint16(i)})
		}
	}
	// Sound stems covering every ASCII alternative in languageRegex:
	// Word-bounded tokens use wordOnly:true so "from"/"truehd"/"plus" don't
	// trigger languageRegexASCII on every English release.
	for _, w := range []string{
		"eng", "ita", "italian", "ger", "dublado", "pt-br",
		"fr", "vo", "vf", "vff", "vfq", "vfi", "vf2", "truefrench", "french", "fre", "fra",
		"rus", "ru", "hundub", "hun", "hebdub", "hebdubbed",
		"castellano", "catala", "catalan", "lat", "lav", "lv", "tel", "vie", "jap", "kor",
		"urdu", "romansh", "rumantsch", "romansch", "mongolian", "khalkha",
		"georgian", "geo", "ka", "kat", "orig", "original",
	} {
		pairs = append(pairs, acPair{lit: w, id: langRegexBit, wordOnly: true})
	}
	for _, stem := range []string{
		"german", "videomann", "ger.dub", "ger dub", "flemish", "bgaudio", "rodubbed",
		"greek", "dub", "lek", "[chs]", "[cht]", "[big5]", "[gb]", "ukr",
	} {
		pairs = append(pairs, acPair{lit: stem, id: langRegexBit})
	}
	radarrLangAC = buildASCIIAC(pairs)

	for _, g := range languageGroups {
		if idx := languageRegexASCII.SubexpIndex(g.group); idx > 0 {
			radarrLangGroupIdxs = append(radarrLangGroupIdxs, langGroupIdx{idx: idx, lang: g.lang})
		}
	}
}

// hasUpperLangCode reports whether s contains an uppercase word-bounded 2-letter
// code in {LT, CZ, PL, BG, SK} (and {EN, DE, ES} when radarr is true).
func hasUpperLangCode(s string, radarr bool) bool {
	n := len(s)
	for i := 0; i+1 < n; i++ {
		a, b := s[i], s[i+1]
		if a < 'A' || a > 'Z' || b < 'A' || b > 'Z' {
			continue
		}
		if (i > 0 && isASCIIWord(s[i-1])) || (i+2 < n && isASCIIWord(s[i+2])) {
			continue
		}
		if (a == 'L' && b == 'T') || (a == 'C' && b == 'Z') || (a == 'P' && b == 'L') || (a == 'B' && b == 'G') || (a == 'S' && b == 'K') ||
			(radarr && ((a == 'E' && (b == 'N' || b == 'S')) || (a == 'D' && b == 'E'))) {
			return true
		}
	}
	return false
}

func appendGermanMulti(languages []Language, title string) []Language {
	if len(languages) == 1 && languages[0] == LangGerman {
		if germanDualLanguageRegex.isMatch(title) {
			languages = append(languages, LangOriginal)
		} else if germanMultiLanguageRegex.isMatch(title) {
			languages = append(languages, LangOriginal, LangEnglish)
		}
	}
	return distinctLanguages(languages)
}

// ParseLanguages reads the languages named in a release title. Original is
// kept in the result for the scoring stage to resolve; Unknown means nothing
// was recognised.
func ParseLanguages(title string) []Language {
	mask, nonASCII := radarrLangAC.scanBitmask(title)
	var languages []Language

	if wordMask := mask &^ (uint64(1) << langRegexBit); wordMask != 0 {
		for w := wordMask; w != 0; {
			i := bits.TrailingZeros64(w)
			w &= w - 1
			languages = append(languages, languageWords[i].lang)
		}
	}

	// Case-sensitive (skip completely unless an uppercase 2-letter code exists).
	if hasUpperLangCode(title, true) {
		for _, m := range caseSensitiveLanguageRegex.matchAll(title) {
			for _, g := range caseSensitiveGroups {
				if hasGroup(m, g.group) {
					languages = append(languages, g.lang)
				}
			}
		}
	}

	// Case-insensitive
	if mask&(uint64(1)<<langRegexBit) != 0 || nonASCII {
		if !nonASCII && isPlainASCII(title) {
			for _, sub := range languageRegexASCII.FindAllStringSubmatchIndex(title, -1) {
				for _, g := range radarrLangGroupIdxs {
					if sub[2*g.idx] >= 0 {
						languages = append(languages, g.lang)
					}
				}
			}
		} else {
			for _, m := range languageRegex.matchAll(title) {
				for _, g := range languageGroups {
					if hasGroup(m, g.group) {
						languages = append(languages, g.lang)
					}
				}
			}
		}
	}

	if len(languages) == 0 {
		return []Language{LangUnknown}
	}
	return appendGermanMulti(languages, title)
}
