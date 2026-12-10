package scoring

import (
	"fmt"
	"log/slog"
	"math/bits"
	"regexp"
	"regexp/syntax"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/dlclark/regexp2"
)

// isPlainASCII reports whether s contains only printable ASCII (0x20..0x7e):
// no non-ASCII runes (so .NET Unicode \w/\d/\s/\b equal ASCII RE2) and no
// control characters like \n or \v (so . and $ and \s match identically).
func isPlainASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if b := s[i]; b < 0x20 || b >= 0x80 {
			return false
		}
	}
	return true
}

// toLowerInfo lowercases s and reports:
//   - plainASCII: every byte is printable ASCII (0x20..0x7e)
//   - foldSafe: no control chars (< 0x20) and no Unicode runes that case-fold to
//     ASCII letters (İ U+0130, ı U+0131, ſ U+017F, K U+212A), so ASCII substring
//     prefilters, Aho-Corasick, exact ASCII sets and Unicode-boundary word matchers
//     are 100% exact even on German/French/CJK titles.
func toLowerInfo(s string) (lower string, plainASCII, foldSafe bool) {
	hasUpper := false
	hasNonASCII := false
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b < 0x20 {
			return strings.ToLower(s), false, false
		}
		if b >= 0x80 {
			hasNonASCII = true
			break
		}
		if b >= 'A' && b <= 'Z' {
			hasUpper = true
		}
	}
	if !hasNonASCII {
		if !hasUpper {
			return s, true, true
		}
		buf := make([]byte, len(s))
		for i := 0; i < len(s); i++ {
			b := s[i]
			if b >= 'A' && b <= 'Z' {
				b += 'a' - 'A'
			}
			buf[i] = b
		}
		return string(buf), true, true
	}
	safe := true
	for _, r := range s {
		if r < 0x20 || r == 0x0130 || r == 0x0131 || r == 0x017f || r == 0x212a {
			safe = false
			break
		}
	}
	return strings.ToLower(s), false, safe
}

func isUnicodeWordRune(r rune) bool {
	if r < 0x80 {
		return isASCIIWord(byte(r))
	}
	return unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.Is(unicode.Pc, r)
}

func isWordBefore(s string, pos int) bool {
	if pos <= 0 {
		return false
	}
	if b := s[pos-1]; b < 0x80 {
		return isASCIIWord(b)
	}
	r, _ := utf8.DecodeLastRuneInString(s[:pos])
	return isUnicodeWordRune(r)
}

func isWordAfter(s string, pos int) bool {
	if pos >= len(s) {
		return false
	}
	if b := s[pos]; b < 0x80 {
		return isASCIIWord(b)
	}
	r, _ := utf8.DecodeRuneInString(s[pos:])
	return isUnicodeWordRune(r)
}

// hasWordFoldSafe reports whether lower (already lowercase foldSafe) contains
// ASCII word bounded by .NET Unicode word boundaries.
func hasWordFoldSafe(lower, word string) bool {
	n := len(word)
	if n == 0 || len(lower) < n {
		return false
	}
	off := 0
	for {
		idx := strings.Index(lower[off:], word)
		if idx < 0 {
			return false
		}
		pos := off + idx
		if !isWordBefore(lower, pos) && !isWordAfter(lower, pos+n) {
			return true
		}
		off = pos + 1
	}
}

// hasAnyWordFoldSafe reports whether any maximal \w+ ASCII token of lower
// (bounded by Unicode word boundaries) is in set.
func hasAnyWordFoldSafe(lower string, set map[string]struct{}) bool {
	n := len(lower)
	for i := 0; i < n; {
		for i < n && (lower[i] >= 0x80 || !isASCIIWord(lower[i])) {
			i++
		}
		start := i
		for i < n && lower[i] < 0x80 && isASCIIWord(lower[i]) {
			i++
		}
		if i > start && !isWordBefore(lower, start) && !isWordAfter(lower, i) {
			if _, ok := set[lower[start:i]]; ok {
				return true
			}
		}
	}
	return false
}

func isASCIIWord(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9') || b == '_'
}

func isASCIIWordString(s string) bool {
	if len(s) == 0 {
		return false
	}
	for i := 0; i < len(s); i++ {
		if !isASCIIWord(s[i]) {
			return false
		}
	}
	return true
}

// hasASCIIWord reports whether lower (already lowercase plain ASCII) contains
// word (lowercase ASCII \w+) bounded by ASCII word boundaries.
func hasASCIIWord(lower, word string) bool {
	n := len(word)
	if n == 0 || len(lower) < n {
		return false
	}
	off := 0
	for {
		idx := strings.Index(lower[off:], word)
		if idx < 0 {
			return false
		}
		pos := off + idx
		leftOK := pos == 0 || !isASCIIWord(lower[pos-1])
		rightOK := pos+n == len(lower) || !isASCIIWord(lower[pos+n])
		if leftOK && rightOK {
			return true
		}
		off = pos + 1
	}
}

// hasAnyASCIIWord reports whether any maximal [a-z0-9_]+ token of lower is in set.
func hasAnyASCIIWord(lower string, set map[string]struct{}) bool {
	n := len(lower)
	for i := 0; i < n; {
		for i < n && !isASCIIWord(lower[i]) {
			i++
		}
		start := i
		for i < n && isASCIIWord(lower[i]) {
			i++
		}
		if i > start {
			if _, ok := set[lower[start:i]]; ok {
				return true
			}
		}
	}
	return false
}

type rxKind uint8

const (
	rxEmpty rxKind = iota
	rxExactSingle
	rxExactSet
	rxWordSingle
	rxWordSmall
	rxWordSet
	rxSubstrSingle
	rxRE2
	rxRegexp2
	rxAny     // OR of independently compiled top-level branches
	rxAll     // AND of positive & negated sub-matchers (from ^(?=X)(?!Y)...Z)
	rxNegPrev // (?<!NEG)BODY compiled to RE2 body + anchored RE2 neg suffix
	rxNegNext // BODY(?!NEG) compiled to RE2 body + anchored RE2 neg prefix
)

type rxClause struct {
	rx     *compiledRx
	negate bool
}

// compiledRx evaluates a Custom Format regex with .NET IgnoreCase semantics.
// Plain printable ASCII inputs run through specialized literal/set matchers,
// sound lookaround decompositions, or linear-time RE2 (with mandatory-literal
// prefilters); non-ASCII inputs and remaining lookaround/backref/nested-quantifier
// patterns run on regexp2.
type compiledRx struct {
	pat     string
	timeout time.Duration
	kind    rxKind

	lit      string
	small    []string
	set      map[string]struct{}
	re2      *regexp.Regexp
	negRe2   *regexp.Regexp // for rxNegPrev/rxNegNext
	re2Lower bool           // match re2/negRe2 against already-lowercased ASCII string
	pre      []string       // mandatory lowercase ASCII substrings (OR'd); empty means none
	branches []*compiledRx
	clauses  []rxClause

	// Sound indexing metadata (all lowercase plain ASCII).
	exactKeys []string // exact match keys for ^(a|b)$
	wordKeys  []string // word match keys for \b(a|b)\b
	reqLits   []string // mandatory substrings (each len >= 2)

	reOnce sync.Once
	re     *regexp2.Regexp
}

func (c *compiledRx) regexp2() *regexp2.Regexp {
	c.reOnce.Do(func() {
		if c.re == nil && c.pat != "" {
			re, err := regexp2.Compile(c.pat, regexp2.IgnoreCase)
			if err == nil {
				re.MatchTimeout = c.timeout
				c.re = re
			}
		}
	})
	return c.re
}

func (c *compiledRx) matchRegexp2(s string) (bool, bool) {
	re := c.regexp2()
	if re == nil {
		return false, true
	}
	m, err := re.MatchString(s)
	if err != nil {
		slog.Warn("custom format regex timed out, treating as no match", "pattern", c.pat, "error", err)
		return false, false
	}
	return m, true
}

func (c *compiledRx) prefilterPass(lower string) bool {
	if len(c.pre) == 0 {
		return true
	}
	for _, p := range c.pre {
		if strings.Contains(lower, p) {
			return true
		}
	}
	return false
}

