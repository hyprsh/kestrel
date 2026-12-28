//go:build ignore

// Writes what the Go code parses and scores for the recorded data, for
// compare.ts. Run from the repository root:
//
//	go run prototype/release-scoring/gen/dump.go > /tmp/go.json
package main

import (
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/hyprsh/kestrel/internal/release"
	"github.com/hyprsh/kestrel/internal/scoring"
)

type verdict struct {
	Score      int                 `json:"score"`
	Rejections []scoring.Rejection `json:"rejections"`
	Matched    []string            `json:"matched"`
	Languages  []release.Language  `json:"languages"`
}

type cfCase struct {
	Kind     release.Kind  `json:"kind"`
	Name     string        `json:"name"`
	Title    scoring.Title `json:"title"`
	MatchAll []string      `json:"matchAll"`
	Verdicts []*verdict    `json:"verdicts"`
}

type spec struct {
	UHD            bool   `json:"uhd"`
	Any            bool   `json:"any"`
	Family         string `json:"family"`
	Rule           string `json:"rule"`
	Language       string `json:"language"`
	Primary        string `json:"primary"`
	OriginalChoice string `json:"originalChoice"`
}

func walk(v any, out map[string]bool) {
	switch x := v.(type) {
	case string:
		if x != "" {
			out[x] = true
		}
	case []any:
		for _, e := range x {
			walk(e, out)
		}
	case map[string]any:
		for _, e := range x {
			walk(e, out)
		}
	}
}

func read(path string, v any) {
	b, err := os.ReadFile(path)
	if err != nil {
		log.Fatal(err)
	}
	if err := json.Unmarshal(b, v); err != nil {
		log.Fatal(err)
	}
}

func main() {
	release.MatchTimeout = 5 * time.Second
	scoring.MatchTimeout = 5 * time.Second

	set := map[string]bool{}
	files, _ := filepath.Glob("internal/release/testdata/*/*.json")
	for _, f := range files {
		var v any
		read(f, &v)
		walk(v, set)
	}
	names := make([]string, 0, len(set))
	for n := range set {
		names = append(names, n)
	}
	sort.Strings(names)
	// With a file of names (a JSON array) as argument, parse those instead.
	if len(os.Args) > 1 {
		names = nil
		read(os.Args[1], &names)
	}

	parsed := map[release.Kind][]*release.ParsedRelease{}
	paths := map[release.Kind]map[string]*release.ParsedRelease{}
	for _, k := range []release.Kind{release.KindMovie, release.KindSeries} {
		paths[k] = map[string]*release.ParsedRelease{}
		for _, n := range names {
			var out *release.ParsedRelease
			if p, err := release.Parse(n, k); err == nil {
				out = &p
			}
			parsed[k] = append(parsed[k], out)
			if strings.Contains(n, "/") {
				var pp *release.ParsedRelease
				if p, err := release.ParsePath(n, k); err == nil {
					pp = &p
				}
				paths[k][n] = pp
			}
		}
	}

	snap, err := scoring.Embedded()
	if err != nil {
		log.Fatal(err)
	}
	var specs []spec
	var profiles []*scoring.Profile
	langs := []release.Language{release.LangEnglish, release.LangGerman, release.LangFrench}
	ruleNames := []string{"primary", "original", "named"}
	for _, fam := range scoring.ReleaseFamilies {
		for _, size := range []string{"hd", "uhd", "any"} {
			for rule, rn := range ruleNames {
				for _, l := range langs {
					ps := scoring.ProfileSpec{UHD: size == "uhd", Any: size == "any", Family: fam,
						Rule: scoring.LanguageRule(rule), Primary: l, Language: l, OriginalChoice: scoring.OriginalOffer}
					p, err := snap.Profile(ps)
					if err != nil {
						continue
					}
					profiles = append(profiles, p)
					specs = append(specs, spec{ps.UHD, ps.Any, string(fam), rn, l.Name, l.Name, "offer"})
				}
			}
		}
	}

	var cases []cfCase
	for _, app := range []string{"radarr", "sonarr"} {
		var g struct {
			Titles []struct {
				Key              string           `json:"key"`
				Name             string           `json:"name"`
				Year             int              `json:"year"`
				OriginalLanguage release.Language `json:"originalLanguage"`
			} `json:"titles"`
			Cases []struct {
				Title string `json:"title"`
				Name  string `json:"name"`
			} `json:"cases"`
		}
		read("internal/scoring/testdata/golden/"+app+"-cf.json", &g)
		kind := release.KindMovie
		if app == "sonarr" {
			kind = release.KindSeries
		}
		for _, c := range g.Cases {
			var title scoring.Title
			for _, t := range g.Titles {
				if t.Key == c.Title {
					title = scoring.Title{Name: t.Name, Year: t.Year, OriginalLanguage: t.OriginalLanguage}
				}
			}
			p, err := release.Parse(c.Name, kind)
			if err != nil {
				log.Fatal(c.Name, err)
			}
			rel := scoring.Release{Parsed: p}
			out := cfCase{Kind: kind, Name: c.Name, Title: title, MatchAll: []string{}}
			for _, m := range snap.MatchAll(rel, title) {
				out.MatchAll = append(out.MatchAll, m.TrashID)
			}
			for _, prof := range profiles {
				v := scoring.Evaluate(rel, title, prof)
				ids := []string{}
				for _, m := range v.Matched {
					ids = append(ids, m.TrashID)
				}
				out.Verdicts = append(out.Verdicts, &verdict{v.Score, slices.Clone(v.Rejections), ids, v.Languages})
			}
			cases = append(cases, out)
		}
	}

	err = json.NewEncoder(os.Stdout).Encode(map[string]any{
		"names": names, "parsed": parsed, "paths": paths, "specs": specs, "cases": cases,
	})
	if err != nil {
		log.Fatal(err)
	}
}
