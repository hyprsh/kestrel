package release

import (
	"testing"
)

func BenchmarkParseMovieCorpus(b *testing.B) {
	g := loadGolden(&testing.T{})
	titles := make([]string, len(g.Cases))
	for i, c := range g.Cases {
		titles[i] = c.Title
	}
	// Warm lazy regex compilation outside timed loop.
	for _, t := range titles {
		_, _ = Parse(t, KindMovie)
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for _, t := range titles {
			_, _ = Parse(t, KindMovie)
		}
	}
	b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(b.N*len(titles)), "ns/release")
}

func BenchmarkParseSeriesCorpus(b *testing.B) {
	g := loadGoldenSeries(&testing.T{})
	titles := make([]string, len(g.Cases))
	for i, c := range g.Cases {
		titles[i] = c.Title
	}
	for _, t := range titles {
		_, _ = Parse(t, KindSeries)
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for _, t := range titles {
			_, _ = Parse(t, KindSeries)
		}
	}
	b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(b.N*len(titles)), "ns/release")
}
