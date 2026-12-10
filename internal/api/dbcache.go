package api

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/hyprsh/kestrel/internal/store"
)

// cacheFreshness is how long a cached answer serves a later request when the database has not changed: what the answers
// say moves with the clock (a day turns, a Title becomes Long Missing) by days, so a minute of lag is not seen.
const cacheFreshness = time.Minute

// cacheEntries is the most answers one dbCache keeps (a few ranges or windows); more clear it.
const cacheEntries = 16

type dbCacheEntry[T any] struct {
	version uint64
	at      time.Time
	val     T
}

type inflightBuild[T any] struct {
	done chan struct{}
	val  T
	err  error
}

// dbCache keeps answers that are read from the database and slow to build, by
// what asked for them. An answer is served until a relevant table changes
// (store.Generation when tables are named, else store.DataVersion) or
// cacheFreshness has passed. Concurrent readers take a read lock; concurrent
// builds for distinct keys run in parallel while identical keys coalesce.
// Answers must be read, not changed.
type dbCache[T any] struct {
	mu       sync.RWMutex
	entries  map[string]dbCacheEntry[T]
	inflight map[string]*inflightBuild[T]
}

func cacheVersion(ctx context.Context, st *store.Store, tables []string) (uint64, error) {
	if len(tables) > 0 {
		return st.Generation(ctx, tables...)
	}
	v, err := st.DataVersion(ctx)
	return uint64(v), err
}

// get returns the answer for key, building it with build when there is none that is current.
// When tables is non-empty, only writes to those tables invalidate the cache; otherwise any commit does.
func (c *dbCache[T]) get(ctx context.Context, st *store.Store, tables []string, now time.Time, key string, build func() (T, error)) (T, error) {
	if st == nil {
		return build()
	}
	var zero T
	version, err := cacheVersion(ctx, st, tables)
	if err != nil {
		return zero, err
	}

	c.mu.RLock()
	if e, ok := c.entries[key]; ok && e.version == version {
		if age := now.Sub(e.at); age >= 0 && age < cacheFreshness {
			c.mu.RUnlock()
			return e.val, nil
		}
	}
	c.mu.RUnlock()

	c.mu.Lock()
	if e, ok := c.entries[key]; ok && e.version == version {
		if age := now.Sub(e.at); age >= 0 && age < cacheFreshness {
			c.mu.Unlock()
			return e.val, nil
		}
	}
	flightKey := key
	if call, ok := c.inflight[flightKey]; ok {
		c.mu.Unlock()
		<-call.done
		return call.val, call.err
	}
	call := &inflightBuild[T]{done: make(chan struct{})}
	if c.inflight == nil {
		c.inflight = map[string]*inflightBuild[T]{}
	}
	c.inflight[flightKey] = call
	c.mu.Unlock()

	val, err := build()

	c.mu.Lock()
	delete(c.inflight, flightKey)
	if err == nil {
		if c.entries == nil || len(c.entries) >= cacheEntries {
			c.entries = map[string]dbCacheEntry[T]{}
		}
		// The version read before the build: a commit during it makes the next call build again.
		c.entries[key] = dbCacheEntry[T]{version: version, at: now, val: val}
	}
	call.val, call.err = val, err
	close(call.done)
	c.mu.Unlock()
	return val, err
}

// rawJSONResponse writes a pre-encoded 200 application/json response body directly,
// skipping repeated reflection encoding on cached reads.
type rawJSONResponse []byte

func marshalRawJSON(v any) (rawJSONResponse, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	return rawJSONResponse(b), nil
}

func (b rawJSONResponse) write(w http.ResponseWriter) error {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, err := w.Write(b)
	return err
}

func (b rawJSONResponse) VisitListTitlesResponse(w http.ResponseWriter) error   { return b.write(w) }
func (b rawJSONResponse) VisitGetStatsResponse(w http.ResponseWriter) error     { return b.write(w) }
func (b rawJSONResponse) VisitListUpcomingResponse(w http.ResponseWriter) error { return b.write(w) }
func (b rawJSONResponse) VisitGetAttentionResponse(w http.ResponseWriter) error { return b.write(w) }