func (c *compiledRx) match(orig, lower string, plainASCII, foldSafe, present bool) (bool, bool) {
	if c == nil || c.kind == rxEmpty || !present {
		return false, true
	}
	if !plainASCII {
		if !foldSafe {
			return c.matchRegexp2(orig)
		}
		switch c.kind {
		case rxExactSingle:
			return lower == c.lit, true
		case rxExactSet:
			_, ok := c.set[lower]
			return ok, true
		case rxWordSingle:
			return hasWordFoldSafe(lower, c.lit), true
		case rxWordSmall:
			for _, w := range c.small {
				if hasWordFoldSafe(lower, w) {
					return true, true
				}
			}
			return false, true
		case rxWordSet:
			return hasAnyWordFoldSafe(lower, c.set), true
		case rxSubstrSingle:
			return strings.Contains(lower, c.lit), true
		case rxAny:
			for _, b := range c.branches {
				m, ok := b.match(orig, lower, false, true, true)
				if !ok {
					return false, false
				}
				if m {
					return true, true
				}
			}
			return false, true
		case rxAll:
			for _, cl := range c.clauses {
				m, ok := cl.rx.match(orig, lower, false, true, true)
				if !ok {
					return false, false
				}
				if m == cl.negate {
					return false, true
				}
			}
			return true, true
		default:
			if !c.prefilterPass(lower) {
				return false, true
			}
			return c.matchRegexp2(orig)
		}
	}
	switch c.kind {
	case rxExactSingle:
		return lower == c.lit, true
	case rxExactSet:
		_, ok := c.set[lower]
		return ok, true
	case rxWordSingle:
		return hasASCIIWord(lower, c.lit), true
	case rxWordSmall:
		for _, w := range c.small {
			if hasASCIIWord(lower, w) {
				return true, true
			}
		}
		return false, true
	case rxWordSet:
		return hasAnyASCIIWord(lower, c.set), true
	case rxSubstrSingle:
		return strings.Contains(lower, c.lit), true
	case rxRE2:
		if !c.prefilterPass(lower) {
			return false, true
		}
		target := orig
		if c.re2Lower {
			target = lower
		}
		return c.re2.MatchString(target), true
	case rxNegPrev:
		if !c.prefilterPass(lower) {
			return false, true
		}
		target := orig
		if c.re2Lower {
			target = lower
		}
		loc := c.re2.FindStringIndex(target)
		if loc == nil {
			return false, true
		}
		if !c.negRe2.MatchString(target[:loc[0]]) {
			return true, true
		}
		if loc[1] >= len(target) || !c.prefilterPass(lower[loc[0]+1:]) {
			return false, true
		}
		for _, m := range c.re2.FindAllStringIndex(target, -1)[1:] {
			if !c.negRe2.MatchString(target[:m[0]]) {
				return true, true
			}
		}
		if strings.HasPrefix(c.pat, "(?<!") && strings.Contains(c.pat, `\b`) {
			return false, true
		}
		return c.matchRegexp2(orig)
	case rxNegNext:
		if !c.prefilterPass(lower) {
			return false, true
		}
		target := orig
		if c.re2Lower {
			target = lower
		}
		loc := c.re2.FindStringIndex(target)
		if loc == nil {
			return false, true
		}
		if !c.negRe2.MatchString(target[loc[1]:]) {
			return true, true
		}
		if loc[1] >= len(target) || !c.prefilterPass(lower[loc[0]+1:]) {
			return false, true
		}
		for _, m := range c.re2.FindAllStringIndex(target, -1)[1:] {
			if !c.negRe2.MatchString(target[m[1]:]) {
				return true, true
			}
		}
		if strings.HasPrefix(c.pat, `\b`) {
			return false, true
		}
		return c.matchRegexp2(orig)
	case rxAny:
		for _, b := range c.branches {
			m, ok := b.match(orig, lower, true, true, true)
			if !ok {
				return false, false
			}
			if m {
				return true, true
			}
		}
		return false, true
	case rxAll:
		for _, cl := range c.clauses {
			m, ok := cl.rx.match(orig, lower, true, true, true)
			if !ok {
				return false, false
			}
			if m == cl.negate {
				return false, true
			}
		}
		return true, true
	default:
		if !c.prefilterPass(lower) {
			return false, true
		}
		return c.matchRegexp2(orig)
	}
}

func compileRx(pat string, timeout time.Duration, cache map[string]*compiledRx) (*compiledRx, error) {
	if pat == "" {
		return nil, nil
	}
	if cache != nil {
		if hit, ok := cache[pat]; ok {
			return hit, nil
		}
	}
	c, err := buildCompiledRx(pat, timeout, 0)
	if err != nil {
		return nil, err
	}
	if cache != nil {
		cache[pat] = c
	}
	return c, nil
}

// lowerASCIIPattern converts an ASCII regex intended for IgnoreCase matching
// into a case-sensitive lowercase pattern so Go's RE2 engine can use literal
// byte/SIMD scans against an already-lowercased ASCII string without Unicode
// SimpleFold overhead. Returns ("", false) when any construct cannot be safely
// lowercased (inline flags, \p/\P/\x escapes, or ranges spanning 'Z'..'a').
func lowerASCIIPattern(pat string) (string, bool) {
	if strings.Contains(pat, "(?-") || strings.Contains(pat, `\p`) || strings.Contains(pat, `\P`) || strings.Contains(pat, `\x`) || strings.Contains(pat, `\u`) {
		return "", false
	}
	buf := make([]byte, len(pat))
	inClass := false
	classStart := -1
	for i := 0; i < len(pat); i++ {
		b := pat[i]
		if b == '\\' {
			buf[i] = b
			if i+1 < len(pat) {
				i++
				buf[i] = pat[i]
			}
			continue
		}
		if inClass {
			if b == ']' && !isClassFirstChar(pat, classStart, i) {
				inClass = false
				buf[i] = b
				continue
			}
			if b == '-' && i > classStart+1 && i+1 < len(pat) && pat[i+1] != ']' {
				lo := pat[i-1]
				hi := pat[i+1]
				if lo <= 'Z' && hi >= 'a' {
					return "", false
				}
				if lo < 'A' && hi >= 'A' {
					return "", false
				}
				if lo <= 'Z' && hi > 'Z' {
					return "", false
				}
			}
			if b >= 'A' && b <= 'Z' {
				b += 'a' - 'A'
			}
			buf[i] = b
			continue
		}
		if b == '[' {
			inClass = true
			classStart = i
			buf[i] = b
			continue
		}
		if b >= 'A' && b <= 'Z' {
			b += 'a' - 'A'
		}
		buf[i] = b
	}
	return string(buf), true
}

func tryCompileRE2(pat string, timeout time.Duration) (*compiledRx, bool) {
	if !isPlainASCII(pat) || strings.Contains(pat, "(?U") || strings.Contains(pat, "[:") || strings.Contains(pat, "-[") {
		return nil, false
	}
	ast, err := syntax.Parse(pat, syntax.Perl|syntax.FoldCase)
	if err != nil || hasNestedQuantifier(ast, false) || hasMultilineAnchor(ast) {
		return nil, false
	}
	var re2 *regexp.Regexp
	re2Lower := false
	if lp, ok := lowerASCIIPattern(pat); ok {
		if compiled, err2 := regexp.Compile(lp); err2 == nil {
			re2 = compiled
			re2Lower = true
		}
	}
	if re2 == nil {
		re2, err = regexp.Compile("(?i)" + pat)
		if err != nil {
			return nil, false
		}
	}
	c := &compiledRx{pat: pat, timeout: timeout, kind: rxRE2, re2: re2, re2Lower: re2Lower}
	classifyAST(c, ast)
	return c, true
}

