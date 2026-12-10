package release

import (
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

func isPlainASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if b := s[i]; b < 0x20 || b >= 0x80 {
			return false
		}
	}
	return true
}

func toLowerASCII(s string) (string, bool) {
	hasUpper := false
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b < 0x20 || b >= 0x80 {
			return strings.ToLower(s), false
		}
		if b >= 'A' && b <= 'Z' {
			hasUpper = true
		}
	}
	if !hasUpper {
		return s, true
	}
	buf := make([]byte, len(s))
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b >= 'A' && b <= 'Z' {
			b += 'a' - 'A'
		}
		buf[i] = b
	}
	return string(buf), true
}

// hasCI reports whether s contains lowercase ASCII sub (case-insensitively)
// without allocating. sub must be non-empty lowercase ASCII.
func hasCI(s, sub string) bool {
	n := len(sub)
	if n == 0 || len(s) < n {
		return false
	}
	c0 := sub[0]
	c0Up := c0
	if c0 >= 'a' && c0 <= 'z' {
		c0Up = c0 - ('a' - 'A')
	}
	limit := len(s) - n
	for i := 0; i <= limit; i++ {
		b := s[i]
		if b != c0 && b != c0Up {
			continue
		}
		match := true
		for j := 1; j < n; j++ {
			sb := s[i+j]
			if sb >= 'A' && sb <= 'Z' {
				sb += 'a' - 'A'
			}
			if sb != sub[j] {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

func hasAnyCI(s string, subs ...string) bool {
	for _, sub := range subs {
		if hasCI(s, sub) {
			return true
		}
	}
	return false
}

func isASCIIWord(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_'
}

// hasASCIIWordCI reports whether plain ASCII s contains lowercase ASCII word
// bounded by ASCII word boundaries.
func hasASCIIWordCI(s, word string) bool {
	n := len(word)
	if n == 0 || len(s) < n {
		return false
	}
	c0 := word[0]
	c0Up := c0
	if c0 >= 'a' && c0 <= 'z' {
		c0Up = c0 - ('a' - 'A')
	}
	limit := len(s) - n
	for i := 0; i <= limit; i++ {
		b := s[i]
		if b != c0 && b != c0Up {
			continue
		}
		if i > 0 && isASCIIWord(s[i-1]) {
			continue
		}
		if i+n < len(s) && isASCIIWord(s[i+n]) {
			continue
		}
		match := true
		for j := 1; j < n; j++ {
			sb := s[i+j]
			if sb >= 'A' && sb <= 'Z' {
				sb += 'a' - 'A'
			}
			if sb != word[j] {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

// asciiAC is a compact lowercase-ASCII Aho-Corasick automaton mapping substrings
// to uint16 IDs, used to scan keywords in a single O(N) pass. Outputs can
// optionally require ASCII word boundaries on both ends.
type asciiAC struct {
	charMap [128]uint8
	stride  int
	trans   []int32
	outOff  []uint32
	outLen  []uint32
	outs    []uint32 // bits 0..15: id, bits 16..23: litLen, bit 24: wordOnly
}

const acWordFlag uint32 = 1 << 24

type acPair struct {
	lit      string
	id       uint16
	wordOnly bool
}

func buildASCIIAC(pairs []acPair) *asciiAC {
	var used [128]bool
	for _, p := range pairs {
		for i := 0; i < len(p.lit); i++ {
			if b := p.lit[i]; b < 128 {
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
		outs []uint32
	}
	newNode := func() node {
		n := node{next: make([]int32, stride)}
		for i := range n.next {
			n.next[i] = -1
		}
		return n
	}
	nodes := []node{newNode()}
	for _, p := range pairs {
		cur := int32(0)
		for i := 0; i < len(p.lit); i++ {
			c := charMap[p.lit[i]]
			nxt := nodes[cur].next[c]
			if nxt < 0 {
				nxt = int32(len(nodes))
				nodes = append(nodes, newNode())
				nodes[cur].next[c] = nxt
			}
			cur = nxt
		}
		packed := uint32(p.id) | (uint32(len(p.lit)&0xff) << 16)
		if p.wordOnly {
			packed |= acWordFlag
		}
		nodes[cur].outs = append(nodes[cur].outs, packed)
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
	trans := make([]int32, len(nodes)*stride)
	outOff := make([]uint32, len(nodes))
	outLen := make([]uint32, len(nodes))
	var outs []uint32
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
	return &asciiAC{charMap: charMap, stride: stride, trans: trans, outOff: outOff, outLen: outLen, outs: outs}
}

// scanBitmask scans s case-insensitively on ASCII bytes and returns a 64-bit
// bitmask of matched IDs (IDs < 64) and whether any non-ASCII byte was seen.
func (ac *asciiAC) scanBitmask(s string) (mask uint64, nonASCII bool) {
	state := int32(0)
	stride := ac.stride
	trans := ac.trans
	outOff := ac.outOff
	outLen := ac.outLen
	outs := ac.outs
	cm := &ac.charMap
	slen := len(s)
	for i := 0; i < slen; i++ {
		b := s[i]
		if b >= 0x80 {
			nonASCII = true
			state = trans[int(state)*stride]
			continue
		}
		if b >= 'A' && b <= 'Z' {
			b += 'a' - 'A'
		}
		c := cm[b]
		state = trans[int(state)*stride+int(c)]
		if n := outLen[state]; n > 0 {
			off := outOff[state]
			for j := uint32(0); j < n; j++ {
				e := outs[off+j]
				if e&acWordFlag != 0 {
					l := int((e >> 16) & 0xff)
					start := i - l + 1
					if (start > 0 && isASCIIWord(s[start-1])) || (i+1 < slen && isASCIIWord(s[i+1])) {
						continue
					}
				}
				mask |= 1 << (e & 0xffff)
			}
		}
	}
	return mask, nonASCII
}

func hasSixConsecutiveDigits(s string) bool {
	run := 0
	for i := 0; i < len(s); i++ {
		if s[i] >= '0' && s[i] <= '9' {
			run++
			if run == 6 {
				return true
			}
		} else {
			run = 0
		}
	}
	return false
}

func hasCJK(s string) bool {
	for _, r := range s {
		if r >= 0x4E00 && r <= 0x9FCC {
			return true
		}
	}
	return false
}

const (
	sfLeadBracket uint64 = 1 << iota
	sfHasBracket
	sfHasParen
	sfHasDigit
	sfLeadYear
	sfLeadSOrDigit
	sfLeadNonWordS
	sfLeadNonWordDig
	sfHasSDigit
	sf2SDigit
	sfHasEDigit
	sfHasXDigit
	sf2XDigit
	sfHasEX
	sf2E
	sfHas4Digits
	sfHas5Digits
	sfHas6Digits
	sfHas8Digits
	sfHasHyphen
	sfHasDigHyphDig
	sfHasTilde
	sfHasSlash
	sfHasDashSpace
	sfEndBrackOrPar
	sfHasCloseBrackPar
	sfHasSplitEp
	sfHas2DigitGroups
	sfHas3DigitGroups
	sfHasS
	sfHasDot
	sfHasEpOrHash
	sfHasEpisode
	sfHasEpisodeOrEpisodio
	sfHasSeason
	sfHasPart
	sfHasOfDig
	sfHasCap
	sfHasAfl
	sfHasSPBracket
	sfHasBlm
)

// scanSeriesFeatures computes a conservative bitmask of structural features in
// a single pass over s so reportTitleRegexSeries can skip impossible patterns.
func scanSeriesFeatures(s string) uint64 {
	n := len(s)
	if n == 0 {
		return 0
	}
	var m uint64
	b0 := s[0]
	if b0 == '[' {
		m |= sfLeadBracket
	}
	if b0 == 's' || b0 == 'S' || (b0 >= '0' && b0 <= '9') {
		m |= sfLeadSOrDigit
	}
	if n >= 4 && ((b0 == '1' && s[1] == '9') || (b0 == '2' && s[1] == '0')) &&
		s[2] >= '0' && s[2] <= '9' && s[3] >= '0' && s[3] <= '9' {
		m |= sfLeadYear
	}
	last := s[n-1]
	if last == ']' || last == ')' {
		m |= sfEndBrackOrPar
	}

	var hasOpenBrack, hasCloseBrack, hasOpenParen, hasCloseParen bool
	var leadWordSeen bool
	var digitRun, digitGroups int
	var sDigitCount, xDigitCount, eCount int

	for i := 0; i < n; i++ {
		b := s[i]
		if b >= 0x80 {
			m |= sfHasBlm
			r, sz := utf8.DecodeRuneInString(s[i:])
			i += sz - 1
			if unicode.IsDigit(r) {
				if i-sz+1 == 0 {
					m |= sfLeadSOrDigit | sfLeadYear
				}
				if !leadWordSeen {
					leadWordSeen = true
					m |= sfLeadNonWordDig
				}
				if digitRun == 0 {
					digitGroups++
					m |= sfHasDigit
					if digitGroups == 2 {
						m |= sfHas2DigitGroups
					} else if digitGroups == 3 {
						m |= sfHas3DigitGroups
					}
				}
				digitRun++
				if digitRun == 4 {
					m |= sfHas4Digits
				} else if digitRun == 5 {
					m |= sfHas5Digits
				} else if digitRun == 6 {
					m |= sfHas6Digits
				} else if digitRun == 8 {
					m |= sfHas8Digits
				}
				continue
			}
			if !leadWordSeen {
				leadWordSeen = true
				m |= sfLeadNonWordS | sfLeadNonWordDig
			}
			digitRun = 0
			continue
		}
		if !leadWordSeen && isASCIIWord(b) {
			leadWordSeen = true
			if b == 's' || b == 'S' {
				m |= sfLeadNonWordS
			} else if b >= '0' && b <= '9' {
				m |= sfLeadNonWordDig
			}
		}
		if b >= '0' && b <= '9' {
			if digitRun == 0 {
				digitGroups++
				m |= sfHasDigit
				if digitGroups == 2 {
					m |= sfHas2DigitGroups
				} else if digitGroups == 3 {
					m |= sfHas3DigitGroups
				}
			}
			digitRun++
			if digitRun == 4 {
				m |= sfHas4Digits
			} else if digitRun == 5 {
				m |= sfHas5Digits
			} else if digitRun == 6 {
				m |= sfHas6Digits
			} else if digitRun == 8 {
				m |= sfHas8Digits
			}
			if i+2 < n {
				c1 := s[i+1] | 0x20
				if c1 >= 'a' && c1 <= 'd' {
					c2 := s[i+2]
					if c2 == ' ' || c2 == '_' || c2 == '.' {
						m |= sfHasSplitEp
					}
				}
			}
			continue
		}
		prevWasDigit := digitRun > 0
		digitRun = 0

		switch b {
		case '[':
			hasOpenBrack = true
			if i+3 < n {
				c1 := s[i+1] | 0x20
				if c1 == 'c' && (s[i+2]|0x20) == 'a' && (s[i+3]|0x20) == 'p' {
					m |= sfHasCap
				} else if c1 == 's' && (s[i+2]|0x20) == 'p' && s[i+3] == ']' {
					m |= sfHasSPBracket
				}
			}
		case ']':
			hasCloseBrack = true
			m |= sfHasCloseBrackPar
		case '(':
			hasOpenParen = true
		case ')':
			hasCloseParen = true
			m |= sfHasCloseBrackPar
		case '-':
			m |= sfHasHyphen
			if prevWasDigit && i+1 < n && s[i+1] >= '0' && s[i+1] <= '9' {
				m |= sfHasDigHyphDig
			}
			if i > 0 && i+1 < n && s[i-1] == ' ' && s[i+1] == ' ' {
				m |= sfHasDashSpace
			}
		case '~':
			m |= sfHasTilde
		case '/':
			m |= sfHasSlash
		case '.':
			m |= sfHasDot
		case '#':
			m |= sfHasEpOrHash
		case 's', 'S':
			m |= sfHasS
			if i+1 < n && s[i+1] >= '0' && s[i+1] <= '9' {
				sDigitCount++
				m |= sfHasSDigit
				if sDigitCount == 2 {
					m |= sf2SDigit
				}
			} else if i+5 < n && (s[i+1]|0x20) == 'e' && (s[i+2]|0x20) == 'a' &&
				(s[i+3]|0x20) == 's' && (s[i+4]|0x20) == 'o' && (s[i+5]|0x20) == 'n' {
				m |= sfHasSeason
			}
		case 'e', 'E':
			m |= sfHasEX
			eCount++
			if eCount == 2 {
				m |= sf2E
			}
			if i+1 < n {
				nxt := s[i+1]
				if nxt >= '0' && nxt <= '9' {
					m |= sfHasEDigit
				} else if nxt == 'p' || nxt == 'P' {
					m |= sfHasEpOrHash
					if i+6 < n && (s[i+2]|0x20) == 'i' && (s[i+3]|0x20) == 's' &&
						(s[i+4]|0x20) == 'o' && (s[i+5]|0x20) == 'd' {
						c6 := s[i+6] | 0x20
						if c6 == 'e' {
							m |= sfHasEpisode | sfHasEpisodeOrEpisodio
						} else if c6 == 'i' && i+7 < n && (s[i+7]|0x20) == 'o' {
							m |= sfHasEpisodeOrEpisodio
						}
					}
				}
			}
		case 'x', 'X':
			m |= sfHasEX
			if i+1 < n && s[i+1] >= '0' && s[i+1] <= '9' {
				xDigitCount++
				m |= sfHasXDigit
				if xDigitCount == 2 {
					m |= sf2XDigit
				}
			}
		case 'p', 'P':
			if i+3 < n && (s[i+1]|0x20) == 'a' && (s[i+2]|0x20) == 'r' && (s[i+3]|0x20) == 't' {
				m |= sfHasPart
			}
		case 'o', 'O':
			if i+2 < n && (s[i+1]|0x20) == 'f' && s[i+2] >= '0' && s[i+2] <= '9' {
				m |= sfHasOfDig
			}
		case 'a', 'A':
			if i+3 < n && (s[i+1]|0x20) == 'f' && (s[i+2]|0x20) == 'l' && s[i+3] == '.' {
				m |= sfHasAfl
			}
		case 'b', 'B':
			if i+2 < n {
				c1 := s[i+1] | 0x20
				c2 := s[i+2] | 0x20
				if (c1 == 'l' && c2 == 'm') || (c1 == 'o' && c2 == 'l') {
					m |= sfHasBlm
				}
			}
		}
	}
	if hasOpenBrack && hasCloseBrack {
		m |= sfHasBracket
	}
	if hasOpenParen && hasCloseParen {
		m |= sfHasParen
	}
	return m
}
