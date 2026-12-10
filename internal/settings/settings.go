// Package settings holds Kestrel's app settings as JSON documents keyed by
// name. This is the seam later modules read and write their sections through.
package settings

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"sync"

	"github.com/hyprsh/kestrel/internal/settings/db"
	"github.com/hyprsh/kestrel/internal/store"
)

// SetupCompleted is the key that says the first-run wizard was finished.
const SetupCompleted = "setup_completed"

type cachedSetting struct {
	val []byte
	ok  bool
}

// Settings reads through the store's read pool and writes through its write
// connection. Non-transactional reads are cached in memory per settings table
// generation so hot request paths avoid repeated SQLite lookups.
type Settings struct {
	st    *store.Store
	read  *db.Queries
	write *db.Queries

	mu      sync.RWMutex
	gen     uint64
	entries map[string]cachedSetting
}

// New returns Settings backed by st.
func New(st *store.Store) *Settings {
	return &Settings{st: st, read: db.New(st.Read()), write: db.New(st.Write())}
}

// InTx returns Settings that read and write through tx, so several sections
// can be saved atomically.
func (s *Settings) InTx(tx *sql.Tx) *Settings {
	q := db.New(tx)
	return &Settings{read: q, write: q}
}

// Get returns the JSON value stored under key.
func (s *Settings) Get(ctx context.Context, key string) (value []byte, ok bool, err error) {
	if s.st == nil {
		return s.getDB(ctx, key)
	}
	gen, err := s.st.Generation(ctx, "settings")
	if err != nil {
		return nil, false, err
	}
	s.mu.RLock()
	if s.entries != nil && s.gen == gen {
		if e, hit := s.entries[key]; hit {
			s.mu.RUnlock()
			if !e.ok {
				return nil, false, nil
			}
			return bytes.Clone(e.val), true, nil
		}
	}
	s.mu.RUnlock()

	val, found, err := s.getDB(ctx, key)
	if err != nil {
		return nil, false, err
	}
	s.mu.Lock()
	if s.entries == nil || s.gen != gen {
		s.gen = gen
		s.entries = map[string]cachedSetting{}
	}
	s.entries[key] = cachedSetting{val: bytes.Clone(val), ok: found}
	s.mu.Unlock()
	return val, found, nil
}

func (s *Settings) getDB(ctx context.Context, key string) ([]byte, bool, error) {
	v, err := s.read.Get(ctx, key)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return []byte(v), true, nil
}

// Insert stores value under key only if the key is unset, reporting whether it
// did. It makes "first writer wins" races, such as creating the admin account,
// safe.
func (s *Settings) Insert(ctx context.Context, key string, value []byte) (bool, error) {
	n, err := s.write.Insert(ctx, db.InsertParams{Key: key, Value: string(value)})
	return n == 1, err
}

// Put stores value, which must be valid JSON, under key.
func (s *Settings) Put(ctx context.Context, key string, value []byte) error {
	return s.write.Put(ctx, db.PutParams{Key: key, Value: string(value)})
}

// Delete removes key and its value; an unset key is not an error.
func (s *Settings) Delete(ctx context.Context, key string) error {
	return s.write.Delete(ctx, key)
}