func buildCompiledRx(pat string, timeout time.Duration, depth int) (*compiledRx, error) {
	if c, ok := tryCompileRE2(pat, timeout); ok {
		return c, nil
	}

	// Validate the full pattern with regexp2 eagerly at depth 0 so invalid
	// patterns still fail LoadSnapshot with a readable error.
	var re *regexp2.Regexp
	if depth == 0 {
		var err error
		re, err = regexp2.Compile(pat, regexp2.IgnoreCase)
		if err != nil {
			return nil, fmt.Errorf("regex %q does not compile: %w", pat, err)
		}
		re.MatchTimeout = timeout
	}

	if depth < 12 && isPlainASCII(pat) {
		// Strip trailing unescaped `.*` or `.*?` at top level (no-op for boolean MatchString
		// when there is no top-level '|').
		if stripped, ok := stripTrailingDotStar(pat); ok {
			if sub, err := buildCompiledRx(stripped, timeout, depth+1); err == nil && sub.kind != rxRegexp2 {
				sub.pat = pat
				sub.re = re
				return sub, nil
			}
		}

		// Strip all redundant outer wrapping parens: e.g. (((...))) or ^((?=...))
		if inner, ok := stripOuterParens(pat); ok {
			if sub, err := buildCompiledRx(inner, timeout, depth+1); err == nil && sub.kind != rxRegexp2 {
				sub.pat = pat
				sub.re = re
				return sub, nil
			}
		}

		// 1. Top-level alternation A|B: compile each branch independently.
		if parts := splitTopLevelAlt(pat); len(parts) > 1 && canSplitBranches(parts) {
			if c, ok := compileBranches(pat, re, parts, timeout, depth+1); ok {
				return c, nil
			}
		}

		// 2. Leading anchored lookaheads: ^(?=X)(?!Y)...REST -> AND of clauses!
		// Covers BR-DISK, HDR, Dubs Only, TrueHD, LQ (Release Title), German, Upscaled, Scene branch 1, etc.
		if clauses, ok := decomposeAnchoredLookaheads(pat, timeout, depth+1); ok {
			c := &compiledRx{pat: pat, timeout: timeout, re: re, kind: rxAll, clauses: clauses}
			c.reqLits = bestClauseLits(clauses)
			return c, nil
		}

		// 3. Exact boolean lookaround eliminations (no top-level '|', no backrefs):
		//    - Leading (?<=A)B -> (?:A)B
		//    - Trailing A(?=B) -> A(?:B)
		if rewritten, changed := rewriteEdgeLookarounds(pat); changed {
			if sub, err := buildCompiledRx(rewritten, timeout, depth+1); err == nil && sub.kind != rxRegexp2 {
				sub.pat = pat
				sub.re = re
				return sub, nil
			}
		}

		// 4. Leading negative lookbehind (?<!NEG)BODY -> RE2 BODY + anchored RE2 (?:NEG)$!
		if neg, body, ok := splitLeadingNegLookbehind(pat); ok {
			if bodyRx, ok1 := tryCompileRE2(body, timeout); ok1 {
				if negRx, ok2 := tryCompileRE2("(?:"+neg+")$", timeout); ok2 && bodyRx.re2Lower == negRx.re2Lower {
					c := &compiledRx{
						pat:      pat,
						timeout:  timeout,
						re:       re,
						kind:     rxNegPrev,
						re2:      bodyRx.re2,
						negRe2:   negRx.re2,
						re2Lower: bodyRx.re2Lower,
						pre:      bodyRx.pre,
						reqLits:  bodyRx.reqLits,
					}
					if len(c.pre) == 0 && len(bodyRx.reqLits) > 0 {
						c.pre = bodyRx.reqLits
					}
					return c, nil
				}
			}
		}

		// 5. Trailing negative lookahead BODY(?!NEG) -> RE2 BODY + anchored RE2 ^(?:NEG)!
		// Covers HDR10(?!+|Plus), DD[P+](?!A), Multi(?![ ._-]?sub), Opus(?!.*1080p), dts-x(?!264), etc.
		if body, neg, ok := splitTrailingNegLookahead(pat); ok {
			if bodyRx, ok1 := tryCompileRE2(body, timeout); ok1 {
				if negRx, ok2 := tryCompileRE2("^(?:"+neg+")", timeout); ok2 && bodyRx.re2Lower == negRx.re2Lower {
					c := &compiledRx{
						pat:      pat,
						timeout:  timeout,
						re:       re,
						kind:     rxNegNext,
						re2:      bodyRx.re2,
						negRe2:   negRx.re2,
						re2Lower: bodyRx.re2Lower,
						pre:      bodyRx.pre,
						reqLits:  bodyRx.reqLits,
					}
					if len(c.pre) == 0 && len(bodyRx.reqLits) > 0 {
						c.pre = bodyRx.reqLits
					}
					return c, nil
				}
			}
		}
	}

	if re == nil {
		var err error
		re, err = regexp2.Compile(pat, regexp2.IgnoreCase)
		if err != nil {
			return nil, fmt.Errorf("regex %q does not compile: %w", pat, err)
		}
		re.MatchTimeout = timeout
	}
	c := &compiledRx{pat: pat, timeout: timeout, kind: rxRegexp2, re: re}
	if lits := extractRelaxedLiterals(pat); len(lits) > 0 {
		c.pre = lits
		c.reqLits = filterIndexLits(lits)
	}
	return c, nil
}

func compileBranches(pat string, re *regexp2.Regexp, parts []string, timeout time.Duration, depth int) (*compiledRx, bool) {
	branches := make([]*compiledRx, 0, len(parts))
	allReq := true
	var unionLits []string
	for _, p := range parts {
		if p == "" {
			return nil, false
		}
		b, err := buildCompiledRx(p, timeout, depth)
		if err != nil {
			return nil, false
		}
		branches = append(branches, b)
		if len(b.reqLits) == 0 {
			allReq = false
		} else {
			unionLits = append(unionLits, b.reqLits...)
		}
	}
	// Evaluate cheapest branches first (non-regexp2 before regexp2).
	sort.SliceStable(branches, func(i, j int) bool {
		return branchCost(branches[i]) < branchCost(branches[j])
	})
	c := &compiledRx{pat: pat, timeout: timeout, re: re, kind: rxAny, branches: branches}
	if allReq {
		unionLits = dedupStrings(unionLits)
		if len(unionLits) <= 128 {
			c.pre = unionLits
			c.reqLits = unionLits
		}
	}
	return c, true
}

func branchCost(c *compiledRx) int {
	switch c.kind {
	case rxExactSingle, rxExactSet, rxSubstrSingle, rxWordSingle, rxWordSmall, rxWordSet:
		return 1
	case rxRE2, rxNegPrev:
		return 2
	case rxAll, rxAny:
		return 3
	default:
		return 4
	}
}

