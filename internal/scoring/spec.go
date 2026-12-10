package scoring

import (
	"encoding/json"
	"fmt"
	"sort"
	"time"

	"github.com/hyprsh/kestrel/internal/release"
)

// MatchTimeout bounds every Custom Format regex match (ADR 0006). A match that
// times out counts as no match and logs a warning. It is read when a snapshot
// is loaded.
var MatchTimeout = 100 * time.Millisecond

// Flags are the indexer flags Kestrel knows. Usenet indexers only ever set
// Scene and Nuked, so Freeleech and Internal never match on usenet; they are
// kept for the Torznab seam.
type Flags uint8

const (
	FlagFreeleech Flags = 1 << iota
	FlagInternal
	FlagScene
	FlagNuked
)

// releaseType is what Sonarr's Release Type condition tests, numbered as in
// Sonarr's ReleaseType enum.
type releaseType int

const (
	releaseTypeUnknown releaseType = iota
	releaseTypeSingleEpisode
	releaseTypeMultiEpisode
	releaseTypeSeasonPack
)

func releaseTypeOf(t release.SeriesReleaseType) releaseType {
	switch t {
	case release.SeriesReleaseSingleEpisode:
		return releaseTypeSingleEpisode
	case release.SeriesReleaseMultiEpisode:
		return releaseTypeMultiEpisode
	case release.SeriesReleaseSeasonPack:
		return releaseTypeSeasonPack
	}
	return releaseTypeUnknown
}

// input is everything a Custom Format condition can look at, assembled once
// per Evaluate.
type input struct {
	kind         release.Kind
	releaseTitle string // what Release Title conditions match (Radarr: simplified title)
	filename     string
	group        string // empty means none: Radarr's null
	edition      string
	quality      release.Quality
	languages    []release.Language
	originalLang release.Language
	flags        Flags
	size         int64
	year         int
	releaseType  releaseType

	// Precomputed lowercase + ASCII/Unicode-fold-safe flags for fast compiledRx matching.
	lowerTitle        string
	titlePlainASCII   bool
	titleFoldSafe     bool
	lowerFilename     string
	filePlainASCII    bool
	fileFoldSafe      bool
	lowerGroup        string
	groupPlainASCII   bool
	groupFoldSafe     bool
	lowerEdition      string
	editionPlainASCII bool
	editionFoldSafe   bool
}

type rawSpec struct {
	Name           string          `json:"name"`
	Implementation string          `json:"implementation"`
	Negate         bool            `json:"negate"`
	Required       bool            `json:"required"`
	Fields         json.RawMessage `json:"fields"`
}

type rawFields struct {
	Value          json.RawMessage `json:"value"`
	ExceptLanguage bool            `json:"exceptLanguage"`
	Min            float64         `json:"min"`
	Max            float64         `json:"max"`
}

// spec is one compiled condition. Conditions of the same implementation are
// pre-grouped at load time on customFormat.groups.
type spec struct {
	impl     string
	negate   bool
	required bool
	// Metadata for cfIndex fast rejection & inverted indexing.
	rx      *compiledRx
	srcVal  release.Source
	modVal  release.Modifier
	resVal  int
	flagVal Flags
	typeVal releaseType
	// test reports whether the condition holds before negation. ok is false
	// when it could not be decided (a regex timed out): the condition then
	// counts as not matched, negated or not.
	test func(in *input) (matched, ok bool)
}

type specGroup struct {
	impl     string
	cost     int
	required []*spec
	optional []*spec
}

func (s *spec) satisfiedBy(in *input) bool {
	m, ok := s.test(in)
	if !ok {
		return false
	}
	return m != s.negate
}

func implCost(impl string) int {
	switch impl {
	case "ResolutionSpecification", "SourceSpecification", "QualityModifierSpecification",
		"IndexerFlagSpecification", "ReleaseTypeSpecification", "YearSpecification", "SizeSpecification":
		return 1
	case "LanguageSpecification":
		return 2
	case "ReleaseGroupSpecification":
		return 3
	case "EditionSpecification":
		return 4
	default: // ReleaseTitleSpecification
		return 5
	}
}

