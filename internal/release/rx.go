package release

import (
	"log/slog"
	"regexp"
	"regexp/syntax"
	"strings"
	"sync"
	"time"

	"github.com/dlclark/regexp2"
)

// MatchTimeout bounds every regex match in this package (ADR 0006). A match
// that times out counts as no match and logs a warning. Tests may raise it
// before the first match; it is read when each pattern is first compiled.
var MatchTimeout = 100 * time.Millisecond

// rx wraps a .NET-compatible regexp2 expression with the .NET Regex calls the
// ported parsers use. Each pattern is compiled once, on first use, so that
// MatchTimeout set at package init or in a TestMain applies to it.
//
// When a pattern is RE2-compatible (no lookarounds/backreferences) and the
// input is plain printable ASCII, isMatch / replace / fast-reject run on Go's
// linear-time regexp engine without invoking regexp2. An optional guard can
// reject non-matching strings in nanoseconds before any regex runs.
type rx struct {
	pattern string
	opts    regexp2.RegexOptions
	guard   func(string) bool

	once    sync.Once
	re      *regexp2.Regexp
	re2Once sync.Once
	re2     *regexp.Regexp
}

// allRx records every rx mustRx builds, so a test can compile each pattern
// and fail on a bad one rather than at first use in production.
var (
	allRxMu sync.Mutex
	allRx   []*rx
)

func mustRx(pattern string, opts regexp2.RegexOptions) *rx {
	r := &rx{pattern: pattern, opts: opts}
	allRxMu.Lock()
	allRx = append(allRx, r)
	allRxMu.Unlock()
	return r
}

func (r *rx) withGuard(g func(string) bool) *rx {
	r.guard = g
	return r
}

// regexp returns the compiled expression, compiling it on the first call.
func (r *rx) regexp() *regexp2.Regexp {
	r.once.Do(func() {
		r.re = regexp2.MustCompile(r.pattern, r.opts)
		r.re.MatchTimeout = MatchTimeout
	})
	return r.re
}

// re2Regexp returns a Go RE2 equivalent when the pattern is plain ASCII and
// uses no .NET-only constructs (lookarounds, backreferences, whitespace mode).
func (r *rx) re2Regexp() *regexp.Regexp {
	r.re2Once.Do(func() {
		if r.opts&regexp2.IgnorePatternWhitespace != 0 {
			return
		}
		if !isPlainASCII(r.pattern) || strings.Contains(r.pattern, "(?U") || strings.Contains(r.pattern, "[:") || strings.Contains(r.pattern, "-[") {
			return
		}
		// Convert .NET named groups (?<name>...) to RE2 (?P<name>...) when safe.
		pat := strings.ReplaceAll(r.pattern, "(?<", "(?P<")
		// Abort if (?< was actually (?<= or (?<! (lookbehind -> (?P<= / (?P<! won't parse).
		if strings.Contains(pat, "(?P<=") || strings.Contains(pat, "(?P<!") {
			return
		}
		flags := syntax.Perl
		prefix := ""
		if r.opts&regexp2.IgnoreCase != 0 {
			flags |= syntax.FoldCase
			prefix = "(?i)"
		}
		ast, err := syntax.Parse(pat, flags)
		if err != nil {
			return
		}
		if hasMultilineAnchor(ast) {
			return
		}
		if compiled, err := regexp.Compile(prefix + pat); err == nil {
			r.re2 = compiled
		}
	})
	return r.re2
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

// ci compiles with IgnoreCase, the most common *arr option set.
func ci(pattern string) *rx { return mustRx(pattern, regexp2.IgnoreCase) }

// cs compiles with no options (case-sensitive, .NET semantics).
func cs(pattern string) *rx { return mustRx(pattern, regexp2.None) }

// cix compiles with IgnoreCase and IgnorePatternWhitespace.
func cix(pattern string) *rx {
	return mustRx(pattern, regexp2.IgnoreCase|regexp2.IgnorePatternWhitespace)
}

func (r *rx) warn(err error) {
	slog.Warn("regex timed out, treating as no match", "pattern", r.pattern, "error", err)
}

// match returns the first match or nil.
func (r *rx) match(s string) *regexp2.Match {
	if r.guard != nil && !r.guard(s) {
		return nil
	}
	if re2 := r.re2Regexp(); re2 != nil && isPlainASCII(s) && !re2.MatchString(s) {
		return nil
	}
	m, err := r.regexp().FindStringMatch(s)
	if err != nil {
		r.warn(err)
		return nil
	}
	return m
}

// matchAll returns every match, like Regex.Matches.
func (r *rx) matchAll(s string) []*regexp2.Match {
	if r.guard != nil && !r.guard(s) {
		return nil
	}
	if re2 := r.re2Regexp(); re2 != nil && isPlainASCII(s) && !re2.MatchString(s) {
		return nil
	}
	var out []*regexp2.Match
	m, err := r.regexp().FindStringMatch(s)
	for err == nil && m != nil {
		out = append(out, m)
		m, err = r.regexp().FindNextMatch(m)
	}
	if err != nil {
		r.warn(err)
	}
	return out
}

func (r *rx) isMatch(s string) bool {
	if r.guard != nil && !r.guard(s) {
		return false
	}
	if re2 := r.re2Regexp(); re2 != nil && isPlainASCII(s) {
		return re2.MatchString(s)
	}
	m, err := r.regexp().FindStringMatch(s)
	if err != nil {
		r.warn(err)
		return false
	}
	return m != nil
}

// replace substitutes every match using .NET replacement syntax ($1, ${name}).
func (r *rx) replace(s, repl string) string {
	if r.guard != nil && !r.guard(s) {
		return s
	}
	if re2 := r.re2Regexp(); re2 != nil && isPlainASCII(s) {
		if !re2.MatchString(s) {
			return s
		}
		if strings.IndexByte(repl, '$') < 0 {
			return re2.ReplaceAllLiteralString(s, repl)
		}
		return re2.ReplaceAllString(s, repl)
	}
	out, err := r.regexp().Replace(s, repl, -1, -1)
	if err != nil {
		r.warn(err)
		return s
	}
	return out
}

func (r *rx) replaceFunc(s string, f func(*regexp2.Match) string) string {
	if r.guard != nil && !r.guard(s) {
		return s
	}
	if re2 := r.re2Regexp(); re2 != nil && isPlainASCII(s) && !re2.MatchString(s) {
		return s
	}
	out, err := r.regexp().ReplaceFunc(s, func(m regexp2.Match) string { return f(&m) }, -1, -1)
	if err != nil {
		r.warn(err)
		return s
	}
	return out
}

// split cuts s at every match (the patterns used have no capture groups, so
// like .NET's Regex.Split nothing but the pieces is returned).
func (r *rx) split(s string) []string {
	if r.guard != nil && !r.guard(s) {
		return []string{s}
	}
	if re2 := r.re2Regexp(); re2 != nil && isPlainASCII(s) {
		return re2.Split(s, -1)
	}
	runes := []rune(s)
	var out []string
	last := 0
	for _, m := range r.matchAll(s) {
		out = append(out, string(runes[last:m.Index]))
		last = m.Index + m.Length
	}
	return append(out, string(runes[last:]))
}

// group returns the text of the named group and whether it took part in the match.
func group(m *regexp2.Match, name string) (string, bool) {
	if m == nil {
		return "", false
	}
	g := m.GroupByName(name)
	if g == nil || len(g.Captures) == 0 {
		return "", false
	}
	return g.String(), true
}

// hasGroup reports whether the named group captured anything.
func hasGroup(m *regexp2.Match, name string) bool {
	_, ok := group(m, name)
	return ok
}