func stripTrailingDotStar(pat string) (string, bool) {
	if splitTopLevelAlt(pat) != nil {
		return "", false
	}
	if s, ok := strings.CutSuffix(pat, ".*?"); ok && s != "" && !strings.HasSuffix(s, `\`) {
		return s, true
	}
	if s, ok := strings.CutSuffix(pat, ".*"); ok && s != "" && !strings.HasSuffix(s, `\`) {
		return s, true
	}
	return "", false
}

func stripOuterParens(pat string) (string, bool) {
	s := pat
	changed := false
	for {
		if len(s) >= 3 && s[0] == '^' && s[1] == '(' && s[len(s)-1] == ')' && findMatchingParen(s, 1) == len(s)-1 {
			inner := s[2 : len(s)-1]
			if rest, ok := strings.CutPrefix(inner, "?:"); ok {
				inner = rest
			}
			for len(inner) >= 2 && inner[0] == '(' && inner[len(inner)-1] == ')' && findMatchingParen(inner, 0) == len(inner)-1 {
				if rest, ok := strings.CutPrefix(inner, "(?:"); ok {
					inner = rest[:len(rest)-1]
				} else if inner[1] != '?' {
					inner = inner[1 : len(inner)-1]
				} else {
					break
				}
			}
			if parts := splitTopLevelAlt(inner); len(parts) > 1 && canSplitBranches(parts) {
				var b strings.Builder
				for i, p := range parts {
					if i > 0 {
						b.WriteByte('|')
					}
					if strings.HasPrefix(p, "^") {
						b.WriteString(p)
					} else {
						b.WriteString("^(?:")
						b.WriteString(p)
						b.WriteByte(')')
					}
				}
				return b.String(), true
			}
			if strings.HasPrefix(inner, "(?=") || strings.HasPrefix(inner, "(?!") || strings.HasPrefix(inner, "^") {
				s = "^" + inner
				changed = true
				continue
			}
		}
		if len(s) >= 2 && s[0] == '(' && s[len(s)-1] == ')' && findMatchingParen(s, 0) == len(s)-1 {
			if strings.HasPrefix(s, "(?:") {
				s = s[3 : len(s)-1]
				changed = true
				continue
			}
			if s[1] != '?' {
				s = s[1 : len(s)-1]
				changed = true
				continue
			}
		}
		// Unwrap `\b(X)` or `\b(X)\b` when X has no top-level '|' (e.g. `\b(HDR10(?![+]|P(lus)?))`).
		if strings.HasPrefix(s, `\b(`) {
			end := findMatchingParen(s, 2)
			if end == len(s)-1 && splitTopLevelAlt(s[3:end]) == nil {
				inner := s[3:end]
				if rest, ok := strings.CutPrefix(inner, "?:"); ok {
					inner = rest
				}
				if !strings.HasPrefix(inner, "?") {
					s = `\b` + inner
					changed = true
					continue
				}
			} else if end == len(s)-3 && strings.HasSuffix(s, `)\b`) && splitTopLevelAlt(s[3:end]) == nil {
				inner := s[3:end]
				if rest, ok := strings.CutPrefix(inner, "?:"); ok {
					inner = rest
				}
				if !strings.HasPrefix(inner, "?") {
					s = `\b` + inner + `\b`
					changed = true
					continue
				}
			}
		}
		break
	}
	return s, changed
}

// decomposeAnchoredLookaheads rewrites `^(?=A)(?!B)...REST` (or `(?=A)(?=B)`)
// into an AND of independent clauses when the pattern has no top-level '|' and
// no backreferences.
func decomposeAnchoredLookaheads(pat string, timeout time.Duration, depth int) ([]rxClause, bool) {
	if splitTopLevelAlt(pat) != nil || hasBackref(pat) {
		return nil, false
	}
	s := pat
	anchored := false
	if strings.HasPrefix(s, "^") {
		anchored = true
		s = s[1:]
	}
	var clauses []rxClause
	for len(s) > 0 {
		var neg bool
		if strings.HasPrefix(s, "(?=") {
			neg = false
		} else if strings.HasPrefix(s, "(?!") {
			neg = true
		} else {
			break
		}
		end := findMatchingParen(s, 0)
		if end < 0 {
			return nil, false
		}
		// Must not be quantified.
		if end+1 < len(s) && (s[end+1] == '?' || s[end+1] == '*' || s[end+1] == '+' || s[end+1] == '{') {
			return nil, false
		}
		inner := s[3:end]
		if !anchored {
			// Without leading ^, (?=X)(?=Y) only means "exists position p where X and Y match at p".
			// When inner starts with `.*` or `.*?`, X matches at ANY position iff X matches at ^!
			if !strings.HasPrefix(inner, ".*") {
				return nil, false
			}
		}
		// Inside ^(?=X), X is anchored at start of string: if X starts with `.*` or `.*?`,
		// matching `^.*BODY` is equivalent to matching `BODY` anywhere!
		subPat := anchorSubpattern(inner)
		subRx, err := buildCompiledRx(subPat, timeout, depth)
		if err != nil {
			return nil, false
		}
		clauses = append(clauses, rxClause{rx: subRx, negate: neg})
		s = s[end+1:]
	}
	if len(clauses) == 0 {
		return nil, false
	}
	// If there is a remainder REST after the lookaheads:
	// - When anchored (`^`), REST must match from start (`^REST`, or strip leading `.*`!).
	// - When unanchored, only safe if REST is empty or `.*`.
	if s != "" && s != ".*" && s != ".*?" {
		if !anchored {
			return nil, false
		}
		restPat := anchorSubpattern(s)
		restRx, err := buildCompiledRx(restPat, timeout, depth)
		if err != nil {
			return nil, false
		}
		clauses = append(clauses, rxClause{rx: restRx, negate: false})
	}
	if len(clauses) == 0 {
		return nil, false
	}
	// Order clauses: positive selective clauses first, then positive general, then negated!
	sort.SliceStable(clauses, func(i, j int) bool {
		return clausePriority(clauses[i]) < clausePriority(clauses[j])
	})
	return clauses, true
}

func anchorSubpattern(inner string) string {
	// `.*X` or `.*?X` anchored at `^` is equivalent to unanchored `X` on single-line ASCII,
	// unless X has a top-level alternation `A|B` where `.*` only applied to A.
	if splitTopLevelAlt(inner) == nil {
		if rest, ok := strings.CutPrefix(inner, ".*?"); ok {
			return rest
		}
		if rest, ok := strings.CutPrefix(inner, ".*"); ok {
			return rest
		}
		if strings.HasPrefix(inner, "^") {
			return inner
		}
	}
	return "^(?:" + inner + ")"
}

func clausePriority(cl rxClause) int {
	if cl.rx.kind == rxRegexp2 && len(cl.rx.pre) == 0 {
		return 1000
	}
	p := branchCost(cl.rx) * 10
	if cl.negate {
		p += 40
	}
	if len(cl.rx.reqLits) > 0 {
		p -= 8
		if len(cl.rx.reqLits) <= 4 {
			p -= 4
		}
	}
	return p
}

func bestClauseLits(clauses []rxClause) []string {
	var best []string
	bestScore := -1
	for _, cl := range clauses {
		if cl.negate || len(cl.rx.reqLits) == 0 {
			continue
		}
		sc := litSetScore(cl.rx.reqLits)
		if best == nil || sc > bestScore {
			best = cl.rx.reqLits
			bestScore = sc
		}
	}
	return best
}

// rewriteEdgeLookarounds eliminates leading positive lookbehind `(?<=A)B` -> `(?:A)B`
// and trailing positive lookahead `A(?=B)` -> `A(?:B)` when there is no top-level '|'.
func rewriteEdgeLookarounds(pat string) (string, bool) {
	if splitTopLevelAlt(pat) != nil || hasBackref(pat) {
		return pat, false
	}
	s := pat
	changed := false
	// Leading positive lookbehind (?<=A)
	for strings.HasPrefix(s, "(?<=") {
		end := findMatchingParen(s, 0)
		if end < 0 {
			break
		}
		// Only replace if not quantified.
		if end+1 < len(s) && (s[end+1] == '?' || s[end+1] == '*' || s[end+1] == '+' || s[end+1] == '{') {
			break
		}
		s = "(?:" + s[4:end] + ")" + s[end+1:]
		changed = true
	}
	// Trailing negative lookahead (?!$) at the very end of the pattern:
	// on single-line ASCII, "not at end of string" is identical to `.` (at least 1 char follows).
	if strings.HasSuffix(s, "(?!$)") {
		s = s[:len(s)-5] + "."
		changed = true
	}
	// Trailing positive lookahead (?=B) at the very end of the pattern.
	if strings.HasSuffix(s, ")") {
		open := findMatchingOpenParen(s, len(s)-1)
		if open >= 0 && strings.HasPrefix(s[open:], "(?=") {
			s = s[:open] + "(?:" + s[open+3:]
			changed = true
		}
	}
	return s, changed
}

func splitTrailingNegLookahead(pat string) (body, neg string, ok bool) {
	if splitTopLevelAlt(pat) != nil || hasBackref(pat) {
		return "", "", false
	}
	// Handle optional trailing \b after (?!...): e.g. `\bHDR10(?!\+|Plus)\b` -> `(?!(?:\+|Plus))\b`
	// Wait: if trailing is `(?!NEG)` at very end (or `(?!NEG)\b` where NEG doesn't consume):
	s := pat
	trailingBoundary := false
	if strings.HasSuffix(s, `\b`) {
		s = s[:len(s)-2]
		trailingBoundary = true
	}
	if !strings.HasSuffix(s, ")") {
		return "", "", false
	}
	open := findMatchingOpenParen(s, len(s)-1)
	if open <= 0 || !strings.HasPrefix(s[open:], "(?!") {
		return "", "", false
	}
	b := s[:open]
	if trailingBoundary {
		b += `\b`
	}
	return b, s[open+3 : len(s)-1], true
}

func splitLeadingNegLookbehind(pat string) (neg, body string, ok bool) {
	if splitTopLevelAlt(pat) != nil || hasBackref(pat) || !strings.HasPrefix(pat, "(?<!") {
		return "", "", false
	}
	end := findMatchingParen(pat, 0)
	if end < 0 || end+1 >= len(pat) {
		return "", "", false
	}
	if pat[end+1] == '?' || pat[end+1] == '*' || pat[end+1] == '+' || pat[end+1] == '{' {
		return "", "", false
	}
	return pat[4:end], pat[end+1:], true
}

func hasBackref(p string) bool {
	inClass := false
	classStart := -1
	for i := 0; i < len(p); i++ {
		b := p[i]
		if b == '\\' {
			if !inClass && i+1 < len(p) && ((p[i+1] >= '1' && p[i+1] <= '9') || p[i+1] == 'k') {
				return true
			}
			i++
			continue
		}
		if inClass {
			if b == ']' && !isClassFirstChar(p, classStart, i) {
				inClass = false
			}
			continue
		}
		if b == '[' {
			inClass = true
			classStart = i
		}
	}
	return false
}

// canSplitBranches ensures splitting A|B preserves exact semantics.
func canSplitBranches(parts []string) bool {
	for _, p := range parts {
		if strings.Contains(p, "(?-") || strings.Contains(p, "(?s") || strings.Contains(p, "(?m") || strings.Contains(p, "(?x") {
			return false
		}
		if hasBackref(p) {
			return false
		}
	}
	return true
}

// isClassFirstChar reports whether index i (a ']') is the literal first char
// of the character class opened at classStart (i.e. `[]...]` or `[^]...]` in .NET/Perl).
func isClassFirstChar(pat string, classStart, i int) bool {
	return i == classStart+1 || (i == classStart+2 && pat[classStart+1] == '^')
}

func splitTopLevelAlt(pat string) []string {
	var parts []string
	depth := 0
	inClass := false
	classStart := -1
	start := 0
	for i := 0; i < len(pat); i++ {
		b := pat[i]
		if b == '\\' {
			i++
			continue
		}
		if inClass {
			if b == ']' && !isClassFirstChar(pat, classStart, i) {
				inClass = false
			}
			continue
		}
		switch b {
		case '[':
			inClass = true
			classStart = i
		case '(':
			depth++
		case ')':
			depth--
		case '|':
			if depth == 0 {
				parts = append(parts, pat[start:i])
				start = i + 1
			}
		}
	}
	if start == 0 {
		return nil
	}
	parts = append(parts, pat[start:])
	return parts
}

func hasMultilineAnchor(re *syntax.Regexp) bool {
	if re.Op == syntax.OpBeginLine || re.Op == syntax.OpEndLine {
		return true
	}
	for _, sub := range re.Sub {
		if hasMultilineAnchor(sub) {
			return true
		}
	}
	return false
}

func hasNestedQuantifier(re *syntax.Regexp, inRep bool) bool {
	isUnbounded := re.Op == syntax.OpStar || re.Op == syntax.OpPlus || (re.Op == syntax.OpRepeat && re.Max == -1)
	if isUnbounded && inRep {
		return true
	}
	next := inRep || isUnbounded
	for _, sub := range re.Sub {
		if hasNestedQuantifier(sub, next) {
			return true
		}
	}
	return false
}

// litSetScore prefers small selective sets (1-4 literals) of length >= 2 over
// huge expanded sets (like 40 combinations of `[ ._-]web[ ._-]?(dl|rip)`).
func litSetScore(lits []string) int {
	minLen := len(lits[0])
	for _, s := range lits[1:] {
		if len(s) < minLen {
			minLen = len(s)
		}
	}
	effLen := min(minLen, 5)
	return effLen*100 - len(lits)*80
}

func extractRelaxedLiterals(pat string) []string {
	var best []string
	bestScore := -1_000_000
	considerLits := func(lits []string) {
		if len(lits) == 0 || len(lits) > 64 || !allMinLen(lits, 2) {
			return
		}
		sc := litSetScore(lits)
		if best == nil || sc > bestScore {
			best = lits
			bestScore = sc
		}
	}
	consider := func(p string) {
		rel, ok := relaxForLiterals(p)
		if !ok || rel == "" {
			return
		}
		ast, err := syntax.Parse(rel, syntax.Perl|syntax.FoldCase)
		if err != nil {
			return
		}
		if lits, ok := requiredLiterals(ast, 64); ok {
			considerLits(lits)
		}
	}
	consider(pat)

	// If top-level alternation, take union of recursive extractions across branches.
	if parts := splitTopLevelAlt(pat); len(parts) > 1 {
		var union []string
		okAll := true
		for _, p := range parts {
			sub := extractRelaxedLiterals(p)
			if len(sub) == 0 {
				okAll = false
				break
			}
			union = append(union, sub...)
		}
		if okAll {
			considerLits(dedupStrings(union))
		}
		return best
	}

	// No top-level alternation: safe to strip leading ^ when recursing.
	if strings.HasPrefix(pat, "^") {
		considerLits(extractRelaxedLiterals(pat[1:]))
	}

	// Scan top-level (depth 0): recurse into unquantified positive lookarounds AND plain groups.
	inClass := false
	classStart := -1
	for i := 0; i < len(pat); {
		b := pat[i]
		if b == '\\' {
			i += 2
			continue
		}
		if inClass {
			if b == ']' && !isClassFirstChar(pat, classStart, i) {
				inClass = false
			}
			i++
			continue
		}
		if b == '[' {
			inClass = true
			classStart = i
			i++
			continue
		}
		if b == '(' {
			end := findMatchingParen(pat, i)
			if end < 0 {
				break
			}
			optional := end+1 < len(pat) && (pat[end+1] == '?' || pat[end+1] == '*' || pat[end+1] == '{')
			if !optional {
				var inner string
				switch {
				case strings.HasPrefix(pat[i:], "(?="):
					inner = pat[i+3 : end]
				case strings.HasPrefix(pat[i:], "(?<="):
					inner = pat[i+4 : end]
				case strings.HasPrefix(pat[i:], "(?:"):
					inner = pat[i+3 : end]
				case i+1 < end && pat[i+1] != '?':
					inner = pat[i+1 : end]
				}
				if inner != "" && inner != pat {
					considerLits(extractRelaxedLiterals(inner))
				}
			}
			i = end + 1
			continue
		}
		i++
	}
	return best
}

// classifyAST upgrades an RE2-compatible pattern to a specialized fast matcher
// when possible and extracts sound indexing literals.
func classifyAST(c *compiledRx, ast *syntax.Regexp) {
	u := unwrapCapture(ast)

	if lits, ok := extractAnchoredExact(u); ok && len(lits) > 0 {
		c.exactKeys = lits
		c.reqLits = filterIndexLits(lits)
		if len(lits) == 1 {
			c.kind = rxExactSingle
			c.lit = lits[0]
		} else {
			c.kind = rxExactSet
			c.set = makeSet(lits)
		}
		return
	}

	if words, ok := extractWordBounded(u); ok && len(words) > 0 {
		c.wordKeys = words
		c.reqLits = filterIndexLits(words)
		switch {
		case len(words) == 1:
			c.kind = rxWordSingle
			c.lit = words[0]
		case len(words) <= 6:
			c.kind = rxWordSmall
			c.small = words
		default:
			c.kind = rxWordSet
			c.set = makeSet(words)
		}
		return
	}

	if lits, ok := expandFiniteStrings(u, 1); ok && len(lits) == 1 && len(lits[0]) > 0 {
		c.kind = rxSubstrSingle
		c.lit = lits[0]
		if len(lits[0]) >= 2 {
			c.reqLits = lits
		}
		return
	}

	if lits, ok := requiredLiterals(ast, 64); ok {
		c.pre = lits
		c.reqLits = filterIndexLits(lits)
	}
}

func makeSet(ss []string) map[string]struct{} {
	m := make(map[string]struct{}, len(ss))
	for _, s := range ss {
		m[s] = struct{}{}
	}
	return m
}

func unwrapCapture(re *syntax.Regexp) *syntax.Regexp {
	for re.Op == syntax.OpCapture && len(re.Sub) == 1 {
		re = re.Sub[0]
	}
	return re
}

func asciiLowerRunes(rs []rune) (string, bool) {
	if len(rs) == 0 {
		return "", false
	}
	buf := make([]byte, len(rs))
	for i, r := range rs {
		if r < 0x20 || r >= 0x80 {
			return "", false
		}
		b := byte(r)
		if b >= 'A' && b <= 'Z' {
			b += 'a' - 'A'
		}
		buf[i] = b
	}
	return string(buf), true
}

// longestASCIIPrefixRunes returns the longest contiguous printable-ASCII
// lowercase slice inside rs (so non-ASCII literals like `Shirσ` or `-ZigZab\u00a0`
// still yield a sound mandatory ASCII prefilter `"shir"`, `"-zigzab"`).
func longestASCIIPrefixRunes(rs []rune) (string, bool) {
	var best, cur []byte
	for _, r := range rs {
		if r >= 0x20 && r < 0x80 {
			b := byte(r)
			if b >= 'A' && b <= 'Z' {
				b += 'a' - 'A'
			}
			cur = append(cur, b)
			if len(cur) > len(best) {
				best = slices.Clone(cur)
			}
		} else {
			cur = cur[:0]
		}
	}
	if len(best) < 2 {
		return "", false
	}
	return string(best), true
}

func expandCharClassASCII(re *syntax.Regexp, maxChars int) ([]byte, bool) {
	if re.Op != syntax.OpCharClass || len(re.Rune)%2 != 0 {
		return nil, false
	}
	var seen [128]bool
	var out []byte
	for i := 0; i < len(re.Rune); i += 2 {
		lo, hi := re.Rune[i], re.Rune[i+1]
		if lo >= 0x80 {
			if hi-lo <= 2 && (lo == 0x017f || lo == 0x212a) {
				continue
			}
			return nil, false
		}
		if hi >= 0x80 || lo < 0x20 {
			return nil, false
		}
		for r := lo; r <= hi; r++ {
			b := byte(r)
			if b >= 'A' && b <= 'Z' {
				b += 'a' - 'A'
			}
			if !seen[b] {
				seen[b] = true
				out = append(out, b)
				if len(out) > maxChars {
					return nil, false
				}
			}
		}
	}
	return out, len(out) > 0
}

func expandFiniteStrings(re *syntax.Regexp, maxCount int) ([]string, bool) {
	re = unwrapCapture(re)
	switch re.Op {
	case syntax.OpEmptyMatch:
		return []string{""}, true
	case syntax.OpLiteral:
		if re.Flags&syntax.FoldCase == 0 {
			return nil, false
		}
		s, ok := asciiLowerRunes(re.Rune)
		if !ok {
			return nil, false
		}
		return []string{s}, true
	case syntax.OpCharClass:
		chars, ok := expandCharClassASCII(re, maxCount)
		if !ok {
			return nil, false
		}
		for _, b := range chars {
			if b >= 'a' && b <= 'z' && !charClassHasBothCases(re.Rune, b) {
				return nil, false
			}
		}
		out := make([]string, len(chars))
		for i, b := range chars {
			out[i] = string(b)
		}
		return out, true
	case syntax.OpQuest:
		sub, ok := expandFiniteStrings(re.Sub[0], maxCount-1)
		if !ok {
			return nil, false
		}
		return dedupStrings(append(sub, "")), true
	case syntax.OpAlternate:
		var out []string
		for _, s := range re.Sub {
			ss, ok := expandFiniteStrings(s, maxCount)
			if !ok {
				return nil, false
			}
			out = append(out, ss...)
			if len(out) > maxCount*2 {
				out = dedupStrings(out)
				if len(out) > maxCount {
					return nil, false
				}
			}
		}
		out = dedupStrings(out)
		if len(out) > maxCount {
			return nil, false
		}
		return out, true
	case syntax.OpConcat:
		acc := []string{""}
		for _, s := range re.Sub {
			ss, ok := expandFiniteStrings(s, maxCount)
			if !ok || len(acc)*len(ss) > maxCount {
				return nil, false
			}
			next := make([]string, 0, len(acc)*len(ss))
			for _, a := range acc {
				for _, b := range ss {
					next = append(next, a+b)
				}
			}
			acc = next
		}
		return dedupStrings(acc), true
	}
	return nil, false
}

func charClassHasBothCases(runes []rune, lower byte) bool {
	hasLo, hasHi := false, false
	hi := rune(lower - 'a' + 'A')
	lo := rune(lower)
	for i := 0; i < len(runes); i += 2 {
		if runes[i] <= lo && lo <= runes[i+1] {
			hasLo = true
		}
		if runes[i] <= hi && hi <= runes[i+1] {
			hasHi = true
		}
	}
	return hasLo && hasHi
}

func extractAnchoredExact(re *syntax.Regexp) ([]string, bool) {
	re = unwrapCapture(re)
	if re.Op != syntax.OpConcat || len(re.Sub) < 3 {
		return nil, false
	}
	if unwrapCapture(re.Sub[0]).Op != syntax.OpBeginText || unwrapCapture(re.Sub[len(re.Sub)-1]).Op != syntax.OpEndText {
		return nil, false
	}
	mid := &syntax.Regexp{Op: syntax.OpConcat, Sub: re.Sub[1 : len(re.Sub)-1]}
	lits, ok := expandFiniteStrings(mid, 256)
	if !ok || len(lits) == 0 {
		return nil, false
	}
	for _, s := range lits {
		if s == "" {
			return nil, false
		}
	}
	return lits, true
}

func extractWordBounded(re *syntax.Regexp) ([]string, bool) {
	re = unwrapCapture(re)
	if re.Op != syntax.OpConcat || len(re.Sub) < 3 {
		return nil, false
	}
	if unwrapCapture(re.Sub[0]).Op != syntax.OpWordBoundary || unwrapCapture(re.Sub[len(re.Sub)-1]).Op != syntax.OpWordBoundary {
		return nil, false
	}
	mid := &syntax.Regexp{Op: syntax.OpConcat, Sub: re.Sub[1 : len(re.Sub)-1]}
	words, ok := expandFiniteStrings(mid, 256)
	if !ok || len(words) == 0 {
		return nil, false
	}
	for _, w := range words {
		if !isASCIIWordString(w) {
			return nil, false
		}
	}
	return words, true
}

func requiredLiterals(re *syntax.Regexp, maxSet int) ([]string, bool) {
	if lits, ok := expandNecessaryStrings(re, maxSet); ok && allMinLen(lits, 2) {
		return lits, true
	}
	switch re.Op {
	case syntax.OpLiteral:
		if s, ok := longestASCIIPrefixRunes(re.Rune); ok {
			return []string{s}, true
		}
		return nil, false
	case syntax.OpCapture, syntax.OpPlus:
		return requiredLiterals(re.Sub[0], maxSet)
	case syntax.OpRepeat:
		if re.Min >= 1 {
			return requiredLiterals(re.Sub[0], maxSet)
		}
		return nil, false
	case syntax.OpConcat:
		var best []string
		bestScore := -1_000_000
		consider := func(cand []string) {
			if len(cand) == 0 || len(cand) > maxSet || !allMinLen(cand, 2) {
				return
			}
			sc := litSetScore(cand)
			if best == nil || sc > bestScore {
				best = cand
				bestScore = sc
			}
		}
		var span []string
		flushSpan := func() {
			if len(span) > 0 {
				consider(dedupStrings(span))
				span = nil
			}
		}
		for _, sub := range re.Sub {
			if ss, ok := expandNecessaryStrings(sub, maxSet); ok && len(ss) > 0 {
				if len(span) == 0 {
					span = ss
				} else if len(span)*len(ss) <= maxSet {
					next := make([]string, 0, len(span)*len(ss))
					for _, a := range span {
						for _, b := range ss {
							next = append(next, a+b)
						}
					}
					span = next
				} else {
					flushSpan()
					span = ss
				}
				continue
			}
			flushSpan()
			if lits, ok := requiredLiterals(sub, maxSet); ok {
				consider(lits)
			}
		}
		flushSpan()
		if best != nil {
			return best, true
		}
		return nil, false
	case syntax.OpAlternate:
		var union []string
		for _, sub := range re.Sub {
			lits, ok := requiredLiterals(sub, maxSet)
			if !ok {
				return nil, false
			}
			union = append(union, lits...)
			if len(union) > maxSet*2 {
				union = dedupStrings(union)
				if len(union) > maxSet {
					return nil, false
				}
			}
		}
		union = dedupStrings(union)
		if len(union) == 0 || len(union) > maxSet {
			return nil, false
		}
		return union, true
	}
	return nil, false
}

func expandNecessaryStrings(re *syntax.Regexp, maxCount int) ([]string, bool) {
	re = unwrapCapture(re)
	switch re.Op {
	case syntax.OpEmptyMatch:
		return []string{""}, true
	case syntax.OpLiteral:
		s, ok := asciiLowerRunes(re.Rune)
		if !ok {
			return nil, false
		}
		return []string{s}, true
	case syntax.OpCharClass:
		chars, ok := expandCharClassASCII(re, maxCount)
		if !ok {
			return nil, false
		}
		out := make([]string, len(chars))
		for i, b := range chars {
			out[i] = string(b)
		}
		return out, true
	case syntax.OpQuest:
		sub, ok := expandNecessaryStrings(re.Sub[0], maxCount-1)
		if !ok {
			return nil, false
		}
		return dedupStrings(append(sub, "")), true
	case syntax.OpAlternate:
		var out []string
		for _, s := range re.Sub {
			ss, ok := expandNecessaryStrings(s, maxCount)
			if !ok {
				return nil, false
			}
			out = append(out, ss...)
			if len(out) > maxCount*2 {
				out = dedupStrings(out)
				if len(out) > maxCount {
					return nil, false
				}
			}
		}
		out = dedupStrings(out)
		if len(out) > maxCount {
			return nil, false
		}
		return out, true
	case syntax.OpConcat:
		acc := []string{""}
		for _, s := range re.Sub {
			ss, ok := expandNecessaryStrings(s, maxCount)
			if !ok || len(acc)*len(ss) > maxCount {
				return nil, false
			}
			next := make([]string, 0, len(acc)*len(ss))
			for _, a := range acc {
				for _, b := range ss {
					next = append(next, a+b)
				}
			}
			acc = next
		}
		return dedupStrings(acc), true
	}
	return nil, false
}

func allMinLen(ss []string, n int) bool {
	if len(ss) == 0 {
		return false
	}
	for _, s := range ss {
		if len(s) < n {
			return false
		}
	}
	return true
}

func filterIndexLits(lits []string) []string {
	if !allMinLen(lits, 2) {
		return nil
	}
	return dedupStrings(lits)
}

func dedupStrings(in []string) []string {
	if len(in) <= 1 {
		return in
	}
	sort.Strings(in)
	return slices.Compact(in)
}

func relaxForLiterals(pat string) (string, bool) {
	var out strings.Builder
	out.Grow(len(pat))
	inClass := false
	classStart := -1
	for i := 0; i < len(pat); {
		b := pat[i]
		if b == '\\' && i+1 < len(pat) {
			next := pat[i+1]
			if !inClass && next >= '1' && next <= '9' {
				out.WriteString(".*")
				i += 2
				continue
			}
			if !inClass && next == 'k' && i+2 < len(pat) && pat[i+2] == '<' {
				if end := strings.IndexByte(pat[i+3:], '>'); end >= 0 {
					out.WriteString(".*")
					i += 3 + end + 1
					continue
				}
			}
			out.WriteByte(b)
			out.WriteByte(next)
			i += 2
			continue
		}
		if inClass {
			if b == ']' && !isClassFirstChar(pat, classStart, i) {
				inClass = false
			}
			out.WriteByte(b)
			i++
			continue
		}
		if b == '[' {
			inClass = true
			classStart = i
			out.WriteByte(b)
			i++
			continue
		}
		if b == '(' && i+2 < len(pat) && pat[i+1] == '?' {
			if pat[i+2] == '=' || pat[i+2] == '!' || (pat[i+2] == '<' && i+3 < len(pat) && (pat[i+3] == '=' || pat[i+3] == '!')) {
				end := findMatchingParen(pat, i)
				if end < 0 {
					return "", false
				}
				i = end + 1
				continue
			}
			if pat[i+2] == '>' {
				out.WriteString("(?:")
				i += 3
				continue
			}
		}
		out.WriteByte(b)
		i++
	}
	return out.String(), true
}

func findMatchingParen(pat string, open int) int {
	depth := 0
	inClass := false
	classStart := -1
	for i := open; i < len(pat); i++ {
		b := pat[i]
		if b == '\\' {
			i++
			continue
		}
		if inClass {
			if b == ']' && !isClassFirstChar(pat, classStart, i) {
				inClass = false
			}
			continue
		}
		switch b {
		case '[':
			inClass = true
			classStart = i
		case '(':
			depth++
		case ')':
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return -1
}

// findMatchingOpenParen scans pat from 0 to closeIdx to find the '(' matching
// the ')' at closeIdx (properly handling escapes and character classes).
func findMatchingOpenParen(pat string, closeIdx int) int {
	var stack []int
	inClass := false
	classStart := -1
	for i := 0; i <= closeIdx; i++ {
		b := pat[i]
		if b == '\\' {
			i++
			continue
		}
		if inClass {
			if b == ']' && !isClassFirstChar(pat, classStart, i) {
				inClass = false
			}
			continue
		}
		switch b {
		case '[':
			inClass = true
			classStart = i
		case '(':
			stack = append(stack, i)
		case ')':
			if len(stack) == 0 {
				return -1
			}
			open := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if i == closeIdx {
				return open
			}
		}
	}
	return -1
}

// acAutomaton is a compact ASCII Aho-Corasick multi-pattern matcher mapping
// lowercase ASCII substrings to candidate Custom Format indices.
type acAutomaton struct {
	charMap [128]uint8
	stride  int
	trans   []int32
	outOff  []uint32
	outLen  []uint32
	outs    []uint16
}

func buildAC(entries []acEntry) *acAutomaton {
	if len(entries) == 0 {
		return nil
	}
	var used [128]bool
	for _, e := range entries {
		for i := 0; i < len(e.lit); i++ {
			if b := e.lit[i]; b < 128 {
				used[b] = true
			}
		}
	}
	var charMap [128]uint8
	stride := 1
	for b := 0; b < 128; b++ {
		if used[b] {
			charMap[b] = uint8(stride)
			stride++
		}
	}
	type node struct {
		next []int32
		fail int32
		outs []uint16
	}
	newNode := func() node {
		n := node{next: make([]int32, stride)}
		for i := range n.next {
			n.next[i] = -1
		}
		return n
	}
	nodes := []node{newNode()}
	for _, e := range entries {
		cur := int32(0)
		for i := 0; i < len(e.lit); i++ {
			c := charMap[e.lit[i]]
			nxt := nodes[cur].next[c]
			if nxt < 0 {
				nxt = int32(len(nodes))
				nodes = append(nodes, newNode())
				nodes[cur].next[c] = nxt
			}
			cur = nxt
		}
		nodes[cur].outs = append(nodes[cur].outs, e.idx)
	}

	queue := make([]int32, 0, len(nodes))
	for c := 0; c < stride; c++ {
		if nxt := nodes[0].next[c]; nxt >= 0 {
			nodes[nxt].fail = 0
			queue = append(queue, nxt)
		} else {
			nodes[0].next[c] = 0
		}
	}
	for head := 0; head < len(queue); head++ {
		u := queue[head]
		f := nodes[u].fail
		if len(nodes[f].outs) > 0 {
			nodes[u].outs = append(nodes[u].outs, nodes[f].outs...)
		}
		for c := 0; c < stride; c++ {
			if v := nodes[u].next[c]; v >= 0 {
				nodes[v].fail = nodes[f].next[c]
				queue = append(queue, v)
			} else {
				nodes[u].next[c] = nodes[f].next[c]
			}
		}
	}

	nStates := len(nodes)
	trans := make([]int32, nStates*stride)
	outOff := make([]uint32, nStates)
	outLen := make([]uint32, nStates)
	var outs []uint16
	for i, nd := range nodes {
		copy(trans[i*stride:], nd.next)
		if len(nd.outs) > 0 {
			slices.Sort(nd.outs)
			nd.outs = slices.Compact(nd.outs)
			outOff[i] = uint32(len(outs))
			outLen[i] = uint32(len(nd.outs))
			outs = append(outs, nd.outs...)
		}
	}
	return &acAutomaton{charMap: charMap, stride: stride, trans: trans, outOff: outOff, outLen: outLen, outs: outs}
}

type acEntry struct {
	lit string
	idx uint16
}

func (ac *acAutomaton) scan(lower string, bitset []uint64) {
	if ac == nil || len(lower) == 0 {
		return
	}
	state := int32(0)
	stride := ac.stride
	trans := ac.trans
	outOff := ac.outOff
	outLen := ac.outLen
	outs := ac.outs
	cm := &ac.charMap
	for i := 0; i < len(lower); i++ {
		b := lower[i]
		var c uint8
		if b < 128 {
			c = cm[b]
		}
		state = trans[int(state)*stride+int(c)]
		if n := outLen[state]; n > 0 {
			off := outOff[state]
			for j := uint32(0); j < n; j++ {
				idx := outs[off+j]
				bitset[idx>>6] |= 1 << (idx & 63)
			}
		}
	}
}

// indexedCF pairs a Custom Format with its score and fast 1-cycle pre-checks.
type indexedCF struct {
	cf         *customFormat
	score      int
	reqSource  uint16
	negSource  uint16
	reqMod     uint16
	negMod     uint16
	reqRes     int
	reqFlags   Flags
	reqType    releaseType
	needsGroup bool
}

// cfIndex indexes a set of Custom Formats (either a whole appData for MatchAll
// or one Profile's formatSet for Evaluate) so most non-matching CFs are skipped
// in O(len(title)) + O(1) without executing regexes.
type cfIndex struct {
	items        []indexedCF // stably sorted by cf.name
	byExactGroup map[string][]uint16
	byWordGroup  map[string][]uint16
	groupIndexed []uint16 // fallback when group is non-ASCII
	titleAC      *acAutomaton
	titleIndexed []uint16 // fallback when title/filename is non-ASCII
	always       []uint16
}

func buildCFIndex(raw []scoredFormat) *cfIndex {
	items := make([]indexedCF, len(raw))
	for i, f := range raw {
		items[i] = makeIndexedCF(f.cf, f.score)
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].cf.name < items[j].cf.name })

	idx := &cfIndex{items: items}
	var acEntries []acEntry
	for i, it := range items {
		ci := uint16(i)
		if placed := idx.place(ci, it.cf, &acEntries); !placed {
			idx.always = append(idx.always, ci)
		}
	}
	idx.titleAC = buildAC(acEntries)
	return idx
}

func makeIndexedCF(cf *customFormat, score int) indexedCF {
	it := indexedCF{cf: cf, score: score}
	for _, g := range cf.groups {
		switch g.impl {
		case "SourceSpecification":
			if len(g.required) > 0 {
				for _, s := range g.required {
					bit := uint16(1) << uint(s.srcVal)
					if s.negate {
						it.negSource |= bit
					} else {
						it.reqSource |= bit
					}
				}
			} else {
				var mask uint16
				allPos := true
				for _, s := range g.optional {
					if s.negate {
						allPos = false
						break
					}
					mask |= uint16(1) << uint(s.srcVal)
				}
				if allPos && mask != 0 {
					it.reqSource |= mask
				}
			}
		case "QualityModifierSpecification":
			if len(g.required) > 0 {
				for _, s := range g.required {
					bit := uint16(1) << uint(s.modVal)
					if s.negate {
						it.negMod |= bit
					} else {
						it.reqMod |= bit
					}
				}
			} else {
				var mask uint16
				allPos := true
				for _, s := range g.optional {
					if s.negate {
						allPos = false
						break
					}
					mask |= uint16(1) << uint(s.modVal)
				}
				if allPos && mask != 0 {
					it.reqMod |= mask
				}
			}
		case "ResolutionSpecification":
			if len(g.required) > 0 {
				for _, s := range g.required {
					if !s.negate && s.resVal != 0 {
						it.reqRes = s.resVal
					}
				}
			} else if len(g.optional) == 1 && !g.optional[0].negate && g.optional[0].resVal != 0 {
				it.reqRes = g.optional[0].resVal
			}
		case "IndexerFlagSpecification":
			if len(g.required) > 0 {
				for _, s := range g.required {
					if !s.negate {
						it.reqFlags |= s.flagVal
					}
				}
			} else if len(g.optional) == 1 && !g.optional[0].negate {
				it.reqFlags |= g.optional[0].flagVal
			}
		case "ReleaseTypeSpecification":
			if len(g.required) > 0 {
				for _, s := range g.required {
					if !s.negate && s.typeVal != 0 {
						it.reqType = s.typeVal
					}
				}
			} else if len(g.optional) == 1 && !g.optional[0].negate && g.optional[0].typeVal != 0 {
				it.reqType = g.optional[0].typeVal
			}
		case "ReleaseGroupSpecification":
			if groupAllPositive(g) {
				it.needsGroup = true
			}
		}
	}
	return it
}

func groupAllPositive(g specGroup) bool {
	if len(g.required) > 0 {
		for _, s := range g.required {
			if !s.negate {
				return true
			}
		}
		return false
	}
	if len(g.optional) == 0 {
		return false
	}
	for _, s := range g.optional {
		if s.negate {
			return false
		}
	}
	return true
}

func (idx *cfIndex) place(ci uint16, cf *customFormat, acEntries *[]acEntry) bool {
	for _, g := range cf.groups {
		if g.impl != "ReleaseGroupSpecification" {
			continue
		}
		if exact, word, ok := groupKeysOf(g); ok {
			for _, k := range exact {
				if idx.byExactGroup == nil {
					idx.byExactGroup = map[string][]uint16{}
				}
				idx.byExactGroup[k] = append(idx.byExactGroup[k], ci)
			}
			for _, k := range word {
				if idx.byWordGroup == nil {
					idx.byWordGroup = map[string][]uint16{}
				}
				idx.byWordGroup[k] = append(idx.byWordGroup[k], ci)
			}
			idx.groupIndexed = append(idx.groupIndexed, ci)
			return true
		}
	}

	for _, g := range cf.groups {
		if g.impl != "ReleaseTitleSpecification" {
			continue
		}
		if lits, ok := titleLitsOf(g); ok {
			for _, l := range lits {
				*acEntries = append(*acEntries, acEntry{lit: l, idx: ci})
			}
			idx.titleIndexed = append(idx.titleIndexed, ci)
			return true
		}
	}
	return false
}

func groupKeysOf(g specGroup) (exact, word []string, ok bool) {
	if len(g.required) > 0 {
		for _, s := range g.required {
			if s.negate || s.rx == nil {
				continue
			}
			if len(s.rx.exactKeys) > 0 {
				return s.rx.exactKeys, nil, true
			}
			if len(s.rx.wordKeys) > 0 {
				return nil, s.rx.wordKeys, true
			}
		}
		return nil, nil, false
	}
	if len(g.optional) == 0 {
		return nil, nil, false
	}
	for _, s := range g.optional {
		if s.negate || s.rx == nil {
			return nil, nil, false
		}
		switch {
		case len(s.rx.exactKeys) > 0:
			exact = append(exact, s.rx.exactKeys...)
		case len(s.rx.wordKeys) > 0:
			word = append(word, s.rx.wordKeys...)
		default:
			return nil, nil, false
		}
	}
	return dedupStrings(exact), dedupStrings(word), len(exact)+len(word) > 0
}

func titleLitsOf(g specGroup) ([]string, bool) {
	const maxGroupLits = 256
	if len(g.required) > 0 {
		var best []string
		for _, s := range g.required {
			if s.negate || s.rx == nil || len(s.rx.reqLits) == 0 {
				continue
			}
			if best == nil || len(s.rx.reqLits) < len(best) {
				best = s.rx.reqLits
			}
		}
		if len(best) > 0 && len(best) <= maxGroupLits {
			return best, true
		}
		return nil, false
	}
	if len(g.optional) == 0 {
		return nil, false
	}
	var union []string
	for _, s := range g.optional {
		if s.negate || s.rx == nil || len(s.rx.reqLits) == 0 {
			return nil, false
		}
		union = append(union, s.rx.reqLits...)
		if len(union) > maxGroupLits*2 {
			return nil, false
		}
	}
	union = dedupStrings(union)
	if len(union) == 0 || len(union) > maxGroupLits {
		return nil, false
	}
	return union, true
}

func (idx *cfIndex) eval(in *input) (matched []MatchedFormat, score int) {
	n := len(idx.items)
	if n == 0 {
		return nil, 0
	}
	var stackBits [4]uint64
	var bitset []uint64
	words := (n + 63) / 64
	if words <= len(stackBits) {
		bitset = stackBits[:words]
	} else {
		bitset = make([]uint64, words)
	}

	for _, i := range idx.always {
		bitset[i>>6] |= 1 << (i & 63)
	}

	if in.group != "" {
		if !in.groupFoldSafe {
			for _, i := range idx.groupIndexed {
				bitset[i>>6] |= 1 << (i & 63)
			}
		} else {
			if list := idx.byExactGroup[in.lowerGroup]; len(list) > 0 {
				for _, i := range list {
					bitset[i>>6] |= 1 << (i & 63)
				}
			}
			if len(idx.byWordGroup) > 0 {
				lg := in.lowerGroup
				ln := len(lg)
				for pos := 0; pos < ln; {
					for pos < ln && (lg[pos] >= 0x80 || !isASCIIWord(lg[pos])) {
						pos++
					}
					start := pos
					for pos < ln && lg[pos] < 0x80 && isASCIIWord(lg[pos]) {
						pos++
					}
					if pos > start && !isWordBefore(lg, start) && !isWordAfter(lg, pos) {
						if list := idx.byWordGroup[lg[start:pos]]; len(list) > 0 {
							for _, i := range list {
								bitset[i>>6] |= 1 << (i & 63)
							}
						}
					}
				}
			}
		}
	}

	if len(idx.titleIndexed) > 0 {
		if !in.titleFoldSafe || (in.filename != "" && !in.fileFoldSafe) {
			for _, i := range idx.titleIndexed {
				bitset[i>>6] |= 1 << (i & 63)
			}
		} else {
			idx.titleAC.scan(in.lowerTitle, bitset)
			if in.filename != "" {
				idx.titleAC.scan(in.lowerFilename, bitset)
			}
		}
	}

	srcBit := uint16(1) << uint(in.quality.Source)
	modBit := uint16(1) << uint(in.quality.Modifier)
	hasGroup := in.group != ""

	for wi, w := range bitset {
		base := wi << 6
		for w != 0 {
			b := bits.TrailingZeros64(w)
			w &= w - 1
			it := &idx.items[base+b]
			if it.needsGroup && !hasGroup {
				continue
			}
			if it.reqSource != 0 && it.reqSource&srcBit == 0 {
				continue
			}
			if it.negSource != 0 && it.negSource&srcBit != 0 {
				continue
			}
			if it.reqMod != 0 && it.reqMod&modBit == 0 {
				continue
			}
			if it.negMod != 0 && it.negMod&modBit != 0 {
				continue
			}
			if it.reqRes != 0 && in.quality.Resolution != it.reqRes {
				continue
			}
			if it.reqFlags != 0 && in.flags&it.reqFlags != it.reqFlags {
				continue
			}
			if it.reqType != 0 && in.releaseType != it.reqType {
				continue
			}
			if it.cf.matches(in) {
				matched = append(matched, MatchedFormat{TrashID: it.cf.id, Name: it.cf.name, Score: it.score})
				score += it.score
			}
		}
	}
	return matched, score
}