// finalize pre-groups c.specs by implementation, ordered cheapest-first, so
// matches allocates nothing and short-circuits immediately.
func (c *customFormat) finalize() {
	byImpl := make(map[string]int, 4)
	groups := make([]specGroup, 0, 4)
	for _, s := range c.specs {
		idx, ok := byImpl[s.impl]
		if !ok {
			idx = len(groups)
			byImpl[s.impl] = idx
			groups = append(groups, specGroup{impl: s.impl, cost: implCost(s.impl)})
		}
		if s.required {
			groups[idx].required = append(groups[idx].required, s)
		} else {
			groups[idx].optional = append(groups[idx].optional, s)
		}
	}
	sort.SliceStable(groups, func(i, j int) bool { return groups[i].cost < groups[j].cost })
	c.groups = groups
}

// matches ports SpecificationMatchesGroup and CustomFormatCalculationService:
// conditions are grouped by implementation, a group matches unless a required
// condition is false or every condition is false, and the Custom Format
// matches when every group does.
func (c *customFormat) matches(in *input) bool {
	for i := range c.groups {
		g := &c.groups[i]
		if len(g.required) > 0 {
			for _, s := range g.required {
				if !s.satisfiedBy(in) {
					return false
				}
			}
			// Every required condition is true (so anyTrue is already true and
			// no optional condition can set requiredFalse).
			continue
		}
		anyTrue := false
		for _, s := range g.optional {
			if s.satisfiedBy(in) {
				anyTrue = true
				break
			}
		}
		if !anyTrue {
			return false
		}
	}
	return true
}

func compileSpec(rs rawSpec, kind release.Kind, timeout time.Duration, rxCache map[string]*compiledRx) (*spec, error) {
	var f rawFields
	if len(rs.Fields) > 0 {
		if err := json.Unmarshal(rs.Fields, &f); err != nil {
			return nil, fmt.Errorf("fields: %w", err)
		}
	}
	sp := &spec{impl: rs.Implementation, negate: rs.Negate, required: rs.Required}

	intValue := func() (int, error) {
		var v int
		if err := json.Unmarshal(f.Value, &v); err != nil {
			return 0, fmt.Errorf("%s needs an integer value, got %s", rs.Implementation, string(f.Value))
		}
		return v, nil
	}
	regexValue := func() (*compiledRx, error) {
		var pat string
		if err := json.Unmarshal(f.Value, &pat); err != nil {
			return nil, fmt.Errorf("%s needs a regex value, got %s", rs.Implementation, string(f.Value))
		}
		return compileRx(pat, timeout, rxCache)
	}

	switch rs.Implementation {
	case "ReleaseTitleSpecification":
		rx, err := regexValue()
		if err != nil {
			return nil, err
		}
		sp.rx = rx
		sp.test = func(in *input) (bool, bool) {
			if m, ok := rx.match(in.releaseTitle, in.lowerTitle, in.titlePlainASCII, in.titleFoldSafe, true); m || !ok {
				return m, ok
			}
			return rx.match(in.filename, in.lowerFilename, in.filePlainASCII, in.fileFoldSafe, in.filename != "")
		}
	case "ReleaseGroupSpecification":
		rx, err := regexValue()
		if err != nil {
			return nil, err
		}
		sp.rx = rx
		sp.test = func(in *input) (bool, bool) {
			return rx.match(in.group, in.lowerGroup, in.groupPlainASCII, in.groupFoldSafe, in.group != "")
		}
	case "EditionSpecification":
		if kind != release.KindMovie {
			return nil, unknownCondition(rs.Implementation, kind)
		}
		rx, err := regexValue()
		if err != nil {
			return nil, err
		}
		sp.rx = rx
		sp.test = func(in *input) (bool, bool) {
			return rx.match(in.edition, in.lowerEdition, in.editionPlainASCII, in.editionFoldSafe, true)
		}
	case "LanguageSpecification":
		v, err := intValue()
		if err != nil {
			return nil, err
		}
		except := f.ExceptLanguage
		sp.test = func(in *input) (bool, bool) { return languageMatches(v, except, in), true }
	case "SourceSpecification":
		v, err := intValue()
		if err != nil {
			return nil, err
		}
		want, err := sourceFor(kind, v)
		if err != nil {
			return nil, err
		}
		sp.srcVal = want
		sp.test = func(in *input) (bool, bool) { return in.quality.Source == want, true }
	case "ResolutionSpecification":
		v, err := intValue()
		if err != nil {
			return nil, err
		}
		sp.resVal = v
		sp.test = func(in *input) (bool, bool) { return in.quality.Resolution == v, true }
	case "QualityModifierSpecification":
		if kind != release.KindMovie {
			return nil, unknownCondition(rs.Implementation, kind)
		}
		v, err := intValue()
		if err != nil {
			return nil, err
		}
		if v < 0 || v > int(release.ModifierRemux) {
			return nil, fmt.Errorf("invalid quality modifier condition value %d", v)
		}
		sp.modVal = release.Modifier(v)
		sp.test = func(in *input) (bool, bool) { return int(in.quality.Modifier) == v, true }
	case "IndexerFlagSpecification":
		v, err := intValue()
		if err != nil {
			return nil, err
		}
		mask := flagFor(kind, v)
		sp.flagVal = mask
		sp.test = func(in *input) (bool, bool) { return mask != 0 && in.flags&mask == mask, true }
	case "SizeSpecification":
		minSize, maxSize := f.Min*gigabyte, f.Max*gigabyte
		sp.test = func(in *input) (bool, bool) { return float64(in.size) > minSize && float64(in.size) <= maxSize, true }
	case "YearSpecification":
		if kind != release.KindMovie {
			return nil, unknownCondition(rs.Implementation, kind)
		}
		minYear, maxYear := int(f.Min), int(f.Max)
		sp.test = func(in *input) (bool, bool) { return in.year != 0 && in.year >= minYear && in.year <= maxYear, true }
	case "ReleaseTypeSpecification":
		if kind != release.KindSeries {
			return nil, unknownCondition(rs.Implementation, kind)
		}
		v, err := intValue()
		if err != nil {
			return nil, err
		}
		if v < 0 || v > int(releaseTypeSeasonPack) {
			return nil, fmt.Errorf("invalid release type condition value %d", v)
		}
		sp.typeVal = releaseType(v)
		sp.test = func(in *input) (bool, bool) { return int(in.releaseType) == v, true }
	default:
		return nil, unknownCondition(rs.Implementation, kind)
	}
	return sp, nil
}

