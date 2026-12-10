package api

import (
	"context"

	"github.com/hyprsh/kestrel/internal/settings"
)

// LoadWatchAhead reads the Silo instance whose play history Watch-ahead reads
// from the `silo` settings. Watch-ahead is off while none is named (ADR 0020).
func LoadWatchAhead(ctx context.Context, s *settings.Settings) (instances []string, err error) {
	silo, err := loadSilo(ctx, s)
	if err != nil {
		return nil, err
	}
	if silo.Instance != nil {
		instances = append(instances, *silo.Instance)
	}
	return instances, nil
}
