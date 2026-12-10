package scoring_test

import (
	"testing"

	"github.com/hyprsh/kestrel/internal/release"
	"github.com/hyprsh/kestrel/internal/scoring"
)

func BenchmarkLoadSnapshot(b *testing.B) {
	fsys := scoring.EmbeddedFiles()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, err := scoring.LoadSnapshot(fsys); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkMatchAllMovies(b *testing.B) {
	g := loadCFGolden(b, "radarr")
	snap := embedded(b)
	type item struct {
		rel   scoring.Release
		title scoring.Title
	}
	items := make([]item, 0, len(g.Cases))
	for _, c := range g.Cases {
		parsed, err := release.Parse(c.Name, release.KindMovie)
		if err != nil {
			b.Fatal(err)
		}
		items = append(items, item{rel: scoring.Release{Parsed: parsed}, title: g.title(c.Title)})
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for _, it := range items {
			_ = snap.MatchAll(it.rel, it.title)
		}
	}
	b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(b.N*len(items)), "ns/release")
}

func BenchmarkEvaluateMovies(b *testing.B) {
	g := loadCFGolden(b, "radarr")
	snap := embedded(b)
	prof, err := snap.Profile(scoring.ProfileSpec{Rule: scoring.PrimaryLanguage, Primary: release.LangGerman})
	if err != nil {
		b.Fatal(err)
	}
	type item struct {
		rel   scoring.Release
		title scoring.Title
	}
	items := make([]item, 0, len(g.Cases))
	for _, c := range g.Cases {
		parsed, err := release.Parse(c.Name, release.KindMovie)
		if err != nil {
			b.Fatal(err)
		}
		items = append(items, item{rel: scoring.Release{Parsed: parsed}, title: g.title(c.Title)})
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for _, it := range items {
			_ = scoring.Evaluate(it.rel, it.title, prof)
		}
	}
	b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(b.N*len(items)), "ns/release")
}

func BenchmarkMatchAllSeries(b *testing.B) {
	g := loadCFGolden(b, "sonarr")
	snap := embedded(b)
	type item struct {
		rel   scoring.Release
		title scoring.Title
	}
	items := make([]item, 0, len(g.Cases))
	for _, c := range g.Cases {
		items = append(items, item{rel: sonarrRelease(b, c.Parsed), title: g.title(c.Title)})
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for _, it := range items {
			_ = snap.MatchAll(it.rel, it.title)
		}
	}
	b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(b.N*len(items)), "ns/release")
}

func BenchmarkEvaluateSeries(b *testing.B) {
	g := loadCFGolden(b, "sonarr")
	snap := embedded(b)
	prof, err := snap.Profile(scoring.ProfileSpec{Rule: scoring.PrimaryLanguage, Primary: release.LangGerman})
	if err != nil {
		b.Fatal(err)
	}
	type item struct {
		rel   scoring.Release
		title scoring.Title
	}
	items := make([]item, 0, len(g.Cases))
	for _, c := range g.Cases {
		items = append(items, item{rel: sonarrRelease(b, c.Parsed), title: g.title(c.Title)})
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for _, it := range items {
			_ = scoring.Evaluate(it.rel, it.title, prof)
		}
	}
	b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(b.N*len(items)), "ns/release")
}