const gigabyte = 1024 * 1024 * 1024

func unknownCondition(impl string, kind release.Kind) error {
	return fmt.Errorf("unknown condition type %q for %s", impl, kind)
}

// languageMatches ports LanguageSpecification: the Original pseudo-language
// stands for the Title's Original Language when that is known.
func languageMatches(value int, except bool, in *input) bool {
	compared := release.Language{ID: value}
	if value == release.LangOriginal.ID && in.originalLang != release.LangUnknown {
		compared = in.originalLang
	}
	for _, l := range in.languages {
		if except {
			if l.ID != compared.ID {
				return true
			}
		} else if l.ID == compared.ID {
			return true
		}
	}
	return false
}

// sourceFor maps an app's Source condition code to Kestrel's enum. The per-app
// codes exist only here, at load time.
func sourceFor(kind release.Kind, code int) (release.Source, error) {
	if kind == release.KindMovie {
		if code < int(release.SourceUnknown) || code > int(release.SourceBluray) {
			return 0, fmt.Errorf("invalid source condition value %d", code)
		}
		return release.Source(code), nil // Radarr's QualitySource order is Kestrel's
	}
	switch code {
	case 0:
		return release.SourceUnknown, nil
	case 1:
		return release.SourceTV, nil
	case 2:
		return release.SourceTVRaw, nil
	case 3:
		return release.SourceWebDL, nil
	case 4:
		return release.SourceWebRip, nil
	case 5:
		return release.SourceDVD, nil
	case 6:
		return release.SourceBluray, nil
	case 7:
		return release.SourceBlurayRaw, nil
	}
	return 0, fmt.Errorf("invalid source condition value %d", code)
}

// flagFor maps an app's indexer flag bit to Kestrel's flags; 0 means a flag
// Kestrel never sees, which never matches.
func flagFor(kind release.Kind, bit int) Flags {
	if kind == release.KindMovie {
		switch bit {
		case 1:
			return FlagFreeleech
		case 32:
			return FlagInternal
		case 128:
			return FlagScene
		case 2048:
			return FlagNuked
		}
		return 0
	}
	switch bit {
	case 1:
		return FlagFreeleech
	case 8:
		return FlagInternal
	case 16:
		return FlagScene
	case 128:
		return FlagNuked
	}
	return 0
}
